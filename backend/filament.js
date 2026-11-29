import express from 'express'
import db from './db.js'

const router = express.Router();

// peso_inicial_g: peso do carretel quando novo. Serve para calcular o custo por grama.
// Carretéis antigos recebem o maior valor entre 1000 g e o peso atual (pode ser editado).
let initialWeightReady;
export function garantirPesoInicial() {
    if (!initialWeightReady) {
        initialWeightReady = (async () => {
            const [cols] = await db.query("SHOW COLUMNS FROM filamentos LIKE 'peso_inicial_g'");
            if (!cols.length) {
                await db.query('ALTER TABLE filamentos ADD COLUMN peso_inicial_g INT NULL AFTER peso_g');
            }
            await db.query('UPDATE filamentos SET peso_inicial_g = GREATEST(1000, peso_g) WHERE peso_inicial_g IS NULL');
        })().catch((err) => { initialWeightReady = null; throw err; });
    }
    return initialWeightReady;
}

router.use('/filamentos', async (req, res, next) => {
    await garantirPesoInicial();
    next();
});

function parseId(value) {
    return /^[1-9][0-9]{0,9}$/.test(value) ? Number(value) : null;
}

function text(value, max) {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length <= max ? trimmed : undefined;
}

function number(value, fallback, min, max) {
    if (value === undefined || value === null || value === '') return fallback;
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

function isoDate(value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : undefined;
}

// Valida o corpo do POST/PUT. Devolve { error } ou { values } na ordem das colunas.
function readFilament(body) {
    const marca = text(body?.marca, 60);
    const material = text(body?.material, 20);
    const cor = text(body?.cor, 40);
    if (!marca || !material || !cor) {
        return { error: 'marca, material e cor são obrigatórios (até 60, 20 e 40 caracteres).' };
    }

    const diametro_mm = number(body.diametro_mm, 1.75, 0.1, 9.99);
    if (diametro_mm === undefined) return { error: 'Diâmetro inválido.' };

    const peso_g = number(body.peso_g, 1000, 0, 100000);
    if (peso_g === undefined) return { error: 'Peso inválido. Use um valor entre 0 e 100000 g.' };

    const peso_inicial_g = number(body.peso_inicial_g, Math.max(1000, peso_g), 1, 100000);
    if (peso_inicial_g === undefined) return { error: 'Peso inicial inválido. Use um valor entre 1 e 100000 g.' };
    if (peso_g > peso_inicial_g) return { error: 'O peso atual não pode ser maior que o peso inicial.' };

    const preco = number(body.preco, null, 0, 1000000);
    if (preco === undefined) return { error: 'Preço inválido.' };

    const data_compra = isoDate(body.data_compra);
    if (data_compra === undefined) return { error: 'Data de compra inválida.' };

    let observacoes = null;
    if (body.observacoes !== undefined && body.observacoes !== null) {
        observacoes = text(body.observacoes, 255);
        if (observacoes === undefined) return { error: 'Observações devem ter até 255 caracteres.' };
        observacoes ||= null;
    }

    return {
        values: [
            marca, material, cor, diametro_mm, peso_g, Math.round(peso_inicial_g),
            preco === null ? null : Math.round(preco * 100) / 100,
            data_compra, observacoes,
        ],
    };
}

router.get('/filamentos', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM filamentos')
        res.json(rows)
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro ao listar filamentos.' });
    }
});

router.get('/filamentos/:id', async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'ID inválido.' });

        const [rows] = await db.execute('SELECT * FROM filamentos WHERE id = ?', [id]);

        if (rows.length === 0) {
            return res.status(404).json({ error: 'Filamento não encontrado.' });
        }
        res.json(rows[0]);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro ao buscar filamento.' });
    }
});

router.post('/filamentos', async (req, res) => {
    try {
        const { error, values } = readFilament(req.body);
        if (error) return res.status(400).json({ error });

        const [result] = await db.execute(
            `INSERT INTO filamentos
               (marca, material, cor, diametro_mm, peso_g, peso_inicial_g, preco, data_compra, observacoes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            values
        );

        res.status(201).json({ id: result.insertId });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro ao cadastrar filamento.' });
    }
});

router.put('/filamentos/:id', async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'ID inválido.' });

        const { error, values } = readFilament(req.body);
        if (error) return res.status(400).json({ error });

        const [result] = await db.execute(
            `UPDATE filamentos
             SET marca = ?, material = ?, cor = ?, diametro_mm = ?, peso_g = ?, peso_inicial_g = ?,
                 preco = ?, data_compra = ?, observacoes = ?
             WHERE id = ?`,
            [...values, id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Filamento não encontrado.' });
        }
        res.json({ message: 'Filamento atualizado.' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro ao atualizar filamento.' });
    }
})

router.delete('/filamentos/:id', async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'ID inválido.' });

        const [result] = await db.execute('DELETE FROM filamentos WHERE id = ?', [id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({ error: 'Filamento não encontrado.' });
        }
        res.sendStatus(204);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro ao excluir filamento.' });
    }
})

export default router;
