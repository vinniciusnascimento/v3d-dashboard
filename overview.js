/* ============================================================
   Visão geral: resumo do financeiro, da produção e dos prazos
   Depende de: pages.js (content, removeClasses, showSkeleton, skeletonLine),
   orders.js (ORDER_STATUSES, parseDeadline, formatOrderNumber) e
   finance.js (formatMoney, animateNumber, localISODate, formatFinanceDate)
   ============================================================ */

const overviewMonthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" });
const overviewShortMonth = new Intl.DateTimeFormat("pt-BR", { month: "short" });
const overviewPercent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

const overviewTodayLabel = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const overviewCompact = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });

function overviewGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return "Bom dia!";
    if (hour < 18) return "Boa tarde!";
    return "Boa noite!";
}

const renderOverviewCount = (element, value) => { element.textContent = Math.round(value); };

function overviewPage() {
    removeClasses();
    const link = document.querySelector(".linkOverview");
    link.classList.add("active");
    link.setAttribute("aria-current", "page");

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const months = getOverviewMonths(today);
    const monthCaption = overviewMonthLabel.format(months.at(-1).date);

    const metrics = [
        ["profit", "Lucro do mês", "wallet", monthCaption, "finance-profit-card"],
        ["income", "Receitas do mês", "trending-up", monthCaption, "finance-income-card"],
        ["open", "Pedidos em aberto", "clipboard-list", "Em todas as etapas ativas", ""],
        ["late", "Pedidos atrasados", "alarm-clock", "Em aberto com prazo vencido", "overview-late-card"],
    ];

    content.innerHTML = `
<div class="overview">
<header class="page-header overview-header">
    <div>
        <span class="overview-greeting">${overviewGreeting()}</span>
        <h1>Visão geral</h1>
        <p>Acompanhe as finanças, a produção e os prazos da V3D.</p>
    </div>
    <span class="overview-today">
        <i data-lucide="calendar-days"></i>
        ${overviewTodayLabel.format(today)}
    </span>
</header>

<!-- Indicadores -->
<section class="stats-grid overview-stats" aria-label="Indicadores">
    ${metrics.map(([id, label, icon, caption, modifier]) => `
    <div class="stat-card ${modifier}" data-metric-card="${id}">
        <div class="stat-info">
            <span>${label}</span>
            <h2 data-metric="${id}">${skeletonLine("skeleton-metric")}</h2>
            <small class="overview-stat-caption" data-caption="${id}">${caption}</small>
        </div>
        <div class="stat-icon"><i data-lucide="${icon}"></i></div>
    </div>`).join("")}
</section>

<div class="overview-charts">
    <!-- Lucro dos últimos meses -->
    <section class="products-section" aria-labelledby="overview-profit-title">
        <div class="section-header">
            <h2 id="overview-profit-title">Evolução do lucro</h2>
            <p>Receitas menos despesas nos últimos seis meses.</p>
        </div>
        <div data-overview="finance" aria-live="polite"></div>
    </section>

    <!-- Produção -->
    <section class="products-section" aria-labelledby="overview-efficiency-title">
        <div class="section-header">
            <h2 id="overview-efficiency-title">Eficiência da produção</h2>
            <p>Proporção de pedidos concluídos entre todos os pedidos cadastrados.</p>
        </div>
        <div data-overview="production" aria-live="polite"></div>
    </section>
</div>

<!-- Prazos -->
<section class="products-section" aria-labelledby="overview-urgent-title">
    <div class="section-header overview-section-header">
        <div>
            <h2 id="overview-urgent-title">Pedidos urgentes</h2>
            <p>Pedidos em aberto com prazo vencido ou até os próximos 7 dias.</p>
        </div>
        <button type="button" class="btn-cancel" data-open-orders>
            <i data-lucide="clipboard-list"></i>
            Ver todos os pedidos
        </button>
    </div>
    <div data-overview="urgent" aria-live="polite"></div>
</section>
</div>`;

    const page = content.querySelector(".overview");
    page.querySelector("[data-open-orders]").addEventListener("click", () => ordersPage());
    page.querySelectorAll("[data-metric]").forEach((metric) => metric.setAttribute("aria-busy", "true"));
    showSkeleton(page.querySelector('[data-overview="finance"]'), overviewChartSkeleton());
    showSkeleton(page.querySelector('[data-overview="production"]'), overviewProductionSkeleton());
    showSkeleton(page.querySelector('[data-overview="urgent"]'), financeTableSkeleton(3));
    lucide.createIcons();

    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const query = new URLSearchParams({ from: months[0].key + "-01", to: localISODate(lastDay) });
    loadOverviewSection(page, ["finance"], ["profit", "income"], `${FINANCE_API_URL}?${query}`,
        "Não foi possível carregar o financeiro.",
        ({ entries }) => renderOverviewFinance(page, months, entries || []));
    loadOverviewSection(page, ["production", "urgent"], ["open", "late"], ORDERS_API_URL,
        "Não foi possível carregar os pedidos.",
        (orders) => renderOverviewOrders(page, orders, today));
}

/* ---------- Carregamento ---------- */

async function loadOverviewSection(page, regionNames, metricNames, url, errorMessage, render) {
    const regions = regionNames.map((name) => page.querySelector(`[data-overview="${name}"]`));
    const metrics = metricNames.map((name) => page.querySelector(`[data-metric="${name}"]`));
    try {
        const response = await apiFetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const data = await response.json();
        if (page.isConnected) render(data);
    } catch (error) {
        console.error(errorMessage, error);
        if (page.isConnected) {
            regions.forEach((region) => {
                region.innerHTML = `<p class="products-empty" role="alert">${errorMessage}</p>`;
            });
            metrics.forEach((metric) => { metric.textContent = "—"; });
        }
    } finally {
        if (page.isConnected) {
            regions.concat(metrics).forEach((element) => element.removeAttribute("aria-busy"));
        }
    }
}

function overviewChartSkeleton() {
    return `<div class="overview-columns" aria-hidden="true">${[45, 70, 35, 85, 55, 65].map((height) => `
        <div class="overview-col">
            <span class="overview-col-value">${skeletonLine()}</span>
            <span class="overview-col-plot"><span class="overview-col-bar skeleton" style="bottom: 0; height: ${height}%"></span></span>
            <span class="overview-col-month">${skeletonLine()}</span>
        </div>`).join("")}</div>`;
}

function overviewProductionSkeleton() {
    return `<div class="overview-production" aria-hidden="true">
        <div class="overview-completion"><span class="overview-ring skeleton"></span></div>
        <div class="overview-stages">${Array.from({ length: 4 }, () => skeletonLine()).join("")}</div>
    </div>`;
}

/* ---------- Financeiro ---------- */

function getOverviewMonths(today) {
    return Array.from({ length: 6 }, (_, index) => {
        const date = new Date(today.getFullYear(), today.getMonth() - 5 + index, 1);
        return { date, key: localISODate(date).slice(0, 7), income: 0, expense: 0 };
    });
}

function renderOverviewFinance(page, months, entries) {
    const byMonth = new Map(months.map((month) => [month.key, month]));
    for (const entry of entries) {
        const month = byMonth.get(entry.entry_date.slice(0, 7));
        if (!month) continue;
        const cents = Math.round(Number(entry.amount) * 100);
        if (entry.type === "receita") month.income += cents;
        if (entry.type === "despesa") month.expense += cents;
    }

    const profits = months.map(({ income, expense }) => (income - expense) / 100);
    const current = months.at(-1);
    const previous = months.at(-2);
    const currentProfit = profits.at(-1);
    animateNumber(page.querySelector('[data-metric="profit"]'), currentProfit);
    animateNumber(page.querySelector('[data-metric="income"]'), current.income / 100);
    page.querySelector('[data-metric-card="profit"]').classList.toggle("is-negative", currentProfit < 0);

    const previousName = overviewShortMonth.format(previous.date).replace(".", "");
    renderOverviewTrend(page, "profit", currentProfit - profits.at(-2), previousName);
    renderOverviewTrend(page, "income", (current.income - previous.income) / 100, previousName);

    const chart = page.querySelector('[data-overview="finance"]');
    chart.removeAttribute("aria-busy");
    if (!entries.length) {
        chart.innerHTML = '<p class="products-empty">Nenhum lançamento nos últimos seis meses.</p>';
        return;
    }

    // Escala única, com o zero no lugar certo quando há prejuízo
    const top = Math.max(0, ...profits);
    const bottom = Math.min(0, ...profits);
    const range = top - bottom || 1;
    const zero = -bottom / range * 100;
    const formatMonth = (date) => overviewShortMonth.format(date).replace(".", "");

    chart.innerHTML = `
        <div class="overview-columns${bottom < 0 ? " has-loss" : ""}" style="--zero: ${zero}%" role="list" aria-label="Lucro por mês">
            ${months.map(({ date, key, income, expense }, index) => {
                const profit = profits[index];
                const size = Math.abs(profit) / range * 100;
                const position = profit < 0 ? zero - size : zero;
                const isCurrent = index === months.length - 1;
                return `<div class="overview-col${isCurrent ? " is-current" : ""}" role="listitem" tabindex="0" style="--i: ${index}"
                        aria-label="${overviewMonthLabel.format(date)}: lucro ${formatMoney(profit)}, receitas ${formatMoney(income / 100)}, despesas ${formatMoney(expense / 100)}">
                    <span class="overview-col-value${profit < 0 ? " is-loss" : ""}" data-profit="${profit}" aria-hidden="true">${formatOverviewCompact(0)}</span>
                    <span class="overview-col-plot" aria-hidden="true">
                        <span class="overview-col-bar${profit < 0 ? " is-loss" : ""}" style="bottom: ${position}%; height: ${size}%"></span>
                    </span>
                    <time class="overview-col-month" datetime="${key}" aria-hidden="true">${formatMonth(date)}</time>
                    <span class="overview-tooltip" aria-hidden="true">
                        <strong>${overviewMonthLabel.format(date)}</strong>
                        <span>Receitas <b>${formatMoney(income / 100)}</b></span>
                        <span>Despesas <b>${formatMoney(expense / 100)}</b></span>
                        <span class="overview-tooltip-total">Lucro <b>${formatMoney(profit)}</b></span>
                    </span>
                </div>`;
            }).join("")}
        </div>`;

    chart.querySelectorAll("[data-profit]").forEach((value) => animateNumber(value, Number(value.dataset.profit),
        (element, amount) => { element.textContent = formatOverviewCompact(amount); }));
}

// Valores curtos em cima das colunas ("R$ 1,2 mil"); o valor completo fica no detalhe
function formatOverviewCompact(value) {
    return Math.abs(value) < 1000 ? formatMoney(Math.round(value)).replace(/,00$/, "") : overviewCompact.format(value);
}

// "+R$ 120,00 vs. out", embaixo do card
function renderOverviewTrend(page, name, difference, previousName) {
    const caption = page.querySelector(`[data-caption="${name}"]`);
    const cents = Math.round(difference * 100);
    const state = cents > 0 ? "up" : cents < 0 ? "down" : "flat";
    const icon = { up: "trending-up", down: "trending-down", flat: "minus" }[state];
    const text = state === "flat"
        ? `Igual a ${previousName}`
        : `${state === "up" ? "+" : "−"}${formatMoney(Math.abs(cents) / 100)} vs. ${previousName}`;

    caption.innerHTML = `<span class="overview-trend" data-trend="${state}"><i data-lucide="${icon}"></i>${text}</span>`;
    lucide.createIcons();
}

/* ---------- Pedidos ---------- */

function getOverviewOrderSummary(orders, today) {
    const stages = ORDER_STATUSES.map((status) => ({ ...status, count: 0 }));
    const byStatus = new Map(stages.map((stage) => [stage.value, stage]));
    const limit = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
    const urgent = [];
    let late = 0;

    for (const order of orders) {
        const stage = byStatus.get(order.status);
        if (stage) stage.count++;
        if (order.status === "concluido") continue;

        const deadline = parseDeadline(order.deadline);
        if (!deadline || deadline > limit) continue;
        if (deadline < today) late++;
        urgent.push({ order, deadline, stage: stage?.label || "Etapa não informada" });
    }

    urgent.sort((a, b) => a.deadline - b.deadline || a.order.number - b.order.number);
    const completed = byStatus.get("concluido").count;
    return { stages, urgent, late, open: orders.length - completed, completed };
}

function overviewDueLabel(deadline, today) {
    const days = Math.round((deadline - today) / 86400000);
    if (days < 0) return { label: days === -1 ? "Atrasado 1 dia" : `Atrasado ${-days} dias`, state: "late" };
    if (days === 0) return { label: "Vence hoje", state: "today" };
    return { label: days === 1 ? "Vence amanhã" : `Em ${days} dias`, state: "soon" };
}

function renderOverviewOrders(page, orders, today) {
    const { stages, urgent, late, open, completed } = getOverviewOrderSummary(orders, today);
    animateNumber(page.querySelector('[data-metric="open"]'), open, renderOverviewCount);
    animateNumber(page.querySelector('[data-metric="late"]'), late, renderOverviewCount);
    page.querySelector('[data-metric-card="late"]').classList.toggle("is-negative", late > 0);

    const production = page.querySelector('[data-overview="production"]');
    production.removeAttribute("aria-busy");
    const completion = orders.length ? completed / orders.length : 0;
    production.innerHTML = orders.length ? `
        <div class="overview-production">
            <div class="overview-completion">
                <div class="overview-ring" style="--completion: 0%">
                    <strong>${overviewPercent.format(0)}</strong>
                </div>
                <span>${completed} de ${orders.length} ${orders.length === 1 ? "concluído" : "concluídos"}</span>
            </div>
            <ul class="overview-stages" aria-label="Pedidos por etapa">
                ${stages.map(({ value, label, count }, index) => `
                    <li style="--i: ${index}">
                        <span class="overview-stage-dot" data-stage="${value}" aria-hidden="true"></span>
                        <span>${label}</span>
                        <strong data-stage-count="${count}">0</strong>
                        <span class="overview-stage-track" aria-hidden="true">
                            <span class="overview-stage-bar" data-stage="${value}" style="width: ${count / orders.length * 100}%"></span>
                        </span>
                    </li>`).join("")}
            </ul>
        </div>` : '<p class="products-empty">Nenhum pedido cadastrado.</p>';

    const ring = production.querySelector(".overview-ring");
    if (ring) {
        const label = ring.querySelector("strong");
        animateNumber(ring, completion, (element, value) => {
            element.style.setProperty("--completion", `${value * 100}%`);
            label.textContent = overviewPercent.format(value);
        });
    }
    production.querySelectorAll("[data-stage-count]").forEach((count) =>
        animateNumber(count, Number(count.dataset.stageCount), renderOverviewCount));

    const urgentRegion = page.querySelector('[data-overview="urgent"]');
    urgentRegion.removeAttribute("aria-busy");
    if (!urgent.length) {
        urgentRegion.innerHTML = '<p class="products-empty">Nenhum pedido urgente no momento.</p>';
        return;
    }

    const visibleOrders = urgent.slice(0, 5);
    urgentRegion.innerHTML = `
        <div class="table-wrapper">
            <table class="products-table table-cards overview-urgent-table">
                <thead>
                    <tr>
                        <th>Pedido</th>
                        <th>Cliente</th>
                        <th>Etapa</th>
                        <th>Prazo</th>
                        <th>Situação</th>
                    </tr>
                </thead>
                <tbody>
                    ${visibleOrders.map(({ order, deadline, stage }, index) => {
                        const due = overviewDueLabel(deadline, today);
                        return `<tr style="--i: ${index}">
                            <td data-label="Pedido">${escapeHtml(formatOrderNumber(order.number))}</td>
                            <td class="cell-title">${escapeHtml(order.customer)}</td>
                            <td data-label="Etapa">${escapeHtml(stage)}</td>
                            <td data-label="Prazo"><time datetime="${localISODate(deadline)}">${formatFinanceDate(localISODate(deadline))}</time></td>
                            <td data-label="Situação"><span class="overview-due" data-state="${due.state}">${due.label}</span></td>
                        </tr>`;
                    }).join("")}
                </tbody>
            </table>
        </div>
        ${urgent.length > visibleOrders.length ? `<p class="receivables-count">Mostrando ${visibleOrders.length} de ${urgent.length} pedidos urgentes.</p>` : ""}`;
}
