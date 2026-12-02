import { randomUUID } from 'node:crypto';
import express from 'express';
import db from './db.js';
import { garantirTabelaItens, juntarItens } from './orders-core.js';

const router = express.Router();
const PART_SIZE = 1024 * 1024;
const MAX_SIZE = 100 * PART_SIZE;
const FILE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
let schema;

function ensureSchema() {
    if (!schema) {
        schema = (async () => {
            // A chave estrangeira precisa usar o mesmo tipo do catálogo existente.
            const [[column]] = await db.query("SHOW COLUMNS FROM products LIKE 'id'");
            const productIdType = column?.Type.toLowerCase();
            if (!/^(?:tinyint|smallint|mediumint|int|bigint)(?:\(\d+\))?(?: unsigned)?$/.test(productIdType)) {
                throw new Error('Tipo de chave do catálogo incompatível com a biblioteca de arquivos');
            }

            await db.query(`CREATE TABLE IF NOT EXISTS product_model_files (
                id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
                product_id ${productIdType} NULL,
                name VARCHAR(255) NOT NULL,
                size_bytes INT UNSIGNED NOT NULL,
                next_part SMALLINT UNSIGNED NOT NULL DEFAULT 0,
                complete BOOLEAN NOT NULL DEFAULT FALSE,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX (product_id, complete, updated_at),
                INDEX (complete, updated_at),
                FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

            // Arquivos avulsos ficam sem produto: tabelas antigas exigiam o vínculo.
            const [[fileProduct]] = await db.query("SHOW COLUMNS FROM product_model_files LIKE 'product_id'");
            if (fileProduct?.Null === 'NO') {
                await db.query(`ALTER TABLE product_model_files MODIFY product_id ${productIdType} NULL`);
            }

            await db.query(`CREATE TABLE IF NOT EXISTS product_model_file_parts (
                file_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
                part_number SMALLINT UNSIGNED NOT NULL,
                data MEDIUMBLOB NOT NULL,
                PRIMARY KEY (file_id, part_number),
                FOREIGN KEY (file_id) REFERENCES product_model_files (id) ON DELETE CASCADE
            ) ENGINE=InnoDB`);
        })().catch((error) => {
            schema = null;
            throw error;
        });
    }
    return schema;
}

const notFound = (res) => res.status(404).json({ erro: 'Arquivo não encontrado.' });
const productNotFound = (res) => res.status(404).json({ erro: 'Produto não encontrado.' });

function validHeader(name, size, data) {
    if (/\.3mf$/i.test(name)) {
        return data.length >= 30 && data.readUInt32LE(0) === 0x04034b50;
    }
    if (data.length >= 84 && 84 + data.readUInt32LE(80) * 50 === size) return true;
    return /^\s*solid(?:\s|$)/i.test(data.toString('utf8', 0, 512));
}

router.get('/produtos', async (req, res) => {
    const [products] = await db.query('SELECT id, name FROM products ORDER BY name, id');
    res.json({ products, maxSize: MAX_SIZE, partSize: PART_SIZE });
});

router.get('/arquivos', async (req, res) => {
    await ensureSchema();
    const [files] = await db.query(
        `SELECT f.id, f.name, f.size_bytes, f.product_id, p.name AS product_name
         FROM product_model_files f LEFT JOIN products p ON p.id = f.product_id
         WHERE f.complete = TRUE ORDER BY f.updated_at DESC, f.id`,
    );
    res.json({ files, partSize: PART_SIZE, maxSize: MAX_SIZE });
});

router.get('/pedidos/:orderId', async (req, res) => {
    const { orderId } = req.params;
    if (!/^[1-9]\d{0,9}$/.test(orderId)) return res.sendStatus(404);

    await garantirTabelaItens();
    const [[order]] = await db.execute('SELECT id, product, quantity, price FROM orders WHERE id = ?', [orderId]);
    if (!order) return res.sendStatus(404);
    await juntarItens([order]);

    const productIds = new Set(order.items.map(item => item.product_id).filter(id => id != null));
    const legacyNames = [...new Set(order.items.filter(item => item.product_id == null)
        .map(item => item.name?.trim().toLowerCase()).filter(Boolean))];
    if (legacyNames.length) {
        const [matches] = await db.query(
            `SELECT MIN(id) AS id FROM products WHERE CAST(LOWER(TRIM(name)) AS BINARY) IN (?)
             GROUP BY CAST(LOWER(TRIM(name)) AS BINARY) HAVING COUNT(*) = 1`,
            [legacyNames],
        );
        for (const match of matches) productIds.add(match.id);
    }

    if (!productIds.size) return res.json({ files: [], partSize: PART_SIZE });
    await ensureSchema();
    const [files] = await db.query(
        `SELECT f.id, f.name, f.size_bytes, f.product_id, p.name AS product_name
         FROM product_model_files f JOIN products p ON p.id = f.product_id
         WHERE f.product_id IN (?) AND f.complete = TRUE AND LOWER(RIGHT(f.name, 4)) IN ('.stl', '.3mf')
         ORDER BY p.name, f.name, f.id`,
        [[...productIds]],
    );
    res.json({ files, partSize: PART_SIZE });
});

// "avulsos" guarda arquivos que não pertencem a nenhum produto.
router.param('productId', (req, res, next, value) => {
    if (value === 'avulsos') req.productId = null;
    else if (/^[1-9]\d{0,19}$/.test(value)) req.productId = value;
    else return productNotFound(res);
    next();
});

router.param('fileId', (req, res, next, value) => {
    if (!FILE_ID.test(value)) return notFound(res);
    next();
});

router.get('/produtos/:productId', async (req, res) => {
    await ensureSchema();
    const [files] = await db.execute(
        'SELECT id, name, size_bytes FROM product_model_files WHERE product_id <=> ? AND complete = TRUE ORDER BY updated_at DESC, id',
        [req.productId],
    );
    res.json(files);
});

router.post('/produtos/:productId', express.json({ limit: '4kb' }), async (req, res) => {
    const { name, size } = req.body ?? {};
    if (typeof name !== 'string' || name.length > 255 || !/\.(stl|3mf)$/i.test(name) ||
        /[\\/\x00-\x1f\x7f]/.test(name)) {
        return res.status(400).json({ erro: 'Use um arquivo STL ou 3MF com nome de até 255 caracteres.' });
    }
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_SIZE) {
        return res.status(400).json({ erro: 'O arquivo deve conter dados e ter até 100 MB.' });
    }

    await ensureSchema();
    // Libera envios interrompidos há pelo menos um dia.
    await db.execute('DELETE FROM product_model_files WHERE complete = FALSE AND updated_at < CURRENT_TIMESTAMP - INTERVAL 1 DAY');
    const id = randomUUID();
    try {
        await db.execute(
            'INSERT INTO product_model_files (id, product_id, name, size_bytes) VALUES (?, ?, ?, ?)',
            [id, req.productId, name, size],
        );
    } catch (error) {
        if (error.code === 'ER_NO_REFERENCED_ROW_2') return productNotFound(res);
        throw error;
    }
    res.status(201).json({ id });
});

router.put('/produtos/:productId/:fileId/partes/:part', express.raw({ limit: PART_SIZE }), async (req, res) => {
    const { fileId, part } = req.params;
    const { productId } = req;
    if (!/^\d{1,3}$/.test(part) || !Buffer.isBuffer(req.body)) {
        return res.status(400).json({ erro: 'Parte de arquivo inválida.' });
    }
    const partNumber = Number(part);
    await ensureSchema();
    const conn = await db.getConnection();
    let inTransaction = false;
    try {
        await conn.beginTransaction();
        inTransaction = true;
        const [[file]] = await conn.execute(
            'SELECT name, size_bytes, next_part FROM product_model_files WHERE id = ? AND product_id <=> ? FOR UPDATE',
            [fileId, productId],
        );
        if (!file) return notFound(res);

        const remaining = file.size_bytes - partNumber * PART_SIZE;
        if (partNumber > file.next_part || remaining < 1 || req.body.length !== Math.min(PART_SIZE, remaining)) {
            return res.status(400).json({ erro: 'Parte de arquivo inválida.' });
        }
        // Uma repetição após perda da resposta não precisa regravar a parte.
        if (partNumber < file.next_part) return res.sendStatus(204);
        if (partNumber === 0 && !validHeader(file.name, file.size_bytes, req.body)) {
            return res.status(400).json({ erro: 'O conteúdo do arquivo não corresponde ao formato STL ou 3MF.' });
        }

        await conn.execute(
            'INSERT INTO product_model_file_parts (file_id, part_number, data) VALUES (?, ?, ?)',
            [fileId, partNumber, req.body],
        );
        await conn.execute(
            'UPDATE product_model_files SET next_part = ?, complete = ? WHERE id = ?',
            [partNumber + 1, remaining <= PART_SIZE ? 1 : 0, fileId],
        );
        await conn.commit();
        inTransaction = false;
    } finally {
        try {
            if (inTransaction) await conn.rollback();
        } finally {
            conn.release();
        }
    }
    res.sendStatus(204);
});

router.get('/produtos/:productId/:fileId/partes/:part', async (req, res) => {
    const { fileId, part } = req.params;
    const { productId } = req;
    if (!/^\d{1,3}$/.test(part)) return notFound(res);
    await ensureSchema();
    const [[filePart]] = await db.execute(
        `SELECT p.data FROM product_model_file_parts p
         JOIN product_model_files f ON f.id = p.file_id
         WHERE f.id = ? AND f.product_id <=> ? AND f.complete = TRUE AND p.part_number = ?`,
        [fileId, productId, Number(part)],
    );
    if (!filePart) return notFound(res);
    res.set('X-Content-Type-Options', 'nosniff').type('application/octet-stream').send(filePart.data);
});

router.delete('/produtos/:productId/:fileId', async (req, res) => {
    await ensureSchema();
    const [result] = await db.execute(
        'DELETE FROM product_model_files WHERE id = ? AND product_id <=> ? AND complete = TRUE',
        [req.params.fileId, req.productId],
    );
    if (!result.affectedRows) return notFound(res);
    res.sendStatus(204);
});

export default router;
