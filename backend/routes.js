import express from 'express';
import db from './db.js';
import multer from 'multer';
import financeRouter, {
    garantirTabelaFinanceiro,
    garantirLucroProdutos,
    sincronizarReceitas,
    desvincularReceita,
    normalizarPagamento,
    normalizarParcelas,
    listarParcelasPagas,
    valorParcelaPrevista,
    centavos,
    dataValida,
    anexarSituacao,
    arquivarConcluidos,
    reabrirSeIncompleto,
    hojeBrasil,
    ETAPAS_PEDIDO
} from './finance.js';
import budgetsRouter from './budgets.js';
import productCategoriesRouter from './product-categories.js';
import promotionsRouter, {
    garantirEstruturaVitrine,
    lerCamposVitrine,
    gravarEtiquetas,
    gravarSituacao,
    anexarVitrine
} from './promotions.js';
import {
    garantirTabelaItens,
    validarItens,
    resumoItens,
    gravarItens,
    juntarItens,
    inserirPedido,
    liberarNumeroPedido
} from './orders-core.js';
import { garantirColunaGramas, lerPartes, colunasPartes, partesDoProduto } from './product-filaments.js';

const ERRO_GRAMAS = 'Filamento por unidade: cada filamento precisa de um número inteiro de gramas (1 a 100000), até 10 filamentos';

const router = express.Router();

// /finance
router.use('/finance', financeRouter);

// /budgets (orçamentos pendentes)
router.use('/budgets', budgetsRouter);

// /produtos/categorias (antes das rotas /produtos/:id)
router.use('/produtos/categorias', productCategoriesRouter);

// /promocoes (campanhas e cupons)
router.use('/promocoes', promotionsRouter);

// /produtos

// Na Vercel o disco é somente leitura (e não persiste), então a imagem
// fica na memória durante o upload e é gravada no MySQL (tabela product_images).
const TIPOS_PERMITIDOS = ['image/png', 'image/jpeg', 'image/webp'];

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024 },   // 2 MB, igual ao front
    fileFilter: (req, file, cb) => {
        if (!TIPOS_PERMITIDOS.includes(file.mimetype)) {
            return cb(new Error('TIPO_INVALIDO'));
        }
        cb(null, true);
    }
});

// Roda o multer e devolve JSON em vez de deixar o Express responder 500 genérico
const receberImagem = (req, res, next) => {
    upload.single('image')(req, res, (erro) => {
        if (!erro) return next();

        if (erro.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ erro: 'A imagem deve ter no máximo 2 MB' });
        }
        if (erro.message === 'TIPO_INVALIDO') {
            return res.status(400).json({ erro: 'Use uma imagem PNG, JPG ou WebP' });
        }
        console.error(erro);
        res.status(400).json({ erro: 'Erro ao receber a imagem' });
    });
};

const salvarImagem = (conn, productId, file) =>
    conn.query(
        `INSERT INTO product_images (product_id, mime, data)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data)`,
        [productId, file.mimetype, file.buffer]
    );

// Link do modelo no MakerWorld. A coluna se cria sozinha (sem script de migração).
let colunaMakerworldPronta = null;
function garantirColunaMakerworld() {
    if (!colunaMakerworldPronta) {
        colunaMakerworldPronta = db.query(
            'ALTER TABLE products ADD COLUMN makerworld_url VARCHAR(500) NULL'
        ).catch((erro) => {
            if (erro.code === 'ER_DUP_FIELDNAME') return;
            colunaMakerworldPronta = null; // tenta de novo na próxima requisição
            throw erro;
        });
    }
    return colunaMakerworldPronta;
}

// A imagem é opcional, mas bancos antigos têm products.image NOT NULL e o
// cadastro sem imagem quebrava. Torna a coluna opcional uma vez, mantendo o tipo.
let imagemOpcionalPronta = null;
function garantirImagemOpcional() {
    if (!imagemOpcionalPronta) {
        imagemOpcionalPronta = (async () => {
            const [[coluna]] = await db.query("SHOW COLUMNS FROM products LIKE 'image'");
            if (coluna && coluna.Null === 'NO' && /^(var)?char\(\d+\)$/i.test(coluna.Type)) {
                await db.query(`ALTER TABLE products MODIFY image ${coluna.Type} NULL`);
            }
        })().catch((erro) => {
            imagemOpcionalPronta = null; // tenta de novo na próxima requisição
            throw erro;
        });
    }
    return imagemOpcionalPronta;
}

// Aceita só links http(s) do MakerWorld; vazio vira null. undefined = inválido.
function normalizarLinkMakerworld(valor) {
    const texto = String(valor ?? '').trim();
    if (!texto) return null;
    try {
        const url = new URL(texto);
        const host = url.hostname.toLowerCase();
        const ehMakerworld = /^(.+\.)?makerworld\.com(\.cn)?$/.test(host);
        if (!['http:', 'https:'].includes(url.protocol) || !ehMakerworld || texto.length > 500) return undefined;
        return url.href;
    } catch {
        return undefined;
    }
}

// Lucro por unidade: vazio = sem lucro salvo (null); sem o campo = undefined; inválido = NaN
function lerLucro(valor) {
    if (valor === undefined) return undefined;
    const texto = String(valor ?? '').trim();
    if (!texto) return null;
    const numero = Number(texto);
    if (!Number.isFinite(numero) || numero < 0 || numero > 99999999) return NaN;
    return Math.round(numero * 100) / 100;
}

router.get('/produtos', async (req, res) => {
    try {
        await garantirColunaMakerworld();
        await garantirColunaGramas();
        await garantirLucroProdutos();
        await garantirEstruturaVitrine();
        const [produtos] = await db.query(
            `SELECT p.*, (pi.product_id IS NOT NULL) AS has_image
               FROM products p
          LEFT JOIN product_images pi ON pi.product_id = p.id`
        );
        for (const produto of produtos) produto.filament_parts = partesDoProduto(produto);
        await anexarVitrine(produtos);

        res.json(produtos);

    } catch (erro) {
        console.error(erro);
        res.status(500).json({
            erro: 'Erro ao buscar produtos'
        });
    }
});

router.get('/produtos/:id/imagem', async (req, res) => {
    try {
        const [[img]] = await db.query(
            'SELECT mime, data FROM product_images WHERE product_id = ?',
            [req.params.id]
        );

        if (!img) return res.status(404).end();

        res.set('Content-Type', img.mime);
        res.send(img.data);
    } catch (erro) {
        console.error(erro);
        res.status(500).end();
    }
});

router.post("/produtos", receberImagem, async (req, res) => {
    try {
        const { name, desc, category, price, size, material, colors } = req.body;
        const file = req.file;
        const makerworldUrl = normalizarLinkMakerworld(req.body.makerworld_url);
        if (makerworldUrl === undefined) {
            return res.status(400).json({ erro: 'Informe um link válido do MakerWorld' });
        }
        const { parts, error: erroPartes } = lerPartes(req.body);
        if (erroPartes) {
            return res.status(400).json({ erro: ERRO_GRAMAS });
        }
        const filamento = colunasPartes(parts ?? []);

        const vitrine = lerCamposVitrine(req.body, price);
        if (vitrine.error) return res.status(400).json({ erro: vitrine.error });
        const categoria = vitrine.tags?.[0] ?? String(category ?? '').trim();
        if (!categoria) return res.status(400).json({ erro: 'Escolha pelo menos uma etiqueta' });
        const lucro = lerLucro(req.body.profit) ?? null;
        if (Number.isNaN(lucro)) return res.status(400).json({ erro: 'Informe um lucro válido (zero ou mais)' });

        await garantirColunaMakerworld();
        await garantirColunaGramas();
        await garantirLucroProdutos();
        await garantirImagemOpcional();
        await garantirEstruturaVitrine();
        const [result] = await db.query(
            `INSERT INTO products (name, \`desc\`, category, price, profit, size, material, colors, makerworld_url,
                                   filament_grams, filament_parts, image)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [name, desc, categoria, price || null, lucro, size, material, colors, makerworldUrl,
             filamento.total, filamento.json, file ? file.originalname : null]
        );

        await gravarEtiquetas(db, result.insertId, vitrine.tags ?? [categoria]);
        await gravarSituacao(db, result.insertId, vitrine.flags, vitrine.promo);
        if (file) await salvarImagem(db, result.insertId, file);

        res.status(201).json({ message: "Produto criado", id: result.insertId });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: "Erro ao salvar produto" });
    }
});

router.put('/produtos/:id', receberImagem, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, desc, category, price, size, material, colors } = req.body;
        const file = req.file;
        const image = file ? file.originalname : null;
        const makerworldUrl = normalizarLinkMakerworld(req.body.makerworld_url);
        if (makerworldUrl === undefined) {
            return res.status(400).json({ erro: 'Informe um link válido do MakerWorld' });
        }
        // Sem o campo (cliente antigo) o filamento atual é mantido.
        const { parts, error: erroPartes } = lerPartes(req.body);
        if (erroPartes) {
            return res.status(400).json({ erro: ERRO_GRAMAS });
        }
        const temFilamento = parts !== null;
        const filamento = colunasPartes(parts ?? []);

        const vitrine = lerCamposVitrine(req.body, price);
        if (vitrine.error) return res.status(400).json({ erro: vitrine.error });
        // Sem etiquetas no corpo (cliente antigo) vale a categoria enviada; sem nenhuma, mantém
        const categoria = vitrine.tags?.[0] ?? (String(category ?? '').trim() || null);
        // Sem o campo (cliente antigo) o lucro atual é mantido
        const lucro = lerLucro(req.body.profit);
        if (Number.isNaN(lucro)) return res.status(400).json({ erro: 'Informe um lucro válido (zero ou mais)' });
        const temLucro = lucro !== undefined;

        await garantirColunaMakerworld();
        await garantirColunaGramas();
        await garantirLucroProdutos();
        await garantirEstruturaVitrine();
        const [result] = await db.query(
            `UPDATE products
                SET name = ?, \`desc\` = ?, category = COALESCE(?, category), price = ?,
                    profit = IF(?, ?, profit),
                    size = ?, material = ?, colors = ?, makerworld_url = ?,
                    filament_grams = IF(?, ?, filament_grams),
                    filament_parts = IF(?, ?, filament_parts),
                    image = COALESCE(?, image)
              WHERE id = ?`,
            [name, desc, categoria, price || null, temLucro, temLucro ? lucro : null,
             size, material, colors, makerworldUrl,
             temFilamento, filamento.total, temFilamento, filamento.json, image, id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ erro: "Produto não encontrado" });
        }

        if (vitrine.tags) await gravarEtiquetas(db, id, vitrine.tags);
        await gravarSituacao(db, id, vitrine.flags, vitrine.promo);

        if (file) await salvarImagem(db, id, file);

        res.json({ message: "Produto atualizado" });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: "Erro ao atualizar produto" });
    }
});

router.delete('/produtos/:id', async (req, res) => {
    try {
        const { id } = req.params;

        await db.query('DELETE FROM product_images WHERE product_id = ?', [id]);
        await garantirEstruturaVitrine();
        await db.query('DELETE FROM product_category_links WHERE product_id = ?', [id]);
        await db.query("DELETE FROM promo_campaign_targets WHERE target_type = 'product' AND target_id = ?", [id]);

        const [result] = await db.query(
            `DELETE FROM products
              WHERE id = ?`,
            [id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ erro: "Produto não encontrado" });
        }

        res.json({ message: "Produto Excluído" });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: "Erro ao excluir produto" });
    }
});

// /pedidos

const CAMPOS_PEDIDO = `*, DATE_FORMAT(paid_at, '%Y-%m-%d') AS paid_at,
                    DATE_FORMAT(delivered_at, '%Y-%m-%d') AS delivered_at`;

// Quadro de pedidos (sem os arquivados). ?arquivados=1 inclui todos (usado pelo Financeiro).
router.get("/orders", async (req, res) => {
    try {
        await garantirTabelaFinanceiro();
        await garantirTabelaItens();
        await arquivarConcluidos(db);

        const todos = req.query.arquivados === '1';
        const [rows] = await db.query(
            `SELECT ${CAMPOS_PEDIDO}
               FROM orders ${todos ? '' : 'WHERE archived_at IS NULL'}
           ORDER BY position ASC, id ASC`
        );

        await anexarSituacao(db, rows);
        res.json(await juntarItens(rows));
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: "Erro ao buscar pedidos" });
    }
});

// Histórico "Pedidos entregues": os que saíram do quadro, do mais recente ao mais antigo
router.get('/orders/arquivados', async (req, res) => {
    try {
        await garantirTabelaFinanceiro();
        await garantirTabelaItens();
        await arquivarConcluidos(db);
        const [rows] = await db.query(
            `SELECT ${CAMPOS_PEDIDO}
               FROM orders WHERE archived_at IS NOT NULL
           ORDER BY archived_at DESC, id DESC`
        );
        await anexarSituacao(db, rows);
        res.json(await juntarItens(rows));
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao buscar pedidos entregues' });
    }
});

// Volta um pedido arquivado para a coluna Concluído (fica mais um dia no quadro)
router.put('/orders/:id/desarquivar', async (req, res) => {
    try {
        await garantirTabelaFinanceiro();
        const [[{ fim }]] = await db.query(
            "SELECT COALESCE(MAX(position), -1) + 1 AS fim FROM orders WHERE status = 'concluido' AND archived_at IS NULL"
        );
        const [result] = await db.query(
            `UPDATE orders SET archived_at = NULL, completed_at = NOW(), position = ?
              WHERE id = ? AND archived_at IS NOT NULL`,
            [fim, req.params.id]
        );
        if (!result.affectedRows) return res.status(404).json({ erro: 'Pedido arquivado não encontrado' });
        res.json({ ok: true });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao voltar o pedido para o quadro' });
    }
});

router.get('/orders/:id/installments', async (req, res) => {
    try {
        await garantirTabelaFinanceiro();
        const [[order]] = await db.query('SELECT * FROM orders WHERE id = ?', [req.params.id]);
        if (!order) return res.status(404).json({ erro: 'Pedido não encontrado' });
        if (order.payment_method !== 'credito') return res.status(400).json({ erro: 'Pedido sem pagamento no crédito' });

        const installments = await listarParcelasPagas(db, order);
        const total = centavos(order.price);
        const received = installments.reduce((sum, installment) => sum + centavos(installment.amount), 0);

        const lastNumber = Math.max(order.installment_sequence, installments.at(-1)?.number ?? 0);
        res.json({
            installments,
            total: total / 100,
            received: received / 100,
            pending: Math.max(0, total - received) / 100,
            next_number: lastNumber + 1
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ erro: 'Erro ao carregar parcelas' });
    }
});

router.post('/orders/:id/installments', (req, res) => gravarParcela(req, res, true));
router.put('/orders/:id/installments/:number', (req, res) => gravarParcela(req, res, false));

async function gravarParcela(req, res, criar) {
    const { paid = criar ? true : undefined, paid_at, amount } = req.body || {};
    const number = criar ? req.body?.number : Number(req.params.number);
    if (typeof paid !== 'boolean' || (criar && !paid) || !Number.isSafeInteger(number) || number < 1) {
        return res.status(400).json({ erro: 'Parcela ou pagamento inválido' });
    }
    if (paid && !dataValida(paid_at)) {
        return res.status(400).json({ erro: 'Informe uma data de pagamento válida' });
    }
    if (paid && (criar || amount !== undefined)) {
        const formatoValido = ['number', 'string'].includes(typeof amount)
            && /^\d{1,8}(?:\.\d{1,2})?$/.test(String(amount));
        if (!formatoValido || centavos(amount) < 1) {
            return res.status(400).json({ erro: 'Informe um valor pago maior que zero, com até duas casas decimais' });
        }
    }

    let conn;
    try {
        await garantirTabelaFinanceiro();
        conn = await db.getConnection();
        await conn.beginTransaction();
        const [[order]] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!order || order.payment_method !== 'credito') {
            await conn.rollback();
            return res.status(order ? 400 : 404).json({ erro: 'Pedido no crédito não encontrado' });
        }

        const parcelas = await listarParcelasPagas(conn, order);
        const parcela = parcelas.find((item) => item.number === number);
        const ultima = Math.max(order.installment_sequence, parcelas.at(-1)?.number ?? 0);
        if (criar && number !== ultima + 1) {
            await conn.rollback();
            return res.status(409).json({ erro: 'As parcelas deste pedido mudaram. Confira os pagamentos antes de tentar novamente.' });
        }
        const prevista = number <= (Number(order.installments) || 1);
        if (!criar && paid && !parcela && (amount !== undefined || !prevista)) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Parcela não encontrada' });
        }

        if (paid) {
            const total = centavos(order.price);
            if (total <= 0) {
                await conn.rollback();
                return res.status(400).json({ erro: 'Informe o valor do pedido antes de registrar pagamentos' });
            }

            const valor = centavos(amount ?? parcela?.amount ?? valorParcelaPrevista(order, number));
            const outras = parcelas.reduce((soma, item) => item.number === number ? soma : soma + centavos(item.amount), 0);
            if (valor < 1 || valor > total - outras) {
                await conn.rollback();
                return res.status(400).json({ erro: 'O valor pago deve ser positivo e caber no saldo do pedido' });
            }
            await conn.query(`INSERT INTO order_installment_payments (order_id, installment_number, paid_at, amount)
                VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE paid_at = VALUES(paid_at), amount = VALUES(amount)`,
                [order.id, number, paid_at, valor / 100]);
        } else {
            await conn.query('DELETE FROM order_installment_payments WHERE order_id = ? AND installment_number = ?', [order.id, number]);
        }

        const sequencia = Math.max(ultima, paid ? number : 0);
        if (sequencia > order.installment_sequence) {
            await conn.query('UPDATE orders SET installment_sequence = ? WHERE id = ?', [sequencia, order.id]);
        }
        await sincronizarReceitas(conn, [order.id], { atualizar: true });
        await reabrirSeIncompleto(conn, order.id);
        await conn.commit();
        res.status(criar ? 201 : 200).json({ ok: true });
    } catch (error) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(error);
        res.status(500).json({ erro: 'Erro ao salvar pagamento da parcela' });
    } finally {
        if (conn) conn.release();
    }
}

router.post("/orders", async (req, res) => {
    let conn;
    try {
        const { customer, deadline, notes, payment_method, installments } = req.body;
        const items = validarItens(req.body);
        const pagamento = normalizarPagamento(payment_method);
        const parcelas = normalizarParcelas(pagamento, installments);
        if (!customer?.trim() || !items) return res.status(400).json({ erro: 'Informe cliente e ao menos um produto válido' });
        if (pagamento === undefined || parcelas === undefined) return res.status(400).json({ erro: 'Pagamento ou parcelas inválidos' });
        await garantirTabelaFinanceiro();
        await garantirTabelaItens();
        conn = await db.getConnection();
        await conn.beginTransaction();
        const criado = await inserirPedido(conn, { customer: customer.trim(), items, deadline, notes, pagamento, parcelas });
        await conn.commit();
        res.status(201).json(criado);
    } catch (erro) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao criar pedido' });
    } finally {
        if (conn) {
            await liberarNumeroPedido(conn);
            conn.release();
        }
    }
});

router.put("/orders/reordenar", async (req, res) => {
    const { status, ids } = req.body;

    if (!ETAPAS_PEDIDO.includes(status) || !Array.isArray(ids)) {
        return res.status(400).json({ erro: "Dados inválidos" });
    }

    let conn;
    try {
        // Antes da transação: criar tabela é DDL e encerraria a transação
        await garantirTabelaFinanceiro();
        await garantirTabelaItens();

        conn = await db.getConnection();
        await conn.beginTransaction();

        // Só entra em "concluido" o pedido que já está pago e entregue
        if (status === 'concluido' && ids.length) {
            const [entrando] = await conn.query(
                "SELECT * FROM orders WHERE id IN (?) AND status <> 'concluido' FOR UPDATE", [ids]
            );
            await anexarSituacao(conn, entrando);
            const pendentes = entrando.filter((p) => !p.is_paid || !p.is_delivered);
            if (pendentes.length) {
                await conn.rollback();
                return res.status(409).json({
                    erro: 'Só é possível concluir pedidos pagos e entregues.',
                    pendentes: pendentes.map((p) => ({ id: p.id, paid: p.is_paid, delivered: p.is_delivered }))
                });
            }
        }

        // completed_at marca quando o pedido entrou em Concluído (conta o dia até arquivar)
        for (let i = 0; i < ids.length; i++) {
            await conn.query(
                `UPDATE orders
                    SET completed_at = IF(? = 'concluido', IF(status = 'concluido', completed_at, NOW()), NULL),
                        status = ?, position = ?
                  WHERE id = ?`,
                [status, status, i, ids[i]]
            );
        }

        await sincronizarReceitas(conn, ids);

        await conn.commit();
        res.json({ ok: true });
    } catch (erro) {
        if (conn) await conn.rollback().catch(() => { });

        console.error("ERRO PUT REORDENAR:", {
            message: erro.message,
            code: erro.code,
            sqlMessage: erro.sqlMessage,
            sqlState: erro.sqlState
        });

        res.status(500).json({
            erro: "Erro ao atualizar pedido",
            codigo: erro.code || null,
            mensagem: erro.sqlMessage || erro.message
        });
    } finally {
        // Sem isso a conexão nunca volta ao pool (limite de 5)
        if (conn) conn.release();
    }
});

// Marca / desmarca pagamento e entrega de um pedido.
// Corpo: { paid?: boolean, delivered?: boolean, concluir?: boolean }
//  - paid só vale fora do crédito (no crédito o pagamento vem das parcelas)
//  - pago e entregue em "pronto" (ou com concluir) -> vai para "concluido"
//  - em "concluido" e deixou de estar pago/entregue -> volta para "pronto"
router.put('/orders/:id/situacao', async (req, res) => {
    const { paid, delivered, concluir = false } = req.body || {};
    if ((paid !== undefined && typeof paid !== 'boolean') ||
        (delivered !== undefined && typeof delivered !== 'boolean') ||
        typeof concluir !== 'boolean') {
        return res.status(400).json({ erro: 'Dados inválidos' });
    }

    let conn;
    try {
        await garantirTabelaFinanceiro();
        await garantirTabelaItens();
        conn = await db.getConnection();
        await conn.beginTransaction();

        const [[pedido]] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [req.params.id]);
        if (!pedido) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Pedido não encontrado' });
        }
        if (paid !== undefined && pedido.payment_method === 'credito') {
            await conn.rollback();
            return res.status(400).json({ erro: 'No crédito, o pagamento é registrado pelas parcelas (Financeiro > Parcelas dos pedidos).' });
        }

        const hoje = hojeBrasil();
        // Marcar mantém a data que já existia; desmarcar apaga
        if (paid !== undefined) {
            await conn.query('UPDATE orders SET paid_at = IF(?, COALESCE(paid_at, ?), NULL) WHERE id = ?', [paid, hoje, pedido.id]);
        }
        if (delivered !== undefined) {
            await conn.query('UPDATE orders SET delivered_at = IF(?, COALESCE(delivered_at, ?), NULL) WHERE id = ?', [delivered, hoje, pedido.id]);
        }

        const [[atual]] = await conn.query('SELECT * FROM orders WHERE id = ?', [pedido.id]);
        await anexarSituacao(conn, [atual]);
        const completo = atual.is_paid && atual.is_delivered;

        let destino = null;
        if (completo && (atual.status === 'pronto' || concluir)) destino = 'concluido';
        if (!completo && atual.status === 'concluido') destino = 'pronto';
        if (destino && destino !== atual.status) {
            const [[{ fim }]] = await conn.query(
                'SELECT COALESCE(MAX(position), -1) + 1 AS fim FROM orders WHERE status = ?', [destino]
            );
            await conn.query(
                'UPDATE orders SET status = ?, position = ?, completed_at = IF(? = \'concluido\', NOW(), NULL), archived_at = NULL WHERE id = ?',
                [destino, fim, destino, atual.id]
            );
        }

        await sincronizarReceitas(conn, [pedido.id], { atualizar: true });
        await conn.commit();

        const [[final]] = await db.query(`SELECT ${CAMPOS_PEDIDO} FROM orders WHERE id = ?`, [pedido.id]);
        await anexarSituacao(db, [final]);
        const [comItens] = await juntarItens([final]);
        res.json(comItens);
    } catch (erro) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao atualizar pagamento ou entrega' });
    } finally {
        if (conn) conn.release();
    }
});

router.put("/orders/:id", async (req, res) => {
    let conn;
    try {
        const { id } = req.params;
        const { customer, deadline, notes, payment_method, installments } = req.body;
        const items = validarItens(req.body);
        const { product, quantity, price } = items ? resumoItens(items) : {};

        const pagamento = normalizarPagamento(payment_method);
        if (pagamento === undefined) {
            return res.status(400).json({ erro: "Forma de pagamento inválida" });
        }

        const parcelas = normalizarParcelas(pagamento, installments);
        if (parcelas === undefined) {
            return res.status(400).json({ erro: "Número de parcelas inválido (use de 1 a 12)" });
        }

        if (!customer?.trim() || !items) {
            return res.status(400).json({
                erro: "Cliente e produto são obrigatórios"
            });
        }

        await garantirTabelaFinanceiro();
        await garantirTabelaItens();

        conn = await db.getConnection();
        await conn.beginTransaction();

        const [[existing]] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [id]);
        const [[{ paidCount }]] = await conn.query(
            'SELECT COUNT(*) AS paidCount FROM order_installment_payments WHERE order_id = ?', [id]
        );
        if (existing && Number(paidCount) > 0 && (
            pagamento !== existing.payment_method ||
            (Number(parcelas) || 1) !== (Number(existing.installments) || 1) ||
            Number(price) !== Number(existing.price)
        )) {
            await conn.rollback();
            return res.status(400).json({ erro: 'Remova os pagamentos antes de alterar o valor ou o parcelamento do pedido' });
        }

        const [result] = await conn.query(
            `UPDATE orders
                SET customer = ?, product = ?, quantity = ?, price = ?,
                    deadline = ?, notes = ?, payment_method = ?, installments = ?
              WHERE id = ?`,
            [customer, product, quantity || 1, price ?? null, deadline || null, notes || null, pagamento, parcelas, id]
        );

        if (result.affectedRows === 0) {
            await conn.rollback();
            return res.status(404).json({ erro: "Pedido não encontrado" });
        }

        await gravarItens(conn, id, items);

        // Pedido já pago: o valor da receita acompanha a edição
        await sincronizarReceitas(conn, [id], { atualizar: true });
        // Ex.: trocou Pix (pago) por crédito sem parcelas: deixa de estar concluído
        await reabrirSeIncompleto(conn, id);

        await conn.commit();
        res.json({ message: "Pedido atualizado" });
    } catch (erro) {
        if (conn) await conn.rollback().catch(() => { });

        console.error(erro);
        res.status(500).json({ erro: "Erro ao atualizar pedido" });
    } finally {
        if (conn) conn.release();
    }
});

router.delete("/orders/:id", async (req, res) => {
    let conn;
    try {
        const { id } = req.params;
        await garantirTabelaFinanceiro();
        await garantirTabelaItens();
        conn = await db.getConnection();
        await conn.beginTransaction();

        const [[pedido]] = await conn.query('SELECT id FROM orders WHERE id = ? FOR UPDATE', [id]);
        if (!pedido) {
            await conn.rollback();
            return res.status(404).json({ erro: "Pedido não encontrado" });
        }

        // A receita de um pedido concluído continua no Financeiro.
        await desvincularReceita(conn, id);
        await conn.query('DELETE FROM order_installment_payments WHERE order_id = ?', [id]);
        await conn.query('DELETE FROM order_items WHERE order_id = ?', [id]);
        await conn.query('DELETE FROM orders WHERE id = ?', [id]);
        await conn.commit();

        res.json({ message: "Pedido excluído com sucesso" });
    } catch (erro) {
        if (conn) await conn.rollback().catch(() => {});
        console.error(erro);
        res.status(500).json({ erro: "Erro ao excluir pedido" });
    } finally {
        if (conn) conn.release();
    }
});

export default router;
