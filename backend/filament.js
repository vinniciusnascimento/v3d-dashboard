import express from 'express'
import db from './db.js'

const router = express.Router();

router.get('/filamentos', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM filamentos')
        res.json(rows)
    } catch (error) {
        console.log(error)
    }
});

router.get('/filamentos/:id', async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'ID inválido.' });
        }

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
        const {
            marca,
            material,
            cor,
            diametro_mm = 1.75,
            peso_g = 1000,
            preco = null,
            data_compra = null,
            observacoes = null,
        } = req.body ?? {};

        if (!marca || !material || !cor) {
            return res.status(400).json({ error: 'marca, material e cor são obrigatórios.' });
        }

        const [result] = await db.execute(
            `INSERT INTO filamentos
               (marca, material, cor, diametro_mm, peso_g, preco, data_compra, observacoes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [marca, material, cor, diametro_mm, peso_g, preco, data_compra, observacoes]
        );

        res.status(201).json({ id: result.insertId });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Erro ao cadastrar filamento.' });
    }
});

router.put('/filamentos/:id', async (req, res) => {
    try {
        const id = Number(req.params.id)
        const {
            marca, material, cor,
            diametro_mm = 1.75, peso_g = 1000,
            preco = null, data_compra = null, observacoes = null,
        } = req.body ?? {};

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'ID inválido.' });
        }
        if (!marca || !material || !cor) {
            return res.status(400).json({ error: 'marca, material e cor são obrigatórios.' });
        }

        const [result] = await db.execute(
            `UPDATE filamentos
             SET marca = ?, material = ?, cor = ?, diametro_mm = ?, peso_g = ?,
                 preco = ?, data_compra = ?, observacoes = ?
             WHERE id = ?`,
            [marca, material, cor, diametro_mm, peso_g, preco, data_compra, observacoes, id]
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
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'ID inválido.' });
        }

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

// no fim do filament.js
export default router;