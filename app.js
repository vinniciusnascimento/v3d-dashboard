lucide.createIcons();

/* ============================================================
   Tema
   ============================================================ */
const themeToggle = document.getElementById("theme-toggle");
const html = document.documentElement;

const savedTheme = localStorage.getItem("v3d-theme") || "light";
html.setAttribute("data-theme", savedTheme);

function updateThemeButton() {
    const isDark = html.getAttribute("data-theme") === "dark";

    themeToggle.innerHTML = `
        <i data-lucide="${isDark ? "sun" : "moon"}"></i>
        <span>${isDark ? "Modo claro" : "Modo escuro"}</span>
    `;

    lucide.createIcons();
}

updateThemeButton();

themeToggle.addEventListener("click", () => {
    const newTheme = html.getAttribute("data-theme") === "dark" ? "light" : "dark";

    html.setAttribute("data-theme", newTheme);
    localStorage.setItem("v3d-theme", newTheme);

    updateThemeButton();
});

/* ============================================================
   Navegação entre páginas
   ============================================================ */
const navPages = {
    products: () => productsPage(),
    orders: () => ordersPage(),
};

const navLinks = document.querySelectorAll("nav a[data-page]");

navLinks.forEach((link) => {
    link.addEventListener("click", (event) => {
        event.preventDefault();

        navLinks.forEach((l) => l.classList.remove("active"));
        link.classList.add("active");

        navPages[link.dataset.page]();
    });
});

/* ============================================================
   Menu lateral responsivo (gaveta no celular/tablet)
   ============================================================ */
const sidebar = document.getElementById("sidebar");
const menuToggle = document.getElementById("menu-toggle");
const sidebarBackdrop = document.getElementById("sidebar-backdrop");

function setMenuOpen(open) {
    sidebar.classList.toggle("open", open);
    sidebarBackdrop.hidden = !open;
    document.body.classList.toggle("menu-open", open);
    menuToggle.setAttribute("aria-expanded", String(open));
}

menuToggle.addEventListener("click", () => {
    setMenuOpen(!sidebar.classList.contains("open"));
});

sidebarBackdrop.addEventListener("click", () => setMenuOpen(false));

// Fecha a gaveta ao escolher uma página
sidebar.querySelectorAll("nav a").forEach((link) => {
    link.addEventListener("click", () => setMenuOpen(false));
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setMenuOpen(false);
});

// Voltou para a tela grande: garante que a gaveta não fique "presa" aberta
window.matchMedia("(min-width: 901px)").addEventListener("change", (e) => {
    if (e.matches) setMenuOpen(false);
});

/* ============================================================
   Utilitários
   ============================================================ */
const API_URL = "/api/produtos";
const IMAGES_PATH = "assets/products/";

let productsList = null;   // recriado a cada vez que a página de produtos é exibida
let allProducts = [];
let productsRequestId = 0;
let newColorsField = null; // chips de cores do cadastro
let editColorsField = null; // chips de cores da edição
let newFilamentParts = null; // filamento por unidade (cadastro)
let editFilamentParts = null; // filamento por unidade (edição)
let newVariations = null, editVariations = null;     // variações (cadastro / edição)
let newTagPicker = null, editTagPicker = null;       // etiquetas (cadastro / edição)
let newShowcase = null, editShowcase = null;         // situação no site e oferta
let escHandler = null;

function escapeHtml(text = "") {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
}

// Link clicável do MakerWorld (só http/https). Devolve "" quando não há link.
function makerworldLinkHtml(url, label = "Abrir no MakerWorld") {
    if (!/^https?:\/\//i.test(url || "")) return "";
    const href = escapeHtml(url).replace(/"/g, "&quot;");
    return `<a class="makerworld-link" href="${href}" target="_blank" rel="noopener noreferrer">` +
        `<i data-lucide="external-link"></i>${escapeHtml(label)}</a>`;
}

// colors vem como JSON: pode chegar como array ou como string
function parseColors(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

// Se for uma cor CSS válida (#16A34A, red...), mostra a bolinha.
// Senão (ex: "Vermelho"), mostra como etiqueta de texto.
function renderColor(cor) {
    const nome = escapeHtml(String(cor));
    return CSS.supports("color", cor)
        ? `<span class="color-dot" style="background:${nome}" title="${nome}"></span>`
        : `<span class="color-label">${nome}</span>`;
}

function formatPrice(value) {
    if (value === null || value === undefined || value === "") return "Sob consulta";

    return Number(value).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
    });
}

/* ============================================================
   Campo de cores (usado no cadastro e na edição)
   ============================================================ */
function createColorsField({ picker, input, addBtn, list }) {
    let colors = [];

    function render() {
        list.innerHTML = colors.map((cor, i) => `
            <span class="color-chip">
                ${CSS.supports("color", cor)
                ? `<span class="color-dot" style="background:${escapeHtml(cor)}"></span>`
                : ""}
                ${escapeHtml(cor)}
                <button type="button" data-index="${i}" aria-label="Remover ${escapeHtml(cor)}">
                    <i data-lucide="x"></i>
                </button>
            </span>
        `).join("");

        lucide.createIcons();
    }

    function add(value) {
        const cor = value.trim();
        if (!cor) return;

        const jaExiste = colors.some((c) => c.toLowerCase() === cor.toLowerCase());
        if (!jaExiste) colors.push(cor);

        input.value = "";
        render();
    }

    // O seletor de cor preenche o campo com o código hex
    picker.addEventListener("input", () => {
        input.value = picker.value;
    });

    addBtn.addEventListener("click", () => add(input.value));

    // Enter adiciona a cor sem enviar o formulário
    input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            event.preventDefault();
            add(input.value);
        }
    });

    // Remover cor pelo "x" do chip
    list.addEventListener("click", (event) => {
        const btn = event.target.closest("button[data-index]");
        if (!btn) return;

        colors.splice(Number(btn.dataset.index), 1);
        render();
    });

    return {
        // inclui o que estiver digitado e ainda não foi adicionado
        get() {
            add(input.value);
            return [...colors];
        },
        set(newColors) {
            colors = [...newColors];
            input.value = "";
            render();
        },
        reset() {
            colors = [];
            input.value = "";
            render();
        },
    };
}

/* ============================================================
   Filamento por unidade: uma linha de gramas para cada filamento
   (peça de duas cores = Filamento 1 + Filamento 2). Sem cor nem material.
   ============================================================ */
const MAX_FILAMENT_PARTS = 10;

function createFilamentPartsField({ list, addBtn }) {
    function renumber() {
        const rows = [...list.querySelectorAll(".filament-part")];
        rows.forEach((row, index) => {
            const label = `Filamento ${index + 1}`;
            row.querySelector(".filament-part-label").textContent = label;
            row.querySelector("input").setAttribute("aria-label", `Gramas do ${label}`);
            row.querySelector(".filament-part-remove").setAttribute("aria-label", `Remover ${label}`);
            row.querySelector(".filament-part-remove").hidden = rows.length === 1;
        });
        addBtn.disabled = rows.length >= MAX_FILAMENT_PARTS;
    }

    function addRow(grams = "") {
        const row = document.createElement("div");
        row.className = "filament-part";
        row.innerHTML = `
            <span class="filament-part-label"></span>
            <div class="filament-part-input">
                <input type="number" min="1" max="100000" step="1" inputmode="numeric" placeholder="Ex: 45">
                <span>g</span>
            </div>
            <button type="button" class="filament-part-remove"><i data-lucide="x"></i></button>`;
        row.querySelector("input").value = grams;
        list.appendChild(row);
        renumber();
        lucide.createIcons();
        return row;
    }

    addBtn.addEventListener("click", () => {
        if (list.children.length < MAX_FILAMENT_PARTS) addRow().querySelector("input").focus();
    });

    list.addEventListener("click", (event) => {
        const btn = event.target.closest(".filament-part-remove");
        if (!btn) return;
        btn.closest(".filament-part").remove();
        renumber();
    });

    const field = {
        // { parts: "[40,10]" } ou { error }. Linhas vazias são ignoradas.
        get() {
            const parts = [];
            for (const input of list.querySelectorAll(".filament-part input")) {
                const text = input.value.trim();
                if (!text) continue;
                const grams = Number(text);
                if (!Number.isInteger(grams) || grams < 1 || grams > 100000) {
                    return { error: "Filamento por unidade: informe um número inteiro de gramas em cada filamento (ou deixe vazio)." };
                }
                parts.push(grams);
            }
            return { parts: JSON.stringify(parts) };
        },
        set(parts) {
            list.replaceChildren();
            const values = Array.isArray(parts) && parts.length ? parts : [""];
            values.forEach((grams) => addRow(grams));
        },
        reset() {
            field.set([]);
        },
    };
    field.reset();
    return field;
}

/* ============================================================
   Variações do produto (ex.: 3,5cm e 10cm), cada uma com preço, lucro,
   filamento e tempo. Enquanto houver variações, os campos iguais do
   produto somem e o preço mostra o da mais barata.
   ============================================================ */
const MAX_VARIATIONS = 20;

function createVariationsField(prefix) {
    const el = (name) => document.getElementById(`${prefix}-${name}`);
    const list = el("variations");
    const addBtn = el("variations-add");
    const price = el("price");
    const replaced = ["profit", "filament-parts", "print-hours"].map((name) => el(name).closest(".form-group"));
    const rows = () => [...list.querySelectorAll(".variation")];
    const value = (row, name) => row.querySelector(`[data-field="${name}"]`).value.trim();

    function sync() {
        const all = rows();
        const has = all.length > 0;
        replaced.forEach((group) => { group.hidden = has; });
        addBtn.disabled = all.length >= MAX_VARIATIONS;
        price.readOnly = has;
        price.title = has ? "Preço da variação mais barata" : "";
        all.forEach((row, index) => {
            row.querySelector(".variation-remove").setAttribute("aria-label", `Remover variação ${value(row, "name") || index + 1}`);
        });
        if (!has) return;
        const prices = all.map((row) => Number(value(row, "price"))).filter((n) => n > 0);
        price.value = prices.length ? Math.min(...prices).toFixed(2) : "";
        price.dispatchEvent(new Event("input")); // a oferta (%) acompanha o preço
    }

    function addRow(data = {}) {
        const minutes = Number(data.print_minutes) || 0;
        const row = document.createElement("div");
        row.className = "variation";
        if (data.id) row.dataset.id = data.id;
        row.innerHTML = `
            <label class="variation-name">Nome *<input type="text" data-field="name" maxlength="40" placeholder="Ex: 10cm"></label>
            <button type="button" class="filament-part-remove variation-remove"><i data-lucide="trash-2"></i></button>
            <label>Preço (R$) *<input type="number" data-field="price" min="0" step="0.01" placeholder="0,00"></label>
            <label>Lucro (R$)<input type="number" data-field="profit" min="0" step="0.01" placeholder="Opcional"></label>
            <label>Filamento (g)<input type="text" data-field="filament" inputmode="text" placeholder="45 ou 40+10"></label>
            <div class="variation-time" role="group" aria-label="Tempo de impressão">
                <label>Horas<input type="number" data-field="hours" min="0" max="1666" step="1" placeholder="0"></label>
                <label>Min.<input type="number" data-field="minutes" min="0" max="59" step="1" placeholder="0"></label>
            </div>`;
        const set = (name, text) => { row.querySelector(`[data-field="${name}"]`).value = text ?? ""; };
        set("name", data.name);
        set("price", data.price);
        set("profit", data.profit);
        set("filament", (data.filament_parts || []).join("+"));
        set("hours", minutes ? Math.floor(minutes / 60) : "");
        set("minutes", minutes ? minutes % 60 : "");
        list.appendChild(row);
        sync();
        lucide.createIcons();
        return row;
    }

    // A primeira variação começa com o que já estava preenchido no produto
    function currentProduct() {
        const filament = [...el("filament-parts").querySelectorAll("input")].map((input) => input.value.trim()).filter(Boolean);
        return {
            name: el("size").value.trim().slice(0, 40),
            price: price.value,
            profit: el("profit").value,
            filament_parts: filament,
            print_minutes: readPrintTime(prefix).value,
        };
    }

    addBtn.addEventListener("click", () => {
        addRow(rows().length ? {} : currentProduct()).querySelector("input").focus();
    });
    list.addEventListener("input", sync);
    list.addEventListener("click", (event) => {
        const btn = event.target.closest(".variation-remove");
        if (!btn) return;
        btn.closest(".variation").remove();
        sync();
        addBtn.focus();
    });

    const field = {
        // { variations: "[...]" } ou { error }
        get() {
            const variations = [];
            for (const [index, row] of rows().entries()) {
                const name = value(row, "name");
                if (!name) return { error: `Dê um nome à ${index + 1}ª variação (ex: 10cm).` };
                if (!(Number(value(row, "price")) > 0)) return { error: `Informe o preço da variação "${name}".` };
                const filament = value(row, "filament");
                const parts = filament ? filament.split("+").map((g) => Number(g.trim() || NaN)) : [];
                if (parts.some((g) => !Number.isInteger(g) || g < 1 || g > 100000)) {
                    return { error: `Filamento da variação "${name}": use gramas inteiras, como 45 ou 40+10.` };
                }
                const time = parsePrintTime(value(row, "hours"), value(row, "minutes"));
                if (time.error) return { error: `Variação "${name}": ${time.error}` };
                variations.push({
                    id: Number(row.dataset.id) || null,
                    name,
                    price: value(row, "price"),
                    profit: value(row, "profit"),
                    filament_parts: parts,
                    print_minutes: time.value,
                });
            }
            return { variations: JSON.stringify(variations) };
        },
        set(variations) {
            list.replaceChildren();
            (variations || []).forEach(addRow);
            sync();
        },
        reset() { field.set([]); },
    };
    field.reset();
    return field;
}

const hasVariations = (produto) => Boolean(produto?.variations?.length);

// Preço que vale para uma variação hoje (com promoção, se houver)
const variationPrice = (variation) => Number(variation.sale_price ?? variation.price);

/* ---------- Tempo de impressão (horas + minutos → minutos) ---------- */
function readPrintTime(prefix) {
    return parsePrintTime(
        document.getElementById(`${prefix}-print-hours`).value.trim(),
        document.getElementById(`${prefix}-print-minutes`).value.trim()
    );
}

function parsePrintTime(hours, minutes) {
    if (!hours && !minutes) return { value: "" };
    const h = Number(hours || 0);
    const m = Number(minutes || 0);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || m < 0 || m > 59 || h * 60 + m < 1 || h * 60 + m > 100000) {
        return { error: "Tempo de impressão: use horas inteiras e de 0 a 59 minutos." };
    }
    return { value: String(h * 60 + m) };
}

function setPrintTime(prefix, total) {
    const minutes = Number(total) || 0;
    document.getElementById(`${prefix}-print-hours`).value = minutes ? Math.floor(minutes / 60) : "";
    document.getElementById(`${prefix}-print-minutes`).value = minutes ? minutes % 60 : "";
}

function formatPrintTime(total) {
    const minutes = Number(total) || 0;
    if (!minutes) return "";
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return [h ? `${h} h` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

// "40 g + 10 g (50 g no total)" ou "45 g"
function formatFilamentParts(parts) {
    if (!Array.isArray(parts) || !parts.length) return "";
    if (parts.length === 1) return `${parts[0]} g`;
    const total = parts.reduce((sum, g) => sum + g, 0);
    return `${parts.map((g) => `${g} g`).join(" + ")} (${total} g no total)`;
}

/* ============================================================
   Etiquetas de produto (cadastradas no banco; várias por produto)
   ============================================================ */
const CATEGORIES_URL = `${API_URL}/categorias`;
let productCategories = [];   // [{ id, name, products }]
let tagPickers = [];          // seletores de etiquetas dos modais (recriados com a página)

function setProductCategories(data) {
    if (!Array.isArray(data)) return;
    productCategories = data.filter((c) => c && typeof c.name === "string");
    fillCategorySelects();
    renderCategoriesList();
}

function productTags(produto) {
    if (Array.isArray(produto?.tags) && produto.tags.length) return produto.tags;
    return produto?.category ? [produto.category] : [];
}

// Junta as etiquetas cadastradas com as que os produtos já usam, sem repetir
function categoryOptions() {
    const names = new Map();
    const registered = productCategories.map((c) => c.name);
    for (const name of [...registered, ...(allProducts || []).flatMap(productTags)]) {
        const text = String(name ?? "").trim();
        if (text && !names.has(text.toLowerCase())) names.set(text.toLowerCase(), text);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

// Refaz as opções do filtro e os botões dos seletores, mantendo o que estava escolhido
function fillCategorySelects() {
    const filter = document.getElementById("category-filter");
    const names = categoryOptions();

    if (filter) {
        const current = filter.value;
        const placeholder = filter.options[0];
        filter.replaceChildren(placeholder, ...names.map((name) => new Option(name, name)));
        filter.value = names.includes(current) ? current : "";
    }
    tagPickers.forEach((picker) => picker.render());
}

// Seletor de etiquetas: um botão por etiqueta, clicar marca/desmarca
function createTagPicker(container) {
    let selected = [];   // na ordem em que foram marcadas (a 1ª é a principal)
    const has = (name) => selected.some((s) => s.toLowerCase() === name.toLowerCase());

    function render() {
        if (!container) return;
        const names = categoryOptions();
        // Marcadas que sumiram da lista (ex: produto antigo) continuam visíveis
        selected.forEach((name) => { if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name); });

        container.innerHTML = names.length
            ? names.map((name) => {
                const on = has(name);
                return `<button type="button" class="tag-option" aria-pressed="${on}" data-tag="${escapeHtml(name).replace(/"/g, "&quot;")}">
                    <i data-lucide="${on ? "check" : "plus"}"></i>${escapeHtml(name)}</button>`;
            }).join("")
            : '<span class="form-hint">Nenhuma etiqueta ainda. Crie em "Nova etiqueta".</span>';
        lucide.createIcons();
    }

    container?.addEventListener("click", (event) => {
        const button = event.target.closest("[data-tag]");
        if (!button) return;
        const name = button.dataset.tag;
        selected = has(name) ? selected.filter((s) => s.toLowerCase() !== name.toLowerCase()) : [...selected, name];
        render();
        container.querySelector(`[data-tag="${CSS.escape(name)}"]`)?.focus();
    });

    const picker = {
        container,
        render,
        get: () => [...selected],
        set(list) { selected = [...new Set((list || []).filter(Boolean))]; render(); },
        add(name) { if (!has(name)) selected.push(name); render(); },
        rename(previous, name) { selected = selected.map((s) => s === previous ? name : s); },
        remove(name) { selected = selected.filter((s) => s !== name); },
    };
    tagPickers.push(picker);
    render();
    return picker;
}

async function loadCategories() {
    try {
        const response = await apiFetch(CATEGORIES_URL);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setProductCategories(await response.json());
    } catch (erro) {
        console.error("Erro ao carregar etiquetas:", erro);
        fillCategorySelects();
    }
}

// Cria a etiqueta e devolve o nome cadastrado (ou null se deu erro)
async function createCategory(name) {
    try {
        const response = await apiFetch(CATEGORIES_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            alert(data.erro || "Não foi possível criar a etiqueta.");
            return null;
        }
        setProductCategories(data.categories);
        return data.name || name;
    } catch (erro) {
        console.error("Erro ao criar etiqueta:", erro);
        alert("Não foi possível criar a etiqueta.");
        return null;
    }
}

function hideNewCategoryRow(row) {
    if (!row) return;
    row.hidden = true;
    row.querySelector("input").value = "";
    document.querySelector(`[data-new-category="${row.id.replace(/-new$/, "")}"]`)
        ?.setAttribute("aria-expanded", "false");
}

// Botão "Nova etiqueta" do formulário: mostra um campo para digitar o nome;
// a etiqueta criada já fica marcada no produto
function initNewCategoryFields() {
    document.querySelectorAll("[data-new-category]").forEach((toggle) => {
        const picker = tagPickers.find((p) => p.container?.id === toggle.dataset.newCategory);
        const row = document.getElementById(`${toggle.dataset.newCategory}-new`);
        if (!picker || !row) return;

        const input = row.querySelector("input");
        const addBtn = row.querySelector("[data-add-category]");

        toggle.addEventListener("click", () => {
            if (!row.hidden) return hideNewCategoryRow(row);
            row.hidden = false;
            toggle.setAttribute("aria-expanded", "true");
            input.focus();
        });

        async function addCategory() {
            const name = input.value.trim().replace(/\s+/g, " ");
            if (!name) return input.focus();

            addBtn.disabled = true;
            const created = await createCategory(name);
            addBtn.disabled = false;
            if (!created) return;

            picker.add(created);
            hideNewCategoryRow(row);
            toggle.focus();
        }

        addBtn.addEventListener("click", addCategory);

        // Enter não envia o formulário do produto; Esc fecha só o campo, não o modal
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                addCategory();
            } else if (event.key === "Escape") {
                event.stopPropagation();
                hideNewCategoryRow(row);
                toggle.focus();
            }
        });
    });
}

/* ---------- Situação no site e preço de oferta (modais de produto) ---------- */
function createShowcaseFields(prefix) {
    const el = (name) => document.getElementById(`${prefix}-${name}`);
    const price = el("price");
    const promoPrice = el("promo-price");
    const promoPercent = el("promo-percent");
    const promoStart = el("promo-start");
    const promoEnd = el("promo-end");
    const flags = ["active", "featured", "is-new", "sold-out"].map((name) => el(name));

    const normalPrice = () => Number(price?.value) || 0;

    // Preço e % andam juntos: mudar um recalcula o outro
    function syncPercent() {
        const normal = normalPrice();
        const offer = Number(promoPrice.value);
        promoPercent.value = normal > 0 && offer > 0 && offer < normal
            ? Math.round((1 - offer / normal) * 100) : "";
    }
    promoPrice?.addEventListener("input", syncPercent);
    price?.addEventListener("input", syncPercent);
    promoPercent?.addEventListener("input", () => {
        const pct = Number(promoPercent.value);
        const normal = normalPrice();
        promoPrice.value = normal > 0 && pct > 0 && pct < 100
            ? (Math.round(normal * (100 - pct)) / 100).toFixed(2) : "";
    });

    return {
        appendTo(formData) {
            const [active, featured, isNew, soldOut] = flags;
            formData.append("active", active.checked ? "1" : "0");
            formData.append("featured", featured.checked ? "1" : "0");
            formData.append("is_new", isNew.checked ? "1" : "0");
            formData.append("sold_out", soldOut.checked ? "1" : "0");
            formData.append("promo_price", promoPrice.value.trim());
            formData.append("promo_start", promoPrice.value.trim() ? promoStart.value : "");
            formData.append("promo_end", promoPrice.value.trim() ? promoEnd.value : "");
        },
        set(produto) {
            const [active, featured, isNew, soldOut] = flags;
            active.checked = produto?.active !== false;
            featured.checked = Boolean(produto?.featured);
            isNew.checked = Boolean(produto?.is_new);
            soldOut.checked = Boolean(produto?.sold_out);
            promoPrice.value = produto?.promo_price != null ? Number(produto.promo_price).toFixed(2) : "";
            promoStart.value = produto?.promo_start || "";
            promoEnd.value = produto?.promo_end || "";
            syncPercent();
        },
        reset() { this.set(null); },
    };
}

/* ---------- Modal "Categorias": criar, renomear e excluir ---------- */
let editingCategoryId = null;   // categoria com o campo de renomear aberto

function renderCategoriesList() {
    const list = document.getElementById("categories-list");
    if (!list) return;

    if (!productCategories.length) {
        list.innerHTML = '<li class="categories-empty">Nenhuma etiqueta cadastrada.</li>';
        return;
    }

    list.innerHTML = productCategories.map((c) => {
        const nameAttr = escapeHtml(c.name).replace(/"/g, "&quot;");
        const count = `${c.products} ${c.products === 1 ? "produto" : "produtos"}`;

        if (String(c.id) === String(editingCategoryId)) {
            return `
                <li data-id="${c.id}">
                    <form class="category-new-row category-rename-form">
                        <input type="text" maxlength="60" required value="${nameAttr}"
                            aria-label="Novo nome para ${nameAttr}">
                        <button type="submit" class="btn-primary">Salvar</button>
                        <button type="button" class="btn-cancel" data-cancel-rename>Cancelar</button>
                    </form>
                </li>`;
        }

        const inUse = c.products > 0;
        return `
            <li data-id="${c.id}">
                <span class="category-info">
                    <strong>${escapeHtml(c.name)}</strong>
                    <small>${count}</small>
                </span>
                <span class="category-actions">
                    <button type="button" class="icon-button" data-rename-category
                        aria-label="Renomear ${nameAttr}" title="Renomear">
                        <i data-lucide="pencil"></i>
                    </button>
                    <button type="button" class="icon-button category-delete" data-delete-category
                        aria-label="Excluir ${nameAttr}"
                        title="${inUse ? "Em uso: tire a etiqueta dos produtos antes de excluir" : "Excluir"}"
                        ${inUse ? "disabled" : ""}>
                        <i data-lucide="trash-2"></i>
                    </button>
                </span>
            </li>`;
    }).join("");

    lucide.createIcons();
    list.querySelector(".category-rename-form input")?.select();
}

async function renameCategory(id, name) {
    const category = productCategories.find((c) => String(c.id) === String(id));
    if (!category) return;
    if (name === category.name) {
        editingCategoryId = null;
        return renderCategoriesList();
    }

    try {
        const response = await apiFetch(`${CATEGORIES_URL}/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return alert(data.erro || "Não foi possível renomear a etiqueta.");

        const filter = document.getElementById("category-filter");
        const keepFilter = filter?.value === data.previous;

        editingCategoryId = null;
        // Os produtos mudaram no banco: troca o nome antigo na lista local e nos seletores abertos
        (allProducts || []).forEach((p) => {
            if (p.category === data.previous) p.category = data.name;
            if (Array.isArray(p.tags)) p.tags = p.tags.map((t) => t === data.previous ? data.name : t);
        });
        tagPickers.forEach((picker) => picker.rename(data.previous, data.name));
        setProductCategories(data.categories);
        if (keepFilter) filter.value = data.name;
        loadProducts();
    } catch (erro) {
        console.error("Erro ao renomear etiqueta:", erro);
        alert("Não foi possível renomear a etiqueta.");
    }
}

async function deleteCategory(id) {
    const category = productCategories.find((c) => String(c.id) === String(id));
    if (!category) return;
    const ok = await v3dConfirm({
        title: "Excluir etiqueta?",
        message: `A etiqueta "${category.name}" sai de todos os produtos que a usam.`,
        confirmText: "Excluir etiqueta",
        tone: "danger",
        icon: "trash-2",
    });
    if (!ok) return;

    try {
        const response = await apiFetch(`${CATEGORIES_URL}/${id}`, { method: "DELETE" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            alert(data.erro || "Não foi possível excluir a etiqueta.");
            return loadCategories();   // a contagem de produtos pode ter mudado
        }

        tagPickers.forEach((picker) => picker.remove(category.name));
        setProductCategories(data.categories);
        applyFilters();
    } catch (erro) {
        console.error("Erro ao excluir etiqueta:", erro);
        alert("Não foi possível excluir a etiqueta.");
    }
}

function initCategoriesModal() {
    const modal = document.getElementById("categories-modal");
    const openBtn = document.getElementById("manage-categories");
    const list = document.getElementById("categories-list");
    const addForm = document.getElementById("categories-add-form");
    const addInput = document.getElementById("categories-add-input");
    if (!modal || !openBtn || !list || !addForm) return;

    const close = () => {
        modal.hidden = true;
        editingCategoryId = null;
        openBtn.focus();
    };

    openBtn.addEventListener("click", () => {
        editingCategoryId = null;
        addInput.value = "";
        renderCategoriesList();
        modal.hidden = false;
        addInput.focus();
        loadCategories();   // atualiza a contagem de produtos
    });

    modal.querySelectorAll("[data-close-modal]").forEach((btn) => btn.addEventListener("click", close));
    modal.addEventListener("click", (event) => {
        if (event.target === modal) close();
    });
    modal.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        if (editingCategoryId !== null) {
            editingCategoryId = null;
            renderCategoriesList();
        } else {
            close();
        }
    });

    addForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const name = addInput.value.trim().replace(/\s+/g, " ");
        if (!name) return;

        const submit = addForm.querySelector("button");
        submit.disabled = true;
        const created = await createCategory(name);
        submit.disabled = false;
        if (created) addInput.value = "";
        addInput.focus();
    });

    list.addEventListener("click", (event) => {
        const id = event.target.closest("li[data-id]")?.dataset.id;
        if (!id) return;

        if (event.target.closest("[data-rename-category]")) {
            editingCategoryId = id;
            renderCategoriesList();
        } else if (event.target.closest("[data-cancel-rename]")) {
            editingCategoryId = null;
            renderCategoriesList();
        } else if (event.target.closest("[data-delete-category]")) {
            deleteCategory(id);
        }
    });

    list.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.target.closest(".category-rename-form");
        const id = form?.closest("li[data-id]")?.dataset.id;
        const name = form?.querySelector("input").value.trim().replace(/\s+/g, " ");
        if (!id || !name) return;

        form.querySelectorAll("button").forEach((b) => { b.disabled = true; });
        await renameCategory(id, name);
        form.querySelectorAll("button").forEach((b) => { b.disabled = false; });
    });
}

/* ============================================================
   Modal de novo produto
   ============================================================ */
function initProductModal() {
    const modal = document.getElementById("product-modal");
    const openBtn = document.getElementById("new-product");
    const closeBtn = document.getElementById("close-modal");
    const cancelBtn = document.getElementById("cancel-product");

    if (!modal || !openBtn) return;

    const closeModal = () => {
        modal.hidden = true;
    };

    openBtn.addEventListener("click", () => {
        modal.hidden = false;
    });

    closeBtn.addEventListener("click", closeModal);
    cancelBtn.addEventListener("click", closeModal);

    modal.addEventListener("click", (event) => {
        if (event.target === modal) closeModal();
    });
}

/* ============================================================
   Upload de imagem (cadastro)
   ============================================================ */
function initImageUpload() {
    const uploadArea = document.getElementById("upload-area");
    const imageInput = document.getElementById("product-image");
    const preview = document.getElementById("image-preview");

    if (!uploadArea || !imageInput || !preview) return;

    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    const maxSize = 2 * 1024 * 1024;
    let previewUrl = null;

    function showImage(file) {
        if (!file) return;

        if (!allowedTypes.includes(file.type)) {
            alert("Selecione uma imagem PNG, JPG ou WebP.");
            return;
        }

        if (file.size > maxSize) {
            alert("A imagem deve ter no máximo 2 MB.");
            return;
        }

        if (previewUrl) URL.revokeObjectURL(previewUrl);

        previewUrl = URL.createObjectURL(file);
        preview.src = previewUrl;
        preview.hidden = false;
    }

    imageInput.addEventListener("change", () => {
        showImage(imageInput.files[0]);
    });

    uploadArea.addEventListener("dragover", (event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        uploadArea.classList.add("dragging");
    });

    uploadArea.addEventListener("dragleave", (event) => {
        if (!uploadArea.contains(event.relatedTarget)) {
            uploadArea.classList.remove("dragging");
        }
    });

    uploadArea.addEventListener("drop", (event) => {
        event.preventDefault();
        uploadArea.classList.remove("dragging");

        const file = event.dataTransfer.files[0];
        if (!file) return;

        if (!allowedTypes.includes(file.type) || file.size > maxSize) {
            showImage(file); // mostra o alerta de erro
            return;
        }

        // Atualiza o input com o arquivo arrastado
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        imageInput.files = dataTransfer.files;

        showImage(file);
    });
}

/* ============================================================
   Listagem, estatísticas e filtros
   ============================================================ */
function renderProducts(produtos) {
    if (!productsList) return;

    if (!produtos.length) {
        productsList.innerHTML = `<p class="products-empty">Nenhum produto encontrado.</p>`;
    } else {
        productsList.innerHTML = produtos.map((produto, index) => {
            const cores = parseColors(produto.colors);

            return `
                <article class="product-card${produto.active === false ? " is-inactive" : ""}" data-id="${produto.id}" style="--i:${Math.min(index, 12)}">
                    <div class="product-image">
                        ${produto.has_image || produto.image
                    ? `<img src="${produto.has_image ? `${API_URL}/${produto.id}/imagem` : IMAGES_PATH + escapeHtml(produto.image)}" alt="${escapeHtml(produto.name)}" loading="lazy">`
                    : `<i data-lucide="image"></i>`}
                        ${showcaseBadgesHtml(produto)}
                    </div>

                    <div class="product-body">
                        <div class="product-tags">
                            <span class="product-category">${productTags(produto).map(escapeHtml).join(" · ")}</span>
                            <span class="product-code" title="Código do produto">${formatProductCode(produto.id)}</span>
                        </div>
                        <h3 class="product-name">${escapeHtml(produto.name)}</h3>
                        <p class="product-description">${escapeHtml(produto.desc || "Sem descrição.")}</p>

                        <div class="product-specs">
                            ${hasVariations(produto) ? `<span class="spec-chip"><i data-lucide="layers"></i>${produto.variations.map((v) => escapeHtml(v.name)).join(" · ")}</span>` : ""}
                            ${produto.size ? `<span class="spec-chip"><i data-lucide="ruler"></i>${escapeHtml(produto.size)}</span>` : ""}
                            ${produto.material ? `<span class="spec-chip"><i data-lucide="box"></i>${escapeHtml(produto.material)}</span>` : ""}
                            ${/^https?:\/\//i.test(produto.makerworld_url || "") ? `<a class="spec-chip" href="${escapeHtml(produto.makerworld_url).replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i>MakerWorld</a>` : ""}
                        </div>

                        ${cores.length ? `<div class="product-colors">${cores.map(renderColor).join("")}</div>` : ""}

                        <div class="product-meta">
                            ${priceHtml(produto)}
                        </div>
                    </div>

                    <div class="product-actions">
                        <button type="button" class="btn-edit" data-id="${produto.id}">
                            <i data-lucide="pencil"></i>Editar
                        </button>
                        <button type="button" class="btn-delete" data-id="${produto.id}">
                            <i data-lucide="trash-2"></i>Excluir
                        </button>
                    </div>
                </article>
            `;
        }).join("");
    }

    document.getElementById("products-count").textContent =
        `${produtos.length} ${produtos.length === 1 ? "produto encontrado" : "produtos encontrados"}`;

    lucide.createIcons();
}

// Selos da situação no site (canto da foto)
function showcaseBadgesHtml(produto) {
    const badges = [];
    if (produto.active === false) badges.push(["inactive", "eye-off", "Inativo"]);
    if (produto.on_sale) badges.push(["sale", "badge-percent", produto.discount_percent ? `−${produto.discount_percent}%` : "Promoção"]);
    if (produto.featured) badges.push(["featured", "star", "Destaque"]);
    if (produto.is_new) badges.push(["new", "sparkles", "Novo"]);
    if (produto.sold_out) badges.push(["sold-out", "package-x", "Esgotado"]);
    if (!badges.length) return "";
    return `<div class="showcase-badges">${badges.map(([kind, icon, text]) =>
        `<span class="showcase-badge" data-kind="${kind}"><i data-lucide="${icon}"></i>${text}</span>`).join("")}</div>`;
}

// Preço do card: com promoção valendo, o normal aparece riscado
function priceHtml(produto) {
    const from = hasVariations(produto) ? '<small class="product-price-from">A partir de</small> ' : "";
    if (!produto.on_sale) return `<span class="product-price">${from}${formatPrice(produto.price)}</span>`;
    const until = produto.sale_ends ? ` até ${produto.sale_ends.split("-").reverse().join("/")}` : "";
    return `
        <span class="product-price-sale">
            ${from}<s>${formatPrice(produto.price)}</s>
            <span class="product-price">${formatPrice(produto.sale_price)}</span>
        </span>
        <small class="product-sale-label">${escapeHtml(produto.sale_label || "Oferta")}${until}</small>`;
}

function updateStats(produtos) {
    document.getElementById("total-products").textContent = produtos.length;
    document.getElementById("active-products").textContent =
        produtos.filter((p) => p.active !== false).length;
    document.getElementById("low-stock").textContent =
        produtos.filter((p) => p.on_sale).length;
}

// Código exibido do produto: o próprio ID, com zeros à esquerda (ex: #007).
function formatProductCode(id) {
    return `#${String(id).padStart(3, "0")}`;
}

// "#7", "07" ou "7" casam com o produto de ID 7 (código exato, não parcial).
function matchesProductCode(produto, search) {
    const digits = search.replace(/^#/, "");
    return /^\d+$/.test(digits) && Number(digits) === Number(produto.id);
}

function applyFilters() {
    if (productsList.hasAttribute("aria-busy") || !allProducts) return;
    const search = document.getElementById("search-products").value.toLowerCase().trim();
    const category = document.getElementById("category-filter").value;
    const status = document.getElementById("status-filter")?.value || "";
    const statusMatches = {
        ativo: (p) => p.active !== false,
        inativo: (p) => p.active === false,
        promocao: (p) => p.on_sale,
        destaque: (p) => p.featured,
        novidade: (p) => p.is_new,
        esgotado: (p) => p.sold_out,
    };

    const filtered = allProducts.filter((p) => {
        const matchSearch = (p.name || "").toLowerCase().includes(search)
            || matchesProductCode(p, search);
        const matchCategory = !category || productTags(p).includes(category);
        const matchStatus = !statusMatches[status] || statusMatches[status](p);
        return matchSearch && matchCategory && matchStatus;
    });

    filtered.sort((a, b) => Number(a.active === false) - Number(b.active === false));
    renderProducts(filtered);
}

function initFilters() {
    ["search-products", "category-filter", "status-filter"].forEach((id) => {
        document.getElementById(id).addEventListener("input", applyFilters);
    });
}

async function loadProducts() {
    const list = productsList;
    if (!list?.isConnected) return;

    const requestId = ++productsRequestId;
    const metrics = ["total-products", "active-products", "low-stock"]
        .map((id) => document.getElementById(id));
    const count = document.getElementById("products-count");
    const card = `
        <div class="product-card skeleton-product" aria-hidden="true">
            <div class="product-image skeleton"></div>
            <div class="product-body">
                ${skeletonLine("skeleton-short")}
                ${skeletonLine("skeleton-medium")}
                ${skeletonLine()}
                ${skeletonLine("skeleton-short")}
            </div>
            <div class="product-actions">
                ${skeletonLine()}
                ${skeletonLine()}
            </div>
        </div>`;

    metrics.forEach((metric) => showSkeleton(metric, skeletonLine("skeleton-metric")));
    showSkeleton(list, card.repeat(4));
    count.textContent = "Carregando produtos…";

    try {
        const resposta = await apiFetch(API_URL);
        if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);

        const dados = await resposta.json();
        if (requestId !== productsRequestId || !list.isConnected) return;

        allProducts = Array.isArray(dados) ? dados : (dados.produtos || dados.data || []);
        updateStats(allProducts);
        fillCategorySelects();
        list.removeAttribute("aria-busy");
        applyFilters();
    } catch (erro) {
        console.error("Erro ao carregar produtos:", erro);
        if (requestId !== productsRequestId || !list.isConnected) return;

        allProducts = null;
        list.innerHTML = '<p class="products-empty" role="alert">Não foi possível carregar os produtos.</p>';
        count.textContent = "";
        metrics.forEach((metric) => { metric.textContent = "—"; });
    } finally {
        if (requestId === productsRequestId && list.isConnected) {
            list.removeAttribute("aria-busy");
            metrics.forEach((metric) => metric.removeAttribute("aria-busy"));
        }
    }
}

/* ============================================================
   Cadastro de produto
   ============================================================ */
function initProductForm() {
    const productForm = document.querySelector("#product-form");
    if (!productForm) return;

    productForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const imageFile = document.querySelector("#product-image").files[0];
        const { variations, error: variationsError } = newVariations.get();
        if (variationsError) return alert(variationsError);
        const { parts, error: partsError } = newFilamentParts.get();
        if (partsError) return alert(partsError);
        const printTime = readPrintTime("product");
        if (printTime.error) return alert(printTime.error);
        const tags = newTagPicker.get();
        if (!tags.length) return alert("Escolha pelo menos uma etiqueta.");

        const formData = new FormData();
        formData.append("name", document.querySelector("#product-name").value.trim());
        formData.append("desc", document.querySelector("#product-description").value.trim());
        formData.append("category", tags[0]);
        formData.append("tags", JSON.stringify(tags));
        newShowcase.appendTo(formData);
        formData.append("price", document.querySelector("#product-price").value);
        formData.append("profit", document.querySelector("#product-profit").value);
        formData.append("size", document.querySelector("#product-size").value.trim());
        formData.append("material", document.querySelector("#product-material").value.trim());
        formData.append("makerworld_url", document.querySelector("#product-makerworld").value.trim());
        formData.append("colors", JSON.stringify(newColorsField.get()));
        formData.append("filament_parts", parts);
        formData.append("print_minutes", printTime.value);

        formData.append("variations", variations);

        if (imageFile) formData.append("image", imageFile);

        try {
            const resposta = await apiFetch(API_URL, {
                method: "POST",
                body: formData, // sem Content-Type: o navegador define sozinho
            });

            if (!resposta.ok) {
                const { erro } = await resposta.json().catch(() => ({}));
                if (erro) return alert(erro);
                throw new Error(`HTTP ${resposta.status}`);
            }

            productForm.reset();
            hideNewCategoryRow(document.getElementById("product-tags-new"));
            newTagPicker.set([]);
            newVariations.reset();
            newShowcase.reset();
            newColorsField.reset();
            newFilamentParts.reset();
            document.getElementById("image-preview").hidden = true;
            document.getElementById("product-modal").hidden = true;

            loadProducts();
        } catch (erro) {
            console.error("ERRO NO POST:", erro);
            alert("Não foi possível salvar o produto.");
        }
    });
}

/* ============================================================
   Modais de editar e excluir
   ============================================================ */
function initActionModals() {
    const editModal = document.getElementById("edit-modal");
    const deleteModal = document.getElementById("delete-modal");
    const detailModal = document.getElementById("product-detail-modal");

    if (!editModal || !deleteModal || !productsList) return;

    const nameInput = document.querySelector("#edit-name");
    const description = document.querySelector("#edit-description");
    const price = document.querySelector("#edit-price");
    const profit = document.querySelector("#edit-profit");
    const size = document.querySelector("#edit-size");
    const material = document.querySelector("#edit-material");
    const makerworld = document.querySelector("#edit-makerworld");
    const imageInput = document.querySelector("#edit-image");
    const btnSave = document.querySelector("#save-edit");
    const btnDelete = document.querySelector("#confirm-delete");

    function closeModal(modal) {
        modal.hidden = true;
    }

    function openEditModal(productId) {
        const produto = allProducts?.find((p) => String(p.id) === String(productId));
        if (!produto) return;

        editModal.dataset.productId = productId;

        nameInput.value = produto.name ?? "";
        description.value = produto.desc ?? "";
        price.value = produto.price ?? "";
        profit.value = produto.profit ?? "";
        hideNewCategoryRow(document.getElementById("edit-tags-new"));
        editTagPicker.set(productTags(produto));
        editVariations.set(produto.variations);
        editShowcase.set(produto);
        size.value = produto.size ?? "";
        material.value = produto.material ?? "";
        makerworld.value = produto.makerworld_url ?? "";
        imageInput.value = "";
        editColorsField.set(parseColors(produto.colors));
        editFilamentParts.set(produto.filament_parts);
        setPrintTime("edit", produto.print_minutes);

        editModal.hidden = false;
    }

    function openDetailModal(productId) {
        const produto = allProducts?.find((p) => String(p.id) === String(productId));
        if (!produto || !detailModal) return;

        detailModal.dataset.productId = productId;
        const setText = (id, text) => { document.getElementById(id).textContent = text; };

        setText("product-detail-category", productTags(produto).join(" · "));
        setText("product-detail-title", produto.name || "");
        setText("product-detail-price", (hasVariations(produto) ? "A partir de " : "") + (produto.on_sale
            ? `${formatPrice(produto.sale_price)} (de ${formatPrice(produto.price)})`
            : formatPrice(produto.price)));
        setText("product-detail-profit", produto.profit == null ? "Não informado (a venda conta inteira)" : formatPrice(produto.profit));
        setText("product-detail-size", produto.size || "Não informado");
        setText("product-detail-material", produto.material || "Não informado");

        document.getElementById("product-detail-variations-group").hidden = !hasVariations(produto);
        document.getElementById("product-detail-variations").innerHTML = (produto.variations || []).map((v) => {
            const details = [
                v.profit == null ? "" : `lucro ${formatPrice(v.profit)}`,
                formatFilamentParts(v.filament_parts),
                formatPrintTime(v.print_minutes),
            ].filter(Boolean).join(" · ");
            return `<li><strong>${escapeHtml(v.name)}</strong> ${formatPrice(variationPrice(v))}${details ? ` <small>${details}</small>` : ""}</li>`;
        }).join("");
        ["product-detail-profit", "product-detail-filaments", "product-detail-print-time"].forEach((id) => {
            document.getElementById(id).closest(".order-detail-item").hidden = hasVariations(produto);
        });

        const description = document.getElementById("product-detail-description");
        description.textContent = produto.desc || "Sem descrição.";
        description.classList.toggle("is-empty", !produto.desc);

        const gramsBox = document.getElementById("product-detail-filaments");
        const partsText = formatFilamentParts(produto.filament_parts);
        gramsBox.textContent = partsText || "Não cadastrado.";
        gramsBox.classList.toggle("is-empty", !partsText);

        const timeBox = document.getElementById("product-detail-print-time");
        const timeText = formatPrintTime(produto.print_minutes);
        timeBox.textContent = timeText || "Não cadastrado.";
        timeBox.classList.toggle("is-empty", !timeText);

        const link = makerworldLinkHtml(produto.makerworld_url);
        const linkBox = document.getElementById("product-detail-makerworld");
        linkBox.innerHTML = link || "Nenhum link cadastrado.";
        linkBox.classList.toggle("is-empty", !link);

        detailModal.hidden = false;
        lucide.createIcons();
    }

    function openDeleteModal(productId) {
        deleteModal.dataset.productId = productId;
        deleteModal.hidden = false;
    }

    // Os cards são recriados pelo JS, então escutamos o clique na lista
    productsList.addEventListener("click", (event) => {
        const editBtn = event.target.closest(".btn-edit");
        const deleteBtn = event.target.closest(".btn-delete");

        if (editBtn) openEditModal(editBtn.dataset.id);
        if (deleteBtn) openDeleteModal(deleteBtn.dataset.id);
        if (editBtn || deleteBtn || event.target.closest("a")) return;

        // Clique no resto do card abre os detalhes
        const card = event.target.closest(".product-card");
        if (card) openDetailModal(card.dataset.id);
    });

    document.getElementById("product-detail-edit")?.addEventListener("click", () => {
        closeModal(detailModal);
        openEditModal(detailModal.dataset.productId);
    });

    [editModal, deleteModal, detailModal].filter(Boolean).forEach((modal) => {
        modal.querySelectorAll("[data-close-modal]").forEach((btn) => {
            btn.addEventListener("click", () => closeModal(modal));
        });

        modal.addEventListener("click", (event) => {
            if (event.target === modal) closeModal(modal);
        });
    });

    // O document não é recriado: remove o listener da visita anterior
    if (escHandler) document.removeEventListener("keydown", escHandler);

    escHandler = (event) => {
        if (event.key !== "Escape") return;
        [editModal, deleteModal, detailModal].filter(Boolean).forEach((modal) => closeModal(modal));
    };
    document.addEventListener("keydown", escHandler);

    btnSave.addEventListener("click", async (event) => {
        event.preventDefault();

        const id = editModal.dataset.productId;
        if (!id) return;

        const { variations, error: variationsError } = editVariations.get();
        if (variationsError) return alert(variationsError);
        const { parts, error: partsError } = editFilamentParts.get();
        if (partsError) return alert(partsError);
        const printTime = readPrintTime("edit");
        if (printTime.error) return alert(printTime.error);

        const tags = editTagPicker.get();
        if (!tags.length) return alert("Escolha pelo menos uma etiqueta.");

        const formData = new FormData();
        formData.append("name", nameInput.value.trim());
        formData.append("desc", description.value.trim());
        formData.append("price", price.value);
        formData.append("profit", profit.value);
        formData.append("category", tags[0]);
        formData.append("tags", JSON.stringify(tags));
        editShowcase.appendTo(formData);
        formData.append("size", size.value.trim());
        formData.append("material", material.value.trim());
        formData.append("makerworld_url", makerworld.value.trim());
        formData.append("colors", JSON.stringify(editColorsField.get()));
        formData.append("filament_parts", parts);
        formData.append("print_minutes", printTime.value);

        formData.append("variations", variations);

        if (imageInput.files[0]) formData.append("image", imageInput.files[0]);

        btnSave.disabled = true;

        try {
            const response = await apiFetch(`${API_URL}/${id}`, {
                method: "PUT",
                body: formData,
            });

            if (!response.ok) {
                const { erro } = await response.json().catch(() => ({}));
                if (erro) return alert(erro);
                throw new Error(`HTTP ${response.status}`);
            }

            await loadProducts();
            closeModal(editModal);
        } catch (erro) {
            console.error("Erro ao atualizar produto:", erro);
            alert("Não foi possível salvar as alterações.");
        } finally {
            btnSave.disabled = false;
        }
    });

    btnDelete.addEventListener("click", async (event) => {
        event.preventDefault();

        const id = deleteModal.dataset.productId;
        if (!id) return;

        btnDelete.disabled = true;

        try {
            const response = await apiFetch(`${API_URL}/${id}`, {
                method: "DELETE",
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            await loadProducts();
            closeModal(deleteModal);
        } catch (erro) {
            console.error("Erro ao excluir produto:", erro);
            alert("Não foi possível excluir o produto.");
        } finally {
            btnDelete.disabled = false;
        }
    });
}

/* ============================================================
   Inicialização da página de Produtos
   (chamada toda vez que o HTML da página é renderizado)
   ============================================================ */
function initProductsPage() {
    productsList = document.querySelector("#products-list");

    newColorsField = createColorsField({
        picker: document.getElementById("color-picker"),
        input: document.getElementById("color-input"),
        addBtn: document.getElementById("add-color"),
        list: document.getElementById("selected-colors"),
    });

    editColorsField = createColorsField({
        picker: document.getElementById("edit-color-picker"),
        input: document.getElementById("edit-color-input"),
        addBtn: document.getElementById("edit-add-color"),
        list: document.getElementById("edit-selected-colors"),
    });

    newFilamentParts = createFilamentPartsField({
        list: document.getElementById("product-filament-parts"),
        addBtn: document.getElementById("product-filament-add"),
    });

    editFilamentParts = createFilamentPartsField({
        list: document.getElementById("edit-filament-parts"),
        addBtn: document.getElementById("edit-filament-add"),
    });

    newVariations = createVariationsField("product");
    editVariations = createVariationsField("edit");

    tagPickers = [];
    newTagPicker = createTagPicker(document.getElementById("product-tags"));
    editTagPicker = createTagPicker(document.getElementById("edit-tags"));
    newShowcase = createShowcaseFields("product");
    editShowcase = createShowcaseFields("edit");

    initImageUpload();
    initProductModal();
    initProductForm();
    initFilters();
    initActionModals();
    initNewCategoryFields();
    initCategoriesModal();

    lucide.createIcons();
    loadCategories();
    loadProducts();
}

// Página inicial: a do endereço (/#pedidos, /#filamentos...), para o F5 manter
// a página atual. Sem endereço, abre a Visão geral.
if (!redirectingToLocalServer) {
    openRouteFromHash();
}
