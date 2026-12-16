import express from 'express';
import db from './db.js';
import { garantirTabelaFinanceiro } from './finance.js';

const router = express.Router();

/* ============================================================
   Itens mais vendidos do mês (Visão geral)

   Conta as receitas de pedidos do Financeiro, porque o pedido pago e
   entregue é excluído. Os itens vêm de finance_entry_items; as vendas
   anteriores a essa tabela são lidas da descrição do lançamento.
   ============================================================ */

const normalizar = (nome) => String(nome ?? '').trim().toLowerCase();

// "Pedido #002 — Fulano (2× Presépio Natalino)" -> { quantity: 2, product_name: 'Presépio Natalino' }
export function itemDaDescricao(descricao) {
    const partes = /^Pedido #\d+ — .*\((\d+)× (.+)\)$/.exec(descricao);
    return partes && { quantity: Number(partes[1]), product_name: partes[2] };
}

// Nome -> produto. Inclui nomes antigos que pedidos já ligaram a um produto,
// para as vendas feitas antes de renomear contarem no mesmo item.
async function carregarProdutos() {
    const [produtos] = await db.query(
        `SELECT p.id, p.name, p.image, (pi.product_id IS NOT NULL) AS has_image
           FROM products p
      LEFT JOIN product_images pi ON pi.product_id = p.id`
    );
    const [apelidos] = await db.query(
        `SELECT product_name, product_id FROM order_items WHERE product_id IS NOT NULL
          UNION
         SELECT product_name, product_id FROM finance_entry_items WHERE product_id IS NOT NULL`
    );
    const porId = new Map(produtos.map((p) => [p.id, p]));
    const porNome = new Map();
    for (const { product_name, product_id } of apelidos) {
        if (porId.has(product_id)) porNome.set(normalizar(product_name), porId.get(product_id));
    }
    for (const produto of produtos) porNome.set(normalizar(produto.name), produto); // o nome atual vence
    return { porId, porNome };
}

// GET /mais-vendidos?month=AAAA-MM
router.get('/', async (req, res) => {
    try {
        const { month } = req.query;
        if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
            return res.status(400).json({ erro: 'Mês inválido' });
        }
        await garantirTabelaFinanceiro();

        const inicio = `${month}-01`;
        const [linhas] = await db.query(
            `SELECT e.description, COALESCE(o.price, e.amount) AS total,
                    i.entry_id, i.product_id, i.product_name, i.quantity, i.unit_price
               FROM finance_entries e
          LEFT JOIN finance_entry_items i ON i.entry_id = e.id
          LEFT JOIN orders o ON o.id = e.order_id
              WHERE e.type = 'receita'
                AND COALESCE(i.sold_on, e.entry_date) >= ?
                AND COALESCE(i.sold_on, e.entry_date) < DATE_ADD(?, INTERVAL 1 MONTH)`,
            [inicio, inicio]
        );
        const { porId, porNome } = await carregarProdutos();

        const itens = new Map();
        for (const linha of linhas) {
            const item = linha.entry_id ? linha : itemDaDescricao(linha.description);
            if (!item) continue; // receita avulsa: não diz qual produto foi vendido

            const produto = porId.get(item.product_id) || porNome.get(normalizar(item.product_name));
            const chave = produto ? `id:${produto.id}` : `nome:${normalizar(item.product_name)}`;
            if (!itens.has(chave)) {
                itens.set(chave, {
                    id: produto?.id ?? null,
                    name: produto?.name ?? item.product_name,
                    image: produto?.image ?? null,
                    has_image: Boolean(produto?.has_image),
                    quantity: 0,
                    cents: 0
                });
            }
            const soma = itens.get(chave);
            soma.quantity += item.quantity;
            soma.cents += linha.entry_id
                ? Math.round(Number(item.unit_price ?? 0) * 100) * item.quantity
                : Math.round(Number(linha.total) * 100);
        }

        const ranking = [...itens.values()]
            .sort((a, b) => b.quantity - a.quantity || b.cents - a.cents || a.name.localeCompare(b.name, 'pt-BR'))
            .map(({ cents, ...item }) => ({ ...item, total: cents / 100 }));
        res.json({ month, items: ranking });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao buscar os itens mais vendidos' });
    }
});

export default router;
