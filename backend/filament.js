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

// no fim do filament.js
export default router;