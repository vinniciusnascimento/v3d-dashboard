import express from 'express';
import multer from 'multer';
import db from './db.js';
import {
    garantirTabelaFinanceiro,
    normalizarPagamento,
    normalizarParcelas,
    dataValida
} from './finance.js';
import {
    garantirTabelaItens,
    inserirPedido,
    liberarNumeroPedido,
    resumoItens,
    validarItens
} from './orders-core.js';

/* ============================================================
   Orçamentos
   Fluxo: pendente (temos que montar) -> enviado (aguardando o cliente)
          -> aprovado (vira pedido) | recusado
   ============================================================ */

const router = express.Router();

// "aprovado" só é alcançado pela conversão em pedido (POST /:id/convert).
const STATUS_MANUAIS = ['pendente', 'enviado', 'recusado'];

// Imagens de referência que o cliente mandou (gravadas no MySQL, como as dos produtos).
const MAX_IMAGENS = 8;
const TIPOS_IMAGEM = ['image/png', 'image/jpeg', 'image/webp'];

/* ---------- Tabelas (criadas sozinhas, como no resto do projeto) ---------- */

let tabelasProntas = null;
export function garantirTabelasOrcamento() {
    if (!tabelasProntas) {
        tabelasProntas = (async () => {
            await db.query(`CREATE TABLE IF NOT EXISTS budgets (
                id INT AUTO_INCREMENT PRIMARY KEY,
                number INT NOT NULL,
                customer VARCHAR(120) NOT NULL,
                contact VARCHAR(120) NULL,
                request TEXT NULL,
                status ENUM('pendente', 'enviado', 'aprovado', 'recusado') NOT NULL DEFAULT 'pendente',
                due_date DATE NULL,
                price DECIMAL(12, 2) NULL,
                payment_method VARCHAR(20) NULL,
                installments INT NULL,
                notes VARCHAR(500) NULL,
                sent_at DATETIME NULL,
                order_id INT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY uq_budget_number (number),
                KEY idx_budget_status (status)
            ) DEFAULT CHARSET = utf8mb4`);

            await db.query(`CREATE TABLE IF NOT EXISTS budget_images (
                id INT AUTO_INCREMENT PRIMARY KEY,
                budget_id INT NOT NULL,
                mime VARCHAR(40) NOT NULL,
                data MEDIUMBLOB NOT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_budget_images_budget (budget_id)
            ) DEFAULT CHARSET = utf8mb4`);

            // Produtos do orçamento. Orçamentos antigos não têm itens: só o texto em budgets.request.
            // (budget_items é a tabela de uma versão antiga, com dados defasados: não reutilizar.)
            await db.query(`CREATE TABLE IF NOT EXISTS budget_products (
                id INT AUTO_INCREMENT PRIMARY KEY,
                budget_id INT NOT NULL,
                product_name VARCHAR(120) NOT NULL,
                quantity INT NOT NULL,
                unit_price DECIMAL(12, 2) NULL,
                INDEX idx_budget_products_budget (budget_id)
            ) DEFAULT CHARSET = utf8mb4`);
        })().catch((erro) => {
            tabelasProntas = null; // tenta de novo na próxima requisição
            throw erro;
        });
    }
    return tabelasProntas;
}

/* ---------- Validação ---------- */

const textoOpcional = (valor, max) => {
    const texto = String(valor ?? '').trim();
    if (!texto) return null;
    return texto.length > max ? undefined : texto;
};

// Devolve { dados } ou { erro }
function validarOrcamento(body = {}) {
    const customer = String(body.customer ?? '').trim();
    if (!customer || customer.length > 120) return { erro: 'Informe o nome do cliente (até 120 caracteres)' };

    const contact = textoOpcional(body.contact, 120);
    const notes = textoOpcional(body.notes, 500);
    if (contact === undefined || notes === undefined) {
        return { erro: 'Algum campo de texto passou do tamanho permitido' };
    }

    if (!Array.isArray(body.items) || !body.items.length) return { erro: 'Adicione pelo menos um produto' };
    const itens = body.items.every((item) => item && typeof item === 'object') ? validarItens(body) : null;
    if (!itens) return { erro: 'Confira o nome, o valor unitário e a quantidade dos produtos' };
    const items = itens.map(({ name, quantity, unit_price }) => ({
        name, quantity, unit_price: unit_price === null ? null : Math.round(unit_price * 100) / 100
    }));

    // O total é sempre a soma dos produtos; fica em aberto enquanto faltar algum valor.
    const { price } = resumoItens(items);
    if (price !== null && price > 9999999999) return { erro: 'O valor total do orçamento é alto demais' };

    const dueDate = body.due_date ? String(body.due_date).slice(0, 10) : null;
    if (dueDate && !dataValida(dueDate)) return { erro: 'Prazo para envio inválido' };

    const pagamento = normalizarPagamento(body.payment_method);
    const parcelas = normalizarParcelas(pagamento, body.installments);
    if (pagamento === undefined || parcelas === undefined) return { erro: 'Pagamento ou parcelas inválidos' };

    return {
        dados: {
            customer, contact, items, notes, dueDate, pagamento, parcelas, price
        }
    };
}

/* ---------- Persistência ---------- */

async function gravarItensOrcamento(conn, budgetId, items) {
    await conn.query('DELETE FROM budget_products WHERE budget_id = ?', [budgetId]);
    await conn.query('INSERT INTO budget_products (budget_id, product_name, quantity, unit_price) VALUES ?',
        [items.map((item) => [budgetId, item.name, item.quantity, item.unit_price])]);
}

async function buscarItens(conn, budgetIds) {
    const [rows] = await conn.query(
        `SELECT budget_id, product_name AS name, quantity, unit_price
           FROM budget_products WHERE budget_id IN (?) ORDER BY id`, [budgetIds]
    );
    const porOrcamento = new Map(budgetIds.map((id) => [id, []]));
    for (const { budget_id, name, quantity, unit_price } of rows) {
        porOrcamento.get(budget_id).push({ name, quantity, unit_price: unit_price == null ? null : Number(unit_price) });
    }
    return porOrcamento;
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024, files: 1 },   // 2 MB, igual aos produtos
    fileFilter: (req, file, cb) => {
        if (!TIPOS_IMAGEM.includes(file.mimetype)) return cb(new Error('TIPO_INVALIDO'));
        cb(null, true);
    }
});

// Uma imagem por requisição: a Vercel limita o corpo da requisição a ~4,5 MB.
const receberImagem = (req, res, next) => {
    upload.single('image')(req, res, (erro) => {
        if (!erro) return next();
        if (erro.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ erro: 'Cada imagem deve ter no máximo 2 MB' });
        if (erro.message === 'TIPO_INVALIDO') return res.status(400).json({ erro: 'Use imagens PNG, JPG ou WebP' });
        console.error(erro);
        res.status(400).json({ erro: 'Erro ao receber a imagem' });
    });
};

const SELECT_ORCAMENTOS = `
    SELECT b.id, b.number, b.customer, b.contact, b.request, b.status,
           DATE_FORMAT(b.due_date, '%Y-%m-%d') AS due_date,
           b.price, b.payment_method, b.installments, b.notes,
           b.sent_at, b.order_id, b.created_at, b.updated_at,
           o.number AS order_number
      FROM budgets b
 LEFT JOIN orders o ON o.id = b.order_id`;

async function listarOrcamentos(conn, where = '', params = []) {
    const [budgets] = await conn.query(`${SELECT_ORCAMENTOS} ${where} ORDER BY b.id DESC`, params);
    if (!budgets.length) return budgets;

    const ids = budgets.map((b) => b.id);
    const [rows] = await conn.query(
        `SELECT id, budget_id FROM budget_images WHERE budget_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ids
    );
    const porOrcamento = new Map();
    for (const img of rows) {
        if (!porOrcamento.has(img.budget_id)) porOrcamento.set(img.budget_id, []);
        porOrcamento.get(img.budget_id).push(img.id);
    }
    const itens = await buscarItens(conn, ids);
    for (const budget of budgets) {
        budget.images = porOrcamento.get(budget.id) || [];
        budget.items = itens.get(budget.id);
    }
    return budgets;
}

async function buscarOrcamento(conn, id) {
    const [budget] = await listarOrcamentos(conn, 'WHERE b.id = ?', [id]);
    return budget || null;
}

// A tabela de orçamentos faz JOIN com orders, então as duas precisam existir.
async function prepararTabelas() {
    await garantirTabelaFinanceiro();
    await garantirTabelaItens();
    await garantirTabelasOrcamento();
}

/* ---------- Rotas ---------- */

router.get('/', async (req, res) => {
    try {
        await prepararTabelas();
        res.json(await listarOrcamentos(db));
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao buscar orçamentos' });
    }
});

router.post('/', async (req, res) => {
    const { dados, erro } = validarOrcamento(req.body);
    if (erro) return res.status(400).json({ erro });

    let conn;
    try {
        await prepararTabelas();
        conn = await db.getConnection();
        await conn.beginTransaction();
        await conn.query('SELECT GET_LOCK(?, 10) AS acquired', ['v3d_budget_number']);
        const [[{ nextNumber }]] = await conn.query('SELECT COALESCE(MAX(number), 0) + 1 AS nextNumber FROM budgets');
        const [result] = await conn.query(`INSERT INTO budgets
            (number, customer, contact, status, due_date, price, payment_method, installments, notes)
            VALUES (?, ?, ?, 'pendente', ?, ?, ?, ?, ?)`,
            [nextNumber, dados.customer, dados.contact, dados.dueDate,
             dados.price, dados.pagamento, dados.parcelas, dados.notes]);
        await gravarItensOrcamento(conn, result.insertId, dados.items);
        await conn.commit();
        res.status(201).json(await buscarOrcamento(db, result.insertId));
    } catch (e) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(e);
        res.status(500).json({ erro: 'Erro ao criar orçamento' });
    } finally {
        if (conn) {
            await conn.query('SELECT RELEASE_LOCK(?)', ['v3d_budget_number']).catch(() => {});
            conn.release();
        }
    }
});

router.put('/:id', async (req, res) => {
    const { dados, erro } = validarOrcamento(req.body);
    if (erro) return res.status(400).json({ erro });

    let conn;
    try {
        await prepararTabelas();
        conn = await db.getConnection();
        await conn.beginTransaction();
        const [[atual]] = await conn.query('SELECT id, order_id FROM budgets WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!atual) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Orçamento não encontrado' });
        }
        if (atual.order_id) {
            await conn.rollback();
            return res.status(409).json({ erro: 'Este orçamento já virou pedido. Edite o pedido na página Pedidos.' });
        }

        await conn.query(`UPDATE budgets
               SET customer = ?, contact = ?, due_date = ?, price = ?,
                   payment_method = ?, installments = ?, notes = ?
             WHERE id = ?`,
            [dados.customer, dados.contact, dados.dueDate, dados.price,
             dados.pagamento, dados.parcelas, dados.notes, atual.id]);
        await gravarItensOrcamento(conn, atual.id, dados.items);
        await conn.commit();
        res.json(await buscarOrcamento(db, atual.id));
    } catch (e) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(e);
        res.status(500).json({ erro: 'Erro ao atualizar orçamento' });
    } finally {
        if (conn) conn.release();
    }
});

router.patch('/:id/status', async (req, res) => {
    const status = req.body?.status;
    if (!STATUS_MANUAIS.includes(status)) {
        return res.status(400).json({ erro: 'Status inválido. Para aprovar, converta o orçamento em pedido.' });
    }

    try {
        await prepararTabelas();
        const [[atual]] = await db.query('SELECT id, order_id FROM budgets WHERE id = ?', [req.params.id]);
        if (!atual) return res.status(404).json({ erro: 'Orçamento não encontrado' });
        if (atual.order_id) return res.status(409).json({ erro: 'Este orçamento já virou pedido' });

        // sent_at guarda a primeira vez que o orçamento foi enviado; voltar para pendente limpa.
        await db.query(`UPDATE budgets
               SET status = ?,
                   sent_at = CASE WHEN ? = 'enviado' THEN COALESCE(sent_at, NOW())
                                  WHEN ? = 'pendente' THEN NULL
                                  ELSE sent_at END
             WHERE id = ?`, [status, status, status, atual.id]);
        res.json(await buscarOrcamento(db, atual.id));
    } catch (e) {
        console.error(e);
        res.status(500).json({ erro: 'Erro ao atualizar status do orçamento' });
    }
});

// Cliente aprovou: cria o pedido na coluna "Aguardando" e vincula ao orçamento.
router.post('/:id/convert', async (req, res) => {
    const deadline = req.body?.deadline ? String(req.body.deadline).slice(0, 10) : null;
    if (deadline && !dataValida(deadline)) return res.status(400).json({ erro: 'Prazo de entrega inválido' });

    let conn;
    let travouNumero = false;
    try {
        await prepararTabelas();
        conn = await db.getConnection();
        await conn.beginTransaction();

        const [[atual]] = await conn.query('SELECT * FROM budgets WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!atual) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Orçamento não encontrado' });
        }
        if (atual.order_id) {
            await conn.rollback();
            return res.status(409).json({ erro: 'Este orçamento já virou pedido' });
        }

        // O pedido nasce com os produtos do orçamento. Orçamentos antigos, sem lista de
        // produtos, viram um item único (a primeira linha do texto) com o valor combinado.
        const codigo = `ORC-${String(atual.number).padStart(3, '0')}`;
        const primeiraLinha = String(atual.request || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
        const itens = (await buscarItens(conn, [atual.id])).get(atual.id);
        const items = itens.length ? itens.map((item) => ({ ...item, product_id: null })) : [{
            product_id: null,
            name: (primeiraLinha || `Orçamento ${codigo}`).slice(0, 120),
            quantity: 1,
            unit_price: atual.price == null ? null : Number(atual.price)
        }];
        const notas = [atual.request, atual.notes].filter(Boolean).join(' | ');

        travouNumero = true;
        const pedido = await inserirPedido(conn, {
            customer: atual.customer,
            items,
            deadline,
            notes: (notas ? `${codigo}: ${notas}` : codigo).slice(0, 500),
            pagamento: atual.payment_method,
            parcelas: atual.installments
        });

        await conn.query("UPDATE budgets SET status = 'aprovado', order_id = ? WHERE id = ?", [pedido.id, atual.id]);
        await conn.commit();
        res.status(201).json({ order: pedido, budget: await buscarOrcamento(db, atual.id) });
    } catch (e) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(e);
        res.status(500).json({ erro: 'Erro ao converter orçamento em pedido' });
    } finally {
        if (conn) {
            if (travouNumero) await liberarNumeroPedido(conn);
            conn.release();
        }
    }
});

// Excluir o orçamento não mexe no pedido gerado a partir dele.
router.delete('/:id', async (req, res) => {
    let conn;
    try {
        await prepararTabelas();
        conn = await db.getConnection();
        await conn.beginTransaction();
        const [result] = await conn.query('DELETE FROM budgets WHERE id = ?', [req.params.id]);
        if (result.affectedRows === 0) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Orçamento não encontrado' });
        }
        await conn.query('DELETE FROM budget_images WHERE budget_id = ?', [req.params.id]);
        await conn.query('DELETE FROM budget_products WHERE budget_id = ?', [req.params.id]);
        await conn.commit();
        res.json({ message: 'Orçamento excluído' });
    } catch (e) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(e);
        res.status(500).json({ erro: 'Erro ao excluir orçamento' });
    } finally {
        if (conn) conn.release();
    }
});

/* ---------- Imagens de referência ---------- */

router.get('/:id/images/:imageId', async (req, res) => {
    try {
        await prepararTabelas();
        const [[img]] = await db.query(
            'SELECT mime, data FROM budget_images WHERE id = ? AND budget_id = ?',
            [req.params.imageId, req.params.id]
        );
        if (!img) return res.status(404).end();
        // O id da imagem nunca é reaproveitado, então o navegador pode guardar em cache.
        res.set('Cache-Control', 'private, max-age=86400');
        res.set('Content-Type', img.mime);
        res.send(img.data);
    } catch (e) {
        console.error(e);
        res.status(500).end();
    }
});

router.post('/:id/images', receberImagem, async (req, res) => {
    if (!req.file) return res.status(400).json({ erro: 'Selecione uma imagem' });

    let conn;
    try {
        await prepararTabelas();
        conn = await db.getConnection();
        await conn.beginTransaction();
        const [[atual]] = await conn.query('SELECT id FROM budgets WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!atual) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Orçamento não encontrado' });
        }
        const [[{ total }]] = await conn.query('SELECT COUNT(*) AS total FROM budget_images WHERE budget_id = ?', [atual.id]);
        if (Number(total) >= MAX_IMAGENS) {
            await conn.rollback();
            return res.status(400).json({ erro: `Cada orçamento aceita até ${MAX_IMAGENS} imagens` });
        }
        const [result] = await conn.query(
            'INSERT INTO budget_images (budget_id, mime, data) VALUES (?, ?, ?)',
            [atual.id, req.file.mimetype, req.file.buffer]
        );
        await conn.commit();
        res.status(201).json({ id: result.insertId });
    } catch (e) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(e);
        res.status(500).json({ erro: 'Erro ao salvar a imagem' });
    } finally {
        if (conn) conn.release();
    }
});

router.delete('/:id/images/:imageId', async (req, res) => {
    try {
        await prepararTabelas();
        const [result] = await db.query(
            'DELETE FROM budget_images WHERE id = ? AND budget_id = ?',
            [req.params.imageId, req.params.id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ erro: 'Imagem não encontrada' });
        res.json({ message: 'Imagem removida' });
    } catch (e) {
        console.error(e);
        res.status(500).json({ erro: 'Erro ao remover a imagem' });
    }
});

export default router;
