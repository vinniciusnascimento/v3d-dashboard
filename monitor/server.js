// Painel de monitoramento das Bambu Lab A1.
// Roda no PC que está na mesma rede das impressoras: npm run monitor
import express from 'express';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Printer } from './printer.js';
import { History } from './history.js';
import { criarImpressorasDemo, quadroDemo } from './demo.js';

const file = (p) => fileURLToPath(new URL(p, import.meta.url));
const demo = process.argv.includes('--demo');
const port = Number(process.env.MONITOR_PORT) || 5050;
const host = process.env.MONITOR_HOST || '127.0.0.1';

function lerConfig() {
    const caminho = file('./impressoras.json');
    if (!fs.existsSync(caminho)) {
        console.error('\nArquivo monitor/impressoras.json não encontrado.');
        console.error('Copie monitor/impressoras.example.json para monitor/impressoras.json e preencha IP, serial e código de acesso de cada A1.');
        console.error('Para ver o painel com impressoras simuladas: npm run monitor:demo\n');
        process.exit(1);
    }
    const lista = JSON.parse(fs.readFileSync(caminho, 'utf8')).impressoras ?? [];
    const faltando = lista.filter((p) => !p.ip || !p.serial || !p.codigo);
    if (!lista.length || faltando.length) {
        console.error('Cada impressora em monitor/impressoras.json precisa de "nome", "ip", "serial" e "codigo".');
        process.exit(1);
    }
    return lista.map((p, i) => ({ ...p, id: `a1-${i + 1}`, nome: p.nome || `A1 #${i + 1}` }));
}

if (demo) fs.rmSync(file('./dados/historico-demo.json'), { force: true }); // demonstração sempre começa do zero
const history = new History(file(demo ? './dados/historico-demo.json' : './dados/historico.json'));
const printers = demo
    ? criarImpressorasDemo(history)
    : lerConfig().map((config) => new Printer(config, history));

// ---------- Eventos em tempo real (SSE) ----------
const clientes = new Set();
const enviar = (evento, dados) => {
    const msg = `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
    for (const res of clientes) res.write(msg);
};
const estado = () => printers.map((p) => p.snapshot());

let estadoPendente = null;
const agendarEstado = () => {
    estadoPendente ??= setTimeout(() => { estadoPendente = null; enviar('estado', estado()); }, 500);
};

for (const printer of printers) {
    printer.on('update', agendarEstado);
    printer.on('aviso', (aviso) => {
        const item = history.aviso({ ...aviso, impressoraId: printer.id, impressora: printer.nome });
        console.log(`[aviso] ${printer.nome}: ${aviso.titulo}${aviso.texto ? ` — ${aviso.texto}` : ''}`);
        enviar('aviso', item);
    });
    printer.start();
}
history.on('change', () => enviar('historico', history.publico()));

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.use(express.static(file('./public'), { etag: false, maxAge: 0 }));
app.get('/assets/logo-v3d.webp', (req, res) => res.sendFile(file('../assets/logo-v3d.webp')));

app.get('/api/estado', (req, res) => res.json({ demo, impressoras: estado() }));
app.get('/api/historico', (req, res) => res.json(history.publico()));
app.get('/api/avisos', (req, res) => res.json(history.data.avisos));

app.get('/api/eventos', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.flushHeaders();
    res.write(`retry: 3000\nevent: estado\ndata: ${JSON.stringify(estado())}\n\n`);
    res.write(`event: historico\ndata: ${JSON.stringify(history.publico())}\n\n`);
    clientes.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => { clearInterval(ping); clientes.delete(res); });
});

app.get('/api/camera/:id', (req, res) => {
    const printer = printers.find((p) => p.id === req.params.id);
    if (!printer) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store');
    if (printer.demo) {
        if (!printer.online) return res.sendStatus(204);
        return res.type('image/svg+xml').send(quadroDemo(printer));
    }
    const frame = printer.camera.pedir();
    if (!frame) return res.sendStatus(204);
    res.type('image/jpeg').send(frame);
});

const server = app.listen(port, host, () => {
    console.log(`\nPainel das impressoras: http://localhost:${port}${demo ? '  (modo demonstração)' : ''}`);
    console.log(`Monitorando ${printers.length} impressora(s). Ctrl+C para encerrar.\n`);
});

function encerrar() {
    for (const p of printers) p.stop();
    history.gravar();
    for (const res of clientes) res.end();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
