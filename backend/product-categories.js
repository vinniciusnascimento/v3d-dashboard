import express from 'express';
import db from './db.js';
import { garantirEstruturaVitrine } from './promotions.js';

// Categorias de produto. A tabela se cria sozinha; quando é criada recebe as
// categorias antigas (que eram fixas no front) e as que os produtos já usam.
const CATEGORIAS_INICIAIS = ['Chaveiros', 'Decoração', 'Personalizados'];
const TAMANHO_MAXIMO = 60;

let tabelaPronta = null;
export function garantirTabelaCategorias() {
    if (!tabelaPronta) {
        tabelaPronta = (async () => {
            // Só preenche na criação: se a pessoa excluir todas, elas não voltam
            const [existe] = await db.query("SHOW TABLES LIKE 'product_categories'");
            if (existe.length) return;

            await db.query(`CREATE TABLE IF NOT EXISTS product_categories (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(${TAMANHO_MAXIMO}) NOT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_product_categories_name (name)
            ) DEFAULT CHARSET = utf8mb4`);

            await db.query(
                'INSERT IGNORE INTO product_categories (name) VALUES ?',
                [CATEGORIAS_INICIAIS.map((nome) => [nome])]
            );
            await db.query(
                `INSERT IGNORE INTO product_categories (name)
                 SELECT DISTINCT LEFT(TRIM(category), ${TAMANHO_MAXIMO}) FROM products
                  WHERE category IS NOT NULL AND TRIM(category) <> ''`
            );
        })().catch((erro) => {
            tabelaPronta = null; // tenta de novo na próxima requisição
            throw erro;
        });
    }
    return tabelaPronta;
}

// { id, name, products }: products = quantos produtos usam a categoria
async function listarCategorias() {
    const [linhas] = await db.query(
        `SELECT c.id, c.name, COUNT(p.product_id) AS products
           FROM product_categories c
      LEFT JOIN product_category_links p ON p.category_id = c.id
       GROUP BY c.id, c.name
       ORDER BY c.name`
    );
    return linhas.map((linha) => ({ id: linha.id, name: linha.name, products: Number(linha.products) }));
}

function lerNome(body) {
    const nome = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    return nome && nome.length <= TAMANHO_MAXIMO ? nome : null;
}

function lerId(valor) {
    return /^[1-9][0-9]{0,9}$/.test(valor) ? Number(valor) : null;
}

const ERRO_NOME = `Informe o nome da etiqueta (até ${TAMANHO_MAXIMO} caracteres)`;

const router = express.Router();

router.use(async (req, res, next) => {
    try {
        await garantirTabelaCategorias();
        await garantirEstruturaVitrine();   // tabela que liga produtos e etiquetas
        next();
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao carregar etiquetas' });
    }
});

router.get('/', async (req, res) => {
    try {
        res.json(await listarCategorias());
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao buscar etiquetas' });
    }
});

router.post('/', async (req, res) => {
    const nome = lerNome(req.body);
    if (!nome) return res.status(400).json({ erro: ERRO_NOME });

    try {
        // Se já existe (sem diferenciar maiúsculas), devolve a que já está cadastrada
        const [resultado] = await db.query('INSERT IGNORE INTO product_categories (name) VALUES (?)', [nome]);
        const [[existente]] = await db.query('SELECT name FROM product_categories WHERE name = ?', [nome]);

        res.status(resultado.affectedRows ? 201 : 200).json({
            name: existente?.name ?? nome,
            created: Boolean(resultado.affectedRows),
            categories: await listarCategorias()
        });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao salvar etiqueta' });
    }
});

// Renomeia e leva junto os produtos que usavam o nome antigo
router.put('/:id', async (req, res) => {
    const id = lerId(req.params.id);
    const nome = lerNome(req.body);
    if (!id) return res.status(404).json({ erro: 'Etiqueta não encontrada' });
    if (!nome) return res.status(400).json({ erro: ERRO_NOME });

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [[atual]] = await conn.query('SELECT name FROM product_categories WHERE id = ? FOR UPDATE', [id]);
        if (!atual) {
            await conn.rollback();
            return res.status(404).json({ erro: 'Etiqueta não encontrada' });
        }

        const [[outra]] = await conn.query(
            'SELECT name FROM product_categories WHERE name = ? AND id <> ?', [nome, id]
        );
        if (outra) {
            await conn.rollback();
            return res.status(409).json({ erro: `Já existe a etiqueta "${outra.name}"` });
        }

        await conn.query('UPDATE product_categories SET name = ? WHERE id = ?', [nome, id]);
        // Sem diferenciar maiúsculas, como o índice da tabela: "chaveiros" também vira o nome novo
        await conn.query('UPDATE products SET category = ? WHERE category = ?', [nome, atual.name]);
        await conn.commit();

        res.json({ name: nome, previous: atual.name, categories: await listarCategorias() });
    } catch (erro) {
        await conn.rollback().catch(() => {});
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao renomear etiqueta' });
    } finally {
        conn.release();
    }
});

// Só exclui se nenhum produto usar a categoria
router.delete('/:id', async (req, res) => {
    const id = lerId(req.params.id);
    if (!id) return res.status(404).json({ erro: 'Etiqueta não encontrada' });

    try {
        const [[categoria]] = await db.query('SELECT name FROM product_categories WHERE id = ?', [id]);
        if (!categoria) return res.status(404).json({ erro: 'Etiqueta não encontrada' });

        const [[{ total }]] = await db.query(
            'SELECT COUNT(*) AS total FROM product_category_links WHERE category_id = ?', [id]
        );
        if (Number(total) > 0) {
            const qtd = Number(total);
            return res.status(409).json({
                erro: `"${categoria.name}" está em ${qtd} ${qtd === 1 ? 'produto' : 'produtos'}. Tire a etiqueta ${qtd === 1 ? 'dele' : 'deles'} antes de excluir.`
            });
        }

        await db.query('DELETE FROM product_categories WHERE id = ?', [id]);
        res.json({ categories: await listarCategorias() });
    } catch (erro) {
        console.error(erro);
        res.status(500).json({ erro: 'Erro ao excluir etiqueta' });
    }
});

export default router;
