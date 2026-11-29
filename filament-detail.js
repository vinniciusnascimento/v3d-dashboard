/* ============================================================
   Detalhes do filamento (filament.html?id=123)
   Usa: auth.js (apiFetch) e filaments.js (helpers, modais e API).
   Este arquivo só é carregado no filament.html; por isso define
   aqui escapeHtml e formatPrice (no painel eles vêm do app.js).
   ============================================================ */

function escapeHtml(text = "") {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
}

function formatPrice(value) {
    if (value === null || value === undefined || value === "") return "Sob consulta";
    return Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// Valores de referência por material (densidade em g/cm³ e temperaturas em °C).
// Servem de ponto de partida; o ideal é seguir o que o fabricante indica.
const FILAMENT_MATERIAL_INFO = {
    "PLA": { density: 1.24, nozzle: "190–220", bed: "50–60", tip: "Fácil de imprimir, pouca deformação. Não aguenta calor." },
    "PLA+": { density: 1.24, nozzle: "200–230", bed: "50–65", tip: "PLA mais resistente a impacto, imprime parecido com o PLA comum." },
    "PETG": { density: 1.27, nozzle: "230–250", bed: "70–85", tip: "Resistente e flexível. Diminua o ventilador para melhorar a adesão entre camadas." },
    "ABS": { density: 1.04, nozzle: "230–250", bed: "95–110", tip: "Precisa de impressora fechada. Solta odor; imprima em local ventilado." },
    "ASA": { density: 1.07, nozzle: "240–260", bed: "90–110", tip: "Parecido com ABS, mas resistente a sol (UV). Bom para peças externas." },
    "TPU": { density: 1.21, nozzle: "210–230", bed: "40–60", tip: "Flexível. Imprima devagar e com pouca retração." },
    "NYLON": { density: 1.14, nozzle: "240–270", bed: "70–90", tip: "Muito resistente, mas absorve umidade. Seque antes de usar." },
    "PC": { density: 1.20, nozzle: "260–300", bed: "100–120", tip: "Alta resistência térmica e mecânica. Exige impressora fechada." },
    "HIPS": { density: 1.04, nozzle: "220–240", bed: "90–110", tip: "Usado como suporte solúvel em limoneno para peças em ABS." },
    "PVA": { density: 1.23, nozzle: "180–200", bed: "45–60", tip: "Suporte solúvel em água. Guarde bem seco." },
};
const FILAMENT_DEFAULT_DENSITY = 1.24;

function filamentMaterialInfo(material) {
    const key = String(material || "").trim().toUpperCase();
    return FILAMENT_MATERIAL_INFO[key] || FILAMENT_MATERIAL_INFO[key.replace(/\+$/, "")] || null;
}

// Comprimento aproximado (em metros) de uma quantidade de filamento
function filamentLengthMeters(grams, filament) {
    const g = filamentNumber(grams);
    const diameter = filamentNumber(filament.diametro_mm) || 1.75;
    if (!g) return null;
    const density = filamentMaterialInfo(filament.material)?.density || FILAMENT_DEFAULT_DENSITY;
    const areaCm2 = Math.PI * (diameter / 20) ** 2; // raio em cm = diâmetro(mm) / 20
    return g / (density * areaCm2) / 100;
}

function formatMeters(meters) {
    if (meters == null) return "—";
    return `${meters.toLocaleString("pt-BR", { maximumFractionDigits: meters < 10 ? 1 : 0 })} m`;
}

function daysSince(date) {
    if (!date) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((today - date) / 86400000);
}

function describeAge(days) {
    if (days == null) return "—";
    if (days < 0) return "Compra futura";
    if (days === 0) return "Hoje";
    if (days < 30) return `${days} dia${days > 1 ? "s" : ""}`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} ${months > 1 ? "meses" : "mês"}`;
    const years = Math.floor(days / 365);
    return `${years} ano${years > 1 ? "s" : ""}`;
}

/* ---------- Estado ---------- */

let currentFilament = null;
let filamentDetailModals = null;
// A página é pública. Só quem está logado vê os botões de editar e o histórico de pedidos.
let filamentCanEdit = false;

function filamentIdFromUrl() {
    const id = Number(new URLSearchParams(window.location.search).get("id"));
    return Number.isInteger(id) && id > 0 ? id : null;
}

/* ---------- Renderização ---------- */

function detailRow(icon, label, value, hint = "") {
    return `
        <div class="filament-spec">
            <dt><i data-lucide="${icon}"></i>${label}</dt>
            <dd>${value}${hint ? `<small>${hint}</small>` : ""}</dd>
        </div>`;
}

function renderFilamentDetail(filament) {
    const root = document.getElementById("filament-detail");
    const spool = filamentSpoolAttrs(filament.cor);
    const swatch = filamentSwatch(filament.cor);
    const price = filamentNumber(filament.preco);
    const availableWeight = formatWeight(filament.peso_g);
    const low = isFilamentLow(filament);
    const bought = parseFilamentDate(filament.data_compra);
    const age = daysSince(bought);
    const length = filamentLengthMeters(filament.peso_g, filament);
    const info = filamentMaterialInfo(filament.material);

    document.title = `V3D - ${filament.marca} ${filament.material} ${filament.cor}`;

    root.innerHTML = `
        <section class="filament-hero" style="${spool.style}">
            <div class="filament-hero-spool${spool.className}" aria-hidden="true">
                <span class="filament-hero-ring"></span>
                <span class="filament-hero-hub"></span>
            </div>

            <div class="filament-hero-info">
                <div class="filament-hero-badges">
                    <span class="order-number">${formatFilamentCode(filament.id)}</span>
                    <span class="filament-material">${escapeHtml(filament.material)}</span>
                </div>
                <h1>${escapeHtml(filament.marca)}</h1>
                <p class="filament-hero-color">
                    <span class="filament-dot${swatch === "transparent" ? " is-clear" : ""}" style="${swatch && swatch !== "transparent" ? `background:${escapeHtml(swatch)}` : ""}"></span>
                    <span>${escapeHtml(filament.cor)}</span>
                </p>
            </div>

            <div class="filament-hero-metrics">
                <p class="filament-hero-stock${low ? " is-low" : ""}">
                    <span>Filamento disponível</span>
                    <strong>${availableWeight}</strong>
                </p>

                <div class="filament-hero-price">
                    <span>Preço pago</span>
                    <strong>${price == null ? "—" : formatPrice(price)}</strong>
                    ${bought ? `<small>em ${formatFilamentDate(filament.data_compra)}</small>` : ""}
                </div>
            </div>

            ${filamentCanEdit ? `
            <div class="filament-hero-actions">
                <button type="button" class="btn-primary" data-detail-action="edit">
                    <i data-lucide="pencil"></i> Editar
                </button>
                <button type="button" class="btn-cancel" data-detail-action="duplicate">
                    <i data-lucide="copy"></i> Duplicar
                </button>
                <button type="button" class="btn-cancel filament-btn-delete" data-detail-action="delete">
                    <i data-lucide="trash-2"></i> Excluir
                </button>
            </div>` : ""}
        </section>

        <div class="filament-detail-grid">
            <div class="filament-detail-col">
                <section class="filament-panel">
                    <h2>Especificações</h2>
                    <dl class="filament-specs">
                        ${detailRow("layers", "Material", escapeHtml(filament.material))}
                        ${detailRow("circle-dot", "Diâmetro", formatDiameter(filament.diametro_mm))}
                        ${detailRow(low ? "triangle-alert" : "weight", "Peso atual", availableWeight, low ? "acabando" : "restante no carretel")}
                        ${detailRow("ruler", "Comprimento restante", `≈ ${formatMeters(length)}`, info ? "" : "densidade padrão do PLA")}
                        ${detailRow("calendar", "Data da compra", formatFilamentDate(filament.data_compra) || "Não informada")}
                        ${detailRow("hourglass", "No estoque há", describeAge(age))}
                    </dl>
                </section>

                <section class="filament-panel">
                    <h2>Observações</h2>
                    ${filament.observacoes
                        ? `<p class="filament-detail-notes">${escapeHtml(filament.observacoes)}</p>`
                        : `<p class="filament-detail-empty">Nenhuma observação.${filamentCanEdit ? " Use “Editar” para anotar temperatura, onde comprou etc." : ""}</p>`}
                </section>
            </div>

            <div class="filament-detail-col">
                <section class="filament-panel">
                    <h2>Dá para imprimir?</h2>
                    <p class="filament-panel-sub">Veja se o que resta no carretel é suficiente para uma peça.</p>

                    <div class="form-group">
                        <label for="calc-grams">Peso da peça (g)</label>
                        <input type="number" id="calc-grams" min="0" step="0.1" placeholder="Ex: 45" inputmode="decimal">
                    </div>
                    <div class="filament-calc-presets" id="calc-presets">
                        ${[10, 25, 50, 100, 250].map((g) => `<button type="button" class="filament-color-chip" data-grams="${g}">${g} g</button>`).join("")}
                    </div>

                    <dl class="filament-calc-result" id="calc-result">
                        <div><dt>Peças possíveis</dt><dd id="calc-pieces">—</dd></div>
                        <div><dt>Sobra depois</dt><dd id="calc-left">—</dd></div>
                        <div><dt>Filamento usado</dt><dd id="calc-length">—</dd></div>
                    </dl>
                    <p class="filament-calc-warning" id="calc-warning" hidden>
                        <i data-lucide="triangle-alert"></i>
                        <span>Não dá: falta filamento para essa peça.</span>
                    </p>
                </section>

                <section class="filament-panel">
                    <h2>Referência de impressão · ${escapeHtml(filament.material)}</h2>
                    ${info ? `
                        <div class="filament-temps">
                            <div><i data-lucide="flame"></i><span>Bico</span><strong>${info.nozzle} °C</strong></div>
                            <div><i data-lucide="square"></i><span>Mesa</span><strong>${info.bed} °C</strong></div>
                            <div><i data-lucide="atom"></i><span>Densidade</span><strong>${info.density.toLocaleString("pt-BR")} g/cm³</strong></div>
                        </div>
                        <p class="filament-detail-tip"><i data-lucide="lightbulb"></i>${info.tip}</p>
                        <p class="filament-detail-empty">Valores típicos. Confira a etiqueta do carretel.</p>`
                    : `<p class="filament-detail-empty">Sem referência para esse material. Anote as temperaturas nas observações.</p>`}
                </section>
            </div>
        </div>

        <section class="filament-panel filament-usage-history" id="filament-usage-history" hidden>
            <h2 id="filament-usage-title">Usado em pedidos</h2>
            <ul class="filament-usage-list" id="filament-usage-list"></ul>
        </section>

        <section class="filament-panel filament-related" id="filament-related" hidden>
            <h2 id="filament-related-title">Outros carretéis</h2>
            <div class="filament-related-list" id="filament-related-list"></div>
        </section>
    `;

    root.removeAttribute("aria-busy");
    bindFilamentCalculator(filament);
    lucide.createIcons();
}

function bindFilamentCalculator(filament) {
    const input = document.getElementById("calc-grams");
    const remaining = filamentNumber(filament.peso_g) || 0;
    const warning = document.getElementById("calc-warning");
    const set = (id, text) => { document.getElementById(id).textContent = text; };

    function update() {
        const grams = Number(String(input.value).replace(",", "."));
        const valid = grams > 0;
        const pieces = valid ? Math.floor(remaining / grams) : null;

        set("calc-pieces", valid ? pieces.toLocaleString("pt-BR") : "—");
        set("calc-left", valid && pieces > 0 ? formatWeight(remaining - grams) : "—");
        set("calc-length", valid ? `≈ ${formatMeters(filamentLengthMeters(grams, filament))}` : "—");
        warning.hidden = !(valid && pieces === 0);
        document.getElementById("calc-result").classList.toggle("is-short", valid && pieces === 0);
    }

    input.addEventListener("input", update);
    document.getElementById("calc-presets").addEventListener("click", (event) => {
        const preset = event.target.closest("[data-grams]");
        if (!preset) return;
        input.value = preset.dataset.grams;
        update();
    });
}

// Pedidos em que esse carretel foi usado (registrados no detalhe do pedido)
async function renderFilamentUsage(filament) {
    try {
        const usages = await filamentRequest(`${FILAMENTS_API_URL}/${filament.id}/consumo`);
        if (!Array.isArray(usages) || currentFilament?.id !== filament.id) return;
        const section = document.getElementById("filament-usage-history");
        if (!section || !usages.length) return;

        const total = usages.reduce((sum, u) => sum + u.grams, 0);
        document.getElementById("filament-usage-title").textContent =
            `Usado em pedidos · ${formatWeight(total)} no total`;
        document.getElementById("filament-usage-list").innerHTML = usages.map((u) => {
            const order = u.order_number != null
                ? `Pedido #${String(u.order_number).padStart(3, "0")} · ${escapeHtml(u.order_customer || "")}`
                : "Pedido excluído";
            const date = new Date(u.created_at);
            return `
                <li>
                    <span>${order}<small>${isNaN(date) ? "" : date.toLocaleDateString("pt-BR")}</small></span>
                    <strong>${formatWeight(u.grams)}</strong>
                </li>`;
        }).join("");
        section.hidden = false;
    } catch (erro) {
        console.error("Erro ao carregar consumo do filamento:", erro);
    }
}

// Outros carretéis do mesmo material (vêm junto com o carretel, da rota pública)
function renderRelatedFilaments(filament, related, total) {
    const section = document.getElementById("filament-related");
    if (!section || !Array.isArray(related) || !related.length) return;

    document.getElementById("filament-related-title").textContent =
        `Outros carretéis de ${filament.material} (${total ?? related.length})`;
    document.getElementById("filament-related-list").innerHTML = related.map((f) => {
        const spool = filamentSpoolAttrs(f.cor);
        return `
            <a class="filament-related-item" href="${filamentDetailUrl(f.id)}" style="${spool.style}">
                <span class="filament-spool${spool.className}" aria-hidden="true"><span></span></span>
                <span class="filament-related-text">
                    <strong>${escapeHtml(f.cor)}</strong>
                    <small>${escapeHtml(f.marca)} · ${formatWeight(f.peso_g)}</small>
                </span>
            </a>`;
    }).join("");
    section.hidden = false;
}

// "Voltar para Filamentos" leva ao painel (pede login): só aparece para quem está logado
function syncFilamentBackLinks() {
    document.querySelectorAll('a[href="/#filamentos"]').forEach((link) => {
        link.hidden = !filamentCanEdit;
    });
}

function renderFilamentDetailError(title, message) {
    const root = document.getElementById("filament-detail");
    root.removeAttribute("aria-busy");
    root.innerHTML = `
        <section class="filament-panel filament-detail-error">
            <div class="confirm-icon"><i data-lucide="disc-3"></i></div>
            <h1>${title}</h1>
            <p>${message}</p>
            <a href="/#filamentos" class="btn-primary"><i data-lucide="arrow-left"></i> Voltar para Filamentos</a>
        </section>`;
    syncFilamentBackLinks();
    lucide.createIcons();
}

// Rota pública (sem login): o carretel, outros do mesmo material e se dá para editar
async function fetchPublicFilament(id) {
    const response = await fetch(`/api/publico/filamentos/${id}`);
    const data = await response.json().catch(() => null);
    filamentCanEdit = Boolean(data?.can_edit);
    if (!response.ok) {
        const error = new Error(data?.error || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
    }
    return data;
}

async function loadFilamentDetail(id) {
    try {
        const data = await fetchPublicFilament(id);
        currentFilament = data.filament;
        renderFilamentDetail(currentFilament);
        syncFilamentBackLinks();
        renderRelatedFilaments(currentFilament, data.related, data.related_total);
        if (filamentCanEdit) renderFilamentUsage(currentFilament);
    } catch (erro) {
        console.error("Erro ao carregar filamento:", erro);
        if (erro.status === 404 || erro.status === 400) {
            renderFilamentDetailError("Filamento não encontrado",
                filamentCanEdit ? "Ele pode ter sido excluído. Confira a lista de filamentos." : "Ele pode ter sido excluído.");
        } else {
            renderFilamentDetailError("Não foi possível carregar", "Verifique sua conexão e tente novamente.");
        }
    }
}

/* ---------- Tema ---------- */

function initFilamentDetailTheme() {
    const button = document.getElementById("filament-theme-toggle");
    const root = document.documentElement;

    const paint = () => {
        const dark = root.getAttribute("data-theme") === "dark";
        button.innerHTML = `<i data-lucide="${dark ? "sun" : "moon"}"></i>`;
        button.setAttribute("aria-label", dark ? "Usar modo claro" : "Usar modo escuro");
        lucide.createIcons();
    };

    button.addEventListener("click", () => {
        const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
        root.setAttribute("data-theme", next);
        localStorage.setItem("v3d-theme", next);
        paint();
    });
    paint();
}

/* ---------- Inicialização ---------- */

function initFilamentDetailPage() {
    initFilamentDetailTheme();

    syncFilamentBackLinks(); // escondido até saber se há login

    const id = filamentIdFromUrl();
    if (!id) {
        renderFilamentDetailError("Filamento não informado", "Abra os detalhes a partir da lista de filamentos.");
        return;
    }

    document.getElementById("filament-modals").innerHTML = filamentModalsHtml();
    filamentDetailModals = createFilamentModals({
        async onSaved({ id: savedId, isNew }) {
            if (isNew && savedId) {
                window.location.href = filamentDetailUrl(savedId); // duplicado: abre o novo
                return;
            }
            await loadFilamentDetail(id);
        },
        onDeleted() {
            window.location.replace("/#filamentos");
        },
    });

    document.getElementById("filament-detail").addEventListener("click", (event) => {
        const button = event.target.closest("[data-detail-action]");
        if (!button || !currentFilament) return;

        switch (button.dataset.detailAction) {
            case "edit": filamentDetailModals.openForm(currentFilament); break;
            case "duplicate": filamentDetailModals.openForm(currentFilament, { duplicate: true }); break;
            case "delete": filamentDetailModals.openDelete(currentFilament); break;
        }
    });

    lucide.createIcons();
    loadFilamentDetail(id);
}
