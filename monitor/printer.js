// Conexão com uma Bambu Lab A1 pela rede local (modo LAN).
// Status chega por MQTT (porta 8883) e a câmera por um socket TLS na porta 6000.
import { EventEmitter } from 'node:events';
import tls from 'node:tls';
import mqtt from 'mqtt';

const CANCELADA = 0x0300400C; // print_error quando a impressão é cancelada
const ESTADOS_ATIVOS = new Set(['RUNNING', 'PREPARE', 'SLICING', 'PAUSE']);
const NIVEIS_HMS = { 1: 'fatal', 2: 'grave', 3: 'atencao', 4: 'info' };

const hex = (n, size = 8) => (Number(n) >>> 0).toString(16).toUpperCase().padStart(size, '0');

// Junta uma atualização parcial no estado acumulado.
// A A1 manda só o que mudou; listas com "id" (AMS, bandejas) são mescladas item a item.
function merge(target, source) {
    for (const [key, value] of Object.entries(source)) {
        if (Array.isArray(value)) {
            const old = Array.isArray(target[key]) ? target[key] : [];
            const byId = value.length > 0 && value.every((item) => item && typeof item === 'object' && 'id' in item);
            if (byId) {
                // Atualiza os itens que vieram e mantém os outros (ex.: só uma bandeja do AMS mudou).
                const merged = old.map((o) => {
                    const item = value.find((v) => v.id === o?.id);
                    return item ? merge(structuredClone(o), item) : o;
                });
                for (const item of value) if (!old.some((o) => o?.id === item.id)) merged.push(merge({}, item));
                target[key] = merged;
            } else {
                target[key] = value;
            }
        } else if (value && typeof value === 'object') {
            if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
            merge(target[key], value);
        } else {
            target[key] = value;
        }
    }
    return target;
}

function corDaBandeja(tray) {
    const raw = String(tray?.tray_color ?? '');
    return /^[0-9a-f]{6}/i.test(raw) ? `#${raw.slice(0, 6).toUpperCase()}` : null;
}

function slot(tray, label, index, trayNow) {
    const tipo = tray?.tray_type || '';
    const remain = Number(tray?.remain);
    return {
        label,
        vazio: !tipo,
        tipo,
        nome: tray?.tray_sub_brands || tipo,
        cor: corDaBandeja(tray),
        restante: Number.isFinite(remain) && remain >= 0 ? remain : null,
        ativo: String(index) === String(trayNow),
    };
}

function descreverErro(code) {
    if (!code) return null;
    if (code === CANCELADA) return { codigo: '0300-400C', texto: 'Impressão cancelada' };
    const h = hex(code);
    return { codigo: `${h.slice(0, 4)}-${h.slice(4)}`, texto: 'A impressora informou um erro. Veja a mensagem na tela da A1.' };
}

export class Printer extends EventEmitter {
    constructor({ id, nome, ip, serial, codigo }, history, { demo = false } = {}) {
        super();
        Object.assign(this, { id, nome, ip, serial: String(serial ?? '').toUpperCase(), codigo: String(codigo ?? ''), history, demo });
        this.raw = {};
        this.online = false;
        this.conectando = !demo;
        this.erroConexao = null;
        this.atualizadoEm = null;
        this.ready = false;
        this.statusAnterior = null;
        this.camera = demo ? null : new Camera(this);
    }

    start() {
        if (this.demo) return;
        this.client = mqtt.connect(`mqtts://${this.ip}:8883`, {
            username: 'bblp',
            password: this.codigo,
            clientId: `v3d-monitor-${Math.random().toString(16).slice(2, 10)}`,
            rejectUnauthorized: false, // a A1 usa certificado próprio
            reconnectPeriod: 5000,
            connectTimeout: 10_000,
            keepalive: 30,
        });

        this.client.on('connect', () => {
            clearTimeout(this.offlineTimer);
            this.online = true;
            this.conectando = false;
            this.erroConexao = null;
            this.client.subscribe(`device/${this.serial}/report`);
            this.pushall();
            this.changed();
        });
        this.client.on('message', (topic, payload) => {
            try { this.ingest(JSON.parse(payload.toString())); } catch { /* mensagem que não é JSON */ }
        });
        this.client.on('error', (error) => {
            this.erroConexao = error.code === 5 || /not authorized/i.test(error.message)
                ? 'Código de acesso recusado pela impressora'
                : `Sem conexão (${error.code ?? error.message})`;
            this.changed();
        });
        this.client.on('close', () => {
            // Espera um pouco antes de marcar offline para não piscar a cada reconexão.
            clearTimeout(this.offlineTimer);
            this.offlineTimer = setTimeout(() => this.ficouOffline(), 20_000);
        });

        // Ressincroniza o estado completo de tempos em tempos.
        this.pushTimer = setInterval(() => this.pushall(), 10 * 60_000);
    }

    pushall() {
        if (!this.client?.connected) return;
        this.client.publish(`device/${this.serial}/request`, JSON.stringify({
            pushing: { sequence_id: String(Date.now()), command: 'pushall', version: 1, push_target: 1 },
        }));
    }

    ficouOffline() {
        if (!this.online) return;
        const estavaImprimindo = this.statusAnterior === 'imprimindo';
        this.online = false;
        this.conectando = true;
        if (estavaImprimindo) {
            this.emit('aviso', { tipo: 'erro', titulo: 'Conexão perdida', texto: 'A impressora parou de responder durante a impressão.' });
        }
        this.changed();
    }

    // Recebe uma mensagem do MQTT (ou do modo demonstração).
    ingest(message) {
        if (!message?.print) return;
        merge(this.raw, message.print);
        this.online = true;
        this.conectando = false;
        this.atualizadoEm = Date.now();
        if (!this.ready && this.raw.gcode_state && 'subtask_name' in this.raw) this.ready = true;
        if (this.ready) {
            this.acompanharTrabalho();
            this.verificarAvisos();
        }
        this.changed();
    }

    changed() { this.emit('update'); }

    status() {
        const p = this.raw;
        if (!this.online) return { status: 'offline', texto: this.conectando ? 'Conectando…' : 'Offline' };
        const erro = Number(p.print_error) || 0;
        switch (p.gcode_state) {
            case 'RUNNING': return { status: 'imprimindo', texto: 'Imprimindo' };
            case 'PREPARE':
            case 'SLICING': return { status: 'imprimindo', texto: 'Preparando' };
            case 'PAUSE': return erro && erro !== CANCELADA
                ? { status: 'erro', texto: 'Pausada por erro' }
                : { status: 'pausada', texto: 'Pausada' };
            case 'FINISH': return { status: 'concluida', texto: 'Concluída' };
            case 'FAILED': return erro === CANCELADA
                ? { status: 'parada', texto: 'Cancelada' }
                : { status: 'erro', texto: 'Falhou' };
            case undefined: return { status: 'offline', texto: 'Aguardando dados…' };
            default: return { status: 'parada', texto: 'Parada' };
        }
    }

    arquivo() {
        const p = this.raw;
        const nome = p.subtask_name || String(p.gcode_file ?? '').split('/').pop() || '';
        return nome.replace(/\.(gcode|3mf)$/i, '');
    }

    slots() {
        const p = this.raw;
        const trayNow = p.ams?.tray_now;
        const ams = (p.ams?.ams ?? []).flatMap((unit, u) => (unit.tray ?? []).map((tray, t) => {
            const amsId = Number(unit.id ?? u);
            const trayId = Number(tray.id ?? t);
            return slot(tray, `${String.fromCharCode(65 + amsId)}${trayId + 1}`, amsId * 4 + trayId, trayNow);
        }));
        const externo = p.vt_tray ? slot(p.vt_tray, 'Externo', 254, trayNow) : null;
        // Sem AMS, o carretel externo é o único que pode estar em uso.
        if (externo && !ams.length && !externo.vazio && ESTADOS_ATIVOS.has(p.gcode_state)) externo.ativo = true;
        return { ams, externo };
    }

    hms() {
        return (this.raw.hms ?? []).map(({ attr, code }) => {
            const full = hex(attr) + hex(code);
            const codigo = full.match(/.{4}/g).join('_');
            return {
                codigo,
                nivel: NIVEIS_HMS[(Number(code) >>> 16) & 0xF] ?? 'atencao',
                link: `https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/${codigo}`,
            };
        });
    }

    snapshot() {
        const p = this.raw;
        const { status, texto } = this.status();
        const ativo = ESTADOS_ATIVOS.has(p.gcode_state) && this.online;
        const restante = Number(p.mc_remaining_time);
        const temp = (atual, alvo) => ({
            atual: Number.isFinite(Number(atual)) ? Math.round(Number(atual)) : null,
            alvo: Number(alvo) > 0 ? Math.round(Number(alvo)) : null,
        });
        const erro = Number(p.print_error) || 0;
        return {
            id: this.id,
            nome: this.nome,
            online: this.online,
            erroConexao: this.online ? null : this.erroConexao,
            status,
            statusTexto: texto,
            arquivo: this.arquivo(),
            progresso: Number.isFinite(Number(p.mc_percent)) ? Number(p.mc_percent) : null,
            camada: Number(p.layer_num) || 0,
            totalCamadas: Number(p.total_layer_num) || 0,
            restanteMin: ativo && Number.isFinite(restante) ? restante : null,
            terminoPrevisto: ativo && Number.isFinite(restante) && restante > 0 ? Date.now() + restante * 60_000 : null,
            bico: temp(p.nozzle_temper, p.nozzle_target_temper),
            mesa: temp(p.bed_temper, p.bed_target_temper),
            ...this.slots(),
            erro: status === 'erro' || erro === CANCELADA ? descreverErro(erro) : null,
            hms: this.hms(),
            atualizadoEm: this.atualizadoEm,
            demo: this.demo,
        };
    }

    // Avisos quando o status muda (nunca na primeira leitura, para não avisar algo antigo).
    verificarAvisos() {
        const { status, texto } = this.status();
        const anterior = this.statusAnterior;
        this.statusAnterior = status;
        if (!anterior || anterior === status || anterior === 'offline') return;

        const arquivo = this.arquivo();
        if (status === 'concluida') {
            this.emit('aviso', { tipo: 'concluida', titulo: 'Impressão concluída', texto: arquivo });
        } else if (status === 'erro') {
            const erro = descreverErro(Number(this.raw.print_error));
            this.emit('aviso', { tipo: 'erro', titulo: texto, texto: [arquivo, erro && `código ${erro.codigo}`].filter(Boolean).join(' · ') });
        } else if (status === 'pausada') {
            this.emit('aviso', { tipo: 'pausada', titulo: 'Impressão pausada', texto: arquivo });
        } else if (status === 'parada' && texto === 'Cancelada') {
            this.emit('aviso', { tipo: 'info', titulo: 'Impressão cancelada', texto: arquivo });
        }
    }

    // Histórico: abre um registro quando começa a imprimir e fecha quando termina.
    acompanharTrabalho() {
        const p = this.raw;
        const ativo = ESTADOS_ATIVOS.has(p.gcode_state);
        const chave = `${p.task_id ?? p.job_id ?? ''}|${p.subtask_name ?? ''}`;
        let job = this.history.ativo(this.id);

        if (ativo) {
            if (job && job.chave !== chave) {
                this.history.finalizar(this.id, 'interrompida');
                job = null;
            }
            if (!job) {
                const primeiraLeitura = !this.statusAnterior;
                const inicioImpressora = Number(p.gcode_start_time) * 1000;
                const inicio = primeiraLeitura && inicioImpressora > Date.now() - 7 * 86_400_000 && inicioImpressora <= Date.now()
                    ? inicioImpressora
                    : Date.now();
                job = this.history.iniciar(this.id, {
                    chave,
                    impressora: this.nome,
                    arquivo: this.arquivo(),
                    inicio,
                    iniciadaAntesDoPainel: primeiraLeitura,
                    filamentos: [],
                });
            }
            const { ams, externo } = this.slots();
            const emUso = [...ams, externo].find((s) => s?.ativo && !s.vazio);
            const filamentos = emUso && !job.filamentos.some((f) => f.label === emUso.label && f.tipo === emUso.nome && f.cor === emUso.cor)
                ? [...job.filamentos, { label: emUso.label, tipo: emUso.nome, cor: emUso.cor }]
                : job.filamentos;
            this.history.atualizar(this.id, {
                arquivo: this.arquivo() || job.arquivo,
                totalCamadas: Number(p.total_layer_num) || job.totalCamadas || 0,
                camada: Number(p.layer_num) || 0,
                progresso: Number(p.mc_percent) || 0,
                filamentos,
            });
        } else if (job) {
            const erro = Number(p.print_error) || 0;
            const resultado = p.gcode_state === 'FINISH' ? 'concluida'
                : p.gcode_state === 'FAILED' ? (erro === CANCELADA ? 'cancelada' : 'erro')
                    : 'interrompida';
            this.history.finalizar(this.id, resultado, {
                progresso: resultado === 'concluida' ? 100 : Number(p.mc_percent) || job.progresso,
                erro: resultado === 'erro' ? descreverErro(erro)?.codigo ?? null : null,
            });
        }
    }

    stop() {
        clearInterval(this.pushTimer);
        clearTimeout(this.offlineTimer);
        this.client?.end(true);
        this.camera?.stop();
    }
}

// Câmera da A1: TLS na porta 6000, autenticação de 80 bytes e depois frames JPEG
// com um cabeçalho de 16 bytes (tamanho do JPEG nos 4 primeiros, little-endian).
// Só fica conectada enquanto alguém está olhando o painel.
class Camera {
    constructor(printer) {
        this.printer = printer;
        this.frame = null;
        this.frameEm = 0;
        this.ultimoPedido = 0;
        this.socket = null;
        this.espera = 2000;
    }

    pedir() {
        this.ultimoPedido = Date.now();
        if (!this.socket && !this.reconnectTimer) this.conectar();
        if (!this.idleTimer) this.idleTimer = setInterval(() => this.verificarUso(), 15_000);
        return Date.now() - this.frameEm < 30_000 ? this.frame : null;
    }

    verificarUso() {
        if (Date.now() - this.ultimoPedido > 60_000) this.stop();
        else if (this.socket && Date.now() - Math.max(this.frameEm, this.conectadoEm) > 20_000) this.socket.destroy();
    }

    conectar() {
        const { ip, codigo } = this.printer;
        let buffer = Buffer.alloc(0);
        this.conectadoEm = Date.now();
        const socket = tls.connect({ host: ip, port: 6000, rejectUnauthorized: false, timeout: 15_000 }, () => {
            const auth = Buffer.alloc(80);
            auth.writeUInt32LE(0x40, 0);
            auth.writeUInt32LE(0x3000, 4);
            auth.write('bblp', 16, 'ascii');
            auth.write(codigo, 48, 'ascii');
            socket.write(auth);
        });
        this.socket = socket;

        socket.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 16) {
                const size = buffer.readUInt32LE(0);
                if (size > 5_000_000) { socket.destroy(); return; }
                if (buffer.length < 16 + size) break;
                const jpeg = buffer.subarray(16, 16 + size);
                buffer = buffer.subarray(16 + size);
                if (jpeg[0] === 0xFF && jpeg[1] === 0xD8) {
                    this.frame = Buffer.from(jpeg);
                    this.frameEm = Date.now();
                    this.espera = 2000;
                }
            }
        });
        socket.on('timeout', () => socket.destroy());
        socket.on('error', () => {});
        socket.on('close', () => {
            if (this.socket !== socket) return;
            this.socket = null;
            if (Date.now() - this.ultimoPedido > 60_000) return;
            this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.conectar(); }, this.espera);
            this.espera = Math.min(this.espera * 2, 60_000);
        });
    }

    stop() {
        clearInterval(this.idleTimer);
        clearTimeout(this.reconnectTimer);
        this.idleTimer = this.reconnectTimer = null;
        const socket = this.socket;
        this.socket = null;
        socket?.destroy();
    }
}
