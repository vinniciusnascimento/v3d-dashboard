/* ============================================================
   Ordem de impressão
   A fila do que imprimir, na ordem: usa os pedidos do quadro.
   "Imprimindo agora" = etapa Imprimindo; "Fila" = etapa Aguardando
   (na mesma ordem da coluna do quadro).
   Depende de: orders.js (formatOrderNumber, parseDeadline, formatDeadline,
   isOverdue, orderItemsOf, promptFilamentDeduction, ORDERS_API_URL),
   model-files.js (loadOrderStl), pages.js e app.js.
   ============================================================ */

let printQueueOrders = [];
let printQueueBusy = false;
let printQueueAiReasons = new Map(); // id do pedido → motivo dado pela IA

async function printQueuePage() {
    removeClasses();
    setCurrentRoute("ordem-de-impressao");
    const link = document.querySelector(".linkPrintQueue");
    link.classList.add("active");
    link.setAttribute("aria-current", "page");

    content.innerHTML = `
        <header class="page-header">
            <div>
                <h1>Ordem de impressão</h1>
                <p>A fila do que imprimir, na ordem. Use as setas para mudar a vez; ao começar, o pedido vai para Imprimindo no quadro de pedidos.</p>
            </div>
            <div class="finance-header-actions">
                <button type="button" class="btn-primary" id="print-queue-ai-button">
                    <i data-lucide="sparkles"></i><span>IA organizadora</span>
                </button>
            </div>
        </header>
        <section id="print-queue-ai" class="print-queue-ai" aria-labelledby="print-queue-ai-title" hidden>
            <div class="print-queue-ai-head">
                <h2 id="print-queue-ai-title"><i data-lucide="sparkles" aria-hidden="true"></i>Fila organizada pela IA</h2>
                <div class="print-queue-ai-actions">
                    <button type="button" class="btn-cancel" id="print-queue-ai-undo"><i data-lucide="undo-2"></i>Desfazer</button>
                    <button type="button" class="icon-button" id="print-queue-ai-close" aria-label="Fechar aviso da IA"><i data-lucide="x"></i></button>
                </div>
            </div>
            <p id="print-queue-ai-summary"></p>
            <p id="print-queue-ai-note" class="form-hint" hidden>Alguns produtos não têm tempo de impressão cadastrado; a IA estimou pelo filamento. Cadastre o tempo em Produtos para uma ordem mais precisa.</p>
        </section>
        <p id="print-queue-status" class="print-queue-status" role="status"></p>
        <section class="print-queue-section" data-status="imprimindo" aria-labelledby="print-queue-now-title">
            <div class="print-queue-head">
                <h2 id="print-queue-now-title"><span class="column-dot" aria-hidden="true"></span>Imprimindo agora</h2>
                <span class="column-count" data-count="imprimindo"></span>
            </div>
            <ol class="print-queue-list" data-list="imprimindo"></ol>
        </section>
        <section class="print-queue-section" data-status="aguardando" aria-labelledby="print-queue-next-title">
            <div class="print-queue-head">
                <h2 id="print-queue-next-title"><span class="column-dot" aria-hidden="true"></span>Fila de impressão</h2>
                <span class="column-count" data-count="aguardando"></span>
            </div>
            <ol class="print-queue-list" data-list="aguardando"></ol>
        </section>
    `;
    lucide.createIcons();

    content.querySelectorAll(".print-queue-list").forEach((list) => {
        showSkeleton(list, `<li class="print-queue-card" aria-hidden="true">${skeletonLine("skeleton-short")}${skeletonLine()}</li>`);
    });

    printQueueAiReasons = new Map();
    const aiButton = document.getElementById("print-queue-ai-button");
    aiButton.addEventListener("click", () => organizePrintQueueWithAi(aiButton));
    document.getElementById("print-queue-ai-close").addEventListener("click", () => {
        document.getElementById("print-queue-ai").hidden = true;
    });

    await loadPrintQueue();
}

/* ---------- IA organizadora (Groq, pelo servidor) ---------- */
async function organizePrintQueueWithAi(button) {
    if (printQueueBusy) return;
    const label = button.querySelector("span");
    const panel = document.getElementById("print-queue-ai");
    printQueueBusy = true;
    button.disabled = true;
    label.textContent = "Organizando…";
    printQueueStatus("A IA está analisando os pedidos, prazos e tempos de impressão…");
    renderPrintQueue();
    try {
        const response = await apiFetch("/api/ordem-impressao/ia", { method: "POST" });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.erro || "A IA não conseguiu organizar a fila.");
        if (!document.getElementById("print-queue-ai")) return;

        printQueueAiReasons = new Map(data.ordem.map((item) => [String(item.id), item.motivo]));
        document.getElementById("print-queue-ai-summary").textContent = data.resumo || "A fila foi reorganizada.";
        document.getElementById("print-queue-ai-note").hidden = !data.sem_tempo;
        const undo = document.getElementById("print-queue-ai-undo");
        undo.hidden = false;
        undo.onclick = () => undoAiOrder(data.anterior, undo);
        panel.hidden = false;
        printQueueStatus("Pronto: a IA organizou a fila e a nova ordem já foi salva.");
        await loadPrintQueue();
    } catch (erro) {
        printQueueStatus(erro.message, true);
    } finally {
        printQueueBusy = false;
        button.disabled = false;
        label.textContent = "IA organizadora";
        renderPrintQueue();
    }
}

async function undoAiOrder(previousIds, undo) {
    const waiting = new Set(printQueueOf("aguardando").map((order) => Number(order.id)));
    // Pedidos que já saíram da fila ficam de fora; os que entraram depois vão para o fim
    const ids = previousIds.filter((id) => waiting.has(id));
    for (const id of waiting) if (!ids.includes(id)) ids.push(id);
    const saved = await runQueueChange(async () => {
        await saveQueueColumn("aguardando", ids);
        await loadPrintQueue();
    }, "A ordem de antes da IA foi restaurada.");
    if (saved) {
        printQueueAiReasons = new Map();
        undo.hidden = true;
        document.getElementById("print-queue-ai-summary").textContent = "Você desfez a organização da IA.";
        renderPrintQueue();
    }
}

function printQueueStatus(message, isError = false) {
    const status = document.getElementById("print-queue-status");
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("is-error", isError);
}

async function loadPrintQueue() {
    try {
        const response = await apiFetch(ORDERS_API_URL);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!document.querySelector(".print-queue-list")) return;
        printQueueOrders = Array.isArray(data) ? data : [];
        renderPrintQueue();
    } catch (erro) {
        console.error("Erro ao carregar a ordem de impressão:", erro);
        document.querySelectorAll(".print-queue-list").forEach((list) => {
            list.removeAttribute("aria-busy");
            list.innerHTML = "";
        });
        printQueueStatus("Não foi possível carregar os pedidos. Atualize a página para tentar de novo.", true);
    }
}

function printQueueOf(status) {
    return printQueueOrders
        .filter((order) => order.status === status && !order.is_delivered)
        .sort((a, b) => a.position - b.position || a.id - b.id);
}

function printQueueCard(order, index, status, total) {
    const deadline = parseDeadline(order.deadline);
    const overdue = isOverdue(order);
    const label = formatOrderNumber(order.number);
    const items = orderItemsOf(order);
    const pieces = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
    const waiting = status === "aguardando";

    return `
        <li class="print-queue-card${index === 0 && waiting ? " is-next" : ""}" data-id="${order.id}">
            <span class="print-queue-position" aria-hidden="true">${waiting ? index + 1 : `<i data-lucide="printer"></i>`}</span>
            <div class="print-queue-body">
                <div class="print-queue-title">
                    <span class="order-number">${label}</span>
                    ${waiting && index === 0 ? `<span class="print-queue-badge">Próximo</span>` : ""}
                    <h3>${escapeHtml(order.customer)}</h3>
                </div>
                <ul class="print-queue-items">
                    ${items.map((item) => `<li><strong>${Number(item.quantity)}×</strong> ${escapeHtml(item.name)}</li>`).join("")}
                </ul>
                ${order.notes ? `<p class="order-notes">${escapeHtml(order.notes)}</p>` : ""}
                ${waiting && printQueueAiReasons.has(String(order.id)) ? `<p class="print-queue-reason"><i data-lucide="sparkles" aria-hidden="true"></i><span><strong>IA:</strong> ${escapeHtml(printQueueAiReasons.get(String(order.id)))}</span></p>` : ""}
                <div class="print-queue-meta">
                    <span class="order-deadline${overdue ? " overdue" : ""}">
                        <i data-lucide="${overdue ? "alarm-clock" : "calendar"}"></i>${deadline ? `${overdue ? "Atrasado · " : "Entrega "}${formatDeadline(deadline)}` : "Sem prazo"}
                    </span>
                    <span><i data-lucide="boxes"></i>${pieces} ${pieces === 1 ? "peça" : "peças"}</span>
                </div>
                <div class="print-queue-files" hidden></div>
            </div>
            <div class="print-queue-actions">
                ${waiting ? `
                    <div class="print-queue-move">
                        <button type="button" class="icon-button" data-action="up" ${index === 0 ? "disabled" : ""}
                            aria-label="Subir ${label} na fila" title="Subir na fila"><i data-lucide="arrow-up"></i></button>
                        <button type="button" class="icon-button" data-action="down" ${index === total - 1 ? "disabled" : ""}
                            aria-label="Descer ${label} na fila" title="Descer na fila"><i data-lucide="arrow-down"></i></button>
                    </div>` : ""}
                <button type="button" class="btn-cancel" data-action="files" aria-expanded="false"
                    aria-label="Arquivos STL/3MF de ${label}"><i data-lucide="file-box"></i>Arquivos</button>
                ${waiting
            ? `<button type="button" class="btn-primary" data-action="start"><i data-lucide="play"></i>Começar a imprimir</button>`
            : `<button type="button" class="btn-primary" data-action="finish"><i data-lucide="check"></i>Terminou</button>`}
            </div>
        </li>
    `;
}

function renderPrintQueue() {
    for (const [status, empty] of [
        ["imprimindo", "Nada imprimindo agora. Comece o próximo da fila."],
        ["aguardando", "A fila está vazia. Novos pedidos entram aqui."],
    ]) {
        const list = document.querySelector(`.print-queue-list[data-list="${status}"]`);
        if (!list) return;
        const orders = printQueueOf(status);
        list.removeAttribute("aria-busy");
        document.querySelector(`[data-count="${status}"]`).textContent = orders.length;
        list.innerHTML = orders.length
            ? orders.map((order, index) => printQueueCard(order, index, status, orders.length)).join("")
            : `<li class="print-queue-empty">${empty}</li>`;
    }
    for (const button of document.querySelectorAll(".print-queue-card button")) {
        if (printQueueBusy && button.dataset.action !== "files") button.disabled = true;
    }
    lucide.createIcons();
}

async function saveQueueColumn(status, ids) {
    const response = await apiFetch(`${ORDERS_API_URL}/reordenar`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, ids }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

async function runQueueChange(change, message) {
    printQueueBusy = true;
    renderPrintQueue();
    try {
        await change();
        printQueueStatus(message);
        return true;
    } catch (erro) {
        console.error("Erro na ordem de impressão:", erro);
        printQueueStatus("Não foi possível salvar a mudança. A fila foi recarregada.", true);
        await loadPrintQueue();
        return false;
    } finally {
        printQueueBusy = false;
        renderPrintQueue();
    }
}

// Sobe ou desce um pedido na fila (grava a nova ordem da coluna Aguardando)
function moveInQueue(order, step) {
    const queue = printQueueOf("aguardando");
    const from = queue.indexOf(order);
    const to = from + step;
    if (from < 0 || to < 0 || to >= queue.length) return;
    [queue[from], queue[to]] = [queue[to], queue[from]];
    printQueueAiReasons = new Map(); // a ordem mudou à mão: os motivos da IA não valem mais
    queue.forEach((item, index) => { item.position = index; });
    return runQueueChange(
        () => saveQueueColumn("aguardando", queue.map((item) => Number(item.id))),
        `${formatOrderNumber(order.number)} agora é o ${to + 1}º da fila.`,
    );
}

// Leva o pedido para o fim de outra etapa do quadro
function moveQueueOrder(order, status, message) {
    const destination = printQueueOrders
        .filter((item) => item.status === status && item !== order)
        .sort((a, b) => a.position - b.position);
    order.status = status;
    order.position = destination.length;
    return runQueueChange(
        () => saveQueueColumn(status, [...destination.map((item) => Number(item.id)), Number(order.id)]),
        message,
    );
}

async function handlePrintQueueClick(event) {
    const button = event.target.closest(".print-queue-card button[data-action]");
    if (!button || button.disabled) return;
    const card = button.closest(".print-queue-card");
    const order = printQueueOrders.find((item) => String(item.id) === card.dataset.id);
    if (!order) return;
    const label = formatOrderNumber(order.number);

    switch (button.dataset.action) {
        case "up": return moveInQueue(order, -1);
        case "down": return moveInQueue(order, 1);
        case "files": return togglePrintQueueFiles(card, button, order);
        case "start": {
            const saved = await moveQueueOrder(order, "imprimindo", `${label} começou a imprimir.`);
            if (saved) promptFilamentDeduction(order.id); // pergunta o filamento gasto, como no quadro
            return;
        }
        case "finish":
            return moveQueueOrder(order, "finalizacao", `${label} terminou de imprimir e foi para Finalização.`);
    }
}

// Mostra os arquivos STL/3MF dos produtos do pedido (um pedido aberto por vez)
function togglePrintQueueFiles(card, button, order) {
    const region = card.querySelector(".print-queue-files");
    const opening = region.hidden;
    for (const open of document.querySelectorAll(".print-queue-files:not([hidden])")) {
        open.hidden = true;
        open.replaceChildren();
        open.closest(".print-queue-card").querySelector('[data-action="files"]').setAttribute("aria-expanded", "false");
    }
    if (!opening) return;
    region.hidden = false;
    button.setAttribute("aria-expanded", "true");
    region.innerHTML = `<div id="order-stl-content"></div>`;
    loadOrderStl(order.id, region);
}

// Um único ouvinte para a página (o #content é o mesmo em todas as páginas)
content.addEventListener("click", handlePrintQueueClick);
