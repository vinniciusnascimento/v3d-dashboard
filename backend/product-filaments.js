import db from './db.js';

// Filamento que uma unidade do produto gasta, só em gramas (sem cor nem material).
// Peças com mais de um filamento têm uma parte para cada: [40, 10] = Filamento 1
// com 40 g e Filamento 2 com 10 g. O carretel de cada parte é escolhido quando o
// pedido entra em "Imprimindo" (ver filament-usage.js).
//
// filament_parts guarda a lista em JSON; filament_grams guarda o total (produtos
// cadastrados antes da lista só têm o total, que vira uma parte só).
// As colunas se criam sozinhas, como makerworld_url.

export const MAX_PARTES = 10;

function addColumn(sql) {
    return db.query(sql).catch((err) => {
        if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    });
}

let columnsReady;
export function garantirColunaGramas() {
    if (!columnsReady) {
        columnsReady = Promise.all([
            addColumn('ALTER TABLE products ADD COLUMN filament_grams INT NULL'),
            addColumn('ALTER TABLE products ADD COLUMN filament_parts VARCHAR(255) NULL'),
            addColumn('ALTER TABLE products ADD COLUMN print_minutes INT NULL'),
        ]).catch((err) => {
            columnsReady = null; // tenta de novo na próxima requisição
            throw err;
        });
    }
    return columnsReady;
}

const gramaValida = (g) => Number.isInteger(g) && g >= 1 && g <= 100000;

// Aceita array ou JSON ("[40,10]"). Vazio = [] (não cadastrado). Inválido = undefined.
export function normalizarPartes(value) {
    if (value === undefined || value === null || String(value).trim() === '') return [];
    let list = value;
    if (typeof list === 'string') {
        try { list = JSON.parse(list); } catch { return undefined; }
    }
    if (!Array.isArray(list) || list.length > MAX_PARTES) return undefined;
    const parts = list.map(Number);
    return parts.every(gramaValida) ? parts : undefined;
}

// Lê o corpo do cadastro/edição. Devolve { parts } ou { error }; parts null = campo ausente.
export function lerPartes(body) {
    if (body.filament_parts !== undefined) {
        const parts = normalizarPartes(body.filament_parts);
        return parts === undefined ? { error: true } : { parts };
    }
    if (body.filament_grams !== undefined) { // cliente antigo: um total só
        const text = String(body.filament_grams ?? '').trim();
        if (!text) return { parts: [] };
        const grams = Number(text);
        return gramaValida(grams) ? { parts: [grams] } : { error: true };
    }
    return { parts: null };
}

// Tempo de impressão de uma unidade, em minutos (usado pela IA da Ordem de impressão).
// Devolve { minutes } (null = apagar), { keep: true } sem o campo, ou { error }.
export function lerTempo(body) {
    if (body.print_minutes === undefined) return { keep: true };
    const text = String(body.print_minutes ?? '').trim();
    if (!text) return { minutes: null };
    const minutes = Number(text);
    return Number.isInteger(minutes) && minutes >= 1 && minutes <= 100000 ? { minutes } : { error: true };
}

// Valores das colunas para gravar: { json, total }.
export function colunasPartes(parts) {
    return parts.length
        ? { json: JSON.stringify(parts), total: parts.reduce((sum, g) => sum + g, 0) }
        : { json: null, total: null };
}

// Lista de partes de um produto lido do banco.
export function partesDoProduto(row) {
    const parts = normalizarPartes(row?.filament_parts);
    if (parts?.length) return parts;
    return gramaValida(Number(row?.filament_grams)) ? [Number(row.filament_grams)] : [];
}
