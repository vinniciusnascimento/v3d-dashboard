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

// "40 g + 10 g (50 g no total)" ou "45 g"
function formatFilamentParts(parts) {
    if (!Array.isArray(parts) || !parts.length) return "";
    if (parts.length === 1) return `${parts[0]} g`;
    const total = parts.reduce((sum, g) => sum + g, 0);
    return `${parts.map((g) => `${g} g`).join(" + ")} (${total} g no total)`;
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
                <article class="product-card" data-id="${produto.id}" style="--i:${Math.min(index, 12)}">
                    <div class="product-image">
                        ${produto.has_image || produto.image
                    ? `<img src="${produto.has_image ? `${API_URL}/${produto.id}/imagem` : IMAGES_PATH + escapeHtml(produto.image)}" alt="${escapeHtml(produto.name)}" loading="lazy">`
                    : `<i data-lucide="image"></i>`}
                    </div>

                    <div class="product-body">
                        <div class="product-tags">
                            <span class="product-category">${escapeHtml(produto.category)}</span>
                            <span class="product-code" title="Código do produto">${formatProductCode(produto.id)}</span>
                        </div>
                        <h3 class="product-name">${escapeHtml(produto.name)}</h3>
                        <p class="product-description">${escapeHtml(produto.desc || "Sem descrição.")}</p>

                        <div class="product-specs">
                            ${produto.size ? `<span class="spec-chip"><i data-lucide="ruler"></i>${escapeHtml(produto.size)}</span>` : ""}
                            ${produto.material ? `<span class="spec-chip"><i data-lucide="box"></i>${escapeHtml(produto.material)}</span>` : ""}
                            ${/^https?:\/\//i.test(produto.makerworld_url || "") ? `<a class="spec-chip" href="${escapeHtml(produto.makerworld_url).replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i>MakerWorld</a>` : ""}
                        </div>

                        ${cores.length ? `<div class="product-colors">${cores.map(renderColor).join("")}</div>` : ""}

                        <div class="product-meta">
                            <span class="product-price">${formatPrice(produto.price)}</span>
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

function updateStats(produtos) {
    document.getElementById("total-products").textContent = produtos.length;
    document.getElementById("active-products").textContent =
        new Set(produtos.map((p) => p.category)).size;
    document.getElementById("low-stock").textContent =
        produtos.filter((p) => !p.image).length;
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

    const filtered = allProducts.filter((p) => {
        const matchSearch = (p.name || "").toLowerCase().includes(search)
            || matchesProductCode(p, search);
        const matchCategory = !category || p.category === category;
        return matchSearch && matchCategory;
    });

    renderProducts(filtered);
}

function initFilters() {
    ["search-products", "category-filter"].forEach((id) => {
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
        const { parts, error: partsError } = newFilamentParts.get();
        if (partsError) return alert(partsError);

        const formData = new FormData();
        formData.append("name", document.querySelector("#product-name").value.trim());
        formData.append("desc", document.querySelector("#product-description").value.trim());
        formData.append("category", document.querySelector("#product-category").value);
        formData.append("price", document.querySelector("#product-price").value);
        formData.append("size", document.querySelector("#product-size").value.trim());
        formData.append("material", document.querySelector("#product-material").value.trim());
        formData.append("makerworld_url", document.querySelector("#product-makerworld").value.trim());
        formData.append("colors", JSON.stringify(newColorsField.get()));
        formData.append("filament_parts", parts);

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
    const category = document.querySelector("#edit-category");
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
        category.value = produto.category ?? "";
        size.value = produto.size ?? "";
        material.value = produto.material ?? "";
        makerworld.value = produto.makerworld_url ?? "";
        imageInput.value = "";
        editColorsField.set(parseColors(produto.colors));
        editFilamentParts.set(produto.filament_parts);

        editModal.hidden = false;
    }

    function openDetailModal(productId) {
        const produto = allProducts?.find((p) => String(p.id) === String(productId));
        if (!produto || !detailModal) return;

        detailModal.dataset.productId = productId;
        const setText = (id, text) => { document.getElementById(id).textContent = text; };

        setText("product-detail-category", produto.category || "");
        setText("product-detail-title", produto.name || "");
        setText("product-detail-price", formatPrice(produto.price));
        setText("product-detail-size", produto.size || "Não informado");
        setText("product-detail-material", produto.material || "Não informado");

        const description = document.getElementById("product-detail-description");
        description.textContent = produto.desc || "Sem descrição.";
        description.classList.toggle("is-empty", !produto.desc);

        const gramsBox = document.getElementById("product-detail-filaments");
        const partsText = formatFilamentParts(produto.filament_parts);
        gramsBox.textContent = partsText || "Não cadastrado.";
        gramsBox.classList.toggle("is-empty", !partsText);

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

        const { parts, error: partsError } = editFilamentParts.get();
        if (partsError) return alert(partsError);

        const formData = new FormData();
        formData.append("name", nameInput.value.trim());
        formData.append("desc", description.value.trim());
        formData.append("price", price.value);
        formData.append("category", category.value);
        formData.append("size", size.value.trim());
        formData.append("material", material.value.trim());
        formData.append("makerworld_url", makerworld.value.trim());
        formData.append("colors", JSON.stringify(editColorsField.get()));
        formData.append("filament_parts", parts);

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

    initImageUpload();
    initProductModal();
    initProductForm();
    initFilters();
    initActionModals();

    lucide.createIcons();
    loadProducts();
}

// Página inicial (/#filamentos abre direto os filamentos, ex: ao voltar dos detalhes)
if (!redirectingToLocalServer) {
    if (window.location.hash === "#filamentos") {
        filamentsPage();
        history.replaceState(null, "", window.location.pathname + window.location.search);
    } else {
        overviewPage();
    }
}
