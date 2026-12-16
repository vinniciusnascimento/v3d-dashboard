import express from 'express';
import db from './db.js';
import { garantirTabelaItens } from './orders-core.js';
import { garantirTabelaVariacoes } from './product-variations.js';
import { garantirColunaGramas, partesDoProduto } from './product-filaments.js';

// IA organizadora da Ordem de impressão.
// Junta os pedidos da fila (etapa Aguardando) com prazo, peças, tempo de impressão
// e filamento de cada produto, pede para a Groq a melhor ordem e grava essa ordem
// na coluna Aguardando do quadro. Precisa de GROQ_API_KEY no .env (GROQ_MODEL é opcional).

const router = express.Router();
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODELO_PADRAO = 'openai/gpt-oss-120b';
const MAX_PEDIDOS = 80;

const hojeISO = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

function diasAte(prazo, hoje) {
    if (!prazo) return null;
    return Math.round((Date.parse(`${prazo}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000);
}

async function carregarPedidos() {
    await Promise.all([garantirTabelaItens(), garantirColunaGramas(), garantirTabelaVariacoes()]);
    const [pedidos] = await db.query(
        `SELECT id, number, customer, status, position, notes,
                DATE_FORMAT(deadline, '%Y-%m-%d') AS deadline
           FROM orders
          WHERE status IN ('aguardando', 'imprimindo') AND delivered_at IS NULL
       ORDER BY position, id`
    );
    if (!pedidos.length) return pedidos;

    const [itens] = await db.query(
        `SELECT i.order_id, i.product_name, i.quantity, p.material, p.colors,
                IF(v.id IS NULL, p.print_minutes, v.print_minutes) AS print_minutes,
                IF(v.id IS NULL, p.filament_grams, NULL) AS filament_grams,
                IF(v.id IS NULL, p.filament_parts, v.filament_parts) AS filament_parts
           FROM order_items i
      LEFT JOIN products p ON p.id = i.product_id
      LEFT JOIN product_variations v ON v.id = i.variation_id
          WHERE i.order_id IN (?)
       ORDER BY i.id`,
        [pedidos.map((p) => p.id)]
    );
    for (const pedido of pedidos) {
        pedido.itens = itens.filter((i) => i.order_id === pedido.id).map((i) => {
            const gramas = partesDoProduto(i).reduce((s, g) => s + g, 0);
            return {
                produto: i.product_name,
                quantidade: i.quantity,
                minutos_por_unidade: i.print_minutes ?? null,
                gramas_por_unidade: gramas || null,
                material: i.material || null,
                cores_disponiveis_do_produto: i.colors || null,
            };
        });
    }
    return pedidos;
}

// Resumo enxuto de cada pedido para mandar à IA
function resumoPedido(pedido, hoje) {
    const tempos = pedido.itens.map((i) => i.minutos_por_unidade == null ? null : i.minutos_por_unidade * i.quantidade);
    return {
        id: pedido.id,
        numero: pedido.number,
        cliente: pedido.customer,
        prazo_entrega: pedido.deadline,
        dias_ate_prazo: diasAte(pedido.deadline, hoje),
        tempo_total_min: tempos.every((t) => t != null) ? tempos.reduce((s, t) => s + t, 0) : null,
        itens: pedido.itens,
        observacoes: pedido.notes || null,
    };
}

const INSTRUCOES = `Você organiza a fila de impressão 3D de uma pequena empresa (V3D).
Receberá os pedidos que estão sendo impressos agora e os que esperam na fila.
Devolva a melhor ordem para TODOS os pedidos da fila, do primeiro ao último.

Critérios, em ordem de importância:
1. Prazo de entrega: pedidos atrasados (dias_ate_prazo negativo) e com prazo mais perto vêm antes.
   Considere o tempo de impressão: um pedido longo com prazo próximo precisa começar cedo.
2. Pedidos sem prazo vão depois dos que têm prazo, a não ser que sejam muito rápidos.
3. Agrupe pedidos com o mesmo material/cor em sequência quando isso não atrasar nenhum prazo (menos troca de filamento).
4. Entre pedidos parecidos, os rápidos antes dos longos, e depois a ordem atual (posicao_atual).
Quando o tempo de impressão não vier (null), estime pelas gramas (cerca de 10 a 15 g por hora) ou pelo tipo de peça.
Considere as observações do pedido (ex.: urgência pedida pelo cliente, cores escolhidas). "cores_disponiveis_do_produto" são as cores que o produto pode ter, não as do pedido.

Responda SOMENTE com JSON neste formato, em português do Brasil:
{"ordem":[{"id":<id do pedido>,"motivo":"<frase curta explicando a posição>"}],"resumo":"<1 ou 2 frases sobre a estratégia>"}
Use exatamente os ids recebidos na fila, cada um uma única vez.`;

async function perguntarGroq(dados) {
    const resposta = await fetch(GROQ_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            model: process.env.GROQ_MODEL || MODELO_PADRAO,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [
                { role: 'system', content: INSTRUCOES },
                { role: 'user', content: JSON.stringify(dados) },
            ],
        }),
        signal: AbortSignal.timeout(45_000),
    });
    if (!resposta.ok) {
        const detalhe = await resposta.text().catch(() => '');
        const erro = new Error(`Groq respondeu ${resposta.status}: ${detalhe.slice(0, 300)}`);
        erro.status = resposta.status;
        throw erro;
    }
    const corpo = await resposta.json();
    return JSON.parse(corpo.choices?.[0]?.message?.content || '{}');
}

router.post('/ordem-impressao/ia', async (req, res) => {
    if (!process.env.GROQ_API_KEY) {
        return res.status(503).json({ erro: 'A IA não está configurada: falta a chave GROQ_API_KEY no .env do servidor.' });
    }
    try {
        const hoje = hojeISO();
        const pedidos = await carregarPedidos();
        const fila = pedidos.filter((p) => p.status === 'aguardando');
        if (fila.length < 2) {
            return res.status(400).json({ erro: 'A fila precisa de pelo menos 2 pedidos para a IA organizar.' });
        }
        if (fila.length > MAX_PEDIDOS) {
            return res.status(400).json({ erro: `A IA organiza até ${MAX_PEDIDOS} pedidos por vez.` });
        }

        const resposta = await perguntarGroq({
            hoje,
            imprimindo_agora: pedidos.filter((p) => p.status === 'imprimindo').map((p) => resumoPedido(p, hoje)),
            fila: fila.map((p, posicao) => ({ posicao_atual: posicao + 1, ...resumoPedido(p, hoje) })),
        });

        // Valida a resposta: só ids da fila, sem repetir; os que faltarem vão para o fim na ordem atual
        const idsFila = new Set(fila.map((p) => p.id));
        const vistos = new Set();
        const ordem = [];
        for (const item of Array.isArray(resposta.ordem) ? resposta.ordem : []) {
            const id = Number(item?.id);
            if (!idsFila.has(id) || vistos.has(id)) continue;
            vistos.add(id);
            ordem.push({ id, motivo: String(item.motivo || '').slice(0, 300) });
        }
        if (!ordem.length) throw new Error('A IA não devolveu uma ordem válida.');
        for (const pedido of fila) {
            if (!vistos.has(pedido.id)) ordem.push({ id: pedido.id, motivo: 'Mantido no fim: a IA não incluiu este pedido.' });
        }

        let conn;
        try {
            conn = await db.getConnection();
            await conn.beginTransaction();
            for (let i = 0; i < ordem.length; i++) {
                await conn.query("UPDATE orders SET position = ? WHERE id = ? AND status = 'aguardando'", [i, ordem[i].id]);
            }
            await conn.commit();
        } catch (erro) {
            if (conn) await conn.rollback().catch(() => { });
            throw erro;
        } finally {
            if (conn) conn.release();
        }

        res.json({
            ordem,
            anterior: fila.map((p) => p.id),
            resumo: String(resposta.resumo || '').slice(0, 600),
            sem_tempo: fila.some((p) => p.itens.some((i) => i.minutos_por_unidade == null)),
        });
    } catch (erro) {
        console.error('Erro na IA organizadora:', erro);
        const limite = erro.status === 429;
        res.status(502).json({
            erro: limite
                ? 'A Groq está limitando os pedidos agora. Espere um minuto e tente de novo.'
                : 'A IA não conseguiu organizar a fila agora. Tente de novo em instantes.',
        });
    }
});

export default router;
