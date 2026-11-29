import express from 'express';
import db from './db.js';
import { hasSession } from './auth.js';
import { garantirPesoInicial } from './filament.js';

// Página pública do filamento (filament.html?id=123): só leitura, sem login.
// Devolve os dados do carretel e os outros carretéis do mesmo material.
// O histórico de pedidos (nomes de clientes) e a edição continuam só para
// quem está logado; can_edit avisa a página se deve mostrar essas partes.

const router = express.Router();

const COLUMNS = 'id, marca, material, cor, diametro_mm, peso_g, peso_inicial_g, preco, data_compra, observacoes';
const RELATED_LIMIT = 12;

router.get('/publico/filamentos/:id', async (req, res) => {
    const canEdit = await hasSession(req);
    if (!/^[1-9][0-9]{0,9}$/.test(req.params.id)) {
        return res.status(400).json({ error: 'ID inválido.', can_edit: canEdit });
    }

    await garantirPesoInicial();
    const [[filament]] = await db.execute(`SELECT ${COLUMNS} FROM filamentos WHERE id = ?`, [req.params.id]);
    if (!filament) {
        return res.status(404).json({ error: 'Filamento não encontrado.', can_edit: canEdit });
    }

    const [related] = await db.execute(
        `SELECT id, marca, material, cor, peso_g FROM filamentos
         WHERE id <> ? AND LOWER(TRIM(material)) = LOWER(TRIM(?))
         ORDER BY id DESC`,
        [filament.id, filament.material],
    );

    res.json({
        filament,
        related: related.slice(0, RELATED_LIMIT),
        related_total: related.length,
        can_edit: canEdit,
    });
});

export default router;
