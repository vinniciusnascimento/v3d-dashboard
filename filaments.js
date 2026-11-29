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

// Preço por kg do carretel (null quando falta preço ou peso)
function filamentPricePerKg(filament) {
    const price = filamentNumber(filament.preco);
    const weight = filamentNumber(filament.peso_g);
    if (price == null || !weight) return null;
    return price / (weight / 1000);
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

/* ---------- Card ---------- */

function createFilamentCard(filament, isNew = false) {
    const spool = filamentSpoolAttrs(filament.cor);
    const perKg = filamentPricePerKg(filament);
    const price = filamentNumber(filament.preco);
    const bought = formatFilamentDate(filament.data_compra);
    const id = filament.id;

    return `
        <article class="filament-card${isNew ? " is-new" : ""}" data-id="${id}" style="${spool.style}">
            <div class="filament-card-top">
                <span class="filament-spool${spool.className}" aria-hidden="true"><span></span></span>
                <a class="filament-title" href="${filamentDetailUrl(id)}" title="Ver detalhes">
                    <h3>${escapeHtml(filament.marca)}</h3>
                    <p>${escapeHtml(filament.cor)}</p>
                </a>
                <div class="order-card-actions">
                    <button type="button" class="order-edit filament-action" data-action="duplicate" data-id="${id}" aria-label="Duplicar filamento" title="Duplicar">
                        <i data-lucide="copy"></i>
                    </button>
                    <button type="button" class="order-edit filament-action" data-action="edit" data-id="${id}" aria-label="Editar filamento" title="Editar">
                        <i data-lucide="pencil"></i>
                    </button>
                    <button type="button" class="order-delete filament-action" data-action="delete" data-id="${id}" aria-label="Excluir filamento" title="Excluir">
                        <i data-lucide="trash-2"></i>
                    </button>
                </div>
            </div>

            <div class="filament-tags">
                <span class="filament-material">${escapeHtml(filament.material)}</span>
                <span class="filament-tag"><i data-lucide="circle-dot"></i>${formatDiameter(filament.diametro_mm)}</span>
                <span class="filament-tag"><i data-lucide="weight"></i>${formatWeight(filament.peso_g)}</span>
            </div>

            ${filament.observacoes ? `<p class="filament-notes">${escapeHtml(filament.observacoes)}</p>` : ""}

            <div class="order-meta">
                <span class="filament-date">
                    <i data-lucide="calendar"></i>${bought ? `Comprado em ${bought}` : "Sem data de compra"}
                </span>
                <span class="filament-price">
                    <strong class="order-price${price == null ? " is-empty" : ""}">${price == null ? "Sem preço" : formatPrice(price)}</strong>
                    ${perKg == null ? "" : `<small>${formatPrice(perKg)}/kg</small>`}
                </span>
            </div>

            <a class="filament-details-link" href="${filamentDetailUrl(id)}">
                Ver detalhes <i data-lucide="arrow-right"></i>
            </a>
        </article>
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
        preco: (a, b) => (filamentPricePerKg(a) ?? Infinity) - (filamentPricePerKg(b) ?? Infinity),
    };
    return [...list].sort(sorters[filamentSort] || sorters.recentes);
}

function updateFilamentStats() {
    const totalGrams = allFilaments.reduce((sum, f) => sum + (filamentNumber(f.peso_g) || 0), 0);
    const totalValue = allFilaments.reduce((sum, f) => sum + (filamentNumber(f.preco) || 0), 0);
    const priced = allFilaments.filter((f) => filamentPricePerKg(f) != null);
    const pricedGrams = priced.reduce((sum, f) => sum + Number(f.peso_g), 0);
    const pricedValue = priced.reduce((sum, f) => sum + Number(f.preco), 0);
    const avgPerKg = pricedGrams ? pricedValue / (pricedGrams / 1000) : null;

    const set = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };
    set("filament-stat-count", allFilaments.length);
    set("filament-stat-weight", totalGrams ? formatWeight(totalGrams) : "0 kg");
    set("filament-stat-value", formatPrice(totalValue));
    set("filament-stat-avg", avgPerKg == null ? "—" : formatPrice(avgPerKg));
}

// Abas de material montadas a partir do que existe no estoque
function renderFilamentTabs() {
    const tabs = document.getElementById("filament-tabs");
    if (!tabs) return;

    const counts = new Map();
    allFilaments.forEach((f) => {
        const key = String(f.material || "").trim();
        if (key) counts.set(key, (counts.get(key) || 0) + 1);
    });
    const materials = [...counts.keys()].sort((a, b) => a.localeCompare(b, "pt-BR"));
    if (filamentMaterialFilter !== "todos" && !counts.has(filamentMaterialFilter)) filamentMaterialFilter = "todos";

    const tab = (value, label, count) => `
        <button type="button" role="tab" class="budget-tab" data-filter="${escapeHtml(value)}"
            aria-selected="${filamentMaterialFilter === value}">
            ${escapeHtml(label)} <span class="budget-tab-count">${count}</span>
        </button>`;

    tabs.innerHTML = tab("todos", "Todos", allFilaments.length) +
        materials.map((m) => tab(m, m, counts.get(m))).join("");
}

function renderFilaments(newId = null) {
    const list = document.getElementById("filaments-list");
    if (!list) return;

    const visible = sortFilaments(allFilaments.filter((f) =>
        (filamentMaterialFilter === "todos" || f.material === filamentMaterialFilter) &&
        matchesFilamentSearch(f, filamentSearch)
    ));

    list.innerHTML = visible.length
        ? visible.map((f) => createFilamentCard(f, String(f.id) === String(newId))).join("")
        : `<p class="products-empty">${allFilaments.length
            ? "Nenhum filamento encontrado para esse filtro."
            : "Nenhum filamento cadastrado. Clique em “Novo filamento” para começar."}</p>`;

    const count = document.getElementById("filaments-count");
    if (count) {
        count.textContent = allFilaments.length
            ? `Mostrando ${visible.length} de ${allFilaments.length} carretel${allFilaments.length > 1 ? "is" : ""}`
            : "";
    }

    renderFilamentTabs();
    updateFilamentStats();
    lucide.createIcons();
}

async function loadFilaments(showLoading = false, newId = null) {
    const list = document.getElementById("filaments-list");
    if (!list) return;

    const requestId = ++filamentsRequestId;
    if (showLoading) {
        showSkeleton(list, Array.from({ length: 6 }, () => `
            <div class="skeleton-order" aria-hidden="true">
                ${skeletonLine("skeleton-medium")}
                ${skeletonLine("skeleton-short")}
                ${skeletonLine()}
            </div>`).join(""));
    }

    try {
        const data = await filamentRequest(FILAMENTS_API_URL);
        if (requestId !== filamentsRequestId || !list.isConnected) return;
        allFilaments = Array.isArray(data) ? data : [];
        renderFilaments(newId);
    } catch (erro) {
        console.error("Erro ao carregar filamentos:", erro);
        if (requestId !== filamentsRequestId || !list.isConnected) return;
        list.innerHTML = '<p class="products-empty">Filamentos indisponíveis no momento.</p>';
        alert("Não foi possível carregar os filamentos.");
    } finally {
        if (requestId === filamentsRequestId && list.isConnected) list.removeAttribute("aria-busy");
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
                        <input type="text" id="filament-brand" placeholder="Ex: Voolt3D, 3D Lab, Bambu" required maxlength="80">
                    </div>

                    <div class="form-group">
                        <label for="filament-material">Material *</label>
                        <input type="text" id="filament-material" list="filament-materials" placeholder="Ex: PLA" required maxlength="40">
                        <datalist id="filament-materials">${materialOptions}</datalist>
                    </div>
                </div>

                <div class="form-group">
                    <label for="filament-color">Cor *</label>
                    <div class="color-input-row">
                        <input type="color" id="filament-color-picker" value="#16A34A" aria-label="Escolher cor">
                        <span class="filament-color-preview" id="filament-color-preview" aria-hidden="true"></span>
                        <input type="text" id="filament-color" placeholder="Nome ou código (ex: Preto ou #111111)" required maxlength="60">
                    </div>
                    <div class="filament-color-quick" id="filament-color-quick">${quickColors}</div>
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="filament-diameter">Diâmetro</label>
                        <select id="filament-diameter">${diameterOptions}</select>
                    </div>

                    <div class="form-group">
                        <label for="filament-weight">Peso do carretel (g)</label>
                        <input type="number" id="filament-weight" min="1" step="1" value="1000">
                    </div>
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="filament-price">Preço pago (R$)</label>
                        <input type="number" id="filament-price" min="0" step="0.01" placeholder="Opcional">
                        <small class="filament-hint" id="filament-per-kg" aria-live="polite"></small>
                    </div>

                    <div class="form-group">
                        <label for="filament-date">Data da compra</label>
                        <input type="date" id="filament-date">
                    </div>
                </div>

                <div class="form-group">
                    <label for="filament-notes">Observações</label>
                    <textarea id="filament-notes" rows="3" maxlength="500"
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

    // Preço por kg calculado ao vivo
    const syncPerKg = () => {
        const perKg = filamentPricePerKg({ preco: field("filament-price").value, peso_g: field("filament-weight").value });
        field("filament-per-kg").textContent = perKg == null ? "" : `≈ ${formatPrice(perKg)} por kg`;
    };
    field("filament-price").addEventListener("input", syncPerKg);
    field("filament-weight").addEventListener("input", syncPerKg);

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
        field("filament-weight").value = "1000";

        if (filament) {
            field("filament-brand").value = filament.marca || "";
            field("filament-material").value = filament.material || "";
            colorInput.value = filament.cor || "";
            field("filament-diameter").value = filamentNumber(filament.diametro_mm) ?? 1.75;
            field("filament-weight").value = filamentNumber(filament.peso_g) ?? 1000;
            field("filament-price").value = filamentNumber(filament.preco) == null ? "" : Number(filament.preco).toFixed(2);
            field("filament-date").value = duplicate ? "" : filamentDateValue(filament.data_compra);
            field("filament-notes").value = filament.observacoes || "";
        }

        const swatch = filamentSwatch(colorInput.value);
        if (swatch && swatch.startsWith("#") && swatch.length === 7) colorPicker.value = swatch;
        syncColorPreview();
        syncPerKg();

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
            peso_g: Number(field("filament-weight").value) || 1000,
            preco: priceValue === "" ? null : Number(Number(priceValue).toFixed(2)),
            data_compra: field("filament-date").value || null,
            observacoes: field("filament-notes").value.trim() || null,
        };

        if (!data.marca || !data.material || !data.cor) {
            alert("Preencha marca, material e cor.");
            return;
        }
        if (data.peso_g <= 0) {
            alert("Informe um peso válido.");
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
    document.getElementById("filament-tabs")?.addEventListener("click", (event) => {
        const tab = event.target.closest(".budget-tab");
        if (!tab) return;
        filamentMaterialFilter = tab.dataset.filter;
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
    return `
<header class="page-header">
    <div>
        <h1>Filamentos</h1>
        <p>Controle os carretéis de filamento disponíveis para impressão.</p>
    </div>

    <button type="button" class="btn-primary" id="new-filament">
        <i data-lucide="plus"></i>
        Novo filamento
    </button>
</header>

<!-- Indicadores -->
<section class="stats-grid filament-stats">
    <div class="stat-card">
        <div class="stat-info">
            <span>Carretéis</span>
            <h2 id="filament-stat-count">0</h2>
        </div>
        <div class="stat-icon"><i data-lucide="disc-3"></i></div>
    </div>

    <div class="stat-card">
        <div class="stat-info">
            <span>Peso em estoque</span>
            <h2 id="filament-stat-weight">0 kg</h2>
        </div>
        <div class="stat-icon"><i data-lucide="weight"></i></div>
    </div>

    <div class="stat-card">
        <div class="stat-info">
            <span>Valor investido</span>
            <h2 id="filament-stat-value">R$ 0,00</h2>
        </div>
        <div class="stat-icon"><i data-lucide="wallet"></i></div>
    </div>

    <div class="stat-card">
        <div class="stat-info">
            <span>Custo médio por kg</span>
            <h2 id="filament-stat-avg">—</h2>
        </div>
        <div class="stat-icon"><i data-lucide="scale"></i></div>
    </div>
</section>

<section class="products-section">
    <div class="budget-toolbar">
        <div class="budget-tabs" role="tablist" aria-label="Filtrar filamentos por material" id="filament-tabs"></div>

        <div class="search-box">
            <i data-lucide="search"></i>
            <input type="search" id="search-filaments" placeholder="Buscar por marca, cor ou material...">
        </div>

        <select id="filament-sort" class="filament-sort" aria-label="Ordenar filamentos">
            <option value="recentes">Compra mais recente</option>
            <option value="marca">Marca (A–Z)</option>
            <option value="cor">Cor (A–Z)</option>
            <option value="preco">Menor custo por kg</option>
        </select>
    </div>

    <div id="filaments-list" class="filaments-grid" aria-live="polite"></div>

    <div class="table-footer">
        <span id="filaments-count" role="status"></span>
    </div>
</section>

${filamentModalsHtml()}
`;
}

function filamentsPage() {
    const link = document.querySelector(".linkFilaments");
    removeClasses();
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
