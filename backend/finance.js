import express from 'express';
import db from './db.js';
import { garantirTabelaItens } from './orders-core.js';
import { garantirTabelaVariacoes } from './product-variations.js';

const router = express.Router();

/* ============================================================
   Financeiro: lançamentos de receitas e despesas

   - Receitas de pedidos entram sozinhas quando o dinheiro entra:
     pagamento marcado no card do pedido (Pix, débito, dinheiro) ou
     parcelas pagas no crédito (veja sincronizarReceitas, usada em routes.js).
   - Despesas (e receitas avulsas) são lançadas à mão pela aba Financeiro.
   - Lançamentos ligados a um pedido (order_id preenchido) só mudam
     pelo pedido; os manuais podem ser editados e excluídos aqui.
   ============================================================ */

const TIPOS = ['receita', 'despesa'];
const DATA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// Forma de pagamento é opcional: vazio = null, valor fora da lista = undefined (inválido)
export const PAGAMENTOS = ['pix', 'credito', 'debito', 'dinheiro', 'parcelado'];

// Formas pagas em parcelas: o pedido é quitado pelas parcelas registradas
// em Financeiro > Parcelas dos pedidos (não por "Marcar como pago").
export const PAGAMENTOS_PARCELADOS = ['credito', 'parcelado'];
export const pagaEmParcelas = (metodo) => PAGAMENTOS_PARCELADOS.includes(metodo);

export function normalizarPagamento(valor) {
    if (valor === undefined || valor === null || valor === '') return null;
    return PAGAMENTOS.includes(valor) ? valor : undefined;
}

// Parcelamento só existe no crédito e no parcelado (2 a 12x). À vista / vazio = null,
// fora do intervalo = undefined (inválido).
export function normalizarParcelas(pagamento, valor) {
    if (!pagaEmParcelas(pagamento)) return null;
    if (valor === undefined || valor === null || valor === '') return null;

    const parcelas = Number(valor);
    if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 12) return undefined;

    return parcelas > 1 ? parcelas : null;
}

/* ---------- Tabela ---------- */

// Lucro por unidade de cada produto (vem da Calculadora ou do cadastro).
// Fica aqui porque o Financeiro usa esse valor para calcular o lucro das vendas.
let lucroProdutosPronto = null;
export function garantirLucroProdutos() {
    if (!lucroProdutosPronto) {
        lucroProdutosPronto = garantirColuna('products', 'profit', 'DECIMAL(10, 2) NULL')
            .catch((erro) => {
                lucroProdutosPronto = null; // tenta de novo na próxima chamada
                throw erro;
            });
    }
    return lucroProdutosPronto;
}

// O projeto não tem script de migração, então a tabela se cria sozinha
// na primeira vez que o Financeiro é usado (precisa de permissão CREATE).
let tabelaPronta = null;

// Adiciona a coluna se ainda não existir (bancos que já tinham as tabelas)
async function garantirColuna(tabela, coluna, definicao) {
    try {
        await db.query(`ALTER TABLE ${tabela} ADD COLUMN ${coluna} ${definicao}`);
    } catch (erro) {
        if (erro.code !== 'ER_DUP_FIELDNAME') throw erro;
    }
}

export function garantirTabelaFinanceiro() {
    if (!tabelaPronta) {
        tabelaPronta = (async () => {
            await db.query(`
                CREATE TABLE IF NOT EXISTS finance_entries (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    type ENUM('receita', 'despesa') NOT NULL,
                    description VARCHAR(255) NOT NULL,
                    category VARCHAR(60) NOT NULL DEFAULT 'Outros',
                    amount DECIMAL(10, 2) NOT NULL,
                    entry_date DATE NOT NULL,
                    order_id INT NULL,
                    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY uq_finance_order (order_id),
                    KEY idx_finance_date (entry_date)
                ) DEFAULT CHARSET = utf8mb4
            `);

            await db.query(`CREATE TABLE IF NOT EXISTS order_installment_payments (
                order_id INT NOT NULL,
                installment_number INT UNSIGNED NOT NULL,
                paid_at DATE NOT NULL,
                PRIMARY KEY (order_id, installment_number),
                KEY idx_installment_paid_at (paid_at)
            ) DEFAULT CHARSET=utf8mb4`);

            // Itens de cada venda. Ficam guardados aqui porque o pedido pago e entregue
            // é excluído. sold_on: 1º pagamento das vendas parceladas (a data do
            // lançamento muda a cada parcela); NULL = vale a data do lançamento.
            await db.query(`CREATE TABLE IF NOT EXISTS finance_entry_items (
                id INT AUTO_INCREMENT PRIMARY KEY,
                entry_id INT NOT NULL,
                sold_on DATE NULL,
                product_id INT NULL,
                product_name VARCHAR(120) NOT NULL,
                quantity INT NOT NULL,
                unit_price DECIMAL(12, 2) NULL,
                KEY idx_entry_items_entry (entry_id)
            ) DEFAULT CHARSET=utf8mb4`);
            await garantirTabelaItens();
            await garantirTabelaVariacoes();

            // NULL preserva o valor calculado dos pagamentos gravados antes desta coluna.
            await garantirColuna('order_installment_payments', 'amount', 'DECIMAL(10, 2) NULL');
            const [[numeroParcela]] = await db.query("SHOW COLUMNS FROM order_installment_payments LIKE 'installment_number'");
            if (numeroParcela.Type.startsWith('tinyint')) {
                await db.query('ALTER TABLE order_installment_payments MODIFY installment_number INT UNSIGNED NOT NULL');
            }

            // Forma de pagamento (opcional) nos lançamentos e nos pedidos
            await garantirColuna('finance_entries', 'payment_method', 'VARCHAR(20) NULL');
            await garantirColuna('orders', 'payment_method', 'VARCHAR(20) NULL');

            // Número de parcelas (cartão de crédito)
            await garantirColuna('finance_entries', 'installments', 'TINYINT UNSIGNED NULL');
            await garantirColuna('orders', 'installments', 'TINYINT UNSIGNED NULL');
            await garantirColuna('orders', 'installment_sequence', 'INT UNSIGNED NOT NULL DEFAULT 0');

            // Lucro de cada receita de pedido (NULL = conta o valor inteiro, como antes)
            await garantirColuna('finance_entries', 'profit', 'DECIMAL(10, 2) NULL');
            await garantirLucroProdutos();

            await garantirEntregaPagamento();
        })().catch((erro) => {
            tabelaPronta = null; // tenta de novo na próxima chamada
            throw erro;
        });
    }

    return tabelaPronta;
}

/* ---------- Pagamento e entrega dos pedidos ----------
   Etapa "pronto": peça pronta, falta entregar e/ou receber.
   Quando o pedido fica pago e entregue, ele é excluído automaticamente.
   A receita (e o lucro) continua no Financeiro, sem vínculo com o pedido.
   - paid_at: dia em que o pagamento foi recebido (Pix, débito, dinheiro).
     No crédito vale a soma das parcelas pagas.
   - delivered_at: dia em que o pedido foi entregue.
   - completed_at / archived_at e o status "concluido": sobras da antiga
     etapa Concluído, não são mais usados. */

export const ETAPAS_PEDIDO = ['aguardando', 'imprimindo', 'finalizacao', 'pronto'];

async function garantirEntregaPagamento() {
    const [[etapa]] = await db.query("SHOW COLUMNS FROM orders LIKE 'status'");
    if (etapa && !etapa.Type.includes("'pronto'")) {
        await db.query(`ALTER TABLE orders MODIFY status
            ENUM('aguardando', 'imprimindo', 'finalizacao', 'pronto', 'concluido') NOT NULL DEFAULT 'aguardando'`);
    }

    let primeiraVez = true;
    try {
        await db.query('ALTER TABLE orders ADD COLUMN paid_at DATE NULL');
    } catch (erro) {
        if (erro.code !== 'ER_DUP_FIELDNAME') throw erro;
        primeiraVez = false;
    }
    await garantirColuna('orders', 'delivered_at', 'DATE NULL');
    await garantirColuna('orders', 'archived_at', 'DATETIME NULL');
    try {
        await db.query('ALTER TABLE orders ADD COLUMN completed_at DATETIME NULL');
        // Pedidos que já estavam concluídos: contam desde a última alteração
        await db.query("UPDATE orders SET completed_at = updated_at WHERE status = 'concluido'");
    } catch (erro) {
        if (erro.code !== 'ER_DUP_FIELDNAME') throw erro;
    }
    if (!primeiraVez) return;

    // Uma vez só: pedidos já concluídos contam como entregues, e os que não são
    // no crédito como pagos (na data da receita que já existia, para nada mudar).
    await db.query(`UPDATE orders SET delivered_at = DATE(updated_at)
                     WHERE status = 'concluido' AND delivered_at IS NULL`);
    await db.query(`UPDATE orders o
                 LEFT JOIN finance_entries f ON f.order_id = o.id
                       SET o.paid_at = COALESCE(f.entry_date, DATE(o.updated_at))
                     WHERE o.status = 'concluido' AND o.paid_at IS NULL
                       AND (o.payment_method IS NULL OR o.payment_method NOT IN (?))`, [PAGAMENTOS_PARCELADOS]);

    // Parcelas pagas de pedidos ainda em produção passam a contar como receita
    await garantirTabelaItens();
    const [pedidos] = await db.query('SELECT id FROM orders WHERE payment_method IN (?)', [PAGAMENTOS_PARCELADOS]);
    await sincronizarReceitas(db, pedidos.map((p) => p.id));
}

// Exclui um pedido. A receita dele continua no Financeiro.
export async function excluirPedido(conn, id) {
    await guardarItensVendidos(conn, id);
    await desvincularReceita(conn, id);
    await conn.query('DELETE FROM order_installment_payments WHERE order_id = ?', [id]);
    await conn.query('DELETE FROM order_items WHERE order_id = ?', [id]);
    await conn.query('DELETE FROM orders WHERE id = ?', [id]);
}

// Exclui o pedido se ele estiver pago e entregue. Devolve true se excluiu.
export async function excluirSeFinalizado(conn, id) {
    const [[pedido]] = await conn.query('SELECT * FROM orders WHERE id = ?', [id]);
    if (!pedido) return false;
    await anexarSituacao(conn, [pedido]);
    if (!pedido.is_paid || !pedido.is_delivered) return false;
    await excluirPedido(conn, pedido.id);
    return true;
}

// Roda sempre que os pedidos são listados (não há tarefa agendada na Vercel):
// - exclui os pedidos pagos e entregues que ainda estejam no banco;
// - pedidos da antiga etapa Concluído que não estão completos voltam para "pronto".
export async function limparPedidosFinalizados() {
    const [candidatos] = await db.query(
        `SELECT * FROM orders
          WHERE delivered_at IS NOT NULL OR status = 'concluido' OR archived_at IS NOT NULL`
    );
    if (!candidatos.length) return;
    await anexarSituacao(db, candidatos);
    const excluir = candidatos.filter((p) => p.is_paid && p.is_delivered);
    const reabrir = candidatos.filter((p) => !(p.is_paid && p.is_delivered) && (p.status === 'concluido' || p.archived_at));
    if (!excluir.length && !reabrir.length) return;

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        for (const pedido of excluir) await excluirPedido(conn, pedido.id);
        if (reabrir.length) {
            await conn.query(
                "UPDATE orders SET status = 'pronto', completed_at = NULL, archived_at = NULL WHERE id IN (?)",
                [reabrir.map((p) => p.id)]
            );
        }
        await conn.commit();
    } catch (erro) {
        await conn.rollback().catch(() => {});
        throw erro;
    } finally {
        conn.release();
    }
}

// Quanto já entrou de cada pedido e se ele está pago / entregue.
// Acrescenta received, is_paid e is_delivered em cada pedido da lista.
export async function anexarSituacao(conn, pedidos) {
    const credito = pedidos.filter((p) => pagaEmParcelas(p.payment_method));
    const pagamentos = new Map();
    if (credito.length) {
        const [linhas] = await conn.query(
            `SELECT order_id, installment_number, amount
               FROM order_installment_payments WHERE order_id IN (?)`,
            [credito.map((p) => p.id)]
        );
        for (const linha of linhas) {
            if (!pagamentos.has(linha.order_id)) pagamentos.set(linha.order_id, []);
            pagamentos.get(linha.order_id).push(linha);
        }
    }

    for (const pedido of pedidos) {
        const total = centavos(pedido.price || 0);
        let recebido;
        if (pagaEmParcelas(pedido.payment_method)) {
            recebido = (pagamentos.get(pedido.id) || []).reduce((soma, linha) => soma + (linha.amount === null
                ? Math.round(valorParcelaPrevista(pedido, linha.installment_number) * 100)
                : centavos(linha.amount)), 0);
            pedido.is_paid = total > 0 && recebido >= total;
        } else {
            pedido.is_paid = Boolean(pedido.paid_at);
            recebido = pedido.is_paid ? total : 0;
        }
        pedido.received = recebido / 100;
        pedido.is_delivered = Boolean(pedido.delivered_at);
    }
    return pedidos;
}

/* ---------- Utilitários ---------- */

// "Hoje" no fuso de Maceió. O servidor (Vercel) roda em UTC, e à noite
// a data de lá já seria a de amanhã.
export function hojeBrasil() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

export function dataValida(texto) {
    if (typeof texto !== 'string' || !DATA_REGEX.test(texto)) return false;

    const data = new Date(`${texto}T00:00:00Z`);
    return !isNaN(data) && data.toISOString().slice(0, 10) === texto;
}

const arredondar = (valor) => Math.round(valor * 100) / 100;

function descricaoDoPedido(pedido) {
    const numero = `#${String(pedido.number).padStart(3, '0')}`;
    const quantidade = Number(pedido.quantity) || 1;

    return `Pedido ${numero} — ${pedido.customer} (${quantidade}× ${pedido.product})`.slice(0, 255);
}

/* ---------- Ligação com os pedidos ---------- */

// Lucro de um pedido inteiro, em centavos.
//  - Item de produto com lucro salvo: o custo do produto (preço − lucro) fica fixo,
//    então desconto no pedido reduz o lucro e acréscimo aumenta.
//  - Item avulso ou produto sem lucro salvo: o valor inteiro conta como lucro.
//  - Diferença entre o total do pedido e a soma dos itens (desconto geral) entra no lucro.
async function lucroDoPedido(conn, pedido) {
    const total = centavos(pedido.price);
    const [itens] = await conn.query(
        `SELECT i.quantity, i.unit_price,
                IF(v.id IS NULL, p.price, v.price) AS product_price,
                IF(v.id IS NULL, p.profit, v.profit) AS profit
           FROM order_items i
      LEFT JOIN products p ON p.id = i.product_id
      LEFT JOIN product_variations v ON v.id = i.variation_id
          WHERE i.order_id = ?`,
        [pedido.id]
    );
    if (!itens.length) return total;

    let receitaItens = 0;
    let lucroItens = 0;
    for (const item of itens) {
        const quantidade = Number(item.quantity) || 0;
        const unitario = item.unit_price === null ? 0 : centavos(item.unit_price);
        receitaItens += unitario * quantidade;
        const temLucro = item.profit !== null && item.product_price !== null;
        const custo = temLucro ? centavos(item.product_price) - centavos(item.profit) : 0;
        lucroItens += (unitario - custo) * quantidade;
    }
    return lucroItens + (total - receitaItens);
}

export const centavos = (valor) => Math.round(Number(valor) * 100);

export function valorParcelaPrevista(pedido, numero) {
    const total = centavos(pedido.price);
    const quantidade = Number(pedido.installments) || 1;
    const base = Math.floor(total / quantidade);
    return (base + (numero <= total % quantidade ? 1 : 0)) / 100;
}

export async function listarParcelasPagas(conn, pedido) {
    const [pagamentos] = await conn.query(
        `SELECT installment_number, amount, DATE_FORMAT(paid_at, '%Y-%m-%d') AS paid_at
           FROM order_installment_payments WHERE order_id = ? ORDER BY installment_number`,
        [pedido.id]
    );

    return pagamentos.map(({ installment_number, amount, paid_at }) => ({
        number: installment_number,
        amount: amount === null ? valorParcelaPrevista(pedido, installment_number) : Number(amount),
        paid_at
    }));
}

// Deixa o Financeiro em dia com o que já foi recebido de cada pedido:
//  - pedido pago (ou com parcelas pagas) -> garante UMA receita dele (nunca duplica)
//  - pedido ainda sem pagamento          -> remove a receita automática, se existir
// A etapa do quadro não importa: a receita acompanha o dinheiro.
// Com `atualizar`, uma receita que já existe tem valor e descrição refeitos
// (usado ao editar o pedido). Sem ele, o lançamento é preservado como está.
// Deve rodar dentro da transação do chamador (conn).
export async function sincronizarReceitas(conn, ids, { atualizar = false } = {}) {
    if (!ids.length) return;

    const [pedidos] = await conn.query(
        `SELECT id, number, customer, product, quantity, price, status, payment_method, installments,
                DATE_FORMAT(paid_at, '%Y-%m-%d') AS paid_at
           FROM orders WHERE id IN (?)`,
        [ids]
    );

    const hoje = hojeBrasil();

    for (const pedido of pedidos) {
        const valor = Number(pedido.price);
        const parcelado = pagaEmParcelas(pedido.payment_method);
        let valorRecebido = pedido.paid_at ? valor : 0;
        let dataRecebimento = pedido.paid_at || hoje;
        if (parcelado) {
            const pagas = await listarParcelasPagas(conn, pedido);
            valorRecebido = pagas.reduce((total, parcela) => total + centavos(parcela.amount), 0) / 100;
            dataRecebimento = pagas.length ? pagas.map(p => p.paid_at).sort().at(-1) : hoje;
        }
        // No crédito, a receita corresponde às parcelas efetivamente pagas.
        const registrar = valorRecebido > 0;
        if (!registrar) {
            await conn.query(
                `DELETE FROM finance_entry_items
                  WHERE entry_id IN (SELECT id FROM finance_entries WHERE order_id = ?)`,
                [pedido.id]
            );
            await conn.query('DELETE FROM finance_entries WHERE order_id = ?', [pedido.id]);
            continue;
        }
        // No crédito, o lucro acompanha a parte já recebida
        const lucroTotal = await lucroDoPedido(conn, pedido);
        const fatia = valor > 0 ? Math.min(1, valorRecebido / valor) : 1;
        const lucro = Math.round(lucroTotal * fatia) / 100;

        const reescrever = (atualizar || parcelado)
            ? 'amount = VALUES(amount), profit = VALUES(profit), description = VALUES(description), entry_date = VALUES(entry_date), payment_method = VALUES(payment_method), installments = VALUES(installments)'
            : 'id = id';
        await conn.query(
            `INSERT INTO finance_entries (type, description, category, amount, profit, entry_date, order_id, payment_method, installments)
             VALUES ('receita', ?, 'Pedidos', ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE ${reescrever}`,
            [descricaoDoPedido(pedido), arredondar(valorRecebido), lucro, dataRecebimento, pedido.id, pedido.payment_method || null, pedido.installments || null]
        );
        await guardarItensVendidos(conn, pedido.id);
    }
}

// Copia os itens do pedido para a receita dele (usado em "Mais vendidos do mês").
async function guardarItensVendidos(conn, orderId) {
    const [[receita]] = await conn.query('SELECT id FROM finance_entries WHERE order_id = ?', [orderId]);
    if (!receita) return;
    await conn.query('DELETE FROM finance_entry_items WHERE entry_id = ?', [receita.id]);
    await conn.query(
        `INSERT INTO finance_entry_items (entry_id, sold_on, product_id, product_name, quantity, unit_price)
         SELECT ?, (SELECT MIN(paid_at) FROM order_installment_payments WHERE order_id = ?),
                product_id, product_name, quantity, unit_price
           FROM order_items WHERE order_id = ? ORDER BY id`,
        [receita.id, orderId, orderId]
    );
}

// Pedido excluído do quadro: o dinheiro já entrou, então a receita fica
// no histórico. Ela só deixa de ser "de pedido" (vira lançamento manual).
export async function desvincularReceita(conn, orderId) {
    await conn.query('UPDATE finance_entries SET order_id = NULL WHERE order_id = ?', [orderId]);
}

/* ---------- Validação ---------- */

function lerLancamento(body = {}) {
    const type = body.type;
    if (!TIPOS.includes(type)) return { erro: 'Tipo inválido' };

    const description = String(body.description ?? '').trim();
    if (!description) return { erro: 'Informe uma descrição' };
    if (description.length > 255) return { erro: 'A descrição deve ter no máximo 255 caracteres' };

    const amount = arredondar(Number(body.amount));
    if (!Number.isFinite(amount) || amount <= 0) return { erro: 'Informe um valor maior que zero' };
    if (amount > 99999999.99) return { erro: 'Valor muito alto' };

    const category = String(body.category ?? '').trim().slice(0, 60) || 'Outros';

    const entry_date = body.entry_date;
    if (!dataValida(entry_date)) return { erro: 'Data inválida' };

    const pagamento = normalizarPagamento(body.payment_method);
    if (pagamento === undefined) return { erro: 'Forma de pagamento inválida' };

    // Forma de pagamento só faz sentido para receitas
    const payment_method = type === 'receita' ? pagamento : null;

    const parcelas = normalizarParcelas(payment_method, body.installments);
    if (parcelas === undefined) return { erro: 'Número de parcelas inválido (use de 1 a 12)' };

    return { valores: { type, description, category, amount, entry_date, payment_method, installments: parcelas } };
}

/* ---------- Rotas (montadas em /api/finance) ---------- */

// Lista os lançamentos do período (?from=AAAA-MM-DD&to=AAAA-MM-DD) e os totais
router.get('/', async (req, res) => {
    try {
        await garantirTabelaFinanceiro();

        const { from, to } = req.query;
        const filtros = [];
        const params = [];

        if (from) {
            if (!dataValida(from)) return res.status(400).json({ erro: 'Data inicial inválida' });
            filtros.push('entry_date >= ?');
            params.push(from);
        }

        if (to) {
            if (!dataValida(to)) return res.status(400).json({ erro: 'Data final inválida' });
            filtros.push('entry_date <= ?');
            params.push(to);
        }

        const where = filtros.length ? `WHERE ${filtros.join(' AND ')}` : '';

        const [rows] = await db.query(
            `SELECT id, type, description, category, amount, profit, payment_method, installments,
                    DATE_FORMAT(entry_date, '%Y-%m-%d') AS entry_date, order_id
               FROM finance_entries
               ${where}
           ORDER BY entry_date DESC, id DESC`,
            params
        );

        const [totais] = await db.query(
            `SELECT type, COALESCE(SUM(amount), 0) AS total,
                    COALESCE(SUM(COALESCE(profit, amount)), 0) AS lucro
               FROM finance_entries
               ${where}
           GROUP BY type`,
            params
        );

        const somar = (tipo, campo = 'total') => Number(totais.find((t) => t.type === tipo)?.[campo] ?? 0);
        const receitas = arredondar(somar('receita'));
        const despesas = arredondar(somar('despesa'));
        // Lucro = lucro de cada venda (receita sem lucro salvo conta inteira) menos as despesas.
        const lucro = arredondar(somar('receita', 'lucro') - despesas);

        res.json({
            entries: rows.map((row) => ({
                ...row,
                amount: Number(row.amount),
                profit: row.type === 'receita' ? Number(row.profit ?? row.amount) : null
            })),
            summary: { receitas, despesas, lucro }
        });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao buscar lançamentos' });
    }
});

router.post('/', async (req, res) => {
    try {
        const { erro, valores } = lerLancamento(req.body);
        if (erro) return res.status(400).json({ erro });

        await garantirTabelaFinanceiro();

        const [result] = await db.query(
            `INSERT INTO finance_entries (type, description, category, amount, entry_date, payment_method, installments)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [valores.type, valores.description, valores.category, valores.amount, valores.entry_date, valores.payment_method, valores.installments]
        );

        res.status(201).json({ id: result.insertId });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao salvar lançamento' });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const { erro, valores } = lerLancamento(req.body);
        if (erro) return res.status(400).json({ erro });

        await garantirTabelaFinanceiro();

        const [[atual]] = await db.query(
            'SELECT order_id FROM finance_entries WHERE id = ?',
            [req.params.id]
        );

        if (!atual) return res.status(404).json({ erro: 'Lançamento não encontrado' });

        if (atual.order_id !== null) {
            return res.status(400).json({
                erro: 'Este lançamento vem de um pedido. Altere o valor no pedido.'
            });
        }

        await db.query(
            `UPDATE finance_entries
                SET type = ?, description = ?, category = ?, amount = ?, entry_date = ?, payment_method = ?, installments = ?
              WHERE id = ?`,
            [valores.type, valores.description, valores.category, valores.amount, valores.entry_date, valores.payment_method, valores.installments, req.params.id]
        );

        res.json({ message: 'Lançamento atualizado' });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao atualizar lançamento' });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        await garantirTabelaFinanceiro();

        const [[atual]] = await db.query(
            'SELECT order_id FROM finance_entries WHERE id = ?',
            [req.params.id]
        );

        if (!atual) return res.status(404).json({ erro: 'Lançamento não encontrado' });

        if (atual.order_id !== null) {
            return res.status(400).json({
                erro: 'Este lançamento vem de um pedido. Mova o pedido para outra etapa para removê-lo.'
            });
        }

        await db.query('DELETE FROM finance_entries WHERE id = ?', [req.params.id]);
        await db.query('DELETE FROM finance_entry_items WHERE entry_id = ?', [req.params.id]);

        res.json({ message: 'Lançamento excluído' });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao excluir lançamento' });
    }
});

export default router;
