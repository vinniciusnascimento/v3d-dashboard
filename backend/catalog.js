import express from 'express';
import db from './db.js';
import { garantirTabelaVariacoes, anexarVariacoes } from './product-variations.js';
import { garantirEstruturaVitrine, anexarVitrine, validarCupom } from './promotions.js';
import { siteParaClientes } from './site.js';

const catalog = express.Router();
const storeOrigin = 'https://site-v3d.vercel.app';
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

// Desenvolvimento local: http://localhost ou http://127.0.0.1, em qualquer porta.
const localOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

function isAllowedOrigin(origin) {
    return origin === storeOrigin || localOrigin.test(origin || '');
}

function allowStoreOrigin(req, res) {
    res.vary('Origin');
    const origin = req.get('Origin');
    if (!isAllowedOrigin(origin)) return false;
    res.set('Access-Control-Allow-Origin', origin);
    return true;
}

function fromAllowedReferer(req) {
    try {
        return isAllowedOrigin(new URL(req.get('Referer')).origin);
    } catch {
        return false;
    }
}

catalog.get('/produtos', async (req, res, next) => {
    if (!allowStoreOrigin(req, res)) return next();

    await garantirEstruturaVitrine();
    await garantirTabelaVariacoes();
    // Inativos não aparecem no site. Destaques vêm primeiro.
    const [products] = await db.execute(`
        SELECT p.id, p.name, p.category, p.\`desc\`,
               p.size, p.material, p.price,
               p.featured, p.is_new, p.sold_out,
               p.promo_price, p.promo_start, p.promo_end,
               (pi.product_id IS NOT NULL) AS has_image,
               CASE WHEN pi.product_id IS NOT NULL THEN 'catalogo' END AS image
        FROM products p
        LEFT JOIN product_images pi ON pi.product_id = p.id
        WHERE p.active = 1
        ORDER BY p.featured DESC, p.id DESC
    `);
    await anexarVariacoes(products);
    await anexarVitrine(products);
    for (const product of products) {
        // O site não precisa dos dados internos da oferta, só do preço final
        delete product.promo_price;
        delete product.promo_start;
        delete product.promo_end;
        delete product.tag_ids;
        delete product.active;
        // Lucro, filamento e tempo são internos
        product.variations = product.variations.map(({ id, name, price, sale_price }) => ({ id, name, price, sale_price }));
    }
    res.json(products);
});

// Site: ordem das seções, banners e textos da página inicial (editor do painel)
catalog.get('/site', async (req, res, next) => {
    if (!allowStoreOrigin(req, res)) return next();
    res.json(await siteParaClientes());
});

// Site: confere um cupom antes de mandar o pedido pelo WhatsApp
catalog.get('/cupons/:code', async (req, res, next) => {
    if (!allowStoreOrigin(req, res)) return next();

    await garantirEstruturaVitrine();
    const { cupom, erro } = await validarCupom(req.params.code);
    if (erro) return res.status(404).json({ erro });
    res.json(cupom);
});

catalog.get('/produtos/:id/imagem', async (req, res, next) => {
    const fromStore = allowStoreOrigin(req, res);
    // Imagens carregadas por <img> podem chegar s? com Referer.
    if (!fromStore && !fromAllowedReferer(req)) return next();

    if (!/^[1-9][0-9]{0,9}$/.test(req.params.id)) return res.sendStatus(404);

    const [[image]] = await db.execute(`
        SELECT pi.mime, pi.data
        FROM product_images pi
        JOIN products p ON p.id = pi.product_id
        WHERE p.id = ?
    `, [req.params.id]);

    if (!image || !imageTypes.has(image.mime)) return res.sendStatus(404);
    res.set('Content-Type', image.mime);
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(image.data);
});

export default catalog;
