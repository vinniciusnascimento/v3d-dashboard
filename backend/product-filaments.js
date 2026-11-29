import db from './db.js';

// Gramas de filamento que uma unidade do produto gasta (sem cor nem material).
// O carretel é escolhido quando o pedido entra em "Imprimindo" (ver filament-usage.js).
// A coluna se cria sozinha, como makerworld_url.

let columnReady;
export function garantirColunaGramas() {
    if (!columnReady) {
        columnReady = db.query('ALTER TABLE products ADD COLUMN filament_grams INT NULL')
            .catch((err) => {
                if (err.code === 'ER_DUP_FIELDNAME') return;
                columnReady = null; // tenta de novo na próxima requisição
                throw err;
            });
    }
    return columnReady;
}

// Vazio = null (não cadastrado). Inteiro de 1 a 100000 = ok. Outro valor = undefined (inválido).
export function normalizarGramas(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const grams = Number(value);
    return Number.isInteger(grams) && grams >= 1 && grams <= 100000 ? grams : undefined;
}
