/* ============================================================
   Filamentos: estoque de carretéis usados na impressão 3D
   API: GET/POST /api/filamentos, GET/PUT/DELETE /api/filamentos/:id
   Usado em: index.html (lista) e filament.html (detalhes).
   Depende de: auth.js (apiFetch), escapeHtml e formatPrice
               (app.js no painel, filament-detail.js na página de detalhes),
               pages.js (content, removeClasses, showSkeleton, skeletonLine) só na lista.
   ============================================================ */

const FILAMENTS_API_URL = "/api/filamentos";

const FILAMENT_MATERIALS = ["PLA", "PLA+", "PETG", "ABS", "ASA", "TPU", "Nylon", "PC", "HIPS", "PVA"];
const FILAMENT_DIAMETERS = [1.75, 2.85];

// Peso do suporte (carretel vazio). No cadastro o peso é o da balança, com o
// suporte; o sistema desconta isso e guarda só o filamento em peso_g.
const FILAMENT_SPOOL_TARE_G = 163;

// Peso da balança -> gramas de filamento (nunca negativo). null = valor inválido.
function filamentNetWeight(scaleValue) {
    const text = String(scaleValue ?? "").trim();
    const gross = text === "" ? 1000 + FILAMENT_SPOOL_TARE_G : Number(text);
    if (!Number.isFinite(gross) || gross < 0) return null;
    return Math.max(0, Math.round(gross) - FILAMENT_SPOOL_TARE_G);
}

// Nomes de cor em português -> cor da bolinha (o campo "cor" é texto livre)
const FILAMENT_COLOR_NAMES = {
    preto: "#111111", branco: "#FAFAFA", cinza: "#8A8F98", prata: "#C0C4CA",
    vermelho: "#DC2626", vinho: "#7F1D1D", rosa: "#F472B6", magenta: "#D946EF",
    roxo: "#7C3AED", lilas: "#C4B5FD", azul: "#2563EB", "azul claro": "#60A5FA",
    "azul marinho": "#1E3A8A", ciano: "#06B6D4", turquesa: "#14B8A6",
    verde: "#16A34A", "verde limao": "#84CC16", "verde escuro": "#166534",
    amarelo: "#FACC15", laranja: "#F97316", dourado: "#D4A017", ouro: "#D4A017",
    marrom: "#7C4A21", bege: "#E7D7B9", madeira: "#A0703C", bronze: "#B0703A",
    cobre: "#B87333", transparente: "transparent", natural: "#EDE6D6",
};

let allFilaments = [];
let filamentsRequestId = 0;
let filamentMaterialFilter = "todos";
let filamentSearch = "";
let filamentSort = "recentes";
let filamentsEscHandler = null;

/* ---------- Utilitários ---------- */

function normalizeText(text = "") {
    return String(text).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

// Devolve uma cor CSS para a bolinha, ou null quando não dá para saber.
function filamentSwatch(cor) {
    const value = String(cor || "").trim();
    if (!value) return null;
    if (/^#|^rgb|^hsl/i.test(value) && CSS.supports("color", value)) return value;

    const name = normalizeText(value);
    if (FILAMENT_COLOR_NAMES[name]) return FILAMENT_COLOR_NAMES[name];
    // "Azul Bebê Silk" -> tenta pelo começo do nome
    const match = Object.keys(FILAMENT_COLOR_NAMES)
        .sort((a, b) => b.length - a.length)
        .find((key) => name.startsWith(key));
    if (match) return FILAMENT_COLOR_NAMES[match];
    return CSS.supports("color", value) ? value : null;
}

// Classes e variável CSS do "carretel" desenhado com a cor do filamento
function filamentSpoolAttrs(cor) {
    const swatch = filamentSwatch(cor);
    return {
        className: `${swatch === "transparent" ? " is-clear" : ""}${swatch ? "" : " is-unknown"}`,
        style: `--spool-color:${swatch && swatch !== "transparent" ? escapeHtml(swatch) : "var(--border)"}`,
    };
}

function filamentNumber(value) {
    return value === null || value === undefined || value === "" ? null : Number(value);
}

function formatFilamentCode(id) {
    return `FIL-${String(id).padStart(3, "0")}`;
}

function filamentDetailUrl(id) {
    return `filament.html?id=${encodeURIComponent(id)}`;
}

function formatWeight(grams) {
    const g = filamentNumber(grams);
    if (g == null) return "—";
    return g >= 1000
        ? `${(g / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} kg`
        : `${g.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} g`;
}

function formatDiameter(mm) {
    const d = filamentNumber(mm);
    return d == null ? "—" : `${d.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} mm`;
}

// peso_g é o quanto ainda resta no carretel. Abaixo disso, ele está "acabando".
const FILAMENT_LOW_GRAMS = 200;

function isFilamentLow(filament) {
    const grams = filamentNumber(filament.peso_g);
    return grams != null && grams < FILAMENT_LOW_GRAMS;
}

// A data vem do MySQL como "2026-11-28" ou ISO; usa só a parte da data.
function filamentDateValue(value) {
    if (!value) return "";
    const text = String(value).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function parseFilamentDate(value) {
    const text = filamentDateValue(value);
    if (!text) return null;
    const [y, m, d] = text.split("-").map(Number);
    return new Date(y, m - 1, d);
}

function formatFilamentDate(value) {
    const date = parseFilamentDate(value);
    return date
        ? date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }).replace(".", "")
        : null;
}

async function filamentRequest(url, options = {}) {
    const response = await apiFetch(url, {
        ...options,
        headers: options.body ? { "Content-Type": "application/json" } : undefined,
    });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        const error = new Error(data?.error || data?.erro || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }
    return data;
}

/* ---------- Card do carretel ----------
   Pensado para leitura fácil: cor e material em destaque, informações
   com rótulo escrito, o peso que resta bem grande e botões com texto. */

function filamentName(filament) {
    return `${filament.cor} · ${filament.material}`;
}


// "Restam 150 g" / "Acabou" para os carretéis que precisam de reposição
function filamentLowLabel(filament) {
    const grams = filamentNumber(filament.peso_g) || 0;
    return grams <= 0
        ? { label: "Acabou", state: "late" }
        : { label: `Restam ${formatWeight(grams)}`, state: "today" };
}

function createFilamentCard(filament, index, isNew = false) {
    const spool = filamentSpoolAttrs(filament.cor);
    const low = isFilamentLow(filament);
    const empty = (filamentNumber(filament.peso_g) || 0) <= 0;
    const bought = formatFilamentDate(filament.data_compra);
    const id = filament.id;
    const name = escapeHtml(filamentName(filament));

    return `
        <li class="filament-card${low ? " is-low" : ""}${isNew ? " is-new" : ""}" data-id="${id}" style="${spool.style}; --i: ${Math.min(index, 10)}">
            <div class="filament-card-head">
                <span class="filament-spool filament-card-spool${spool.className}" aria-hidden="true"><span></span></span>
                <div class="filament-card-title">
                    <a href="${filamentDetailUrl(id)}" class="filament-card-name">${escapeHtml(filament.cor)}</a>
                    <span class="filament-material">${escapeHtml(filament.material)}</span>
                </div>
                ${low ? `
                    <span class="overview-due filament-card-alert" data-state="${empty ? "late" : "today"}">
                        <i data-lucide="triangle-alert" aria-hidden="true"></i>
                        ${empty ? "Acabou" : "Acabando"}
                    </span>` : ""}
            </div>

            <dl class="filament-card-facts">
                <div><dt>Marca</dt><dd>${escapeHtml(filament.marca)}</dd></div>
                <div><dt>Diâmetro</dt><dd>${formatDiameter(filament.diametro_mm)}</dd></div>
                <div><dt>Comprado em</dt><dd>${bought || "Não informado"}</dd></div>
            </dl>

            <div class="filament-card-weight">
                <span>Resta no carretel</span>
                <strong>${formatWeight(filament.peso_g)}</strong>
            </div>

            <div class="filament-card-actions">
                <a class="btn-cancel overview-button" href="${filamentDetailUrl(id)}">
                    <i data-lucide="eye"></i> Ver detalhes
                </a>
                <button type="button" class="btn-cancel overview-button filament-action" data-action="edit" data-id="${id}" aria-label="Editar ${name}">
                    <i data-lucide="pencil"></i> Editar
                </button>
                <button type="button" class="btn-cancel overview-button filament-action filament-btn-delete" data-action="delete" data-id="${id}" aria-label="Excluir ${name}">
                    <i data-lucide="trash-2"></i> Excluir
                </button>
            </div>
        </li>
    `;
}

/* ---------- Renderização ---------- */

function matchesFilamentSearch(filament, term) {
    if (!term) return true;
    const haystack = normalizeText([
        filament.marca, filament.material, filament.cor, filament.observacoes,
        formatFilamentCode(filament.id),
    ].join(" "));
    return haystack.includes(term);
}

function sortFilaments(list) {
    const byText = (key) => (a, b) => String(a[key] || "").localeCompare(String(b[key] || ""), "pt-BR");
    const sorters = {
        recentes: (a, b) => (filamentDateValue(b.data_compra) || "").localeCompare(filamentDateValue(a.data_compra) || "") || b.id - a.id,
        marca: (a, b) => byText("marca")(a, b) || byText("cor")(a, b),
        cor: byText("cor"),
        restante: (a, b) => (filamentNumber(a.peso_g) ?? Infinity) - (filamentNumber(b.peso_g) ?? Infinity),
    };
    const compare = sorters[filamentSort] || sorters.recentes;
    return [...list].sort((a, b) => Number(isFilamentLow(b)) - Number(isFilamentLow(a)) || compare(a, b));
}

function plural(count, singular, pluralForm) {
    return `${count} ${count === 1 ? singular : pluralForm}`;
}

// Números do topo (mesmo visual da Visão geral)
function updateFilamentStats() {
    const totalGrams = allFilaments.reduce((sum, f) => sum + (filamentNumber(f.peso_g) || 0), 0);
    const low = allFilaments.filter(isFilamentLow).length;
    const materials = new Set(allFilaments.map((f) => normalizeText(f.material)).filter(Boolean)).size;

    const metric = (name) => document.querySelector(`[data-filament-metric="${name}"]`);
    const caption = (name) => document.querySelector(`[data-filament-caption="${name}"]`);
    const count = (el, value) => { el.textContent = Math.round(value); };
    const weight = (el, value) => { el.textContent = formatWeight(Math.round(value)); };
    const animate = typeof animateNumber === "function"
        ? animateNumber
        : (el, value, render) => render(el, value);

    if (!metric("count")) return;
    animate(metric("count"), allFilaments.length, count);
    animate(metric("weight"), totalGrams, weight);
    animate(metric("low"), low, count);

    caption("count").textContent = allFilaments.length
        ? `Em ${plural(materials, "material", "materiais")} diferentes`
        : "Nenhum carretel cadastrado";
    caption("low").textContent = low
        ? `Com menos de ${FILAMENT_LOW_GRAMS} g restantes`
        : "Nenhum carretel acabando";
    document.querySelector('[data-filament-card="low"]')?.classList.toggle("is-warning", low > 0);
}

// Seção "Precisam de reposição": os carretéis acabando, do mais vazio ao mais cheio
function renderFilamentRestock() {
    const region = document.getElementById("filaments-restock");
    if (!region) return;

    const low = allFilaments.filter(isFilamentLow)
        .sort((a, b) => (filamentNumber(a.peso_g) || 0) - (filamentNumber(b.peso_g) || 0));

    if (!allFilaments.length) {
        region.innerHTML = `<p class="products-empty overview-empty">Cadastre seus carretéis para acompanhar o estoque.</p>`;
        return;
    }

    if (!low.length) {
        region.innerHTML = `
            <p class="overview-all-good">
                <i data-lucide="circle-check"></i>
                Tudo certo! Nenhum carretel está acabando.
            </p>`;
        return;
    }

    region.innerHTML = `
        <ul class="overview-list">
            ${low.map((filament, index) => {
                const spool = filamentSpoolAttrs(filament.cor);
                const due = filamentLowLabel(filament);
                return `<li class="overview-item filament-restock-item" style="${spool.style}; --i: ${index}">
                    <span class="filament-spool${spool.className}" aria-hidden="true"><span></span></span>
                    <div class="overview-item-info">
                        <a href="${filamentDetailUrl(filament.id)}" class="filament-item-name">${escapeHtml(filamentName(filament))}</a>
                        <span>${escapeHtml(filament.marca)} · ${formatDiameter(filament.diametro_mm)}</span>
                    </div>
                    <span class="overview-due" data-state="${due.state}">${due.label}</span>
                </li>`;
            }).join("")}
        </ul>`;
}

// Opções do filtro de material, montadas a partir do que existe no estoque
function renderFilamentMaterialOptions() {
    const select = document.getElementById("filament-material-filter");
    if (!select) return;

    const counts = new Map();
    allFilaments.forEach((f) => {
        const key = String(f.material || "").trim();
        if (key) counts.set(key, (counts.get(key) || 0) + 1);
    });
    if (filamentMaterialFilter !== "todos" && !counts.has(filamentMaterialFilter)) filamentMaterialFilter = "todos";

    select.innerHTML = `<option value="todos">Todos os materiais (${allFilaments.length})</option>` +
        [...counts.keys()].sort((a, b) => a.localeCompare(b, "pt-BR"))
            .map((m) => `<option value="${escapeHtml(m)}">Só ${escapeHtml(m)} (${counts.get(m)})</option>`).join("");
    select.value = filamentMaterialFilter;
}

function renderFilaments(newId = null) {
    const list = document.getElementById("filaments-list");
    if (!list) return;

    const visible = sortFilaments(allFilaments.filter((f) =>
        (filamentMaterialFilter === "todos" || f.material === filamentMaterialFilter) &&
        matchesFilamentSearch(f, filamentSearch)
    ));

    list.innerHTML = visible.length
        ? `<ul class="filament-cards">${visible.map((f, i) => createFilamentCard(f, i, String(f.id) === String(newId))).join("")}</ul>`
        : `<p class="products-empty overview-empty">${allFilaments.length
            ? "Nenhum carretel encontrado. Tente buscar de outro jeito ou escolha “Todos os materiais”."
            : "Nenhum carretel cadastrado ainda. Clique em “Novo filamento” para começar."}</p>`;

    const count = document.getElementById("filaments-count");
    if (count) {
        count.textContent = allFilaments.length
            ? `Mostrando ${visible.length} de ${plural(allFilaments.length, "carretel", "carretéis")}`
            : "";
    }

    renderFilamentMaterialOptions();
    renderFilamentRestock();
    updateFilamentStats();
    lucide.createIcons();
}

function filamentListSkeleton(rows) {
    return `<ul class="overview-list" aria-hidden="true">${Array.from({ length: rows }, () => `
        <li class="overview-item">
            <div class="overview-item-info">${skeletonLine("skeleton-medium")}${skeletonLine("skeleton-short")}</div>
        </li>`).join("")}</ul>`;
}

async function loadFilaments(showLoading = false, newId = null) {
    const list = document.getElementById("filaments-list");
    if (!list) return;

    const requestId = ++filamentsRequestId;
    if (showLoading) {
        showSkeleton(list, filamentListSkeleton(4));
        const restock = document.getElementById("filaments-restock");
        if (restock) showSkeleton(restock, filamentListSkeleton(2));
        document.querySelectorAll("[data-filament-metric]").forEach((el) => {
            el.innerHTML = skeletonLine("skeleton-metric");
        });
    }

    try {
        const data = await filamentRequest(FILAMENTS_API_URL);
        if (requestId !== filamentsRequestId || !list.isConnected) return;
        allFilaments = Array.isArray(data) ? data : [];
        renderFilaments(newId);
    } catch (erro) {
        console.error("Erro ao carregar filamentos:", erro);
        if (requestId !== filamentsRequestId || !list.isConnected) return;
        const message = '<p class="products-empty overview-empty" role="alert">Não foi possível carregar os filamentos. Atualize a página para tentar de novo.</p>';
        list.innerHTML = message;
        const restock = document.getElementById("filaments-restock");
        if (restock) restock.innerHTML = message;
        document.querySelectorAll("[data-filament-metric]").forEach((el) => { el.textContent = "—"; });
    } finally {
        if (requestId === filamentsRequestId && list.isConnected) {
            list.removeAttribute("aria-busy");
            document.getElementById("filaments-restock")?.removeAttribute("aria-busy");
        }
    }
}

/* ---------- Modais (cadastro/edição e exclusão) ----------
   Compartilhados entre a lista (index.html) e a página de detalhes (filament.html). */

function filamentModalsHtml() {
    const materialOptions = FILAMENT_MATERIALS.map((m) => `<option value="${m}"></option>`).join("");
    const diameterOptions = FILAMENT_DIAMETERS.map((d) =>
        `<option value="${d}">${d.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} mm</option>`).join("");
    const quickColors = ["Preto", "Branco", "Cinza", "Vermelho", "Azul", "Verde", "Amarelo", "Laranja", "Rosa", "Roxo", "Transparente"]
        .map((name) => {
            const swatch = filamentSwatch(name);
            return `<button type="button" class="filament-color-chip" data-color="${name}" title="${name}">
                <span class="filament-dot${swatch === "transparent" ? " is-clear" : ""}" style="${swatch !== "transparent" ? `background:${swatch}` : ""}"></span>${name}
            </button>`;
        }).join("");

    return `
<!-- Modal de novo / editar filamento -->
<div class="modal-overlay" id="filament-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="filament-modal-title">

        <div class="modal-header">
            <div>
                <h2 id="filament-modal-title">Novo filamento</h2>
                <p id="filament-modal-subtitle">Cadastre um carretel no estoque.</p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                <i data-lucide="x"></i>
            </button>
        </div>

        <form id="filament-form">
            <div class="form-body">

                <div class="form-grid">
                    <div class="form-group">
                        <label for="filament-brand">Marca *</label>
                        <input type="text" id="filament-brand" placeholder="Ex: Voolt3D, 3D Lab, Bambu" required maxlength="60">
                    </div>

                    <div class="form-group">
                        <label for="filament-material">Material *</label>
                        <input type="text" id="filament-material" list="filament-materials" placeholder="Ex: PLA" required maxlength="20">
                        <datalist id="filament-materials">${materialOptions}</datalist>
                    </div>
                </div>

                <div class="form-group">
                    <label for="filament-color">Cor *</label>
                    <div class="color-input-row">
                        <input type="color" id="filament-color-picker" value="#16A34A" aria-label="Escolher cor">
                        <span class="filament-color-preview" id="filament-color-preview" aria-hidden="true"></span>
                        <input type="text" id="filament-color" placeholder="Nome ou código (ex: Preto ou #111111)" required maxlength="40">
                    </div>
                    <div class="filament-color-quick" id="filament-color-quick">${quickColors}</div>
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="filament-diameter">Diâmetro</label>
                        <select id="filament-diameter">${diameterOptions}</select>
                    </div>

                    <div class="form-group">
                        <label for="filament-weight">Peso na balança (g)</label>
                        <input type="number" id="filament-weight" min="0" step="1" value="${1000 + FILAMENT_SPOOL_TARE_G}"
                            aria-describedby="filament-weight-hint">
                        <small class="filament-hint" id="filament-weight-hint" aria-live="polite"></small>
                    </div>

                    <div class="form-group">
                        <label for="filament-initial-weight">Peso inicial (g)</label>
                        <input type="number" id="filament-initial-weight" min="1" step="1" value="1000">
                        <small class="filament-hint">Peso do carretel novo. Usado no custo por grama.</small>
                    </div>
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="filament-price">Preço pago (R$)</label>
                        <input type="number" id="filament-price" min="0" step="0.01" placeholder="Opcional">
                    </div>

                    <div class="form-group">
                        <label for="filament-date">Data da compra</label>
                        <input type="date" id="filament-date">
                    </div>
                </div>

                <div class="form-group">
                    <label for="filament-notes">Observações</label>
                    <textarea id="filament-notes" rows="3" maxlength="255"
                        placeholder="Ex: temperatura ideal 215 °C, comprado na Shopee"></textarea>
                </div>
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary" id="filament-submit">
                    <i data-lucide="check"></i>
                    Salvar filamento
                </button>
            </div>
        </form>
    </div>
</div>

<!-- Modal: excluir filamento -->
<div class="modal-overlay" id="filament-delete-modal" hidden>
    <div class="product-modal confirm-modal" role="alertdialog" aria-modal="true"
        aria-labelledby="filament-delete-title" aria-describedby="filament-delete-text">
        <div class="confirm-body">
            <div class="confirm-icon"><i data-lucide="trash-2"></i></div>
            <h2 id="filament-delete-title">Excluir filamento?</h2>
            <p id="filament-delete-text">Essa ação não pode ser desfeita.</p>
        </div>
        <div class="modal-footer">
            <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
            <button type="button" class="btn-danger" id="confirm-filament-delete">
                <i data-lucide="trash-2"></i>
                Excluir
            </button>
        </div>
    </div>
</div>
`;
}

/* Liga os modais já inseridos na página.
   onSaved({ id, data, isNew }) e onDeleted(id) avisam quem chamou. */
function createFilamentModals({ onSaved, onDeleted }) {
    const field = (id) => document.getElementById(id);
    const modal = field("filament-modal");
    const form = field("filament-form");
    const deleteModal = field("filament-delete-modal");
    const confirmDelete = field("confirm-filament-delete");
    const colorInput = field("filament-color");
    const colorPicker = field("filament-color-picker");
    const colorPreview = field("filament-color-preview");
    let editingId = null;

    const closeModal = (m) => { m.hidden = true; };
    [modal, deleteModal].forEach((m) => {
        m.querySelectorAll("[data-close-modal]").forEach((btn) => btn.addEventListener("click", () => closeModal(m)));
        m.addEventListener("click", (event) => { if (event.target === m) closeModal(m); });
    });

    if (filamentsEscHandler) document.removeEventListener("keydown", filamentsEscHandler);
    filamentsEscHandler = (event) => {
        if (event.key === "Escape") [modal, deleteModal].forEach(closeModal);
    };
    document.addEventListener("keydown", filamentsEscHandler);

    function syncColorPreview() {
        const swatch = filamentSwatch(colorInput.value);
        colorPreview.style.background = swatch && swatch !== "transparent" ? swatch : "";
        colorPreview.classList.toggle("is-clear", swatch === "transparent");
        colorPreview.classList.toggle("is-unknown", !swatch);
    }

    colorPicker.addEventListener("input", () => {
        colorInput.value = colorPicker.value.toUpperCase();
        syncColorPreview();
    });
    colorInput.addEventListener("input", syncColorPreview);

    // Chips de cores rápidas
    field("filament-color-quick").addEventListener("click", (event) => {
        const chip = event.target.closest("[data-color]");
        if (!chip) return;
        colorInput.value = chip.dataset.color;
        syncColorPreview();
    });

    // Mostra quanto de filamento sobra depois de tirar o suporte
    function syncNetWeight() {
        const hint = field("filament-weight-hint");
        const net = filamentNetWeight(field("filament-weight").value);
        hint.textContent = net === null
            ? "Informe o peso que aparece na balança."
            : `Filamento: ${net} g (já sem os ${FILAMENT_SPOOL_TARE_G} g do suporte).`;
    }
    field("filament-weight").addEventListener("input", syncNetWeight);

    function openForm(filament = null, { duplicate = false } = {}) {
        editingId = filament && !duplicate ? filament.id : null;
        form.reset();

        field("filament-modal-title").textContent = editingId
            ? `Editar ${formatFilamentCode(filament.id)}`
            : duplicate ? "Duplicar filamento" : "Novo filamento";
        field("filament-modal-subtitle").textContent = editingId
            ? "Atualize as informações do carretel."
            : "Cadastre um carretel no estoque.";

        field("filament-diameter").value = "1.75";
        field("filament-weight").value = String(1000 + FILAMENT_SPOOL_TARE_G);
        field("filament-initial-weight").value = "1000";

        if (filament) {
            field("filament-brand").value = filament.marca || "";
            field("filament-material").value = filament.material || "";
            colorInput.value = filament.cor || "";
            field("filament-diameter").value = filamentNumber(filament.diametro_mm) ?? 1.75;
            // O campo é o peso na balança: filamento guardado + suporte
            field("filament-weight").value = (filamentNumber(filament.peso_g) ?? 1000) + FILAMENT_SPOOL_TARE_G;
            field("filament-initial-weight").value = filamentNumber(filament.peso_inicial_g) ?? Math.max(1000, filamentNumber(filament.peso_g) ?? 0);
            field("filament-price").value = filamentNumber(filament.preco) == null ? "" : Number(filament.preco).toFixed(2);
            field("filament-date").value = duplicate ? "" : filamentDateValue(filament.data_compra);
            field("filament-notes").value = filament.observacoes || "";
        }

        const swatch = filamentSwatch(colorInput.value);
        if (swatch && swatch.startsWith("#") && swatch.length === 7) colorPicker.value = swatch;
        syncColorPreview();
        syncNetWeight();

        modal.hidden = false;
        field("filament-brand").focus();
    }

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const submit = field("filament-submit");
        const priceValue = field("filament-price").value;

        const data = {
            marca: field("filament-brand").value.trim(),
            material: field("filament-material").value.trim(),
            cor: colorInput.value.trim(),
            diametro_mm: Number(field("filament-diameter").value) || 1.75,
            // Peso da balança menos o suporte
            peso_g: filamentNetWeight(field("filament-weight").value),
            peso_inicial_g: field("filament-initial-weight").value === "" ? undefined : Number(field("filament-initial-weight").value),
            preco: priceValue === "" ? null : Number(Number(priceValue).toFixed(2)),
            data_compra: field("filament-date").value || null,
            observacoes: field("filament-notes").value.trim() || null,
        };

        if (!data.marca || !data.material || !data.cor) {
            alert("Preencha marca, material e cor.");
            return;
        }
        if (data.peso_g === null) {
            alert("Informe o peso na balança.");
            return;
        }
        if (data.peso_inicial_g !== undefined && !(data.peso_inicial_g >= 1)) {
            alert("Informe um peso inicial válido.");
            return;
        }
        if (data.peso_inicial_g !== undefined && data.peso_g > data.peso_inicial_g) {
            alert(`O filamento (${data.peso_g} g, já sem os ${FILAMENT_SPOOL_TARE_G} g do suporte) não pode ser maior que o peso inicial.`);
            return;
        }
        if (data.preco !== null && !(data.preco >= 0)) {
            alert("Informe um preço válido.");
            return;
        }

        submit.disabled = true;
        try {
            const isNew = !editingId;
            const result = await filamentRequest(isNew ? FILAMENTS_API_URL : `${FILAMENTS_API_URL}/${editingId}`, {
                method: isNew ? "POST" : "PUT",
                body: JSON.stringify(data),
            });
            closeModal(modal);
            // O POST devolve só o id e o PUT só uma mensagem.
            await onSaved({ id: isNew ? result?.id : editingId, data, isNew });
        } catch (erro) {
            console.error("Erro ao salvar filamento:", erro);
            alert(erro.message || "Não foi possível salvar o filamento.");
        } finally {
            submit.disabled = false;
        }
    });

    function openDelete(filament) {
        deleteModal.dataset.filamentId = filament.id;
        field("filament-delete-text").textContent =
            `${filament.marca} · ${filament.material} ${filament.cor} será removido do estoque. Essa ação não pode ser desfeita.`;
        deleteModal.hidden = false;
    }

    confirmDelete.addEventListener("click", async () => {
        const id = deleteModal.dataset.filamentId;
        if (!id || confirmDelete.disabled) return;

        confirmDelete.disabled = true;
        try {
            await filamentRequest(`${FILAMENTS_API_URL}/${id}`, { method: "DELETE" });
            closeModal(deleteModal);
            await onDeleted(id);
        } catch (erro) {
            console.error("Erro ao excluir filamento:", erro);
            alert(erro.message || "Não foi possível excluir o filamento.");
        } finally {
            confirmDelete.disabled = false;
        }
    });

    return { openForm, openDelete };
}

/* ---------- Página de lista: modais e filtros ---------- */

function initFilamentModals() {
    const list = document.getElementById("filaments-list");
    if (!list) return;

    const modals = createFilamentModals({
        async onSaved({ id, data, isNew }) {
            if (isNew) {
                await loadFilaments(false, id);
                return;
            }
            const index = allFilaments.findIndex((f) => String(f.id) === String(id));
            if (index !== -1) allFilaments[index] = { ...allFilaments[index], ...data };
            renderFilaments();
        },
        onDeleted(id) {
            allFilaments = allFilaments.filter((f) => String(f.id) !== String(id));
            renderFilaments();
        },
    });

    document.getElementById("new-filament")?.addEventListener("click", () => modals.openForm());

    list.addEventListener("click", (event) => {
        const button = event.target.closest(".filament-action");
        if (!button) return;

        const filament = allFilaments.find((f) => String(f.id) === button.dataset.id);
        if (!filament) return;

        switch (button.dataset.action) {
            case "edit": modals.openForm(filament); break;
            case "duplicate": modals.openForm(filament, { duplicate: true }); break;
            case "delete": modals.openDelete(filament); break;
        }
    });
}

function initFilamentFilters() {
    const material = document.getElementById("filament-material-filter");
    material?.addEventListener("change", () => {
        filamentMaterialFilter = material.value;
        renderFilaments();
    });

    const search = document.getElementById("search-filaments");
    search?.addEventListener("input", () => {
        filamentSearch = normalizeText(search.value);
        renderFilaments();
    });

    const sort = document.getElementById("filament-sort");
    sort?.addEventListener("change", () => {
        filamentSort = sort.value;
        renderFilaments();
    });
}

/* ---------- Página de lista ---------- */

function filamentsTemplate() {
    const metrics = [
        ["count", "Carretéis no estoque", "disc-3", "Somando todos os materiais"],
        ["weight", "Filamento disponível", "weight", "O que ainda resta em todos os carretéis"],
        ["low", "Carretéis acabando", "triangle-alert", `Com menos de ${FILAMENT_LOW_GRAMS} g restantes`],
    ];

    return `
<div class="overview filament-page">
<header class="page-header">
    <div>
        <h1>Filamentos</h1>
        <p>O que tem no estoque e o que está acabando.</p>
    </div>

    <button type="button" class="btn-primary" id="new-filament">
        <i data-lucide="plus"></i>
        Novo filamento
    </button>
</header>

<!-- Números principais (mesmo visual da Visão geral) -->
<section class="stats-grid overview-stats" aria-label="Resumo do estoque">
    ${metrics.map(([id, label, icon, caption]) => `
    <div class="stat-card overview-stat" data-filament-card="${id}">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="${icon}"></i></span>
            <span class="overview-stat-label">${label}</span>
        </div>
        <strong class="overview-stat-value" data-filament-metric="${id}">0</strong>
        <small class="overview-stat-caption" data-filament-caption="${id}">${caption}</small>
    </div>`).join("")}
</section>

<!-- O que precisa de atenção -->
<section class="products-section overview-section" aria-labelledby="filaments-restock-title">
    <div class="overview-section-header">
        <div>
            <h2 id="filaments-restock-title">Precisam de reposição</h2>
            <p>Carretéis com menos de ${FILAMENT_LOW_GRAMS} g. Vale comprar mais antes que acabem.</p>
        </div>
    </div>
    <div id="filaments-restock" aria-live="polite"></div>
</section>

<!-- Todos os carretéis -->
<section class="products-section overview-section" aria-labelledby="filaments-all-title">
    <div class="overview-section-header">
        <div>
            <h2 id="filaments-all-title">Todos os carretéis</h2>
            <p>Clique em “Ver detalhes” para ver tudo sobre um carretel.</p>
        </div>
    </div>

    <div class="filters filament-filters">
        <div class="search-box">
            <i data-lucide="search"></i>
            <input type="search" id="search-filaments" placeholder="Buscar por cor, marca ou material..." aria-label="Buscar carretéis">
        </div>

        <label class="filament-filter">
            <span>Material</span>
            <select id="filament-material-filter">
                <option value="todos">Todos os materiais</option>
            </select>
        </label>

        <label class="filament-filter">
            <span>Ordem</span>
            <select id="filament-sort">
                <option value="recentes">Comprados por último primeiro</option>
                <option value="restante">Os mais vazios primeiro</option>
                <option value="cor">Por cor (A a Z)</option>
                <option value="marca">Por marca (A a Z)</option>
            </select>
        </label>
    </div>

    <div id="filaments-list" aria-live="polite"></div>

    <div class="table-footer">
        <span id="filaments-count" role="status"></span>
    </div>
</section>
</div>

${filamentModalsHtml()}
`;
}

function filamentsPage() {
    const link = document.querySelector(".linkFilaments");
    removeClasses();
    setCurrentRoute("filamentos");
    link?.classList.add("active");
    link?.setAttribute("aria-current", "page");

    content.innerHTML = filamentsTemplate();

    filamentMaterialFilter = "todos";
    filamentSearch = "";
    filamentSort = "recentes";

    initFilamentFilters();
    initFilamentModals();

    lucide.createIcons();
    loadFilaments(true);
}
