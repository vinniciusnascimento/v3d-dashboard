import db from './db.js';

// Funções de pedidos compartilhadas entre /orders e /budgets
// (um orçamento aprovado vira pedido usando exatamente as mesmas regras).

// Cada pedido pode conter vários produtos. A tabela é criada automaticamente.
let orderItemsReady;
export function garantirTabelaItens() {
    if (!orderItemsReady) {
        orderItemsReady = db.query(`CREATE TABLE IF NOT EXISTS order_items (
            id INT AUTO_INCREMENT PRIMARY KEY,
            order_id INT NOT NULL,
            product_id INT NULL,
            product_name VARCHAR(120) NOT NULL,
            quantity INT NOT NULL,
            unit_price DECIMAL(12,2) NULL,
            variation_id INT NULL,
            INDEX idx_order_items_order (order_id)
        )`).then(() => db.query('ALTER TABLE order_items ADD COLUMN variation_id INT NULL').catch(err => {
            if (err.code !== 'ER_DUP_FIELDNAME') throw err; // já existe
        })).catch(err => { orderItemsReady = null; throw err; });
    }
    return orderItemsReady;
}

export function validarItens(body) {
    const source = Array.isArray(body.items) ? body.items : [
        { name: body.product, quantity: body.quantity || 1,
          unit_price: body.price == null ? null : Number(body.price) / Number(body.quantity || 1) }
    ];
    if (!source.length || source.length > 100) return null;
    const items = source.map(item => ({
        product_id: item.product_id == null || item.product_id === '' ? null : Number(item.product_id),
        variation_id: item.variation_id == null || item.variation_id === '' ? null : Number(item.variation_id),
        name: String(item.name || item.product_name || '').trim(),
        quantity: Number(item.quantity),
        unit_price: item.unit_price === '' || item.unit_price == null ? null : Number(item.unit_price)
    }));
    if (items.some(item => !item.name || item.name.length > 120 || !Number.isInteger(item.quantity) ||
            item.quantity < 1 || item.quantity > 100000 ||
            (item.product_id !== null && (!Number.isInteger(item.product_id) || item.product_id < 1)) ||
            (item.variation_id !== null && (!Number.isInteger(item.variation_id) || item.variation_id < 1 || item.product_id === null)) ||
            (item.unit_price !== null && (!Number.isFinite(item.unit_price) || item.unit_price < 0 || item.unit_price > 99999999)))) return null;
    return items;
}

export function resumoItens(items) {
    return {
        product: items.map(i => i.name).join(', ').slice(0, 120),
        quantity: items.reduce((sum, i) => sum + i.quantity, 0),
        price: items.some(i => i.unit_price === null) ? null :
            Math.round(items.reduce((sum, i) => sum + Math.round(i.unit_price * 100) * i.quantity, 0)) / 100
    };
}

export async function gravarItens(conn, id, items) {
    await conn.query('DELETE FROM order_items WHERE order_id = ?', [id]);
    for (const item of items) {
        await conn.query(`INSERT INTO order_items (order_id, product_id, variation_id, product_name, quantity, unit_price)
                          VALUES (?, ?, ?, ?, ?, ?)`, [id, item.product_id, item.variation_id ?? null, item.name, item.quantity, item.unit_price]);
    }
}

export async function juntarItens(orders) {
    if (!orders.length) return orders;
    const ids = orders.map(o => o.id);
    const placeholders = ids.map(() => '?').join(',');
    const [rows] = await db.query(`SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id`, ids);
    const byOrder = new Map();
    for (const item of rows) {
        if (!byOrder.has(item.order_id)) byOrder.set(item.order_id, []);
        byOrder.get(item.order_id).push({ product_id: item.product_id, variation_id: item.variation_id, name: item.product_name,
            quantity: item.quantity, unit_price: item.unit_price });
    }
    for (const order of orders) {
        order.items = byOrder.get(order.id) || [{ name: order.product,
            quantity: Number(order.quantity) || 1,
            unit_price: order.price == null ? null : Number(order.price) / (Number(order.quantity) || 1), product_id: null }];
    }
    return orders;
}

const LOCK_NUMERO_PEDIDO = 'v3d_order_number';

// Cria um pedido na coluna "Aguardando". Deve rodar dentro de uma transação em `conn`;
// quem chama precisa liberar o lock depois com liberarNumeroPedido(conn).
export async function inserirPedido(conn, { customer, items, deadline, notes, pagamento, parcelas }) {
    const resumo = resumoItens(items);
    // Serializa o cálculo do número sequencial para evitar duplicidade entre pedidos simultâneos.
    await conn.query('SELECT GET_LOCK(?, 10) AS acquired', [LOCK_NUMERO_PEDIDO]);
    const [[{ nextNumber }]] = await conn.query('SELECT COALESCE(MAX(number), 0) + 1 AS nextNumber FROM orders');
    const [[{ nextPosition }]] = await conn.query("SELECT COALESCE(MAX(position), -1) + 1 AS nextPosition FROM orders WHERE status = 'aguardando'");
    const [result] = await conn.query(`INSERT INTO orders
        (number, customer, product, quantity, price, status, deadline, notes, position, payment_method, installments)
        VALUES (?, ?, ?, ?, ?, 'aguardando', ?, ?, ?, ?, ?)`,
        [nextNumber, customer, resumo.product, resumo.quantity, resumo.price,
         deadline || null, notes || null, nextPosition, pagamento, parcelas]);
    await gravarItens(conn, result.insertId, items);
    return { id: result.insertId, number: nextNumber };
}

export function liberarNumeroPedido(conn) {
    return conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NUMERO_PEDIDO]).catch(() => {});
}
