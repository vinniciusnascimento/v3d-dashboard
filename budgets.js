/* ============================================================
   Orçamentos: pedidos de orçamento que precisamos montar e enviar
   Fluxo: pendente (a fazer) -> enviado (aguardando o cliente)
          -> aprovado (vira pedido) | recusado
   Depende de: app.js (escapeHtml, formatPrice), auth.js (apiFetch),
               pages.js (showSkeleton, skeletonLine),
               orders.js (bindInstallments, parseDeadline, paymentDescription,
               formatOrderNumber, exportOrderQuotePDF)
   ============================================================ */

const BUDGETS_API_URL = "/api/budgets";

const BUDGET_STATUSES = {
    pendente: { label: "A fazer" },
    enviado: { label: "Enviado" },
    aprovado: { label: "Aprovado" },
    recusado: { label: "Recusado" },
};

// Validade padrão impressa no PDF do orçamento
const BUDGET_VALIDITY_DAYS = 15;

// Imagens de referência (os mesmos limites do backend)
const BUDGET_MAX_IMAGES = 8;
const BUDGET_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const BUDGET_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const BUDGET_THUMBS_ON_CARD = 4;

const BUDGET_MAX_ITEMS = 100;

let allBudgets = [];
let budgetsRequestId = 0;
let budgetFilter = "pendente";
let budgetSearch = "";
let budgetsEscHandler = null;

/* ---------- Utilitários ---------- */

function formatBudgetNumber(number) {
    return `ORC-${String(number).padStart(3, "0")}`;
}

function budgetImageUrl(budgetId, imageId) {
    return `${BUDGETS_API_URL}/${budgetId}/images/${imageId}`;
}

function startOfToday() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
}

// Dias até o prazo de envio (negativo = atrasado). null = sem prazo.
function budgetDaysLeft(budget) {
    const due = parseDeadline(budget.due_date);
    if (!due) return null;
    return Math.round((due - startOfToday()) / 86400000);
}

function isBudgetLate(budget) {
    const days = budgetDaysLeft(budget);
    return budget.status === "pendente" && days !== null && days < 0;
}

function budgetDueInfo(budget) {
    const days = budgetDaysLeft(budget);

    if (budget.status !== "pendente") {
        if (budget.status === "enviado" && budget.sent_at) {
            const sent = new Date(budget.sent_at);
            const sentDay = new Date(sent.getFullYear(), sent.getMonth(), sent.getDate());
            const ago = Math.max(0, Math.round((startOfToday() - sentDay) / 86400000));
            return { state: "sent", icon: "send", text: ago === 0 ? "Enviado hoje" : `Enviado há ${ago} dia${ago > 1 ? "s" : ""}` };
        }
        return null;
    }

    if (days === null) return { state: "none", icon: "calendar", text: "Sem prazo" };
    if (days < 0) return { state: "late", icon: "alarm-clock", text: `Atrasado ${-days} dia${days < -1 ? "s" : ""}` };
    if (days === 0) return { state: "today", icon: "alarm-clock", text: "Enviar hoje" };
    if (days === 1) return { state: "soon", icon: "calendar-clock", text: "Enviar amanhã" };
    return { state: days <= 3 ? "soon" : "ok", icon: "calendar", text: `Enviar em ${days} dias` };
}

function budgetPrice(budget) {
    return budget.price == null || budget.price === "" ? null : Number(budget.price);
}

// Primeira linha do texto livre dos orçamentos antigos (sem lista de produtos)
function budgetRequestTitle(budget) {
    return String(budget.request || "").split(/\r?\n/).map((line) => line.trim()).find(Boolean) || "";
}

// Soma em centavos; null enquanto algum produto estiver sem valor
function budgetItemsTotal(items) {
    if (!items.length || items.some((item) => item.unit_price === null)) return null;
    return items.reduce((sum, item) => sum + Math.round(item.unit_price * 100) * item.quantity, 0) / 100;
}

// Link de WhatsApp quando o contato parece um telefone brasileiro
function whatsappLink(contact) {
    const digits = String(contact || "").replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 13) return null;
    return `https://wa.me/${digits.length <= 11 ? `55${digits}` : digits}`;
}

async function budgetRequest(url, options = {}) {
    const isJson = typeof options.body === "string";
    const response = await apiFetch(url, {
        ...options,
        headers: isJson ? { "Content-Type": "application/json" } : undefined,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.erro || `HTTP ${response.status}`);
    return data;
}

function replaceBudget(budget) {
    const index = allBudgets.findIndex((b) => b.id === budget.id);
    if (index === -1) allBudgets.unshift(budget);
    else allBudgets[index] = budget;
}

/* ---------- Card ---------- */

function budgetActionsHtml(budget) {
    const id = budget.id;
    switch (budget.status) {
        case "pendente":
            return `<button type="button" class="btn-primary budget-action" data-action="send" data-id="${id}">
                        <i data-lucide="send"></i> Marcar como enviado
                    </button>`;
        case "enviado":
            return `<button type="button" class="btn-primary budget-action" data-action="approve" data-id="${id}">
                        <i data-lucide="badge-check"></i> Aprovado
                    </button>
                    <button type="button" class="btn-cancel budget-action" data-action="reject" data-id="${id}">
                        <i data-lucide="circle-x"></i> Recusado
                    </button>`;
        case "recusado":
            return `<button type="button" class="btn-cancel budget-action" data-action="reopen" data-id="${id}">
                        <i data-lucide="rotate-ccw"></i> Reabrir
                    </button>`;
        case "aprovado":
            return budget.order_id
                ? `<button type="button" class="btn-cancel budget-action" data-action="goto-order" data-id="${id}">
                        <i data-lucide="clipboard-list"></i> Ver pedido ${budget.order_number ? formatOrderNumber(budget.order_number) : ""}
                   </button>`
                : "";
        default:
            return "";
    }
}

function budgetThumbsHtml(budget) {
    const images = budget.images || [];
    if (!images.length) return "";

    const shown = images.slice(0, BUDGET_THUMBS_ON_CARD);
    const extra = images.length - shown.length;

    return `<div class="budget-card-thumbs">${shown.map((imageId, index) => {
        const isLast = index === shown.length - 1 && extra > 0;
        return `<button type="button" class="budget-thumb budget-action" data-action="view-image" data-id="${budget.id}" data-index="${index}"
                    aria-label="Ver imagem de referência ${index + 1} de ${images.length}">
                    <img src="${budgetImageUrl(budget.id, imageId)}" alt="" loading="lazy">
                    ${isLast ? `<span class="budget-thumb-more">+${extra}</span>` : ""}
                </button>`;
    }).join("")}</div>`;
}

function budgetItemsHtml(budget) {
    if (!budget.items?.length) {
        return budget.request ? `<p class="budget-request">${escapeHtml(budget.request)}</p>` : "";
    }
    return `<ul class="budget-card-items">${budget.items.map((item) => `
        <li>
            <span class="budget-card-item-name">${item.quantity}x ${escapeHtml(item.name)}</span>
            <span>${item.unit_price == null ? "A definir" : `${formatPrice(item.unit_price)} un.`}</span>
        </li>`).join("")}</ul>`;
}

function createBudgetCard(budget, isNew = false) {
    const status = BUDGET_STATUSES[budget.status] || BUDGET_STATUSES.pendente;
    const due = budgetDueInfo(budget);
    const price = budgetPrice(budget);
    const wa = whatsappLink(budget.contact);
    const locked = Boolean(budget.order_id);
    const payment = paymentDescription(budget.payment_method, budget.installments);

    return `
        <article class="budget-card${isNew ? " is-new" : ""}${isBudgetLate(budget) ? " is-late" : ""}" data-status="${budget.status}" data-id="${budget.id}">
            <div class="budget-card-top">
                <span class="order-number">${formatBudgetNumber(budget.number)}</span>
                <span class="budget-badge" data-status="${budget.status}">${status.label}</span>
                <div class="order-card-actions">
                    <button type="button" class="order-edit budget-action" data-action="pdf" data-id="${budget.id}" aria-label="Gerar PDF do orçamento" title="Gerar PDF">
                        <i data-lucide="file-down"></i>
                    </button>
                    ${locked ? "" : `<button type="button" class="order-edit budget-action" data-action="edit" data-id="${budget.id}" aria-label="Editar orçamento" title="Editar">
                        <i data-lucide="pencil"></i>
                    </button>`}
                    <button type="button" class="order-delete budget-action" data-action="delete" data-id="${budget.id}" aria-label="Excluir orçamento" title="Excluir">
                        <i data-lucide="trash-2"></i>
                    </button>
                </div>
            </div>

            <h3 class="order-customer">${escapeHtml(budget.customer)}</h3>

            ${budget.contact ? `<p class="budget-contact">
                <i data-lucide="${wa ? "message-circle" : "at-sign"}"></i>
                ${wa
                ? `<a href="${wa}" target="_blank" rel="noopener noreferrer" title="Abrir conversa no WhatsApp">${escapeHtml(budget.contact)}</a>`
                : `<span>${escapeHtml(budget.contact)}</span>`}
            </p>` : ""}

            ${budgetItemsHtml(budget)}

            ${budgetThumbsHtml(budget)}

            ${payment ? `<p class="budget-payment"><i data-lucide="credit-card"></i>${escapeHtml(payment)}</p>` : ""}

            <div class="order-meta">
                ${due ? `<span class="budget-due" data-state="${due.state}"><i data-lucide="${due.icon}"></i>${due.text}</span>` : "<span></span>"}
                <span class="order-price">${price == null ? "A definir" : formatPrice(price)}</span>
            </div>

            <div class="budget-card-actions">${budgetActionsHtml(budget)}</div>
        </article>
    `;
}

/* ---------- Renderização ---------- */

function sortBudgets(list) {
    // A fazer: o prazo mais apertado primeiro (sem prazo vai pro fim).
    // Demais: os mais recentes primeiro.
    const order = ["pendente", "enviado", "aprovado", "recusado"];
    return [...list].sort((a, b) => {
        if (a.status !== b.status) return order.indexOf(a.status) - order.indexOf(b.status);
        if (a.status === "pendente") {
            const da = budgetDaysLeft(a), db = budgetDaysLeft(b);
            if (da !== db) return (da ?? Infinity) - (db ?? Infinity);
            return a.number - b.number;
        }
        return new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
    });
}

function matchesBudgetSearch(budget, term) {
    if (!term) return true;
    const haystack = [
        budget.customer, budget.contact, budget.request, budget.notes,
        ...(budget.items || []).map((item) => item.name),
        formatBudgetNumber(budget.number), String(budget.number),
    ].join(" ").toLowerCase();
    return haystack.includes(term);
}

function updateBudgetStats() {
    const byStatus = (status) => allBudgets.filter((b) => b.status === status);
    const negotiating = allBudgets.filter((b) => b.status === "pendente" || b.status === "enviado");
    const value = negotiating.reduce((sum, b) => sum + (budgetPrice(b) || 0), 0);
    const late = allBudgets.filter(isBudgetLate).length;

    const set = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    };
    set("budget-stat-pending", byStatus("pendente").length);
    set("budget-stat-late", late);
    set("budget-stat-sent", byStatus("enviado").length);
    set("budget-stat-value", formatPrice(value));
    document.querySelector(".budget-stat-late")?.classList.toggle("has-late", late > 0);

    document.querySelectorAll(".budget-tab-count").forEach((count) => {
        const key = count.dataset.count;
        count.textContent = key === "todos" ? allBudgets.length : byStatus(key).length;
    });
}

const BUDGET_EMPTY_MESSAGES = {
    pendente: "Nenhum orçamento a fazer. Tudo em dia!",
    enviado: "Nenhum orçamento aguardando resposta do cliente.",
    aprovado: "Nenhum orçamento aprovado ainda.",
    recusado: "Nenhum orçamento recusado.",
    todos: "Nenhum orçamento cadastrado. Clique em “Novo orçamento” para começar.",
};

function renderBudgets(newId = null) {
    const list = document.getElementById("budgets-list");
    if (!list) return;

    const visible = sortBudgets(allBudgets.filter((b) =>
        (budgetFilter === "todos" || b.status === budgetFilter) && matchesBudgetSearch(b, budgetSearch)
    ));

    list.innerHTML = visible.length
        ? visible.map((b) => createBudgetCard(b, String(b.id) === String(newId))).join("")
        : `<p class="products-empty">${budgetSearch ? "Nenhum orçamento encontrado para essa busca." : BUDGET_EMPTY_MESSAGES[budgetFilter]}</p>`;

    updateBudgetStats();
    lucide.createIcons();
}

async function loadBudgets(showLoading = false) {
    const list = document.getElementById("budgets-list");
    if (!list) return;

    const requestId = ++budgetsRequestId;
    if (showLoading) {
        showSkeleton(list, Array.from({ length: 3 }, () => `
            <div class="skeleton-order" aria-hidden="true">
                ${skeletonLine("skeleton-short")}
                ${skeletonLine("skeleton-medium")}
                ${skeletonLine()}
                ${skeletonLine("skeleton-medium")}
            </div>`).join(""));
    }

    try {
        const data = await budgetRequest(BUDGETS_API_URL);
        if (requestId !== budgetsRequestId || !list.isConnected) return;
        allBudgets = Array.isArray(data) ? data : [];
        renderBudgets();
    } catch (erro) {
        console.error("Erro ao carregar orçamentos:", erro);
        if (requestId !== budgetsRequestId || !list.isConnected) return;
        list.innerHTML = '<p class="products-empty">Orçamentos indisponíveis.</p>';
        alert("Não foi possível carregar os orçamentos.");
    } finally {
        if (requestId === budgetsRequestId && list.isConnected) list.removeAttribute("aria-busy");
    }
}

/* ---------- PDF ---------- */

async function exportBudgetPDF(budget) {
    const hasItems = budget.items?.length > 0;
    const status = BUDGET_STATUSES[budget.status]?.label || "A fazer";

    // Orçamentos antigos, sem lista de produtos: uma linha com o pedido do cliente e o
    // valor combinado; a descrição completa vai em "Observações".
    return exportOrderQuotePDF(
        {
            ...budget,
            created_at: null, // data de emissão = hoje
            status: null,
            items: hasItems ? budget.items : [{ name: budgetRequestTitle(budget) || `Orçamento ${formatBudgetNumber(budget.number)}`, quantity: 1, unit_price: budgetPrice(budget) }],
            notes: hasItems ? budget.notes : [budget.request, budget.notes].filter(Boolean).join(" — "),
        },
        {
            numberLabel: `Orçamento ${formatBudgetNumber(budget.number)}`,
            statusTitle: "Status do orçamento",
            statusLabel: budget.status === "pendente" ? "Em análise" : status,
            extraTerms: [`Orçamento válido por ${BUDGET_VALIDITY_DAYS} dias a partir da data de emissão.`],
            filePrefix: "orcamento-v3d",
        }
    );
}

/* ---------- Produtos (formulário) ---------- */

function createBudgetItemsField({ list, addButton, total }) {
    const rows = () => [...list.querySelectorAll(".budget-item-row")];

    const readRow = (row) => {
        const price = row.querySelector(".budget-item-price").value;
        return {
            name: row.querySelector(".budget-item-name").value.trim(),
            unit_price: price === "" ? null : Number(price),
            quantity: Number(row.querySelector(".budget-item-qty").value) || 0,
        };
    };

    function update() {
        const all = rows();
        all.forEach((row) => {
            const subtotal = budgetItemsTotal([readRow(row)]);
            row.querySelector(".budget-item-subtotal").textContent = subtotal === null ? "A definir" : formatPrice(subtotal);
            row.querySelector(".budget-item-remove").disabled = all.length === 1; // sempre sobra uma linha
        });
        const sum = budgetItemsTotal(all.map(readRow));
        total.value = sum === null ? "" : formatPrice(sum);
        addButton.disabled = all.length >= BUDGET_MAX_ITEMS;
    }

    function addRow(item = {}) {
        const row = document.createElement("div");
        row.className = "budget-item-row";
        row.innerHTML = `
            <label class="budget-item-product">Produto
                <input type="text" class="budget-item-name" maxlength="120" required placeholder="Ex: Chaveiro com logo">
            </label>
            <label>Valor unit. (R$)
                <input type="number" class="budget-item-price" min="0" max="99999999" step="0.01" placeholder="A definir">
            </label>
            <label>Quantidade
                <input type="number" class="budget-item-qty" min="1" max="100000" step="1" required>
            </label>
            <span class="budget-item-subtotal"></span>
            <button type="button" class="order-item-remove budget-item-remove" aria-label="Remover produto" title="Remover produto"><i data-lucide="trash-2"></i></button>`;
        row.querySelector(".budget-item-name").value = item.name ?? "";
        row.querySelector(".budget-item-price").value = item.unit_price == null ? "" : Number(item.unit_price).toFixed(2);
        row.querySelector(".budget-item-qty").value = item.quantity ?? 1;
        list.appendChild(row);
        return row;
    }

    list.addEventListener("input", update);
    list.addEventListener("click", (event) => {
        const button = event.target.closest(".budget-item-remove");
        if (!button) return;
        button.closest(".budget-item-row").remove();
        update();
    });
    addButton.addEventListener("click", () => {
        const row = addRow();
        update();
        lucide.createIcons();
        row.querySelector(".budget-item-name").focus();
    });

    return {
        reset(items = []) {
            list.innerHTML = "";
            (items.length ? items : [{}]).forEach(addRow);
            update();
            lucide.createIcons();
        },
        read: () => rows().map(readRow),
    };
}

/* ---------- Imagens de referência (formulário) ---------- */

// Guarda as imagens já salvas que ficam, as que serão removidas e os arquivos novos.
function createBudgetImagesField({ input, area, thumbs }) {
    let budgetId = null;
    let kept = [];      // ids de imagens já salvas
    let removed = [];   // ids para apagar ao salvar
    let added = [];     // { file, url } ainda não enviados

    const total = () => kept.length + added.length;

    function render() {
        thumbs.innerHTML = [
            ...kept.map((imageId) => `
                <div class="budget-thumb-edit">
                    <img src="${budgetImageUrl(budgetId, imageId)}" alt="Imagem de referência">
                    <button type="button" data-remove-saved="${imageId}" aria-label="Remover imagem" title="Remover"><i data-lucide="x"></i></button>
                </div>`),
            ...added.map((entry, index) => `
                <div class="budget-thumb-edit is-new">
                    <img src="${entry.url}" alt="${escapeHtml(entry.file.name)}">
                    <button type="button" data-remove-new="${index}" aria-label="Remover ${escapeHtml(entry.file.name)}" title="Remover"><i data-lucide="x"></i></button>
                </div>`),
        ].join("");
        area.hidden = total() >= BUDGET_MAX_IMAGES;
        lucide.createIcons();
    }

    function addFiles(files) {
        const problems = [];
        for (const file of files) {
            if (total() >= BUDGET_MAX_IMAGES) {
                problems.push(`Limite de ${BUDGET_MAX_IMAGES} imagens por orçamento.`);
                break;
            }
            if (!BUDGET_IMAGE_TYPES.includes(file.type)) {
                problems.push(`${file.name}: use PNG, JPG ou WebP.`);
                continue;
            }
            if (file.size > BUDGET_IMAGE_MAX_BYTES) {
                problems.push(`${file.name}: a imagem deve ter no máximo 2 MB.`);
                continue;
            }
            added.push({ file, url: URL.createObjectURL(file) });
        }
        render();
        if (problems.length) alert(problems.join("\n"));
    }

    input.addEventListener("change", () => {
        addFiles([...input.files]);
        input.value = "";
    });

    ["dragenter", "dragover"].forEach((type) => area.addEventListener(type, (event) => {
        event.preventDefault();
        area.classList.add("dragging");
    }));
    ["dragleave", "drop"].forEach((type) => area.addEventListener(type, (event) => {
        event.preventDefault();
        area.classList.remove("dragging");
    }));
    area.addEventListener("drop", (event) => addFiles([...(event.dataTransfer?.files || [])]));

    thumbs.addEventListener("click", (event) => {
        const saved = event.target.closest("[data-remove-saved]");
        const fresh = event.target.closest("[data-remove-new]");
        if (saved) {
            const imageId = Number(saved.dataset.removeSaved);
            kept = kept.filter((id) => id !== imageId);
            removed.push(imageId);
        } else if (fresh) {
            const [entry] = added.splice(Number(fresh.dataset.removeNew), 1);
            if (entry) URL.revokeObjectURL(entry.url);
        } else {
            return;
        }
        render();
    });

    return {
        reset(budget = null) {
            added.forEach((entry) => URL.revokeObjectURL(entry.url));
            budgetId = budget?.id ?? null;
            kept = [...(budget?.images || [])];
            removed = [];
            added = [];
            render();
        },

        // Aplica as mudanças depois que o orçamento já está salvo (precisa do id).
        // Envia uma imagem por vez e devolve a lista final de ids + falhas.
        async save(id) {
            const failures = [];

            for (const imageId of removed) {
                try {
                    await budgetRequest(`${BUDGETS_API_URL}/${id}/images/${imageId}`, { method: "DELETE" });
                } catch (erro) {
                    console.error("Erro ao remover imagem:", erro);
                    kept.push(imageId);
                    failures.push("Uma imagem não pôde ser removida.");
                }
            }

            for (const entry of added) {
                const form = new FormData();
                form.append("image", entry.file);
                try {
                    const result = await budgetRequest(`${BUDGETS_API_URL}/${id}/images`, { method: "POST", body: form });
                    kept.push(result.id);
                } catch (erro) {
                    console.error("Erro ao enviar imagem:", erro);
                    failures.push(`${entry.file.name}: ${erro.message}`);
                }
            }

            return { images: [...kept].sort((a, b) => a - b), failures };
        },
    };
}

/* ---------- Visualizador de imagens ---------- */

function createBudgetLightbox() {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay budget-lightbox";
    overlay.hidden = true;
    overlay.innerHTML = `
        <div class="budget-lightbox-frame" role="dialog" aria-modal="true" aria-label="Imagem de referência">
            <button type="button" class="budget-lightbox-close" aria-label="Fechar"><i data-lucide="x"></i></button>
            <button type="button" class="budget-lightbox-nav" data-step="-1" aria-label="Imagem anterior"><i data-lucide="chevron-left"></i></button>
            <img alt="Imagem de referência">
            <button type="button" class="budget-lightbox-nav" data-step="1" aria-label="Próxima imagem"><i data-lucide="chevron-right"></i></button>
            <span class="budget-lightbox-count"></span>
        </div>`;
    content.appendChild(overlay);

    const img = overlay.querySelector("img");
    const count = overlay.querySelector(".budget-lightbox-count");
    let current = { budget: null, index: 0 };

    function show() {
        const images = current.budget.images || [];
        img.src = budgetImageUrl(current.budget.id, images[current.index]);
        count.textContent = `${current.index + 1} / ${images.length}`;
        overlay.querySelectorAll(".budget-lightbox-nav").forEach((btn) => { btn.hidden = images.length < 2; });
    }

    function step(delta) {
        const length = current.budget?.images?.length || 0;
        if (length < 2) return;
        current.index = (current.index + delta + length) % length;
        show();
    }

    overlay.addEventListener("click", (event) => {
        if (event.target === overlay || event.target.closest(".budget-lightbox-close")) overlay.hidden = true;
        const nav = event.target.closest(".budget-lightbox-nav");
        if (nav) step(Number(nav.dataset.step));
    });

    lucide.createIcons();

    return {
        element: overlay,
        open(budget, index = 0) {
            if (!budget.images?.length) return;
            current = { budget, index };
            show();
            overlay.hidden = false;
        },
        step,
    };
}

/* ---------- Modais ---------- */

function initBudgetModals() {
    const list = document.getElementById("budgets-list");
    const modal = document.getElementById("budget-modal");
    const form = document.getElementById("budget-form");
    const convertModal = document.getElementById("budget-convert-modal");
    const deleteModal = document.getElementById("budget-delete-modal");
    const confirmConvert = document.getElementById("confirm-budget-convert");
    const confirmDelete = document.getElementById("confirm-budget-delete");
    if (!list || !modal || !form || !convertModal || !deleteModal) return;

    const field = (id) => document.getElementById(id);
    const payment = field("budget-payment");
    const installments = field("budget-installments");
    const syncInstallments = bindInstallments(payment, installments);
    const imagesField = createBudgetImagesField({
        input: field("budget-images-input"),
        area: field("budget-upload-area"),
        thumbs: field("budget-thumbs"),
    });
    const itemsField = createBudgetItemsField({
        list: field("budget-items"),
        addButton: field("budget-add-item"),
        total: field("budget-price"),
    });
    const lightbox = createBudgetLightbox();
    const modals = [modal, convertModal, deleteModal, lightbox.element];
    let editingId = null;

    const closeModal = (m) => { m.hidden = true; };
    [modal, convertModal, deleteModal].forEach((m) => {
        m.querySelectorAll("[data-close-modal]").forEach((btn) => btn.addEventListener("click", () => closeModal(m)));
        m.addEventListener("click", (event) => { if (event.target === m) closeModal(m); });
    });

    if (budgetsEscHandler) document.removeEventListener("keydown", budgetsEscHandler);
    budgetsEscHandler = (event) => {
        if (!lightbox.element.hidden && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
            lightbox.step(event.key === "ArrowLeft" ? -1 : 1);
            return;
        }
        if (event.key !== "Escape") return;
        // Com o visualizador aberto por cima, o Esc fecha só ele.
        if (!lightbox.element.hidden) closeModal(lightbox.element);
        else modals.forEach(closeModal);
    };
    document.addEventListener("keydown", budgetsEscHandler);

    function openForm(budget = null) {
        editingId = budget?.id ?? null;
        form.reset();
        imagesField.reset(budget);

        // Orçamento antigo: começa com um produto feito do texto, que continua visível para consulta.
        const oldTitle = budget && !budget.items?.length ? budgetRequestTitle(budget) : "";
        itemsField.reset(oldTitle
            ? [{ name: oldTitle.slice(0, 120), quantity: 1, unit_price: budgetPrice(budget) }]
            : budget?.items);
        field("budget-old-request").hidden = !budget?.request;
        field("budget-old-request-text").textContent = budget?.request || "";

        field("budget-modal-title").textContent = budget
            ? `Editar ${formatBudgetNumber(budget.number)}`
            : "Novo orçamento";
        field("budget-modal-subtitle").textContent = budget
            ? "Atualize os dados e os produtos do orçamento."
            : "Adicione os produtos; os valores podem ser definidos depois.";

        if (budget) {
            field("budget-customer").value = budget.customer || "";
            field("budget-contact").value = budget.contact || "";
            field("budget-due").value = budget.due_date || "";
            field("budget-notes").value = budget.notes || "";
            payment.value = budget.payment_method || "";
            installments.value = budget.installments || 1;
        }
        syncInstallments();
        modal.hidden = false;
        field("budget-customer").focus();
    }

    field("new-budget")?.addEventListener("click", () => openForm());

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const submit = field("budget-submit");

        const body = {
            customer: field("budget-customer").value.trim(),
            contact: field("budget-contact").value.trim(),
            items: itemsField.read(),
            due_date: field("budget-due").value || null,
            notes: field("budget-notes").value.trim(),
            payment_method: payment.value || null,
            installments: usesInstallments(payment.value) ? Number(installments.value) || null : null,
        };

        if (body.items.some((item) => !item.name)) {
            alert("Informe o nome de todos os produtos.");
            return;
        }

        submit.disabled = true;
        try {
            const saved = await budgetRequest(editingId ? `${BUDGETS_API_URL}/${editingId}` : BUDGETS_API_URL, {
                method: editingId ? "PUT" : "POST",
                body: JSON.stringify(body),
            });

            const { images, failures } = await imagesField.save(saved.id);
            saved.images = images;

            replaceBudget(saved);
            closeModal(modal);
            if (!editingId) budgetFilter = "pendente";
            syncBudgetTabs();
            renderBudgets(editingId ? null : saved.id);
            imagesField.reset();

            if (failures.length) {
                alert(`O orçamento foi salvo, mas houve problema com algumas imagens:\n${failures.join("\n")}`);
            }
        } catch (erro) {
            console.error("Erro ao salvar orçamento:", erro);
            alert(erro.message || "Não foi possível salvar o orçamento.");
        } finally {
            submit.disabled = false;
        }
    });

    async function changeStatus(budget, status) {
        try {
            replaceBudget(await budgetRequest(`${BUDGETS_API_URL}/${budget.id}/status`, {
                method: "PATCH",
                body: JSON.stringify({ status }),
            }));
            renderBudgets();
        } catch (erro) {
            console.error("Erro ao mudar status do orçamento:", erro);
            alert(erro.message || "Não foi possível atualizar o orçamento.");
        }
    }

    list.addEventListener("click", async (event) => {
        const button = event.target.closest(".budget-action");
        if (!button) return;

        const budget = allBudgets.find((b) => String(b.id) === button.dataset.id);
        if (!budget) return;

        switch (button.dataset.action) {
            case "edit":
                openForm(budget);
                break;

            case "view-image":
                lightbox.open(budget, Number(button.dataset.index) || 0);
                break;

            case "pdf":
                button.disabled = true;
                try { await exportBudgetPDF(budget); } finally { button.disabled = false; }
                break;

            case "send":
                if (budgetPrice(budget) == null && !await v3dConfirm({
                    title: "Orçamento sem valor",
                    message: "Este orçamento ainda não tem valor total. Marcar como enviado mesmo assim?",
                    confirmText: "Marcar como enviado",
                    icon: "send",
                })) return;
                button.disabled = true;
                await changeStatus(budget, "enviado");
                break;

            case "reject":
                if (!await v3dConfirm({
                    title: "Marcar como recusado?",
                    message: `${formatBudgetNumber(budget.number)} de ${budget.customer} vai para a aba Recusados. Dá para reabrir depois.`,
                    confirmText: "Marcar como recusado",
                    tone: "danger",
                    icon: "circle-x",
                })) return;
                await changeStatus(budget, "recusado");
                break;

            case "reopen":
                await changeStatus(budget, "pendente");
                break;

            case "approve":
                convertModal.dataset.budgetId = budget.id;
                field("budget-convert-text").textContent =
                    `${formatBudgetNumber(budget.number)} de ${budget.customer} vira um pedido na coluna Aguardando.`;
                field("budget-convert-deadline").value = "";
                convertModal.hidden = false;
                field("budget-convert-deadline").focus();
                break;

            case "goto-order":
                ordersPage();
                break;

            case "delete":
                deleteModal.dataset.budgetId = budget.id;
                deleteModal.hidden = false;
                break;
        }
    });

    confirmConvert.addEventListener("click", async () => {
        const id = convertModal.dataset.budgetId;
        if (!id || confirmConvert.disabled) return;

        confirmConvert.disabled = true;
        try {
            const result = await budgetRequest(`${BUDGETS_API_URL}/${id}/convert`, {
                method: "POST",
                body: JSON.stringify({ deadline: field("budget-convert-deadline").value || null }),
            });
            replaceBudget(result.budget);
            closeModal(convertModal);
            renderBudgets();
            if (await v3dConfirm({
                title: `Pedido ${formatOrderNumber(result.order.number)} criado`,
                message: "Ele já está na coluna Aguardando da página de Pedidos.",
                confirmText: "Abrir Pedidos",
                cancelText: "Ficar aqui",
                icon: "circle-check",
            })) {
                ordersPage();
            }
        } catch (erro) {
            console.error("Erro ao converter orçamento:", erro);
            alert(erro.message || "Não foi possível criar o pedido.");
        } finally {
            confirmConvert.disabled = false;
        }
    });

    confirmDelete.addEventListener("click", async () => {
        const id = deleteModal.dataset.budgetId;
        if (!id || confirmDelete.disabled) return;

        confirmDelete.disabled = true;
        try {
            await budgetRequest(`${BUDGETS_API_URL}/${id}`, { method: "DELETE" });
            allBudgets = allBudgets.filter((b) => String(b.id) !== String(id));
            closeModal(deleteModal);
            renderBudgets();
        } catch (erro) {
            console.error("Erro ao excluir orçamento:", erro);
            alert(erro.message || "Não foi possível excluir o orçamento.");
        } finally {
            confirmDelete.disabled = false;
        }
    });
}

/* ---------- Filtros ---------- */

function syncBudgetTabs() {
    document.querySelectorAll(".budget-tab").forEach((tab) => {
        tab.setAttribute("aria-selected", String(tab.dataset.filter === budgetFilter));
    });
}

function initBudgetFilters() {
    document.getElementById("budget-tabs")?.addEventListener("click", (event) => {
        const tab = event.target.closest(".budget-tab");
        if (!tab) return;
        budgetFilter = tab.dataset.filter;
        syncBudgetTabs();
        renderBudgets();
    });

    const search = document.getElementById("search-budgets");
    search?.addEventListener("input", () => {
        budgetSearch = search.value.trim().toLowerCase();
        renderBudgets();
    });
}

/* ---------- Inicialização ---------- */

function initBudgetsPage() {
    budgetFilter = "pendente";
    budgetSearch = "";

    initBudgetFilters();
    initBudgetModals();
    syncBudgetTabs();

    lucide.createIcons();
    loadBudgets(true);
}
