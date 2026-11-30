// Modo demonstração: impressoras simuladas para ver o painel sem as A1 ligadas.
// Rode com: npm run monitor:demo
import { Printer } from './printer.js';

const tray = (id, tray_type, tray_color, tray_sub_brands, remain = -1) => ({ id: String(id), tray_type, tray_color, tray_sub_brands, remain });
const AMS = {
    tray_now: '1',
    ams: [{ id: '0', tray: [
        tray(0, 'PLA', 'FFFFFFFF', 'PLA Basic', 80),
        tray(1, 'PLA', '9AF345FF', 'PLA Matte', 45),
        tray(2, 'PETG', '1F1F1FFF', 'PETG HF'),
        { id: '3' },
    ] }],
};

function simularImpressao(printer, { arquivo, camadas, minutos, passo = 1, pausarEm = null, ams = null, externo }) {
    let progresso = 0;
    let task = Math.floor(Math.random() * 1e6);
    let pausadaAte = 0;
    let pausou = false;
    let terminouEm = 0;

    const base = () => ({
        print: {
            command: 'push_status',
            gcode_state: 'PREPARE', subtask_name: arquivo, gcode_file: `${arquivo}.gcode.3mf`, task_id: String(task),
            mc_percent: 0, mc_remaining_time: minutes(0), layer_num: 0, total_layer_num: camadas,
            nozzle_temper: 25, nozzle_target_temper: 220, bed_temper: 25, bed_target_temper: 60, print_error: 0, hms: [],
            ...(ams ? { ams } : {}), vt_tray: externo,
        },
    });
    const minutes = (pct) => Math.round(minutos * (1 - pct / 100));

    const inicial = base();
    printer.ingest({ print: { ...inicial.print, gcode_state: 'IDLE', subtask_name: '' } });
    printer.ingest(base());
    setInterval(() => {
        const p = printer.raw;
        if (p.gcode_state === 'FINISH') {
            terminouEm ||= Date.now();
            if (Date.now() - terminouEm < 25_000) return printer.ingest({ print: { bed_temper: Math.max(28, p.bed_temper - 2), nozzle_temper: Math.max(30, p.nozzle_temper - 6) } });
            task += 1; progresso = 0; pausou = false; terminouEm = 0;
            return printer.ingest(base());
        }
        if (p.gcode_state === 'PAUSE') {
            if (Date.now() < pausadaAte) return;
            return printer.ingest({ print: { gcode_state: 'RUNNING', print_error: 0, hms: [] } });
        }
        if (p.gcode_state === 'PREPARE') {
            const n = Math.min(220, p.nozzle_temper + 40);
            const b = Math.min(60, p.bed_temper + 12);
            return printer.ingest({ print: { nozzle_temper: n, bed_temper: b, gcode_state: n >= 220 && b >= 60 ? 'RUNNING' : 'PREPARE' } });
        }
        progresso = Math.min(100, progresso + passo);
        if (pausarEm && !pausou && progresso >= pausarEm) {
            pausou = true;
            pausadaAte = Date.now() + 20_000;
            return printer.ingest({ print: { gcode_state: 'PAUSE', print_error: 0x07008011, hms: [{ attr: 0x07000300, code: 0x00020002 }] } });
        }
        printer.ingest({
            print: {
                gcode_state: progresso >= 100 ? 'FINISH' : 'RUNNING',
                mc_percent: progresso,
                mc_remaining_time: minutes(progresso),
                layer_num: Math.round(camadas * progresso / 100),
                nozzle_temper: 219 + Math.round(Math.random() * 2),
                bed_temper: 60,
                ...(progresso >= 100 ? { nozzle_target_temper: 0, bed_target_temper: 0 } : {}),
                ...(ams ? { ams: { tray_now: progresso > 50 ? '0' : '1' } } : {}),
            },
        });
    }, 2000);
}

export function criarImpressorasDemo(history) {
    const nova = (id, nome) => new Printer({ id, nome }, history, { demo: true });

    const a = nova('a1-1', 'A1 #1');
    const b = nova('a1-2', 'A1 #2 (AMS lite)');
    const c = nova('a1-3', 'A1 #3');
    const d = nova('a1-4', 'A1 #4');

    setTimeout(() => simularImpressao(a, {
        arquivo: 'Suporte de headset', camadas: 212, minutos: 95, passo: 2,
        externo: tray(254, 'PLA', '9AF345FF', 'PLA Basic'),
    }), 300);
    setTimeout(() => simularImpressao(b, {
        arquivo: 'Chaveiro V3D x12', camadas: 48, minutos: 140, passo: 1, pausarEm: 18, ams: AMS,
        externo: { id: '254' },
    }), 300);
    setTimeout(() => c.ingest({ print: {
        gcode_state: 'IDLE', subtask_name: '', mc_percent: 0, nozzle_temper: 27, nozzle_target_temper: 0,
        bed_temper: 26, bed_target_temper: 0, print_error: 0, hms: [], vt_tray: tray(254, 'PETG', 'D9381EFF', 'PETG Basic'),
    } }), 300);
    d.erroConexao = 'Sem conexão (ETIMEDOUT)';

    return [a, b, c, d];
}

export function quadroDemo(printer) {
    const hora = new Date().toLocaleTimeString('pt-BR');
    const s = printer.snapshot();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2f29"/><stop offset="1" stop-color="#121412"/></linearGradient></defs>
<rect width="640" height="360" fill="url(#g)"/>
<rect x="150" y="270" width="340" height="18" rx="3" fill="#3a4038"/>
<rect x="${250 + (Date.now() / 40) % 120}" y="70" width="40" height="34" rx="4" fill="#5b6458"/>
<rect x="${280 - (s.progresso ?? 0) * 0.6}" y="${268 - (s.progresso ?? 0) * 1.2}" width="${80 + (s.progresso ?? 0) * 1.2}" height="${(s.progresso ?? 0) * 1.2}" fill="#9AF345" opacity=".85"/>
<text x="16" y="28" fill="#fff" font-family="monospace" font-size="16">${s.nome} · DEMO</text>
<text x="16" y="344" fill="#fff" font-family="monospace" font-size="14">${hora}</text>
</svg>`;
}
