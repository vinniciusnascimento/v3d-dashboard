/* ============================================================
   Orçamentos: pedidos de orçamento que precisamos montar e enviar
   Fluxo: pendente (a fazer) -> enviado (aguardando o cliente)
          -> aprovado (vira pedido) | recusado
   Depende de: app.js (escapeHtml, formatPrice), auth.js (apiFetch),
               orders.js (initItemsEditor, bindInstallments, parseDeadline,
               paymentDescription, exportOrderQuotePDF, loadProductSuggestions)
   ============================================================ */

const BUDGETS_API_URL = "/api/budgets";

const BUDGET_STATUSES = {
    pendente: { label: "A fazer", icon: "file-pen-line" },
    enviado: { label: "Enviado", icon: "send" },
    aprovado: { label: "Aprovado", icon: "badge-check" },
    recusado: { label: "Recusado", icon: "circle-x" },
};

// Validade padrão impressa no PDF do orçamento
const BUDGET_VALIDITY_DAYS = 15;

let allBudgets = [];
let budgetsRequestId = 0;
let budgetFilter = "pendente";
let budgetSearch = "";
let budgetsEscHandler = null;
let budgetEditor = null;

/* ---------- Utilitários ---------- */

function formatBudgetNumber(number) {
    return `ORC-${String(number).padStart(3, "0")}`;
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
            const ago = Math.max(0, Math.round((startOfToday() - new Date(sent.getFullYear(), sent.getMonth(), sent.getDate())) / 86400000));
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

// Total calculado dos itens (null quando algum preço ainda não foi definido)
function budgetTotal(budget) {
    const items = budget.items || [];
    if (!items.length || items.some((item) => item.unit_price == null)) {
        return budget.price == null ? null : Number(budget.price);
    }
    return items.reduce((sum, item) => sum + Math.round(Number(item.unit_price) * 100) * Number(item.quantity), 0) / 100;
}

// Link de WhatsApp quando o contato parece um telefone brasileiro
function whatsappLink(contact) {
    const digits = String(contact || "").replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 13) return null;
    const full = digits.length <= 11 ? `55${digits}` : digits;
    return `https://wa.me/${full}`;
}

async function budgetRequest(url, options = {}) {
    const response = await apiFetch(url, {
        ...options,
        headers: options.body ? { "Content-Type": "application/json" } : undefined,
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

function createBudgetCard(budget, isNew = false) {
    const status = BUDGET_STATUSES[budget.status] || BUDGET_STATUSES.pendente;
    const due = budgetDueInfo(budget);
    const items = budget.items || [];
    const total = budgetTotal(budget);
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

            ${budget.request ? `<p class="budget-request">${escapeHtml(budget.request)}</p>` : ""}

            ${items.length
            ? `<ul class="budget-items">${items.map((item) => `
                    <li>
                        <span>${Number(item.quantity)}× ${escapeHtml(item.name)}</span>
                        <span>${item.unit_price == null ? "A definir" : formatPrice(Math.round(Number(item.unit_price) * 100) * Number(item.quantity) / 100)}</span>
                    </li>`).join("")}
               </ul>`
            : `<p class="budget-missing"><i data-lucide="list-plus"></i>Nenhum produto adicionado ainda</p>`}

            ${payment ? `<p class="budget-payment"><i data-lucide="credit-card"></i>${escapeHtml(payment)}</p>` : ""}

            <div class="order-meta">
                ${due ? `<span class="budget-due" data-state="${due.state}"><i data-lucide="${due.icon}"></i>${due.text}</span>` : "<span></span>"}
                <span class="order-price">${total == null ? "A definir" : formatPrice(total)}</span>
            </div>

            <div class="budget-card-actions">${budgetActionsHtml(budget)}</div>
        </article>
    `;
}

/* ---------- Renderização ---------- */

function sortBudgets(list) {
    // A fazer: o prazo mais apertado primeiro (sem prazo vai pro fim).
    // Demais: os mais recentes primeiro.
    return [...list].sort((a, b) => {
        if (a.status === "pendente" && b.status === "pendente") {
            const da = budgetDaysLeft(a), db = budgetDaysLeft(b);
            if (da !== db) return (da ?? Infinity) - (db ?? Infinity);
            return a.number - b.number;
        }
        if (a.status !== b.status) {
            const order = ["pendente", "enviado", "aprovado", "recusado"];
            return order.indexOf(a.status) - order.indexOf(b.status);
        }
        return new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
    });
}

function matchesBudgetSearch(budget, term) {
    if (!term) return true;
    const code = formatBudgetNumber(budget.number).toLowerCase();
    const haystack = [
        budget.customer, budget.contact, budget.request, budget.notes, code,
        String(budget.number), ...(budget.items || []).map((item) => item.name),
    ].join(" ").toLowerCase();
    return haystack.includes(term);
}

function updateBudgetStats() {
    const byStatus = (status) => allBudgets.filter((b) => b.status === status);
    const negotiating = allBudgets.filter((b) => b.status === "pendente" || b.status === "enviado");
    const value = negotiating.reduce((sum, b) => sum + (budgetTotal(b) || 0), 0);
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
    if (!(budget.items || []).length) {
        alert("Adicione pelo menos um produto ao orçamento antes de gerar o PDF.");
        return false;
    }

    const status = BUDGET_STATUSES[budget.status]?.label || "A fazer";
    return exportOrderQuotePDF(
        // created_at vazio = data de emissão é hoje (o dia em que o PDF é gerado)
        { ...budget, created_at: null, status: null },
        {
            numberLabel: `Orçamento ${formatBudgetNumber(budget.number)}`,
            statusTitle: "Status do orçamento",
            statusLabel: budget.status === "pendente" ? "Em análise" : status,
            extraTerms: [`Orçamento válido por ${BUDGET_VALIDITY_DAYS} dias a partir da data de emissão.`],
            filePrefix: "orcamento-v3d",
        }
    );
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
    const modals = [modal, convertModal, deleteModal];
    let editingId = null;

    budgetEditor = initItemsEditor("budget-");

    const closeModal = (m) => { m.hidden = true; };
    modals.forEach((m) => {
        m.querySelectorAll("[data-close-modal]").forEach((btn) => btn.addEventListener("click", () => closeModal(m)));
        m.addEventListener("click", (event) => { if (event.target === m) closeModal(m); });
    });

    if (budgetsEscHandler) document.removeEventListener("keydown", budgetsEscHandler);
    budgetsEscHandler = (event) => {
        if (event.key === "Escape") modals.forEach(closeModal);
    };
    document.addEventListener("keydown", budgetsEscHandler);

    function openForm(budget = null) {
        editingId = budget?.id ?? null;
        form.reset();
        budgetEditor.reset();

        field("budget-modal-title").textContent = budget
            ? `Editar ${formatBudgetNumber(budget.number)}`
            : "Novo orçamento";
        field("budget-modal-subtitle").textContent = budget
            ? "Atualize os dados e os valores do orçamento."
            : "Registre o pedido do cliente; os valores podem ser definidos depois.";

        if (budget) {
            field("budget-customer").value = budget.customer || "";
            field("budget-contact").value = budget.contact || "";
            field("budget-request").value = budget.request || "";
            field("budget-due").value = budget.due_date || "";
            field("budget-notes").value = budget.notes || "";
            payment.value = budget.payment_method || "";
            installments.value = budget.installments || 1;
            budgetEditor.set(budget.items || []);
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
            request: field("budget-request").value.trim(),
            items: budgetEditor.get(),
            due_date: field("budget-due").value || null,
            notes: field("budget-notes").value.trim(),
            payment_method: payment.value || null,
            installments: payment.value === "credito" ? Number(installments.value) || null : null,
        };

        if (!body.request && !body.items.length) {
            alert("Descreva o que o cliente pediu ou adicione pelo menos um produto.");
            return;
        }

        submit.disabled = true;
        try {
            const saved = await budgetRequest(editingId ? `${BUDGETS_API_URL}/${editingId}` : BUDGETS_API_URL, {
                method: editingId ? "PUT" : "POST",
                body: JSON.stringify(body),
            });
            replaceBudget(saved);
            closeModal(modal);
            if (!editingId) budgetFilter = "pendente";
            syncBudgetTabs();
            renderBudgets(editingId ? null : saved.id);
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

            case "pdf":
                button.disabled = true;
                try { await exportBudgetPDF(budget); } finally { button.disabled = false; }
                break;

            case "send":
                if (!budget.items?.length || budgetTotal(budget) == null) {
                    const ok = confirm("Este orçamento ainda tem produtos ou preços a definir. Marcar como enviado mesmo assim?");
                    if (!ok) return;
                }
                button.disabled = true;
                await changeStatus(budget, "enviado");
                break;

            case "reject":
                if (!confirm(`Marcar ${formatBudgetNumber(budget.number)} como recusado pelo cliente?`)) return;
                await changeStatus(budget, "recusado");
                break;

            case "reopen":
                await changeStatus(budget, "pendente");
                break;

            case "approve":
                if (!budget.items?.length) {
                    alert("Adicione os produtos ao orçamento antes de aprovar — eles vão para o pedido.");
                    return;
                }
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
            if (confirm(`Pedido ${formatOrderNumber(result.order.number)} criado! Abrir a página de Pedidos?`)) {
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
    loadProductSuggestions();
}
