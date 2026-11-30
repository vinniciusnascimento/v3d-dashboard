// Painel das A1: recebe o estado do servidor local por SSE e atualiza a tela.
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUS = {
    imprimindo: 'Imprimindo',
    pausada: 'Pausada',
    concluida: 'Concluída',
    erro: 'Com erro',
    parada: 'Parada',
    offline: 'Offline',
};
const AVISO_STATUS = { concluida: 'concluida', erro: 'erro', pausada: 'pausada', info: 'parada' };
const RESULTADO = {
    concluida: ['Concluída', 'concluida'],
    erro: ['Erro', 'erro'],
    cancelada: ['Cancelada', 'parada'],
    interrompida: ['Interrompida', 'pausada'],
};

const hora = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dataHora = (ts) => {
    const d = new Date(ts);
    const hoje = new Date().toDateString() === d.toDateString();
    return hoje ? `hoje ${hora(ts)}` : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
function duracao(min) {
    if (min == null) return '—';
    min = Math.round(min);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    return `${h} h ${String(min % 60).padStart(2, '0')} min`;
}
function ha(ts) {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 10) return 'agora';
    if (s < 60) return `há ${s} s`;
    if (s < 3600) return `há ${Math.floor(s / 60)} min`;
    return `há ${Math.floor(s / 3600)} h`;
}

// ---------- Tema ----------
$('#theme-toggle').addEventListener('click', () => {
    const tema = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = tema;
    localStorage.setItem('v3d-monitor-theme', tema);
});

// ---------- Impressoras ----------
const cards = new Map();
let impressoras = [];

function criarCard(p) {
    const el = document.createElement('article');
    el.className = 'card';
    el.innerHTML = `
        <button type="button" class="cam" aria-label="Ampliar câmera de ${esc(p.nome)}">
            <img alt="Câmera de ${esc(p.nome)}" hidden>
            <span class="cam-empty">Carregando câmera…</span>
            <span class="cam-age" hidden></span>
        </button>
        <div class="card-body">
            <div class="card-head"><h2>${esc(p.nome)}</h2><span class="badge"></span></div>
            <div class="info"></div>
        </div>`;
    const card = {
        el,
        img: el.querySelector('.cam img'),
        empty: el.querySelector('.cam-empty'),
        age: el.querySelector('.cam-age'),
        badge: el.querySelector('.badge'),
        info: el.querySelector('.info'),
        frameEm: 0,
        url: null,
        ultimaInfo: '',
    };
    el.querySelector('.cam').addEventListener('click', () => abrirCamera(p.id));
    cards.set(p.id, card);
    $('#printers').append(el);
    return card;
}

function slotHtml(s) {
    if (!s) return '';
    const cor = s.cor ?? 'transparent';
    const titulo = s.vazio ? `${s.label}: vazio` : `${s.label}: ${s.nome}${s.restante != null ? ` (${s.restante}%)` : ''}${s.ativo ? ' — em uso' : ''}`;
    return `<div class="slot${s.ativo ? ' ativo' : ''}${s.vazio ? ' vazio' : ''}" title="${esc(titulo)}">
        <span class="swatch" style="background:${s.vazio ? 'transparent' : esc(cor)}">${s.vazio ? '–' : ''}</span>
        <span class="slot-text"><b>${esc(s.label)}</b>${s.vazio ? 'Vazio' : esc(s.nome)}${s.restante != null && !s.vazio ? ` · ${s.restante}%` : ''}</span>
    </div>`;
}

function infoHtml(p) {
    const temp = (t) => t.atual == null ? '—' : `${t.atual}°C${t.alvo ? ` <span class="target">/ ${t.alvo}°C</span>` : ''}`;
    const emTrabalho = ['imprimindo', 'pausada', 'erro'].includes(p.status) && p.arquivo;
    const mostraProgresso = emTrabalho || p.status === 'concluida';
    const progresso = p.status === 'concluida' ? 100 : (p.progresso ?? 0);

    const partes = [];
    if (!p.online) {
        partes.push(`<p class="file empty">${esc(p.erroConexao ?? 'Aguardando a impressora responder…')}</p>`);
    } else {
        partes.push(p.arquivo
            ? `<p class="file" title="${esc(p.arquivo)}">${esc(p.arquivo)}</p>`
            : '<p class="file empty">Nenhum arquivo em impressão</p>');
    }

    if (mostraProgresso && p.online) {
        partes.push(`<div class="progress">
            <div class="progress-top">
                <span class="progress-pct">${progresso}%</span>
                <span class="muted num">${p.totalCamadas ? `Camada ${p.camada} de ${p.totalCamadas}` : ''}</span>
            </div>
            <div class="bar"><span style="width:${progresso}%"></span></div>
        </div>`);
    }

    if (p.online) {
        const facts = [];
        if (emTrabalho) {
            facts.push(`<div class="fact"><small>Tempo restante</small><strong>${duracao(p.restanteMin)}</strong></div>`);
            facts.push(`<div class="fact"><small>Termina às</small><strong>${p.terminoPrevisto ? hora(p.terminoPrevisto) : '—'}</strong></div>`);
        }
        facts.push(`<div class="fact"><small>Bico</small><strong>${temp(p.bico)}</strong></div>`);
        facts.push(`<div class="fact"><small>Mesa</small><strong>${temp(p.mesa)}</strong></div>`);
        partes.push(`<div class="facts">${facts.join('')}</div>`);

        const slots = [...p.ams, ...(p.externo && (!p.externo.vazio || !p.ams.length) ? [p.externo] : [])];
        if (slots.length) partes.push(`<div class="slots">${slots.map(slotHtml).join('')}</div>`);
    }

    if (p.erro && p.status === 'erro') {
        partes.push(`<div class="problem"><b>${esc(p.erro.texto)}</b><br>Código ${esc(p.erro.codigo)}</div>`);
    }
    if (p.hms.length) {
        const grave = p.hms.some((h) => h.nivel === 'fatal' || h.nivel === 'grave');
        partes.push(`<div class="problem${grave ? '' : ' warn'}"><b>Alertas da impressora (HMS)</b><ul>${p.hms.map((h) =>
            `<li><a href="${esc(h.link)}" target="_blank" rel="noopener">${esc(h.codigo)}</a></li>`).join('')}</ul></div>`);
    }

    return partes.join('');
}

function renderImpressoras(lista) {
    impressoras = lista;
    for (const p of lista) {
        const card = cards.get(p.id) ?? criarCard(p);
        card.el.dataset.status = p.status;
        card.badge.textContent = p.statusTexto || STATUS[p.status];
        const html = infoHtml(p);
        if (html !== card.ultimaInfo) {
            card.info.innerHTML = html;
            card.ultimaInfo = html;
        }
    }
    renderResumo();
}

function renderResumo() {
    const contagem = {};
    for (const p of impressoras) contagem[p.status] = (contagem[p.status] ?? 0) + 1;
    $('#summary').innerHTML = Object.keys(STATUS)
        .filter((s) => contagem[s])
        .map((s) => `<span class="chip" data-status="${s}"><b>${contagem[s]}</b> ${STATUS[s].toLowerCase()}</span>`)
        .join('');
}

// ---------- Câmeras ----------
async function atualizarCamera(id) {
    const card = cards.get(id);
    if (!card) return;
    try {
        const res = await fetch(`/api/camera/${encodeURIComponent(id)}?t=${Date.now()}`, { cache: 'no-store' });
        if (res.status === 200) {
            const url = URL.createObjectURL(await res.blob());
            await new Promise((ok) => { card.img.onload = card.img.onerror = ok; card.img.src = url; });
            if (card.url) URL.revokeObjectURL(card.url);
            card.url = url;
            card.frameEm = Date.now();
            card.img.hidden = false;
            card.empty.hidden = true;
            if (dialogId === id) $('#camera-dialog-img').src = url;
        }
    } catch { /* servidor fora do ar: tenta de novo no próximo ciclo */ }

    const p = impressoras.find((i) => i.id === id);
    const velha = Date.now() - card.frameEm > 15_000;
    if (!card.frameEm || (velha && !p?.online)) {
        card.img.hidden = true;
        card.empty.hidden = false;
        card.empty.textContent = p?.online ? 'Sem imagem da câmera. Confira se a transmissão pela rede local (LAN Liveview) está ligada na A1.' : 'Câmera indisponível';
    }
    card.age.hidden = !card.frameEm || !velha;
    if (card.frameEm) card.age.textContent = `Imagem de ${ha(card.frameEm)}`;
}

async function cicloCameras() {
    if (document.visibilityState === 'visible') {
        await Promise.all([...cards.keys()].map(atualizarCamera));
    }
    setTimeout(cicloCameras, 1200);
}

let dialogId = null;
function abrirCamera(id) {
    const card = cards.get(id);
    const p = impressoras.find((i) => i.id === id);
    dialogId = id;
    $('#camera-dialog-title').textContent = p?.nome ?? '';
    $('#camera-dialog-img').src = card?.url ?? '';
    $('#camera-dialog').showModal();
}
$('#camera-dialog').addEventListener('close', () => { dialogId = null; });

// ---------- Avisos ----------
let avisos = [];
let vistoAte = Number(localStorage.getItem('v3d-monitor-visto')) || Date.now();
let alertasLigados = localStorage.getItem('v3d-monitor-alertas') === '1';
let audio = null;

function atualizarBotaoAlertas() {
    const btn = $('#alerts-toggle');
    const bloqueado = 'Notification' in window && Notification.permission === 'denied';
    btn.classList.toggle('on', alertasLigados);
    btn.textContent = alertasLigados ? (bloqueado ? 'Avisos: só som' : 'Avisos ligados') : 'Ativar avisos';
    btn.title = alertasLigados ? 'Clique para desligar som e notificações' : 'Toca um som e mostra uma notificação do Windows quando uma impressão terminar ou der erro';
}

$('#alerts-toggle').addEventListener('click', async () => {
    alertasLigados = !alertasLigados;
    localStorage.setItem('v3d-monitor-alertas', alertasLigados ? '1' : '0');
    if (alertasLigados) {
        audio ??= new AudioContext();
        await audio.resume();
        if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
        tocar('concluida');
    }
    atualizarBotaoAlertas();
});

// O navegador só libera o som depois de um clique na página.
document.addEventListener('pointerdown', () => {
    if (alertasLigados) { audio ??= new AudioContext(); audio.resume(); }
}, { once: true });

function tocar(tipo) {
    if (!alertasLigados || !audio) return;
    const notas = { concluida: [660, 880, 1100], erro: [440, 330, 440, 330], pausada: [600, 500] }[tipo] ?? [700];
    let t = audio.currentTime + 0.02;
    for (const f of notas) {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = tipo === 'erro' ? 'square' : 'sine';
        osc.frequency.value = f;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(tipo === 'erro' ? 0.12 : 0.25, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        osc.connect(gain).connect(audio.destination);
        osc.start(t);
        osc.stop(t + 0.25);
        t += 0.26;
    }
}

function avisoNovo(a) {
    avisos.unshift(a);
    renderAvisos();

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.dataset.status = AVISO_STATUS[a.tipo] ?? 'parada';
    toast.innerHTML = `<b>${esc(a.impressora)}: ${esc(a.titulo)}</b><span>${esc(a.texto)}</span>`;
    $('#toasts').append(toast);
    setTimeout(() => toast.remove(), a.tipo === 'erro' ? 30_000 : 12_000);
    toast.addEventListener('click', () => toast.remove());

    tocar(a.tipo);
    if (alertasLigados && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(`${a.impressora}: ${a.titulo}`, {
            body: a.texto || '',
            icon: '/assets/logo-v3d.webp',
            tag: a.id,
            requireInteraction: a.tipo === 'erro',
        });
    }
}

function renderAvisos() {
    const novos = avisos.filter((a) => a.em > vistoAte).length;
    document.title = novos ? `(${novos}) V3D - Impressoras` : 'V3D - Impressoras';
    $('#alerts-clear').hidden = !novos;
    $('#alerts').innerHTML = avisos.length
        ? avisos.slice(0, 60).map((a) => `<li class="alert${a.em > vistoAte ? ' novo' : ''}" data-status="${AVISO_STATUS[a.tipo] ?? 'parada'}">
            <span class="alert-title">${esc(a.impressora)}: ${esc(a.titulo)}<time>${dataHora(a.em)}</time></span>
            <span class="alert-text">${esc(a.texto) || '&nbsp;'}</span>
        </li>`).join('')
        : '<li class="empty-note">Nenhum aviso ainda. Você será avisado quando uma impressão terminar, pausar ou der erro.</li>';
}

$('#alerts-clear').addEventListener('click', () => {
    vistoAte = Date.now();
    localStorage.setItem('v3d-monitor-visto', String(vistoAte));
    renderAvisos();
});

// ---------- Histórico ----------
function renderHistorico({ desde, registros, ativos }) {
    $('#history-since').textContent = `Contando desde ${new Date(desde).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`;

    const concluidas = registros.filter((r) => r.resultado === 'concluida');
    const falhas = registros.filter((r) => r.resultado === 'erro').length;
    const horas = concluidas.reduce((s, r) => s + r.duracaoSeg, 0) / 3600;
    const finalizadas = concluidas.length + falhas;
    $('#history-stats').innerHTML = `
        <div class="stat"><small>Concluídas</small><strong>${concluidas.length}</strong></div>
        <div class="stat"><small>Com erro</small><strong>${falhas}</strong></div>
        <div class="stat"><small>Horas impressas</small><strong>${horas.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h</strong></div>
        <div class="stat"><small>Taxa de sucesso</small><strong>${finalizadas ? Math.round(concluidas.length / finalizadas * 100) : '—'}${finalizadas ? '%' : ''}</strong></div>
        <div class="stat"><small>Em andamento</small><strong>${ativos.length}</strong></div>`;

    const dots = (fs) => fs?.length
        ? `<span class="dots">${fs.map((f) => `<span class="dot" title="${esc(`${f.label}: ${f.tipo}`)}" style="background:${esc(f.cor ?? 'transparent')}"></span>`).join('')}</span>`
        : '<span class="muted">—</span>';
    const inicio = (r) => `${dataHora(r.inicio)}${r.iniciadaAntesDoPainel ? '<span class="note">já estava imprimindo quando o painel abriu</span>' : ''}`;

    const linhasAtivas = ativos.map((r) => {
        const agora = impressoras.find((p) => p.id === r.impressoraId);
        const status = agora?.status ?? 'imprimindo';
        return `<tr class="running" data-status="${status}">
        <td>${esc(r.impressora)}</td>
        <td class="file-cell" title="${esc(r.arquivo)}">${esc(r.arquivo) || '—'}</td>
        <td>${dots(r.filamentos)}</td>
        <td>${inicio(r)}</td>
        <td class="num">${duracao((Date.now() - r.inicio) / 60000)}</td>
        <td><span class="result">${esc(agora?.statusTexto ?? 'Imprimindo')} · ${agora?.progresso ?? r.progresso ?? 0}%</span></td>
    </tr>`;
    });
    const linhas = registros.slice(0, 300).map((r) => {
        const [texto, status] = RESULTADO[r.resultado] ?? [r.resultado, 'parada'];
        return `<tr data-status="${status}">
            <td>${esc(r.impressora)}</td>
            <td class="file-cell" title="${esc(r.arquivo)}">${esc(r.arquivo) || '—'}</td>
            <td>${dots(r.filamentos)}</td>
            <td>${inicio(r)}</td>
            <td class="num">${duracao(r.duracaoSeg / 60)}</td>
            <td><span class="result">${texto}${r.resultado !== 'concluida' && r.progresso ? ` · ${r.progresso}%` : ''}</span>${r.erro ? `<span class="note">código ${esc(r.erro)}</span>` : ''}</td>
        </tr>`;
    });
    $('#history').innerHTML = [...linhasAtivas, ...linhas].join('')
        || '<tr><td colspan="6" class="empty-note">Nenhuma impressão registrada ainda. As próximas aparecem aqui.</td></tr>';
}

// ---------- Conexão com o servidor ----------
function conectar() {
    const fonte = new EventSource('/api/eventos');
    const conexao = $('#connection');
    fonte.addEventListener('open', () => {
        conexao.dataset.state = 'ok';
        conexao.textContent = 'Ao vivo';
    });
    fonte.addEventListener('error', () => {
        conexao.dataset.state = 'error';
        conexao.textContent = 'Servidor do painel fora do ar. Tentando de novo…';
    });
    fonte.addEventListener('estado', (e) => renderImpressoras(JSON.parse(e.data)));
    fonte.addEventListener('historico', (e) => { historico = JSON.parse(e.data); renderHistorico(historico); });
    fonte.addEventListener('aviso', (e) => avisoNovo(JSON.parse(e.data)));
}

let historico = null;
setInterval(() => { if (historico?.ativos.length) renderHistorico(historico); }, 5000);

(async () => {
    atualizarBotaoAlertas();
    try {
        const [estado, lista] = await Promise.all([fetch('/api/estado').then((r) => r.json()), fetch('/api/avisos').then((r) => r.json())]);
        $('#demo-banner').hidden = !estado.demo;
        avisos = lista;
    } catch { /* o EventSource mostra o erro de conexão */ }
    renderAvisos();
    conectar();
    cicloCameras();
})();
