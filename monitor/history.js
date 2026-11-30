// Histórico de impressões e avisos, salvo em um JSON local.
// Conta só o que acontece a partir do momento em que o painel está rodando.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const MAX_REGISTROS = 2000;
const MAX_AVISOS = 200;

export class History extends EventEmitter {
    constructor(file) {
        super();
        this.file = file;
        this.data = { registros: [], ativos: {}, avisos: [], desde: Date.now() };
        try {
            Object.assign(this.data, JSON.parse(fs.readFileSync(file, 'utf8')));
        } catch { /* primeira execução */ }
    }

    ativo(printerId) { return this.data.ativos[printerId] ?? null; }

    iniciar(printerId, job) {
        this.data.ativos[printerId] = { id: `${printerId}-${job.inicio}`, impressoraId: printerId, ...job };
        this.salvar();
        return this.data.ativos[printerId];
    }

    atualizar(printerId, changes) {
        const job = this.data.ativos[printerId];
        if (!job) return;
        const mudou = Object.entries(changes).some(([k, v]) => JSON.stringify(job[k]) !== JSON.stringify(v));
        if (!mudou) return;
        Object.assign(job, changes);
        this.salvar(false);
    }

    finalizar(printerId, resultado, extra = {}) {
        const job = this.data.ativos[printerId];
        if (!job) return;
        delete this.data.ativos[printerId];
        const fim = Date.now();
        const { chave, ...registro } = job;
        this.data.registros.unshift({ ...registro, ...extra, resultado, fim, duracaoSeg: Math.round((fim - job.inicio) / 1000) });
        this.data.registros.length = Math.min(this.data.registros.length, MAX_REGISTROS);
        this.salvar();
    }

    aviso(aviso) {
        const item = { id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`, em: Date.now(), ...aviso };
        this.data.avisos.unshift(item);
        this.data.avisos.length = Math.min(this.data.avisos.length, MAX_AVISOS);
        this.salvar(false);
        return item;
    }

    publico() {
        return {
            desde: this.data.desde,
            registros: this.data.registros,
            ativos: Object.values(this.data.ativos).map(({ chave, ...job }) => job),
        };
    }

    // Grava com atraso curto (várias atualizações por segundo durante a impressão).
    salvar(avisar = true) {
        if (avisar) this.emit('change');
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.gravar(), 2000);
    }

    gravar() {
        clearTimeout(this.timer);
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
        fs.renameSync(tmp, this.file);
    }
}
