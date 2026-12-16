import express from 'express';
import db from './db.js';
import { garantirTabelaCategorias } from './product-categories.js';

/* ============================================================
   Vitrine: etiquetas (várias por produto), situação do produto
   (ativo, destaque, novidade, esgotado), preço de oferta,
   campanhas e cupons. As tabelas e colunas se criam sozinhas.
   ============================================================ */

const COLUNAS_PRODUTO = [
    ['active', 'TINYINT(1) NOT NULL DEFAULT 1'],
    ['featured', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['is_new', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['sold_out', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['promo_price', 'DECIMAL(10,2) NULL'],
    ['promo_start', 'DATE NULL'],
    ['promo_end', 'DATE NULL'],
];

let estruturaPronta = null;
export function garantirEstruturaVitrine() {
    if (!estruturaPronta) {
        estruturaPronta = (async () => {
            await garantirTabelaCategorias();

            const [colunas] = await db.query('SHOW COLUMNS FROM products');
            const existentes = new Set(colunas.map((c) => c.Field));
            for (const [nome, tipo] of COLUNAS_PRODUTO) {
                if (!existentes.has(nome)) {
                    await db.query(`ALTER TABLE products ADD COLUMN ${nome} ${tipo}`).catch((erro) => {
                        if (erro.code !== 'ER_DUP_FIELDNAME') throw erro;
                    });
                }
            }

            // Etiquetas do produto. Na criação, cada produto recebe a categoria que já tinha.
            const [linksExiste] = await db.query("SHOW TABLES LIKE 'product_category_links'");
            await db.query(`CREATE TABLE IF NOT EXISTS product_category_links (
                product_id INT NOT NULL,
                category_id INT NOT NULL,
                position TINYINT UNSIGNED NOT NULL DEFAULT 0,
                PRIMARY KEY (product_id, category_id),
                KEY idx_links_category (category_id)
            ) DEFAULT CHARSET = utf8mb4`);
            if (!linksExiste.length) {
                await db.query(`INSERT IGNORE INTO product_categories (name)
                                SELECT DISTINCT LEFT(TRIM(category), 60) FROM products
                                 WHERE category IS NOT NULL AND TRIM(category) <> ''`);
                await db.query(`INSERT IGNORE INTO product_category_links (product_id, category_id, position)
                                SELECT p.id, c.id, 0 FROM products p
                                  JOIN product_categories c ON c.name = TRIM(p.category)`);
            }

            await db.query(`CREATE TABLE IF NOT EXISTS promo_campaigns (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(80) NOT NULL,
                discount_percent DECIMAL(5,2) NOT NULL,
                starts_on DATE NULL,
                ends_on DATE NULL,
                active TINYINT(1) NOT NULL DEFAULT 1,
                all_products TINYINT(1) NOT NULL DEFAULT 0,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            ) DEFAULT CHARSET = utf8mb4`);

            await db.query(`CREATE TABLE IF NOT EXISTS promo_campaign_targets (
                campaign_id INT NOT NULL,
                target_type ENUM('tag', 'product') NOT NULL,
                target_id INT NOT NULL,
                PRIMARY KEY (campaign_id, target_type, target_id)
            ) DEFAULT CHARSET = utf8mb4`);

            await db.query(`CREATE TABLE IF NOT EXISTS coupons (
                id INT AUTO_INCREMENT PRIMARY KEY,
                code VARCHAR(30) NOT NULL,
                discount_type ENUM('percent', 'fixed') NOT NULL,
                value DECIMAL(10,2) NOT NULL,
                starts_on DATE NULL,
                ends_on DATE NULL,
                max_uses INT NULL,
                uses INT NOT NULL DEFAULT 0,
                active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_coupons_code (code)
            ) DEFAULT CHARSET = utf8mb4`);
        })().catch((erro) => {
            estruturaPronta = null; // tenta de novo na próxima requisição
            throw erro;
        });
    }
    return estruturaPronta;
}

/* ---------- Datas e valores ---------- */

// Hoje no fuso de Brasília, "YYYY-MM-DD"
export function hojeBrasil() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
}

// DATE do MySQL chega como Date (meia-noite local) ou string: devolve "YYYY-MM-DD" ou null
function isoDia(valor) {
    if (!valor) return null;
    if (valor instanceof Date) {
        if (Number.isNaN(valor.getTime())) return null;
        const p = (n) => String(n).padStart(2, '0');
        return `${valor.getFullYear()}-${p(valor.getMonth() + 1)}-${p(valor.getDate())}`;
    }
    return String(valor).slice(0, 10);
}

function dataValida(valor) {
    if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
    const data = new Date(`${valor}T00:00:00Z`);
    return !Number.isNaN(data.getTime()) && data.toISOString().startsWith(valor);
}

// '' ou ausente = null; inválida = undefined
function lerData(valor) {
    if (valor === undefined || valor === null || valor === '') return null;
    return dataValida(valor) ? valor : undefined;
}

function noPeriodo(hoje, inicio, fim) {
    return (!inicio || inicio <= hoje) && (!fim || fim >= hoje);
}

const centavos = (valor) => Math.round(Number(valor) * 100);
const reais = (c) => (c / 100).toFixed(2);

function lerBool(valor, padrao) {
    if (valor === undefined || valor === null || valor === '') return padrao;
    return ['1', 'true', 'on', true, 1].includes(valor) ? 1 : 0;
}

/* ---------- Campos do produto (cadastro/edição) ---------- */

// Lê etiquetas, situação e preço de oferta do corpo (FormData).
// Devolve { error } ou { tags, flags, promo }; campos ausentes ficam null (= manter).
export function lerCamposVitrine(body, precoNormal) {
    let tags = null;
    if (body.tags !== undefined) {
        let lista;
        try { lista = JSON.parse(body.tags); } catch { lista = null; }
        if (!Array.isArray(lista)) return { error: 'Etiquetas inválidas' };
        const vistos = new Map();
        for (const item of lista) {
            const nome = typeof item === 'string' ? item.trim().replace(/\s+/g, ' ') : '';
            if (!nome || nome.length > 60) return { error: 'Cada etiqueta pode ter até 60 caracteres' };
            if (!vistos.has(nome.toLowerCase())) vistos.set(nome.toLowerCase(), nome);
        }
        tags = [...vistos.values()];
        if (!tags.length) return { error: 'Escolha pelo menos uma etiqueta' };
        if (tags.length > 20) return { error: 'Use no máximo 20 etiquetas por produto' };
    }

    const flags = {
        active: lerBool(body.active, null),
        featured: lerBool(body.featured, null),
        is_new: lerBool(body.is_new, null),
        sold_out: lerBool(body.sold_out, null),
    };

    let promo = null;
    if (body.promo_price !== undefined) {
        const texto = String(body.promo_price ?? '').trim();
        const inicio = lerData(body.promo_start);
        const fim = lerData(body.promo_end);
        if (inicio === undefined || fim === undefined) return { error: 'Data da oferta inválida' };
        if (inicio && fim && fim < inicio) return { error: 'A oferta precisa terminar depois de começar' };

        if (texto === '') {
            promo = { price: null, start: null, end: null };
        } else {
            const valor = Number(texto);
            if (!Number.isFinite(valor) || valor <= 0) return { error: 'Preço de oferta inválido' };
            const normal = Number(precoNormal);
            if (!Number.isFinite(normal) || normal <= 0) {
                return { error: 'Cadastre o preço normal antes de colocar um preço de oferta' };
            }
            if (centavos(valor) >= centavos(normal)) {
                return { error: 'O preço de oferta precisa ser menor que o preço normal' };
            }
            promo = { price: reais(centavos(valor)), start: inicio, end: fim };
        }
    }

    return { tags, flags, promo };
}

// Grava as etiquetas do produto (cria as que ainda não existem) e
// deixa products.category com a primeira, para quem ainda lê só uma.
export async function gravarEtiquetas(conn, productId, tags) {
    if (!tags) return;
    await conn.query(
        'INSERT IGNORE INTO product_categories (name) VALUES ?',
        [tags.map((nome) => [nome])]
    );
    const [linhas] = await conn.query('SELECT id, name FROM product_categories WHERE name IN (?)', [tags]);
    const porNome = new Map(linhas.map((l) => [l.name.toLowerCase(), l]));
    const ordenadas = tags.map((nome) => porNome.get(nome.toLowerCase())).filter(Boolean);

    await conn.query('DELETE FROM product_category_links WHERE product_id = ?', [productId]);
    if (ordenadas.length) {
        await conn.query(
            'INSERT IGNORE INTO product_category_links (product_id, category_id, position) VALUES ?',
            [ordenadas.map((c, i) => [productId, c.id, i])]
        );
    }
    await conn.query('UPDATE products SET category = ? WHERE id = ?', [ordenadas[0]?.name ?? tags[0], productId]);
}

// Situação e oferta: só atualiza o que veio no corpo
export async function gravarSituacao(conn, productId, flags, promo) {
    const sets = [];
    const valores = [];
    for (const [coluna, valor] of Object.entries(flags || {})) {
        if (valor !== null) { sets.push(`${coluna} = ?`); valores.push(valor); }
    }
    if (promo) {
        sets.push('promo_price = ?', 'promo_start = ?', 'promo_end = ?');
        valores.push(promo.price, promo.start, promo.end);
    }
    if (!sets.length) return;
    await conn.query(`UPDATE products SET ${sets.join(', ')} WHERE id = ?`, [...valores, productId]);
}

/* ---------- Preço final (oferta do produto x campanhas) ---------- */

async function campanhasValendo(hoje) {
    const [campanhas] = await db.query(
        `SELECT id, name, discount_percent, all_products,
                DATE_FORMAT(starts_on, '%Y-%m-%d') AS starts_on,
                DATE_FORMAT(ends_on, '%Y-%m-%d') AS ends_on
           FROM promo_campaigns
          WHERE active = 1
            AND (starts_on IS NULL OR starts_on <= ?)
            AND (ends_on IS NULL OR ends_on >= ?)`,
        [hoje, hoje]
    );
    if (!campanhas.length) return [];

    const [alvos] = await db.query(
        'SELECT campaign_id, target_type, target_id FROM promo_campaign_targets WHERE campaign_id IN (?)',
        [campanhas.map((c) => c.id)]
    );
    return campanhas.map((c) => ({
        ...c,
        tags: new Set(alvos.filter((a) => a.campaign_id === c.id && a.target_type === 'tag').map((a) => a.target_id)),
        products: new Set(alvos.filter((a) => a.campaign_id === c.id && a.target_type === 'product').map((a) => a.target_id)),
    }));
}

// Coloca em cada produto: tags, tag_ids, as datas da oferta em texto e
// sale_price / sale_label / sale_ends / discount_percent (null sem promoção) e
// tag_discounts ({ etiqueta: % } das campanhas feitas para cada etiqueta).
export async function anexarVitrine(produtos) {
    if (!produtos.length) return produtos;
    const hoje = hojeBrasil();

    const [links] = await db.query(
        `SELECT l.product_id, c.id, c.name
           FROM product_category_links l
           JOIN product_categories c ON c.id = l.category_id
          WHERE l.product_id IN (?)
       ORDER BY l.position, c.name`,
        [produtos.map((p) => p.id)]
    );
    const campanhas = await campanhasValendo(hoje);

    for (const produto of produtos) {
        const meus = links.filter((l) => l.product_id === produto.id);
        produto.tags = meus.length ? meus.map((l) => l.name) : (produto.category ? [produto.category] : []);
        produto.tag_ids = meus.map((l) => l.id);

        produto.active = produto.active === undefined ? true : Boolean(Number(produto.active));
        produto.featured = Boolean(Number(produto.featured || 0));
        produto.is_new = Boolean(Number(produto.is_new || 0));
        produto.sold_out = Boolean(Number(produto.sold_out || 0));
        produto.promo_start = isoDia(produto.promo_start);
        produto.promo_end = isoDia(produto.promo_end);

        const normal = centavos(produto.price);
        let melhor = null;
        // Desconto (%) de campanha que o produto recebe POR CAUSA de cada etiqueta.
        // O site usa no filtro: uma campanha só de "Natal" não marca "Decoração",
        // mesmo que o produto tenha as duas. Campanha de todos os produtos vale em todas.
        const porEtiqueta = {};
        if (normal > 0) {
            for (const c of campanhas) {
                const pct = Number(c.discount_percent);
                meus.forEach((l) => {
                    if (Number(c.all_products) === 1 || c.tags.has(l.id)) {
                        porEtiqueta[l.name] = Math.max(porEtiqueta[l.name] || 0, Math.round(pct));
                    }
                });
            }
        }
        produto.tag_discounts = porEtiqueta;

        if (normal > 0) {
            if (produto.promo_price != null && centavos(produto.promo_price) < normal
                && noPeriodo(hoje, produto.promo_start, produto.promo_end)) {
                // Variações: o preço de oferta é o da mais barata; as outras levam o mesmo desconto
                melhor = { fator: centavos(produto.promo_price) / normal, preco: centavos(produto.promo_price), label: 'Oferta', fim: produto.promo_end };
            }
            for (const c of campanhas) {
                const vale = Number(c.all_products) === 1
                    || c.products.has(produto.id)
                    || produto.tag_ids.some((id) => c.tags.has(id));
                if (!vale) continue;
                const preco = Math.round(normal * (1 - Number(c.discount_percent) / 100));
                if (preco < normal && (!melhor || preco < melhor.preco)) {
                    melhor = { fator: 1 - Number(c.discount_percent) / 100, preco, label: c.name, fim: c.ends_on };
                }
            }
        }

        produto.sale_price = melhor ? reais(melhor.preco) : null;
        produto.sale_label = melhor?.label ?? null;
        produto.sale_ends = melhor?.fim ?? null;
        produto.discount_percent = melhor ? Math.round((1 - melhor.preco / normal) * 100) : null;
        produto.on_sale = Boolean(melhor);
        for (const variacao of produto.variations || []) {
            variacao.sale_price = melhor ? reais(Math.round(centavos(variacao.price) * melhor.fator)) : null;
        }
    }
    return produtos;
}

/* ---------- Cupons: validação (usada também pelo site) ---------- */

export function normalizarCodigo(valor) {
    return String(valor ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

// Devolve { cupom } ou { erro } para o código informado
export async function validarCupom(codigo) {
    const code = normalizarCodigo(codigo);
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return { erro: 'Cupom inválido' };

    const [[cupom]] = await db.query(
        `SELECT code, discount_type, value, max_uses, uses, active,
                DATE_FORMAT(starts_on, '%Y-%m-%d') AS starts_on,
                DATE_FORMAT(ends_on, '%Y-%m-%d') AS ends_on
           FROM coupons WHERE code = ?`,
        [code]
    );
    const hoje = hojeBrasil();
    if (!cupom || !Number(cupom.active)) return { erro: 'Cupom inválido' };
    if (cupom.starts_on && cupom.starts_on > hoje) return { erro: 'Esse cupom ainda não está valendo' };
    if (cupom.ends_on && cupom.ends_on < hoje) return { erro: 'Esse cupom já venceu' };
    if (cupom.max_uses != null && cupom.uses >= cupom.max_uses) return { erro: 'Esse cupom já foi usado o máximo de vezes' };

    return {
        cupom: {
            code: cupom.code,
            discount_type: cupom.discount_type,
            value: Number(cupom.value),
            ends_on: cupom.ends_on,
        }
    };
}

/* ============================================================
   Rotas do painel: /promocoes/campanhas e /promocoes/cupons
   ============================================================ */
const router = express.Router();

router.use(async (req, res, next) => {
    try {
        await garantirEstruturaVitrine();
        next();
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao preparar as promoções' });
    }
});

function lerId(valor) {
    return /^[1-9][0-9]{0,9}$/.test(String(valor)) ? Number(valor) : null;
}

function situacao(hoje, ativo, inicio, fim, esgotado = false) {
    if (!ativo) return 'pausada';
    if (inicio && inicio > hoje) return 'agendada';
    if (fim && fim < hoje) return 'encerrada';
    if (esgotado) return 'esgotado';
    return 'valendo';
}

/* ---------- Campanhas ---------- */

function lerCampanha(body) {
    const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.length > 80) return { error: 'Informe o nome da campanha (até 80 caracteres)' };

    const pct = Number(body.discount_percent);
    if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) return { error: 'O desconto precisa ser entre 0 e 100%' };

    const starts_on = lerData(body.starts_on);
    const ends_on = lerData(body.ends_on);
    if (starts_on === undefined || ends_on === undefined) return { error: 'Data inválida' };
    if (starts_on && ends_on && ends_on < starts_on) return { error: 'A campanha precisa terminar depois de começar' };

    const all_products = lerBool(body.all_products, 0);
    const ids = (lista) => Array.isArray(lista) ? [...new Set(lista.map(lerId).filter(Boolean))] : [];
    const tag_ids = all_products ? [] : ids(body.tag_ids);
    const product_ids = all_products ? [] : ids(body.product_ids);
    if (!all_products && !tag_ids.length && !product_ids.length) {
        return { error: 'Escolha em quais produtos ou etiquetas a campanha vale' };
    }

    return {
        values: {
            name, discount_percent: Math.round(pct * 100) / 100, starts_on, ends_on,
            active: lerBool(body.active, 1), all_products, tag_ids, product_ids
        }
    };
}

async function listarCampanhas() {
    const [campanhas] = await db.query(
        `SELECT id, name, discount_percent, active, all_products,
                DATE_FORMAT(starts_on, '%Y-%m-%d') AS starts_on,
                DATE_FORMAT(ends_on, '%Y-%m-%d') AS ends_on
           FROM promo_campaigns ORDER BY COALESCE(ends_on, '9999-12-31') DESC, id DESC`
    );
    const [alvos] = await db.query('SELECT campaign_id, target_type, target_id FROM promo_campaign_targets');
    const hoje = hojeBrasil();
    return campanhas.map((c) => ({
        ...c,
        discount_percent: Number(c.discount_percent),
        active: Boolean(c.active),
        all_products: Boolean(c.all_products),
        tag_ids: alvos.filter((a) => a.campaign_id === c.id && a.target_type === 'tag').map((a) => a.target_id),
        product_ids: alvos.filter((a) => a.campaign_id === c.id && a.target_type === 'product').map((a) => a.target_id),
        status: situacao(hoje, c.active, c.starts_on, c.ends_on),
    }));
}

async function gravarCampanha(id, v) {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const colunas = [v.name, v.discount_percent, v.starts_on, v.ends_on, v.active, v.all_products];
        if (id) {
            const [r] = await conn.query(
                `UPDATE promo_campaigns SET name = ?, discount_percent = ?, starts_on = ?, ends_on = ?,
                        active = ?, all_products = ? WHERE id = ?`,
                [...colunas, id]
            );
            if (!r.affectedRows) { await conn.rollback(); return null; }
            await conn.query('DELETE FROM promo_campaign_targets WHERE campaign_id = ?', [id]);
        } else {
            const [r] = await conn.query(
                `INSERT INTO promo_campaigns (name, discount_percent, starts_on, ends_on, active, all_products)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                colunas
            );
            id = r.insertId;
        }
        const alvos = [
            ...v.tag_ids.map((t) => [id, 'tag', t]),
            ...v.product_ids.map((p) => [id, 'product', p]),
        ];
        if (alvos.length) {
            await conn.query('INSERT INTO promo_campaign_targets (campaign_id, target_type, target_id) VALUES ?', [alvos]);
        }
        await conn.commit();
        return id;
    } catch (erro) {
        await conn.rollback().catch(() => {});
        throw erro;
    } finally {
        conn.release();
    }
}

router.get('/campanhas', async (req, res) => {
    try {
        res.json(await listarCampanhas());
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao buscar campanhas' });
    }
});

router.post('/campanhas', async (req, res) => {
    const { values, error } = lerCampanha(req.body);
    if (error) return res.status(400).json({ erro: error });
    try {
        const id = await gravarCampanha(null, values);
        res.status(201).json({ id, campaigns: await listarCampanhas() });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao salvar campanha' });
    }
});

router.put('/campanhas/:id', async (req, res) => {
    const id = lerId(req.params.id);
    if (!id) return res.status(404).json({ erro: 'Campanha não encontrada' });
    const { values, error } = lerCampanha(req.body);
    if (error) return res.status(400).json({ erro: error });
    try {
        if (!await gravarCampanha(id, values)) return res.status(404).json({ erro: 'Campanha não encontrada' });
        res.json({ id, campaigns: await listarCampanhas() });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao salvar campanha' });
    }
});

router.delete('/campanhas/:id', async (req, res) => {
    const id = lerId(req.params.id);
    if (!id) return res.status(404).json({ erro: 'Campanha não encontrada' });
    try {
        await db.query('DELETE FROM promo_campaign_targets WHERE campaign_id = ?', [id]);
        const [r] = await db.query('DELETE FROM promo_campaigns WHERE id = ?', [id]);
        if (!r.affectedRows) return res.status(404).json({ erro: 'Campanha não encontrada' });
        res.json({ campaigns: await listarCampanhas() });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao excluir campanha' });
    }
});

/* ---------- Cupons ---------- */

function lerCupom(body) {
    const code = normalizarCodigo(body?.code);
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) {
        return { error: 'O código precisa ter de 3 a 30 letras, números, - ou _ (ex: NATAL10)' };
    }

    const discount_type = body.discount_type === 'fixed' ? 'fixed' : 'percent';
    const value = Number(body.value);
    if (!Number.isFinite(value) || value <= 0 || (discount_type === 'percent' && value >= 100)) {
        return { error: discount_type === 'percent' ? 'O desconto precisa ser entre 0 e 100%' : 'Informe o valor do desconto em R$' };
    }

    const starts_on = lerData(body.starts_on);
    const ends_on = lerData(body.ends_on);
    if (starts_on === undefined || ends_on === undefined) return { error: 'Data inválida' };
    if (starts_on && ends_on && ends_on < starts_on) return { error: 'O cupom precisa vencer depois de começar' };

    let max_uses = null;
    if (body.max_uses !== undefined && body.max_uses !== null && body.max_uses !== '') {
        max_uses = Number(body.max_uses);
        if (!Number.isInteger(max_uses) || max_uses < 1 || max_uses > 1000000) {
            return { error: 'Limite de usos inválido' };
        }
    }

    return {
        values: {
            code, discount_type, value: reais(centavos(value)), starts_on, ends_on, max_uses,
            active: lerBool(body.active, 1)
        }
    };
}

async function listarCupons() {
    const [cupons] = await db.query(
        `SELECT id, code, discount_type, value, max_uses, uses, active,
                DATE_FORMAT(starts_on, '%Y-%m-%d') AS starts_on,
                DATE_FORMAT(ends_on, '%Y-%m-%d') AS ends_on
           FROM coupons ORDER BY id DESC`
    );
    const hoje = hojeBrasil();
    return cupons.map((c) => ({
        ...c,
        value: Number(c.value),
        active: Boolean(c.active),
        status: situacao(hoje, c.active, c.starts_on, c.ends_on, c.max_uses != null && c.uses >= c.max_uses),
    }));
}

router.get('/cupons', async (req, res) => {
    try {
        res.json(await listarCupons());
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao buscar cupons' });
    }
});

async function salvarCupom(req, res, id) {
    const { values: v, error } = lerCupom(req.body);
    if (error) return res.status(400).json({ erro: error });
    try {
        const colunas = [v.code, v.discount_type, v.value, v.starts_on, v.ends_on, v.max_uses, v.active];
        if (id) {
            const [r] = await db.query(
                `UPDATE coupons SET code = ?, discount_type = ?, value = ?, starts_on = ?, ends_on = ?,
                        max_uses = ?, active = ? WHERE id = ?`,
                [...colunas, id]
            );
            if (!r.affectedRows) return res.status(404).json({ erro: 'Cupom não encontrado' });
        } else {
            await db.query(
                `INSERT INTO coupons (code, discount_type, value, starts_on, ends_on, max_uses, active)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                colunas
            );
        }
        res.status(id ? 200 : 201).json({ coupons: await listarCupons() });
    } catch (erro) {
        if (erro.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: `Já existe o cupom ${v.code}` });
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao salvar cupom' });
    }
}

router.post('/cupons', (req, res) => salvarCupom(req, res, null));

router.put('/cupons/:id', (req, res) => {
    const id = lerId(req.params.id);
    if (!id) return res.status(404).json({ erro: 'Cupom não encontrado' });
    salvarCupom(req, res, id);
});

// Usos: a venda fecha no WhatsApp, então o uso é registrado aqui (+1 / -1)
router.post('/cupons/:id/usos', async (req, res) => {
    const id = lerId(req.params.id);
    const delta = Number(req.body?.delta) === -1 ? -1 : 1;
    if (!id) return res.status(404).json({ erro: 'Cupom não encontrado' });
    try {
        const [r] = await db.query('UPDATE coupons SET uses = GREATEST(0, uses + ?) WHERE id = ?', [delta, id]);
        if (!r.affectedRows) return res.status(404).json({ erro: 'Cupom não encontrado' });
        res.json({ coupons: await listarCupons() });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao registrar uso' });
    }
});

router.delete('/cupons/:id', async (req, res) => {
    const id = lerId(req.params.id);
    if (!id) return res.status(404).json({ erro: 'Cupom não encontrado' });
    try {
        const [r] = await db.query('DELETE FROM coupons WHERE id = ?', [id]);
        if (!r.affectedRows) return res.status(404).json({ erro: 'Cupom não encontrado' });
        res.json({ coupons: await listarCupons() });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao excluir cupom' });
    }
});

export default router;
