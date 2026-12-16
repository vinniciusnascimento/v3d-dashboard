import express from 'express';
import db from './db.js';
import { garantirPesoInicial } from './filament.js';
import { garantirTabelaItens } from './orders-core.js';
import { garantirTabelaVariacoes } from './product-variations.js';
import { garantirColunaGramas, partesDoProduto } from './product-filaments.js';

// Consumo de filamento por pedido: cada registro desconta gramas de um carretel.
// O custo é calculado no momento do registro e fica guardado, para não mudar
// se o preço do carretel for editado depois.

const router = express.Router();

let usageReady;
export function garantirTabelaConsumo() {
    if (!usageReady) {
        usageReady = db.query(`CREATE TABLE IF NOT EXISTS order_filament_usage (
            id INT AUTO_INCREMENT PRIMARY KEY,
            order_id INT NOT NULL,
            filament_id INT NULL,
            filament_label VARCHAR(200) NOT NULL,
            grams INT NOT NULL,
            cost DECIMAL(10,2) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_usage_order (order_id),
            INDEX idx_usage_filament (filament_id)
        )`).catch((err) => { usageReady = null; throw err; });
    }
    return usageReady;
}

const parseId = (value) => (/^[1-9][0-9]{0,9}$/.test(String(value)) ? Number(value) : null);

const label = (f) => `${f.marca} · ${f.material} ${f.cor}`.slice(0, 200);

function formatUsage(row) {
    return {
        id: row.id,
        order_id: row.order_id,
        filament_id: row.filament_id,
        filament_label: row.filament_label,
        grams: row.grams,
        cost: row.cost === null ? null : Number(row.cost),
        created_at: row.created_at,
        ...(row.order_number !== undefined && {
            order_number: row.order_number,
            order_customer: row.order_customer,
        }),
    };
}

router.get('/orders/:id/filamentos', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID inválido.' });
    await garantirTabelaConsumo();
    const [rows] = await db.execute(
        'SELECT * FROM order_filament_usage WHERE order_id = ? ORDER BY id',
        [id],
    );
    res.json(rows.map(formatUsage));
});

class UsageError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

// Desconta cada entrada { filament_id, grams } do carretel e registra no pedido.
// Tudo numa transação: se um carretel não tiver peso suficiente, nada é descontado.
async function descontar(orderId, entries) {
    await garantirTabelaConsumo();
    await garantirPesoInicial();
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [[order]] = await conn.execute('SELECT id FROM orders WHERE id = ?', [orderId]);
        if (!order) throw new UsageError(404, 'Pedido não encontrado.');

        // Trava os carretéis sempre na mesma ordem (evita deadlock entre pedidos).
        const ids = [...new Set(entries.map((e) => e.filament_id))].sort((a, b) => a - b);
        const [spools] = await conn.query(
            `SELECT * FROM filamentos WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id FOR UPDATE`,
            ids,
        );
        const byId = new Map(spools.map((f) => [f.id, f]));
        const totalOf = (id) => entries.filter((e) => e.filament_id === id).reduce((sum, e) => sum + e.grams, 0);
        for (const id of ids) {
            const filament = byId.get(id);
            if (!filament) throw new UsageError(404, 'Carretel não encontrado. Atualize a página e tente de novo.');
            if (totalOf(id) > filament.peso_g) {
                throw new UsageError(400, `${label(filament)} só tem ${filament.peso_g} g e o pedido precisa de ${totalOf(id)} g. Escolha outro carretel ou ajuste o peso em Filamentos.`);
            }
        }

        const insertedIds = [];
        for (const { filament_id, grams } of entries) {
            const filament = byId.get(filament_id);
            // Custo por grama = preço do carretel / peso dele quando novo.
            let cost = null;
            const original = Number(filament.peso_inicial_g) || 0;
            if (filament.preco !== null && original > 0) {
                cost = Math.round((Number(filament.preco) * grams / original) * 100) / 100;
            }
            const [result] = await conn.execute(
                `INSERT INTO order_filament_usage (order_id, filament_id, filament_label, grams, cost)
                 VALUES (?, ?, ?, ?, ?)`,
                [orderId, filament_id, label(filament), grams, cost],
            );
            await conn.execute('UPDATE filamentos SET peso_g = peso_g - ? WHERE id = ?', [grams, filament_id]);
            insertedIds.push(result.insertId);
        }
        await conn.commit();

        const [rows] = await db.query(
            `SELECT * FROM order_filament_usage WHERE id IN (${insertedIds.map(() => '?').join(',')}) ORDER BY id`,
            insertedIds,
        );
        const remaining = Object.fromEntries(ids.map((id) => [id, byId.get(id).peso_g - totalOf(id)]));
        return { usages: rows.map(formatUsage), remaining };
    } catch (error) {
        await conn.rollback().catch(() => {});
        throw error;
    } finally {
        conn.release();
    }
}

function readEntry(entry) {
    const filament_id = parseId(entry?.filament_id);
    if (!filament_id) return { error: 'Escolha um carretel.' };
    const grams = Number(entry?.grams);
    if (!Number.isInteger(grams) || grams < 1 || grams > 100000) {
        return { error: 'Informe os gramas usados (número inteiro maior que zero).' };
    }
    return { entry: { filament_id, grams } };
}

function sendUsageError(res, error) {
    if (error instanceof UsageError) return res.status(error.status).json({ error: error.message });
    throw error;
}

router.post('/orders/:id/filamentos', async (req, res) => {
    const orderId = parseId(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'ID inválido.' });
    const { error, entry } = readEntry(req.body);
    if (error) return res.status(400).json({ error });

    try {
        const { usages, remaining } = await descontar(orderId, [entry]);
        res.status(201).json({ usage: usages[0], remaining: remaining[entry.filament_id] });
    } catch (err) {
        sendUsageError(res, err);
    }
});

// Desconto de vários carretéis de uma vez (janela que abre ao mover para "Imprimindo").
router.post('/orders/:id/filamentos/lote', async (req, res) => {
    const orderId = parseId(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'ID inválido.' });
    const list = req.body?.entries;
    if (!Array.isArray(list) || list.length < 1 || list.length > 50) {
        return res.status(400).json({ error: 'Informe de 1 a 50 linhas para descontar.' });
    }
    const entries = [];
    for (const item of list) {
        const { error, entry } = readEntry(item);
        if (error) return res.status(400).json({ error });
        entries.push(entry);
    }

    try {
        res.status(201).json(await descontar(orderId, entries));
    } catch (err) {
        sendUsageError(res, err);
    }
});

// Quanto filamento o pedido gasta e a lista de carretéis com estoque.
// Cada filamento de cada produto vira uma linha ("parte") que recebe o seu
// carretel: Vaso com [40, 10] e quantidade 3 -> 120 g (Filamento 1) e 30 g (Filamento 2).
router.get('/orders/:id/filamentos/plano', async (req, res) => {
    const orderId = parseId(req.params.id);
    if (!orderId) return res.status(400).json({ error: 'ID inválido.' });

    await Promise.all([garantirTabelaConsumo(), garantirTabelaItens(), garantirColunaGramas(), garantirTabelaVariacoes()]);
    const [[order]] = await db.execute('SELECT id, number, customer FROM orders WHERE id = ?', [orderId]);
    if (!order) return res.status(404).json({ error: 'Pedido não encontrado.' });

    const [items] = await db.execute(
        `SELECT i.product_name, i.quantity,
                IF(v.id IS NULL, p.filament_grams, NULL) AS filament_grams,
                IF(v.id IS NULL, p.filament_parts, v.filament_parts) AS filament_parts
         FROM order_items i
         LEFT JOIN products p ON p.id = i.product_id
         LEFT JOIN product_variations v ON v.id = i.variation_id
         WHERE i.order_id = ? ORDER BY i.id`,
        [orderId],
    );
    const [[{ usageCount }]] = await db.execute(
        'SELECT COUNT(*) AS usageCount FROM order_filament_usage WHERE order_id = ?',
        [orderId],
    );
    const [filaments] = await db.query(
        'SELECT id, marca, material, cor, peso_g FROM filamentos WHERE peso_g > 0 ORDER BY id',
    );

    const products = items.map((i) => ({
        name: i.product_name,
        quantity: i.quantity,
        parts: partesDoProduto(i),
    }));
    const parts = products.flatMap((p) => p.parts.map((gramsEach, index) => ({
        product: p.name,
        quantity: p.quantity,
        part: index + 1,
        parts_count: p.parts.length,
        grams_each: gramsEach,
        grams: gramsEach * p.quantity,
    })));

    res.json({
        order: { id: order.id, number: order.number, customer: order.customer },
        deducted: Number(usageCount) > 0,
        grams: parts.reduce((sum, p) => sum + p.grams, 0),
        parts,
        without_grams: products.filter((p) => !p.parts.length).map((p) => p.name),
        filaments,
    });
});

// Desfaz um registro: devolve os gramas ao carretel (se ele ainda existir).
router.delete('/orders/:id/filamentos/:usageId', async (req, res) => {
    const orderId = parseId(req.params.id);
    const usageId = parseId(req.params.usageId);
    if (!orderId || !usageId) return res.status(400).json({ error: 'ID inválido.' });

    await garantirTabelaConsumo();
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [[usage]] = await conn.execute(
            'SELECT * FROM order_filament_usage WHERE id = ? AND order_id = ? FOR UPDATE',
            [usageId, orderId],
        );
        if (!usage) {
            await conn.rollback();
            return res.status(404).json({ error: 'Registro de consumo não encontrado.' });
        }
        if (usage.filament_id) {
            await conn.execute('UPDATE filamentos SET peso_g = peso_g + ? WHERE id = ?', [usage.grams, usage.filament_id]);
        }
        await conn.execute('DELETE FROM order_filament_usage WHERE id = ?', [usageId]);
        await conn.commit();
        res.sendStatus(204);
    } catch (error) {
        await conn.rollback().catch(() => {});
        throw error;
    } finally {
        conn.release();
    }
});

// Histórico de um carretel: em quais pedidos ele foi usado.
router.get('/filamentos/:id/consumo', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'ID inválido.' });
    await garantirTabelaConsumo();
    const [rows] = await db.execute(
        `SELECT u.*, o.number AS order_number, o.customer AS order_customer
         FROM order_filament_usage u
         LEFT JOIN orders o ON o.id = u.order_id
         WHERE u.filament_id = ?
         ORDER BY u.id DESC`,
        [id],
    );
    res.json(rows.map(formatUsage));
});

export default router;
