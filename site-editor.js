/* ============================================================
   Editar site: ordem das seções, banners e textos da página
   inicial do site dos clientes.
   As mudanças ficam num rascunho (siteDraft) até "Publicar".
   Depende de: app.js (escapeHtml), auth.js (apiFetch), modals.js (v3dConfirm),
               pages.js (removeClasses, setCurrentRoute, content),
               promotions.js (promoAttr, promoFetch) e lucide
   ============================================================ */

const SITE_API_URL = "/api/site-config";
const SITE_URL = "https://site-v3d.vercel.app";
const SITE_MAX_SLIDES = 8;
const SITE_MAX_SHELF = 12;

let siteDraft = null;       // o que está na tela (sobrevive à troca de página do painel)
let sitePublished = "";     // JSON do que está no site
let siteData = { icons: {}, tags: [], products: [], saved: false };

const siteIsDirty = () => Boolean(siteDraft) && JSON.stringify(siteDraft) !== sitePublished;

window.addEventListener("beforeunload", (event) => {
    if (siteIsDirty()) event.preventDefault();
});

const SITE_IMAGES = {
    "presepio-completo": ["Foto: presépio completo", "presepio-completo-v3d (1).webp"],
    "presepio-natalino": ["Foto: presépio com vela acesa", "presepio-natalino.webp"],
};
const SITE_COLORS = { vermelho: "Vermelho", dourado: "Dourado", azul: "Azul", verde: "Verde-limão" };
const SITE_ACTIONS = {
    produto: "Abrir a página do produto",
    etiqueta: "Abrir os produtos de uma etiqueta",
    catalogo: "Abrir todos os produtos",
    destaque: "Ir para a seção de destaque",
    pedido: "Abrir o pedido personalizado",
    whatsapp: "Chamar no WhatsApp",
};

const siteProduct = (id) => siteData.products.find((p) => p.id === id);
const siteTag = (id) => siteData.tags.find((t) => t.id === id);
const siteEntries = (object) => Object.entries(object).map(([value, label]) => [value, label]);
const siteIconOptions = () => siteEntries(siteData.icons);
const siteProductOptions = () => [["", "Escolha um produto"], ...siteData.products
    .map((p) => [p.id, p.active === false ? `${p.name} (inativo)` : p.name])];
const siteTagOptions = () => [["", "Escolha uma etiqueta"], ...siteData.tags.map((t) => [t.id, t.name])];

function siteImageUrl(item) {
    if (item.image === "produto") {
        return siteProduct(item.product_id)?.has_image ? `/api/produtos/${item.product_id}/imagem` : "";
    }
    return SITE_IMAGES[item.image] ? `${SITE_URL}/assets/${encodeURIComponent(SITE_IMAGES[item.image][1])}` : "";
}

/* ---------- Formulários de cada parte ----------
   Campo: [caminho no objeto, rótulo, opções]. "when" esconde o campo
   que não vale para o que foi escolhido. */
const SITE_FORMS = {
    slide: () => [
        ["title", "Título *", { max: 60, required: true }],
        ["highlight", "Segunda linha do título (colorida)", { max: 60 }],
        ["kicker", "Chamada acima do título", { max: 40, hint: "Ex.: MAIS PEDIDO" }],
        ["icon", "Ícone da chamada", { options: siteIconOptions() }],
        ["text", "Texto", { max: 160, type: "textarea", hint: "No celular o texto não aparece, só o título e o botão." }],
        ["image", "Imagem", { options: [["produto", "Foto de um produto"],
            ...Object.entries(SITE_IMAGES).map(([value, [label]]) => [value, label]), ["nenhuma", "Sem foto (só o desenho de camadas)"]] }],
        ["image_position", "Parte da foto que aparece", { options: [["topo", "Parte de cima"], ["centro", "Meio"], ["base", "Parte de baixo"]],
            when: (s) => s.image !== "nenhuma", hint: "O banner é largo e corta a foto em cima e embaixo." }],
        ["color", "Cor do fundo", { options: siteEntries(SITE_COLORS) }],
        ["button_text", "Texto do botão *", { max: 40, required: true }],
        ["button_action", "O botão deve", { options: siteEntries(SITE_ACTIONS) }],
        ["button_tag_id", "Etiqueta que o botão abre *", { options: siteTagOptions(), number: true, required: true, when: (s) => s.button_action === "etiqueta" }],
        ["show_price", "Mostrar o preço do produto", { type: "checkbox", hint: "Segue o preço e a promoção do cadastro" }],
        ["product_id", "Produto do banner *", { options: siteProductOptions(), number: true, required: true, wide: true,
            when: (s) => s.image === "produto" || s.button_action === "produto" || s.show_price,
            hint: "Se o produto ficar inativo, o banner sai do site sozinho." }],
    ],
    vantagens: () => siteDraft.perks.flatMap((_, i) => [
        [`perks.${i}.title`, `${i + 1}ª vantagem: título *`, { max: 30, required: true }],
        [`perks.${i}.text`, "Texto", { max: 40 }],
        [`perks.${i}.icon`, "Ícone", { options: siteIconOptions(), wide: true }],
    ]),
    "mais-procurados": () => [
        ["shelf.title", "Título *", { max: 60, required: true, wide: true }],
        ["shelf.mode", "Quais produtos aparecem", { wide: true, options: [
            ["auto", "Automático: destaques e novidades primeiro"], ["manual", "Eu escolho os produtos"]] }],
        ["shelf.product_ids", "Produtos, na ordem em que aparecem *", { type: "products", when: (s) => s.shelf.mode === "manual" }],
    ],
    vitrine: () => [
        ["title", "Título *", { max: 60, required: true }],
        ["icon", "Ícone", { options: siteIconOptions() }],
        ["text", "Texto", { max: 120, wide: true, hint: "Os produtos vêm da etiqueta: para tirar ou colocar um, mude as etiquetas dele em Produtos." }],
    ],
    destaque: () => [
        ["featured.title", "Título *", { max: 80, required: true }],
        ["featured.highlight", "Segunda linha do título (colorida)", { max: 80 }],
        ["featured.eyebrow", "Chamada acima do título", { max: 50 }],
        ["featured.tag", "Selo sobre a foto", { max: 30 }],
        ["featured.product_id", "Produto *", { options: siteProductOptions(), number: true, required: true, wide: true,
            hint: "O preço e os botões usam este produto. Se ele ficar inativo, a seção sai do site sozinha." }],
        ["featured.image", "Imagem", { options: [["produto", "Foto do produto"],
            ...Object.entries(SITE_IMAGES).map(([value, [label]]) => [value, label])] }],
        ["featured.menu", "Nome no menu do site *", { max: 20, required: true }],
        ["featured.text", "Texto", { max: 500, type: "textarea" }],
        ["featured.items", "Lista com ✓ (um item por linha)", { max: 500, type: "textarea" }],
    ],
    personalize: () => [
        ["custom.title", "Título *", { max: 80, required: true }],
        ["custom.highlight", "Segunda linha do título (colorida)", { max: 80 }],
        ["custom.eyebrow", "Chamada acima do título", { max: 60 }],
        ["custom.button_text", "Texto do botão *", { max: 40, required: true }],
        ["custom.text", "Texto", { max: 400, type: "textarea" }],
    ],
    "como-funciona": () => [
        ["how.title", "Título *", { max: 120, required: true, type: "textarea" }],
        ["how.eyebrow", "Chamada acima do título", { max: 60, wide: true }],
        ...siteDraft.how.steps.flatMap((_, i) => [
            [`how.steps.${i}.title`, `Passo ${i + 1}: título *`, { max: 50, required: true, wide: true }],
            [`how.steps.${i}.text`, `Passo ${i + 1}: texto`, { max: 160, type: "textarea" }],
        ]),
    ],
};

const siteGet = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);
function siteSet(object, path, value) {
    const keys = path.split(".");
    const last = keys.pop();
    keys.reduce((target, key) => target[key], object)[last] = value;
}

// Nome, resumo e ícone de cada seção na lista
function siteSectionInfo(section) {
    if (section.id === "vitrine") {
        const tag = siteTag(section.tag_id);
        const count = tag?.products ?? 0;
        return {
            name: `Vitrine: ${tag?.name ?? section.title}`, icon: "gallery-horizontal",
            text: `“${section.title}” · ${count} ${count === 1 ? "produto" : "produtos"} no site`,
            warning: count ? "" : "Sem produtos no site: não aparece",
        };
    }
    const active = siteDraft.slides.filter((s) => s.visible).length;
    const featured = siteProduct(siteDraft.featured.product_id);
    return {
        banner: { name: "Banners", icon: "images", text: `${active} ${active === 1 ? "banner ligado" : "banners ligados"}`,
            warning: active ? "" : "Nenhum banner ligado: não aparece" },
        vantagens: { name: "Vantagens", icon: "badge-check", text: `${siteDraft.perks.map((p) => p.title).join(" · ")} (só no computador)` },
        "mais-procurados": { name: "Mais procurados", icon: "trending-up",
            text: `“${siteDraft.shelf.title}” · ${siteDraft.shelf.mode === "manual" ? `${siteDraft.shelf.product_ids.length} escolhidos por você` : "produtos automáticos"}` },
        destaque: { name: "Destaque de um produto", icon: "star", text: siteDraft.featured.title,
            warning: featured?.active === false ? "Produto inativo: não aparece" : "" },
        personalize: { name: "Personalize", icon: "wand-sparkles", text: siteDraft.custom.title },
        "como-funciona": { name: "Como funciona", icon: "list-ordered", text: siteDraft.how.title.replace("\n", " ") },
    }[section.id];
}

/* ---------- Página ---------- */

function siteEditorPage() {
    removeClasses();
    setCurrentRoute("site");
    const link = document.querySelector(".linkSite");
    link?.classList.add("active");
    link?.setAttribute("aria-current", "page");

    content.innerHTML = `
<header class="page-header">
    <div>
        <h1>Editar site</h1>
        <p>Ordem das seções, banners e textos da página inicial. O cliente só vê depois de publicar.</p>
    </div>
    <a class="btn-cancel site-open" href="${SITE_URL}" target="_blank" rel="noopener"><i data-lucide="external-link"></i>Ver site</a>
</header>

<div id="site-editor" aria-live="polite"><p class="promo-empty">Carregando…</p></div>

<div class="site-publish" id="site-publish" hidden>
    <p id="site-status" role="status"></p>
    <div>
        <button type="button" class="btn-cancel" id="site-discard">Descartar</button>
        <button type="button" class="btn-primary" id="site-save"><i data-lucide="upload"></i>Publicar no site</button>
    </div>
</div>

<div class="modal-overlay" id="site-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="site-modal-title">
        <div class="modal-header">
            <h2 id="site-modal-title"></h2>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar"><i data-lucide="x"></i></button>
        </div>
        <form id="site-form">
            <div class="form-body"><div class="form-grid" id="site-fields"></div></div>
            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary"><i data-lucide="check"></i>Aplicar</button>
            </div>
        </form>
    </div>
</div>`;

    lucide.createIcons();
    document.getElementById("site-editor").addEventListener("click", onSiteEditorClick);
    document.getElementById("site-editor").addEventListener("change", (event) => {
        const { siteVisible: list, index } = event.target.dataset;
        if (!list) return;
        siteDraft[list][index].visible = event.target.checked;
        renderSiteEditor(`[data-site-visible="${list}"][data-index="${index}"]`);
    });
    document.getElementById("site-save").addEventListener("click", publishSite);
    document.getElementById("site-discard").addEventListener("click", discardSite);

    const modal = document.getElementById("site-modal");
    modal.addEventListener("click", (event) => {
        if (event.target === modal || event.target.closest("[data-close-modal]")) modal.hidden = true;
    });
    loadSiteEditor();
}

function useSiteResponse({ saved, config, icons, tags }) {
    Object.assign(siteData, { saved, icons, tags });
    siteDraft = config;
    sitePublished = JSON.stringify(config);
}

async function loadSiteEditor() {
    try {
        const [site, products] = await Promise.all([promoFetch(SITE_API_URL), promoFetch("/api/produtos")]);
        siteData.products = products.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
        // Rascunho não publicado continua como estava
        if (siteIsDirty()) Object.assign(siteData, { saved: site.saved, icons: site.icons, tags: site.tags });
        else useSiteResponse(site);
        renderSiteEditor();
    } catch (error) {
        console.error(error);
        const box = document.getElementById("site-editor");
        if (box) box.innerHTML = '<p class="promo-empty" role="alert">Não foi possível carregar a configuração do site.</p>';
    }
}

function siteRowHtml(list, index, total, { name, text, warning, visible, media, removable }) {
    const label = promoAttr(name);
    const button = (action, icon, title, disabled = false, extra = "") => `
        <button type="button" class="icon-button ${extra}" data-site-action="${action}" data-list="${list}" data-index="${index}"
            aria-label="${title}: ${label}" title="${title}"${disabled ? " disabled" : ""}><i data-lucide="${icon}"></i></button>`;
    return `
        <li class="site-row${visible ? "" : " is-off"}">
            ${media}
            <span class="promo-main">
                <strong>${escapeHtml(name)}</strong>
                <small>${escapeHtml(text)}</small>
                ${warning && visible ? `<small class="site-warning">${escapeHtml(warning)}</small>` : ""}
            </span>
            <label class="site-toggle"><input type="checkbox" data-site-visible="${list}" data-index="${index}"
                aria-label="Mostrar no site: ${label}"${visible ? " checked" : ""}><span>${visible ? "Aparece" : "Escondido"}</span></label>
            <span class="site-actions">
                ${button("up", "arrow-up", "Subir", index === 0)}
                ${button("down", "arrow-down", "Descer", index === total - 1)}
                ${button("edit", "pencil", "Editar")}
                ${removable ? button("remove", "trash-2", "Excluir", false, "category-delete") : ""}
            </span>
        </li>`;
}

// focus: seletor do botão que deve continuar com o foco depois de redesenhar
function renderSiteEditor(focus = "") {
    const box = document.getElementById("site-editor");
    if (!box || !siteDraft) return;
    const { sections, slides } = siteDraft;

    box.innerHTML = `
<section class="products-section promo-section">
    <div class="section-header">
        <div>
            <h2>Seções da página inicial</h2>
            <p>A ordem daqui é a ordem do site. Use as setas para mudar e a caixinha para mostrar ou esconder.</p>
        </div>
    </div>
    <ol class="promo-list">${sections.map((section, i) => {
        const info = siteSectionInfo(section);
        return siteRowHtml("sections", i, sections.length, {
            ...info, visible: section.visible,
            media: `<span class="site-thumb"><i data-lucide="${info.icon}"></i></span>`,
        });
    }).join("")}</ol>
</section>

<section class="products-section promo-section" id="site-slides">
    <div class="section-header promo-section-header">
        <div>
            <h2>Banners</h2>
            <p>Passam sozinhos no topo do site, nesta ordem. Até ${SITE_MAX_SLIDES} banners.</p>
        </div>
        <button type="button" class="btn-primary" data-site-action="add"${slides.length >= SITE_MAX_SLIDES ? " disabled" : ""}><i data-lucide="plus"></i>Novo banner</button>
    </div>
    <ol class="promo-list">${slides.map((slide, i) => {
        const url = siteImageUrl(slide);
        const product = siteProduct(slide.product_id);
        return siteRowHtml("slides", i, slides.length, {
            name: [slide.title, slide.highlight].filter(Boolean).join(" "),
            text: [slide.kicker, product?.name, `Botão: ${slide.button_text}`].filter(Boolean).join(" · "),
            warning: slide.product_id && (!product || product.active === false) ? "Produto inativo: este banner não aparece"
                : slide.image === "produto" && !url ? "Este produto está sem foto" : "",
            visible: slide.visible, removable: true,
            media: `<span class="site-thumb site-thumb-slide" data-color="${slide.color}">${url ? `<img src="${promoAttr(url)}" alt="" loading="lazy">` : '<i data-lucide="layers"></i>'}</span>`,
        });
    }).join("") || '<li class="promo-empty">Nenhum banner. Crie um em "Novo banner".</li>'}</ol>
</section>

${siteData.saved ? `<p class="site-reset"><button type="button" class="link-button" data-site-action="reset"><i data-lucide="rotate-ccw"></i>Voltar ao site original</button></p>` : ""}`;

    lucide.createIcons();
    updateSitePublishBar();
    if (!focus) return;
    const target = box.querySelector(focus);
    // Chegou na ponta da lista: o foco vai para a outra seta da mesma linha
    if (target?.disabled) target.parentElement.querySelector("button:not(:disabled)")?.focus();
    else target?.focus();
}

function updateSitePublishBar(message = "") {
    const bar = document.getElementById("site-publish");
    if (!bar) return;
    const dirty = siteIsDirty();
    bar.hidden = !dirty && !message;
    document.getElementById("site-status").textContent = message || "Você tem alterações que ainda não estão no site.";
    document.getElementById("site-save").parentElement.hidden = !dirty;
}

async function onSiteEditorClick(event) {
    const button = event.target.closest("[data-site-action]");
    if (!button) return;
    const { siteAction: action, list } = button.dataset;
    const index = Number(button.dataset.index);

    if (action === "up" || action === "down") {
        const items = siteDraft[list];
        const target = index + (action === "up" ? -1 : 1);
        [items[index], items[target]] = [items[target], items[index]];
        renderSiteEditor(`[data-site-action="${action}"][data-list="${list}"][data-index="${target}"]`);
    } else if (action === "edit" && list === "slides") {
        openSiteForm("Editar banner", "slide", siteDraft.slides[index]);
    } else if (action === "edit" && siteDraft.sections[index].id === "banner") {
        document.getElementById("site-slides").scrollIntoView({ behavior: "smooth" });
    } else if (action === "edit") {
        const section = siteDraft.sections[index];
        openSiteForm(siteSectionInfo(section).name, section.id, section.id === "vitrine" ? section : siteDraft);
    } else if (action === "add") {
        openSiteForm("Novo banner", "slide", {
            visible: true, color: "dourado", icon: "fa-solid fa-star", kicker: "", title: "", highlight: "", text: "",
            image: "produto", image_position: "topo", product_id: null, show_price: true,
            button_text: "Ver produto", button_action: "produto", button_tag_id: null,
        }, (slide) => siteDraft.slides.push(slide));
    } else if (action === "remove") {
        const ok = await v3dConfirm({
            title: "Excluir banner?", message: `“${siteDraft.slides[index].title}” sai da lista. O site só muda quando você publicar.`,
            confirmText: "Excluir", tone: "danger",
        });
        if (!ok) return;
        siteDraft.slides.splice(index, 1);
        renderSiteEditor();
    } else if (action === "reset") {
        const ok = await v3dConfirm({
            title: "Voltar ao site original?",
            message: "A ordem, os banners e os textos que você mudou serão apagados, e o site volta a ser como era antes da primeira edição. Não dá para desfazer.",
            confirmText: "Voltar ao original", tone: "danger",
        });
        if (ok) await sendSite("DELETE", "O site voltou ao original.");
    }
}

/* ---------- Publicar ---------- */

async function sendSite(method, message) {
    const buttons = [document.getElementById("site-save"), document.getElementById("site-discard")];
    buttons.forEach((b) => { b.disabled = true; });
    try {
        const data = await promoFetch(SITE_API_URL, {
            method,
            ...(method === "PUT" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(siteDraft) } : {}),
        });
        useSiteResponse(data);
        renderSiteEditor();
        updateSitePublishBar(message);
    } catch (error) {
        console.error(error);
        alert(error.userMessage || "Não foi possível atualizar o site. Tente novamente.");
    } finally {
        buttons.forEach((b) => { b.disabled = false; });
    }
}

const publishSite = () => sendSite("PUT", "Publicado! Recarregue o site para ver.");

async function discardSite() {
    const ok = await v3dConfirm({
        title: "Descartar alterações?", message: "Tudo volta a ser como está no site agora.",
        confirmText: "Descartar", cancelText: "Continuar editando", tone: "danger",
    });
    if (!ok) return;
    siteDraft = JSON.parse(sitePublished);
    renderSiteEditor();
}

/* ---------- Formulário ---------- */

function siteFieldHtml([path, label, options], index, draft) {
    const { type = options.options ? "select" : "text", max, required, hint, wide } = options;
    const id = `site-field-${index}`;
    const value = siteGet(draft, path);
    const attrs = `id="${id}" data-path="${path}"${max ? ` maxlength="${max}"` : ""}${required ? " required" : ""}`;
    const help = hint ? `<small class="form-hint">${escapeHtml(hint)}</small>` : "";
    const full = wide || ["textarea", "products", "checkbox"].includes(type) ? " site-field-wide" : "";

    if (type === "checkbox") {
        return `<div class="form-group${full}" data-field="${index}"><label class="flag-option"><input type="checkbox" ${attrs}${value ? " checked" : ""}>
            <span><strong>${escapeHtml(label)}</strong><small>${escapeHtml(hint || "")}</small></span></label></div>`;
    }
    const control = {
        text: () => `<input type="text" ${attrs} value="${promoAttr(value)}">`,
        textarea: () => `<textarea ${attrs} rows="${path.endsWith("items") ? 4 : 3}">${escapeHtml(value ?? "")}</textarea>`,
        select: () => `<select ${attrs}>${options.options.map(([v, text]) =>
            `<option value="${promoAttr(v)}"${String(v) === String(value ?? "") ? " selected" : ""}>${escapeHtml(text)}</option>`).join("")}</select>`,
        products: () => `<select id="${id}" data-add-product></select><ol class="promo-list site-chosen"></ol>`,
    }[type]();
    return `<div class="form-group${full}" data-field="${index}"><label for="${id}">${escapeHtml(label)}</label>${control}${help}</div>`;
}

// Edita uma cópia de "source"; só vai para o rascunho no "Aplicar".
function openSiteForm(title, kind, source, onApply = null) {
    const fields = SITE_FORMS[kind]();
    const copy = structuredClone(source);
    const modal = document.getElementById("site-modal");
    const grid = document.getElementById("site-fields");
    document.getElementById("site-modal-title").textContent = title;
    grid.innerHTML = fields.map((field, i) => siteFieldHtml(field, i, copy)).join("");

    // Mostra só os campos que valem (escondido e desabilitado não trava o "Aplicar")
    const sync = () => fields.forEach(([, , { when }], i) => {
        if (!when) return;
        const group = grid.querySelector(`[data-field="${i}"]`);
        group.hidden = !when(copy);
        group.querySelectorAll("input, select, textarea").forEach((el) => { el.disabled = group.hidden; });
    });

    const renderChosen = () => {
        const select = grid.querySelector("[data-add-product]");
        if (!select) return;
        const ids = copy.shelf.product_ids;
        const full = ids.length >= SITE_MAX_SHELF;
        select.innerHTML = `<option value="">${full ? `Limite de ${SITE_MAX_SHELF} produtos` : "Adicionar produto…"}</option>${full ? "" : siteData.products
            .filter((p) => p.active !== false && !ids.includes(p.id))
            .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join("")}`;
        select.setCustomValidity(ids.length ? "" : "Escolha pelo menos um produto.");
        grid.querySelector(".site-chosen").innerHTML = ids.map((id, i) => {
            const product = siteProduct(id);
            const name = product?.name ?? "Produto excluído";
            const button = (action, icon, text, disabled) => `<button type="button" class="icon-button" data-chosen="${action}" data-index="${i}"
                aria-label="${text}: ${promoAttr(name)}" title="${text}"${disabled ? " disabled" : ""}><i data-lucide="${icon}"></i></button>`;
            return `<li><span class="promo-main">${escapeHtml(name)}${product?.active === false ? '<small class="site-warning">Inativo: não aparece</small>' : ""}</span>
                <span class="site-actions">${button("up", "arrow-up", "Subir", i === 0)}${button("down", "arrow-down", "Descer", i === ids.length - 1)}${button("remove", "x", "Tirar")}</span></li>`;
        }).join("") || '<li class="promo-empty">Nenhum produto escolhido.</li>';
        lucide.createIcons();
    };

    grid.oninput = (event) => {
        const el = event.target;
        if (el.matches("[data-add-product]")) {
            if (el.value) copy.shelf.product_ids.push(Number(el.value));
            renderChosen();
            return;
        }
        const options = fields.find(([path]) => path === el.dataset.path)?.[2];
        if (!options) return;
        const value = el.type === "checkbox" ? el.checked : options.number ? Number(el.value) || null : el.value;
        siteSet(copy, el.dataset.path, value);
        sync();
    };
    grid.onclick = (event) => {
        const button = event.target.closest("[data-chosen]");
        if (!button) return;
        const ids = copy.shelf.product_ids;
        const index = Number(button.dataset.index);
        if (button.dataset.chosen === "remove") ids.splice(index, 1);
        else {
            const target = index + (button.dataset.chosen === "up" ? -1 : 1);
            [ids[index], ids[target]] = [ids[target], ids[index]];
        }
        modal.dataset.dirty = "1";
        renderChosen();
    };
    document.getElementById("site-form").onsubmit = (event) => {
        event.preventDefault();
        if (onApply) onApply(copy);
        else Object.assign(source, copy);
        modal.hidden = true;
        renderSiteEditor();
    };

    renderChosen();
    sync();
    lucide.createIcons();
    modal.hidden = false;
    modal.querySelector(".product-modal").scrollTop = 0;
}
