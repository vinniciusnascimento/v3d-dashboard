import db from './db.js';
import { normalizarPartes, partesDoProduto } from './product-filaments.js';

/* ============================================================
   Variações do produto (ex.: 3,5cm e 10cm)

   Cada uma tem preço, lucro, filamento e tempo próprios. Produto com
   variações só entra no pedido com uma delas escolhida. Os campos do
   próprio produto copiam a variação mais barata (o "a partir de").
   Variação retirada do cadastro fica com removed = 1: os pedidos que já
   a usam continuam com o filamento, o tempo e o lucro certos.
   ============================================================ */

const MAX_VARIACOES = 20;
const MAX_NOME = 40;

let tabelaPronta = null;
export function garantirTabelaVariacoes() {
    if (!tabelaPronta) {
        tabelaPronta = db.query(`CREATE TABLE IF NOT EXISTS product_variations (
            id INT AUTO_INCREMENT PRIMARY KEY,
            product_id INT NOT NULL,
            name VARCHAR(${MAX_NOME}) NOT NULL,
            price DECIMAL(10, 2) NOT NULL,
            profit DECIMAL(10, 2) NULL,
            filament_parts VARCHAR(255) NULL,
            print_minutes INT NULL,
            position INT NOT NULL DEFAULT 0,
            removed TINYINT(1) NOT NULL DEFAULT 0,
            KEY idx_variations_product (product_id)
        ) DEFAULT CHARSET = utf8mb4`).catch((erro) => {
            tabelaPronta = null; // tenta de novo na próxima requisição
            throw erro;
        });
    }
    return tabelaPronta;
}

const vazio = (valor) => valor === undefined || valor === null || String(valor).trim() === '';

// Lê o campo "variations" (JSON) do cadastro/edição.
// Devolve { error } ou { list }; list null = campo ausente (mantém as atuais).
export function lerVariacoes(body) {
    if (body.variations === undefined) return { list: null };
    let origem;
    try { origem = JSON.parse(body.variations); } catch { origem = null; }
    if (!Array.isArray(origem)) return { error: 'Variações inválidas' };
    if (origem.length > MAX_VARIACOES) return { error: `Use no máximo ${MAX_VARIACOES} variações por produto` };

    const list = [];
    const nomes = new Set();
    for (const item of origem) {
        const name = String(item?.name ?? '').trim().replace(/\s+/g, ' ');
        if (!name || name.length > MAX_NOME) return { error: `Cada variação precisa de um nome com até ${MAX_NOME} caracteres` };
        if (nomes.has(name.toLowerCase())) return { error: `A variação "${name}" está repetida` };
        nomes.add(name.toLowerCase());

        const price = vazio(item.price) ? NaN : Math.round(Number(item.price) * 100) / 100;
        if (!(price > 0 && price <= 99999999)) return { error: `Informe o preço da variação "${name}"` };
        const profit = vazio(item.profit) ? null : Math.round(Number(item.profit) * 100) / 100;
        if (profit !== null && !(profit >= 0 && profit <= 99999999)) return { error: `Informe um lucro válido na variação "${name}"` };
        const parts = normalizarPartes(item.filament_parts);
        if (parts === undefined) return { error: `Filamento inválido na variação "${name}"` };
        const minutes = vazio(item.print_minutes) ? null : Number(item.print_minutes);
        if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 100000)) {
            return { error: `Tempo de impressão inválido na variação "${name}"` };
        }
        const id = Number.isInteger(item.id) && item.id > 0 ? item.id : null;
        list.push({ id, name, price, profit, parts, minutes });
    }
    return { list };
}

// Com variações, os campos do produto passam a ser os da mais barata.
export function copiarMaisBarata(body, list) {
    if (!list?.length) return;
    const menor = list.reduce((a, b) => (b.price < a.price ? b : a));
    body.price = String(menor.price);
    body.profit = menor.profit === null ? '' : String(menor.profit);
    body.filament_parts = JSON.stringify(menor.parts);
    body.print_minutes = menor.minutes === null ? '' : String(menor.minutes);
}

export async function gravarVariacoes(conn, productId, list) {
    if (!list) return;
    const [atuais] = await conn.query('SELECT id FROM product_variations WHERE product_id = ? AND removed = 0', [productId]);
    const existentes = new Set(atuais.map((v) => v.id));
    for (const [position, v] of list.entries()) {
        const valores = [v.name, v.price, v.profit, v.parts.length ? JSON.stringify(v.parts) : null, v.minutes, position];
        if (existentes.delete(v.id)) {
            await conn.query(
                `UPDATE product_variations
                    SET name = ?, price = ?, profit = ?, filament_parts = ?, print_minutes = ?, position = ?
                  WHERE id = ?`,
                [...valores, v.id]
            );
        } else {
            await conn.query(
                `INSERT INTO product_variations (name, price, profit, filament_parts, print_minutes, position, product_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [...valores, productId]
            );
        }
    }
    if (existentes.size) {
        await conn.query('UPDATE product_variations SET removed = 1 WHERE id IN (?)', [[...existentes]]);
    }
}

// Coloca `variations` em cada produto ([] quando não tem)
export async function anexarVariacoes(produtos) {
    if (!produtos.length) return produtos;
    const [linhas] = await db.query(
        `SELECT id, product_id, name, price, profit, filament_parts, print_minutes
           FROM product_variations
          WHERE removed = 0 AND product_id IN (?)
       ORDER BY position, id`,
        [produtos.map((p) => p.id)]
    );
    const porProduto = new Map(produtos.map((p) => [p.id, []]));
    for (const { product_id, ...variacao } of linhas) {
        porProduto.get(product_id).push({ ...variacao, filament_parts: partesDoProduto(variacao) });
    }
    for (const produto of produtos) produto.variations = porProduto.get(produto.id);
    return produtos;
}

// Produto com variações precisa de uma escolhida. Devolve a mensagem de erro ou null.
// `atuais`: itens que o pedido já tinha; eles continuam valendo como estão
// (pedido antigo sem variação, ou variação que saiu do cadastro).
export async function conferirVariacoes(items, atuais = []) {
    const chave = (item) => `${item.product_id}:${item.variation_id ?? ''}`;
    const jaTinha = new Set(atuais.map(chave));
    const conferir = items.filter((item) => item.product_id !== null && !jaTinha.has(chave(item)));
    if (!conferir.length) return null;

    const [linhas] = await db.query(
        'SELECT id, product_id FROM product_variations WHERE removed = 0 AND product_id IN (?)',
        [conferir.map((item) => item.product_id)]
    );
    for (const item of conferir) {
        const opcoes = linhas.filter((v) => v.product_id === item.product_id);
        if (item.variation_id === null) {
            if (opcoes.length) return `Escolha a variação de "${item.name}"`;
        } else if (!opcoes.some((v) => v.id === item.variation_id)) {
            return `A variação escolhida em "${item.name}" não existe mais. Escolha outra.`;
        }
    }
    return null;
}
