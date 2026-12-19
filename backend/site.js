import express from 'express';
import db from './db.js';
import { garantirEstruturaVitrine } from './promotions.js';

/* ============================================================
   Editor do site: ordem das seções da página inicial, banners e
   textos. Fica tudo em uma linha de site_settings (JSON). Sem
   nada salvo, vale o padrão, que é o site como foi desenhado.
   ============================================================ */

const ICONES = {
    'fa-solid fa-gift': 'Presente',
    'fa-solid fa-star': 'Estrela',
    'fa-solid fa-heart': 'Coração',
    'fa-solid fa-fire': 'Fogo (em alta)',
    'fa-solid fa-tag': 'Etiqueta de preço',
    'fa-solid fa-percent': 'Porcentagem',
    'fa-solid fa-hands-praying': 'Mãos em oração',
    'fa-solid fa-wand-magic-sparkles': 'Varinha mágica',
    'fa-solid fa-key': 'Chave',
    'fa-solid fa-couch': 'Sofá (decoração)',
    'fa-solid fa-box-open': 'Caixa',
    'fa-solid fa-dumbbell': 'Halter (fitness)',
    'fa-solid fa-cube': 'Cubo 3D',
    'fa-solid fa-palette': 'Paleta de cores',
    'fa-solid fa-location-dot': 'Localização',
    'fa-solid fa-truck': 'Entrega',
    'fa-solid fa-clock': 'Relógio',
    'fa-solid fa-shield-halved': 'Escudo (garantia)',
    'fa-brands fa-whatsapp': 'WhatsApp',
};
const CORES = ['vermelho', 'dourado', 'azul', 'verde'];
const IMAGENS = ['produto', 'presepio-completo', 'presepio-natalino', 'nenhuma'];
const POSICOES = ['topo', 'centro', 'base'];
const ACOES = ['produto', 'etiqueta', 'catalogo', 'destaque', 'pedido', 'whatsapp'];
const SECOES_FIXAS = ['banner', 'vantagens', 'mais-procurados', 'destaque', 'personalize', 'como-funciona'];
const MAX_BANNERS = 8;
const MAX_PRODUTOS = 12;      // quantos cabem na prateleira do site
// Etiquetas com menos produtos que isso só viram vitrine se a pessoa ligar.
const MIN_VITRINE = 3;

// Texto e ícone iniciais das vitrines (nome da etiqueta sem acento, minúsculo)
const VITRINES = {
    natal: ['Natal V3D', 'Enfeites, presépios e presentes para o fim de ano.', 'fa-solid fa-gift'],
    religiosos: ['Religiosos', 'Fé que decora o seu espaço.', 'fa-solid fa-hands-praying'],
    personalizados: ['Personalizados', 'Com o seu nome, a sua marca, o seu jeito.', 'fa-solid fa-wand-magic-sparkles'],
    chaveiros: ['Chaveiros', 'Pequenos, úteis e com a sua cara.', 'fa-solid fa-key'],
    decoracao: ['Decoração', 'Peças que dão vida ao ambiente.', 'fa-solid fa-couch'],
    kit: ['Kits', 'Conjuntos prontos para presentear.', 'fa-solid fa-box-open'],
    fitness: ['Fitness', 'Para quem vive o treino.', 'fa-solid fa-dumbbell'],
};

const normalizar = (texto) => String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

let tabelaPronta = null;
function garantirTabelaSite() {
    if (!tabelaPronta) {
        tabelaPronta = (async () => {
            await garantirEstruturaVitrine();
            await db.query(`CREATE TABLE IF NOT EXISTS site_settings (
                id TINYINT UNSIGNED PRIMARY KEY,
                config MEDIUMTEXT NOT NULL,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            ) DEFAULT CHARSET = utf8mb4`);
        })().catch((erro) => {
            tabelaPronta = null; // tenta de novo na próxima requisição
            throw erro;
        });
    }
    return tabelaPronta;
}

// Produtos e etiquetas (com a quantidade de produtos ativos) que a configuração pode usar
async function carregarCatalogo() {
    const [produtos] = await db.query('SELECT id, name, active FROM products ORDER BY id DESC');
    const [etiquetas] = await db.query(
        `SELECT c.id, c.name, COUNT(p.id) AS total
           FROM product_categories c
      LEFT JOIN product_category_links l ON l.category_id = c.id
      LEFT JOIN products p ON p.id = l.product_id AND p.active = 1
       GROUP BY c.id, c.name`
    );
    return {
        produtos: new Map(produtos.map((p) => [p.id, { name: p.name, active: Boolean(p.active) }])),
        etiquetas: new Map(etiquetas.map((e) => [e.id, { name: e.name, total: Number(e.total) }])),
    };
}

/* ---------- Padrão ---------- */

function vitrinePadrao(id, { name, total }) {
    const [title, text, icon] = VITRINES[normalizar(name)] || [name, '', 'fa-solid fa-cube'];
    return { id: 'vitrine', tag_id: id, visible: total >= MIN_VITRINE, title, text, icon };
}

// Natal primeiro, depois as outras da maior para a menor
function vitrinesPadrao(etiquetas) {
    const natal = (e) => Number(normalizar(e.name) === 'natal');
    return [...etiquetas]
        .sort(([, a], [, b]) => natal(b) - natal(a) || b.total - a.total || a.name.localeCompare(b.name, 'pt-BR'))
        .map(([id, etiqueta]) => vitrinePadrao(id, etiqueta));
}

function configPadrao({ produtos, etiquetas }) {
    const produto = (...termos) => [...produtos].find(([, p]) =>
        p.active && termos.every((termo) => normalizar(p.name).includes(termo)))?.[0] ?? null;
    const etiqueta = (nome) => [...etiquetas].find(([, e]) => normalizar(e.name) === nome)?.[0] ?? null;
    const presepio = produto('presepio', 'iluminado');
    const religioso = produto('ore', 'e', 'confie');
    const botaoEtiqueta = (id) => ({ button_action: id ? 'etiqueta' : 'catalogo', button_tag_id: id });
    const secao = (id) => ({ id, visible: true });

    return {
        sections: [
            secao('banner'), secao('vantagens'), secao('mais-procurados'),
            ...vitrinesPadrao(etiquetas),
            secao('destaque'), secao('personalize'), secao('como-funciona'),
        ],
        slides: [
            {
                visible: true, color: 'vermelho', icon: 'fa-solid fa-gift', kicker: 'COLEÇÃO DE NATAL',
                title: 'Presentes que', highlight: 'acendem o Natal.',
                text: 'Presépios, enfeites e kits impressos em 3D para decorar e presentear.',
                image: 'presepio-completo', image_position: 'centro', product_id: null, show_price: false,
                button_text: 'Ver coleção de Natal', ...botaoEtiqueta(etiqueta('natal')),
            },
            {
                visible: true, color: 'dourado', icon: 'fa-solid fa-star', kicker: 'MAIS PEDIDO',
                title: 'Presépio Natalino', highlight: 'Iluminado.', text: 'Com vela de LED inclusa.',
                image: 'presepio-natalino', image_position: 'centro', product_id: presepio, show_price: Boolean(presepio),
                button_text: 'Conhecer o presépio', button_action: 'destaque', button_tag_id: null,
            },
            {
                visible: true, color: 'azul', icon: 'fa-solid fa-hands-praying', kicker: 'RELIGIOSOS',
                title: 'Fé que decora', highlight: 'o seu espaço.',
                text: 'Kits, anjos e esculturas para o lar e para presentear.',
                image: religioso ? 'produto' : 'nenhuma', image_position: 'centro', product_id: religioso, show_price: false,
                button_text: 'Ver religiosos', ...botaoEtiqueta(etiqueta('religiosos')),
            },
            {
                visible: true, color: 'verde', icon: 'fa-solid fa-wand-magic-sparkles', kicker: 'SOB ENCOMENDA',
                title: 'Tem uma ideia?', highlight: 'A gente imprime.',
                text: 'Conte o que você imagina e receba o orçamento pelo WhatsApp.',
                image: 'nenhuma', image_position: 'centro', product_id: null, show_price: false,
                button_text: 'Criar peça personalizada', button_action: 'pedido', button_tag_id: null,
            },
        ],
        perks: [
            { icon: 'fa-solid fa-cube', title: 'Feito em 3D', text: 'peça a peça' },
            { icon: 'fa-solid fa-palette', title: 'Cor e tamanho', text: 'do seu jeito' },
            { icon: 'fa-brands fa-whatsapp', title: 'Pedido', text: 'pelo WhatsApp' },
            { icon: 'fa-solid fa-location-dot', title: 'Entrega', text: 'em Maceió, AL' },
        ],
        shelf: { title: 'Mais procurados', mode: 'auto', product_ids: [] },
        featured: {
            menu: 'Natal', tag: 'EDIÇÃO DE NATAL', eyebrow: 'ESPECIAL DE NATAL',
            title: 'Presépio Natalino Iluminado.', highlight: 'Uma luz suave para o seu Natal.',
            text: 'Maria, José e o Menino Jesus ao lado de uma charmosa árvore de Natal, com design minimalista e impresso em 3D. A vela de LED inclusa cria uma iluminação acolhedora que valoriza cada detalhe.',
            items: 'Vela de LED inclusa\nSagrada Família e árvore de Natal\nÓtimo para presentear\nEncomende com antecedência para receber antes do Natal',
            image: 'presepio-natalino', product_id: presepio,
        },
        custom: {
            eyebrow: '02 / SUA IDEIA, NOSSA PRÓXIMA CAMADA', title: 'Tem algo em mente?', highlight: 'Vamos dar forma.',
            text: 'Um presente diferente, uma peça para o seu espaço ou uma ideia que só você teve. Comece seu projeto por aqui.',
            button_text: 'Montar meu pedido',
        },
        how: {
            eyebrow: '03 / DA IDEIA AO OBJETO', title: 'Um processo simples.\nUm resultado com a sua cara.',
            steps: [
                { title: 'Escolha ou imagine', text: 'Explore a coleção ou descreva a peça que você quer criar.' },
                { title: 'Defina os detalhes', text: 'Cor, tamanho e acabamento são confirmados no orçamento.' },
                { title: 'Dê vida à ideia', text: 'Após aprovar o orçamento, combine produção e entrega em Maceió.' },
            ],
        },
    };
}

// Tira vitrines de etiquetas excluídas e inclui as criadas depois de salvar
function atualizarVitrines(config, { etiquetas }) {
    const sections = config.sections.filter((s) => s.id !== 'vitrine' || etiquetas.has(s.tag_id));
    const usadas = new Set(sections.filter((s) => s.id === 'vitrine').map((s) => s.tag_id));
    const novas = vitrinesPadrao([...etiquetas].filter(([id]) => !usadas.has(id)));
    const ultima = sections.findLastIndex((s) => s.id === 'vitrine');
    sections.splice(ultima < 0 ? sections.length : ultima + 1, 0, ...novas);
    return { ...config, sections };
}

async function lerSalva() {
    const [[linha]] = await db.query('SELECT config FROM site_settings WHERE id = 1');
    return linha ? JSON.parse(linha.config) : null;
}

async function configAtual(catalogo) {
    const salva = await lerSalva();
    return { saved: Boolean(salva), config: atualizarVitrines(salva || configPadrao(catalogo), catalogo) };
}

/* ---------- Validação do que vem do painel ---------- */

class ErroConfig extends Error {}

function texto(valor, campo, maximo, { obrigatorio = false, linhas = false } = {}) {
    if (valor !== undefined && valor !== null && typeof valor !== 'string') throw new ErroConfig(`${campo}: texto inválido`);
    let limpo = (valor ?? '').replace(/\r\n?/g, '\n');
    limpo = linhas
        ? limpo.split('\n').map((linha) => linha.trim()).filter(Boolean).join('\n')
        : limpo.replace(/\s+/g, ' ').trim();
    if (obrigatorio && !limpo) throw new ErroConfig(`${campo}: preencha este campo`);
    if (limpo.length > maximo) throw new ErroConfig(`${campo}: use até ${maximo} caracteres`);
    return limpo;
}

function opcao(valor, opcoes, campo) {
    if (!opcoes.includes(valor)) throw new ErroConfig(`${campo}: opção inválida`);
    return valor;
}

const icone = (valor, campo) => opcao(valor, Object.keys(ICONES), `${campo} (ícone)`);

function produtoId(valor, { produtos }, campo, obrigatorio) {
    if (valor === null || valor === undefined || valor === '') {
        if (obrigatorio) throw new ErroConfig(`${campo}: escolha o produto`);
        return null;
    }
    if (!produtos.has(valor)) throw new ErroConfig(`${campo}: o produto escolhido não existe mais`);
    return valor;
}

function lista(valor, campo, minimo, maximo) {
    if (!Array.isArray(valor) || valor.length < minimo || valor.length > maximo) {
        throw new ErroConfig(`${campo}: quantidade inválida (de ${minimo} a ${maximo})`);
    }
    return valor;
}

function lerSecoes(valor, { etiquetas }) {
    const vistas = new Set();
    const sections = lista(valor, 'Seções', SECOES_FIXAS.length, SECOES_FIXAS.length + 500).map((s) => {
        const chave = s?.id === 'vitrine' ? `vitrine:${s.tag_id}` : s?.id;
        if (vistas.has(chave)) throw new ErroConfig('Seções: há uma seção repetida');
        vistas.add(chave);
        const visible = s?.visible === true;
        if (s?.id !== 'vitrine') return { id: opcao(s?.id, SECOES_FIXAS, 'Seções'), visible };
        if (!etiquetas.has(s.tag_id)) return null; // etiqueta excluída com o editor aberto
        const campo = `Vitrine "${etiquetas.get(s.tag_id).name}"`;
        return {
            id: 'vitrine', tag_id: s.tag_id, visible,
            title: texto(s.title, `${campo} (título)`, 60, { obrigatorio: true }),
            text: texto(s.text, `${campo} (texto)`, 120),
            icon: icone(s.icon, campo),
        };
    }).filter(Boolean);
    if (SECOES_FIXAS.some((id) => !vistas.has(id))) throw new ErroConfig('Seções: falta uma seção da página');
    return sections;
}

function lerBanner(b, indice, catalogo) {
    const campo = `Banner ${indice + 1}`;
    const image = opcao(b?.image, IMAGENS, `${campo} (imagem)`);
    const button_action = opcao(b.button_action, ACOES, `${campo} (botão)`);
    const show_price = b.show_price === true;
    const usaProduto = image === 'produto' || button_action === 'produto' || show_price;
    const usaEtiqueta = button_action === 'etiqueta';
    if (usaEtiqueta && !catalogo.etiquetas.has(b.button_tag_id)) throw new ErroConfig(`${campo}: escolha a etiqueta que o botão abre`);
    return {
        visible: b.visible === true,
        color: opcao(b.color, CORES, `${campo} (cor)`),
        icon: icone(b.icon, campo),
        kicker: texto(b.kicker, `${campo} (chamada)`, 40),
        title: texto(b.title, `${campo} (título)`, 60, { obrigatorio: true }),
        highlight: texto(b.highlight, `${campo} (destaque do título)`, 60),
        text: texto(b.text, `${campo} (texto)`, 160),
        image,
        image_position: opcao(b.image_position, POSICOES, `${campo} (parte da foto)`),
        product_id: usaProduto ? produtoId(b.product_id, catalogo, campo, true) : null,
        show_price,
        button_text: texto(b.button_text, `${campo} (botão)`, 40, { obrigatorio: true }),
        button_action,
        button_tag_id: usaEtiqueta ? b.button_tag_id : null,
    };
}

export function lerConfig(body, catalogo) {
    const { shelf, featured, custom, how } = body || {};
    const mode = opcao(shelf?.mode, ['auto', 'manual'], 'Mais procurados');
    const imagemDestaque = opcao(featured?.image, IMAGENS.slice(0, 3), 'Destaque (imagem)');
    return {
        sections: lerSecoes(body?.sections, catalogo),
        slides: lista(body.slides, 'Banners', 0, MAX_BANNERS).map((b, i) => lerBanner(b, i, catalogo)),
        perks: lista(body.perks, 'Vantagens', 4, 4).map((p, i) => ({
            icon: icone(p?.icon, `Vantagem ${i + 1}`),
            title: texto(p.title, `Vantagem ${i + 1} (título)`, 30, { obrigatorio: true }),
            text: texto(p.text, `Vantagem ${i + 1} (texto)`, 40),
        })),
        shelf: {
            title: texto(shelf.title, 'Mais procurados (título)', 60, { obrigatorio: true }),
            mode,
            product_ids: mode === 'manual'
                ? [...new Set(lista(shelf.product_ids, 'Mais procurados (produtos)', 1, MAX_PRODUTOS)
                    .map((id) => produtoId(id, catalogo, 'Mais procurados', true)))]
                : [],
        },
        featured: {
            menu: texto(featured.menu, 'Destaque (nome no menu)', 20, { obrigatorio: true }),
            tag: texto(featured.tag, 'Destaque (selo)', 30),
            eyebrow: texto(featured.eyebrow, 'Destaque (chamada)', 50),
            title: texto(featured.title, 'Destaque (título)', 80, { obrigatorio: true }),
            highlight: texto(featured.highlight, 'Destaque (segunda linha)', 80),
            text: texto(featured.text, 'Destaque (texto)', 500),
            items: texto(featured.items, 'Destaque (lista)', 500, { linhas: true }),
            image: imagemDestaque,
            product_id: produtoId(featured.product_id, catalogo, 'Destaque', imagemDestaque === 'produto'),
        },
        custom: {
            eyebrow: texto(custom?.eyebrow, 'Personalize (chamada)', 60),
            title: texto(custom?.title, 'Personalize (título)', 80, { obrigatorio: true }),
            highlight: texto(custom?.highlight, 'Personalize (segunda linha)', 80),
            text: texto(custom?.text, 'Personalize (texto)', 400),
            button_text: texto(custom?.button_text, 'Personalize (botão)', 40, { obrigatorio: true }),
        },
        how: {
            eyebrow: texto(how?.eyebrow, 'Como funciona (chamada)', 60),
            title: texto(how?.title, 'Como funciona (título)', 120, { obrigatorio: true, linhas: true }),
            steps: lista(how?.steps, 'Como funciona (passos)', 3, 3).map((p, i) => ({
                title: texto(p?.title, `Passo ${i + 1} (título)`, 50, { obrigatorio: true }),
                text: texto(p?.text, `Passo ${i + 1} (texto)`, 160),
            })),
        },
    };
}

/* ---------- Versão pública ---------- */

// Só o que aparece: sem seções e banners escondidos, e sem nada que aponte
// para produto inativo ou excluído.
export function configPublica(config, { produtos, etiquetas }) {
    const ativo = (id) => Boolean(produtos.get(id)?.active);
    const disponivel = (id) => id === null || ativo(id);

    const slides = config.slides.filter((b) => b.visible && disponivel(b.product_id))
        .map(({ visible, button_tag_id, ...b }) => {
            const tag = etiquetas.get(button_tag_id)?.name ?? null;
            return { ...b, button_tag: tag, button_action: b.button_action === 'etiqueta' && !tag ? 'catalogo' : b.button_action };
        });

    const sections = config.sections.filter((s) => {
        if (!s.visible) return false;
        if (s.id === 'banner') return slides.length > 0;
        if (s.id === 'destaque') return disponivel(config.featured.product_id);
        return s.id !== 'vitrine' || etiquetas.get(s.tag_id)?.total > 0;
    }).map((s) => s.id === 'vitrine'
        ? { id: s.id, tag: etiquetas.get(s.tag_id).name, title: s.title, text: s.text, icon: s.icon }
        : { id: s.id });

    // Botão que leva ao destaque com ele escondido: abre o catálogo
    if (!sections.some((s) => s.id === 'destaque')) {
        for (const b of slides) if (b.button_action === 'destaque') b.button_action = 'catalogo';
    }

    // Sem nenhum dos escolhidos no ar, a prateleira volta ao automático
    const escolhidos = config.shelf.product_ids.filter(ativo);
    return {
        ...config, sections, slides,
        shelf: { title: config.shelf.title, product_ids: escolhidos },
        featured: { ...config.featured, items: config.featured.items.split('\n').filter(Boolean) },
    };
}

export async function siteParaClientes() {
    await garantirTabelaSite();
    const catalogo = await carregarCatalogo();
    return configPublica((await configAtual(catalogo)).config, catalogo);
}

/* ---------- Rotas do painel ---------- */

const router = express.Router();

async function responder(res) {
    const catalogo = await carregarCatalogo();
    const { saved, config } = await configAtual(catalogo);
    res.json({
        saved, config, icons: ICONES,
        tags: [...catalogo.etiquetas].map(([id, e]) => ({ id, name: e.name, products: e.total }))
            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    });
}

const rota = (mensagem, fn) => async (req, res) => {
    try {
        await garantirTabelaSite();
        await fn(req, res);
    } catch (erro) {
        if (erro instanceof ErroConfig) return res.status(400).json({ erro: erro.message });
        console.error(erro);
        res.status(500).json({ erro: mensagem });
    }
};

router.get('/', rota('Erro ao carregar a configuração do site', (req, res) => responder(res)));

router.put('/', rota('Erro ao publicar as alterações do site', async (req, res) => {
    const config = lerConfig(req.body, await carregarCatalogo());
    await db.query(
        'INSERT INTO site_settings (id, config) VALUES (1, ?) ON DUPLICATE KEY UPDATE config = VALUES(config)',
        [JSON.stringify(config)]
    );
    await responder(res);
}));

// Volta ao padrão (o site como foi desenhado)
router.delete('/', rota('Erro ao restaurar o padrão do site', async (req, res) => {
    await db.query('DELETE FROM site_settings WHERE id = 1');
    await responder(res);
}));

export default router;
