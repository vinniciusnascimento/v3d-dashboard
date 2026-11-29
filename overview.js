const overviewMonthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" });
const overviewShortMonth = new Intl.DateTimeFormat("pt-BR", { month: "short" });
const overviewPercent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

function overviewPage() {
    removeClasses();
    const link = document.querySelector(".linkOverview");
    link.classList.add("active");
    link.setAttribute("aria-current", "page");

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const months = getOverviewMonths(today);
    const currentMonth = months.at(-1);

    content.innerHTML = `
        <div class="overview">
            <header class="page-header">
                <div>
                    <h1>Visão geral</h1>
                    <p>Acompanhe as finanças, a produção e os prazos da V3D.</p>
                </div>
            </header>

            <section class="overview-metrics" aria-label="Indicadores">
                ${[
                    ["profit", "Lucro do mês", "wallet", overviewMonthLabel.format(currentMonth.date)],
                    ["income", "Receitas do mês", "trending-up", overviewMonthLabel.format(currentMonth.date)],
                    ["open", "Pedidos em aberto", "clipboard-list", "Em todas as etapas ativas"],
                    ["late", "Pedidos atrasados", "alarm-clock", "Em aberto com prazo vencido"],
                ].map(([id, label, icon, caption]) => `
                    <article class="overview-panel overview-metric">
                        <i data-lucide="${icon}" aria-hidden="true"></i>
                        <div>
                            <h2>${label}</h2>
                            <p class="overview-value" data-metric="${id}">—</p>
                            <p class="overview-caption">${caption}</p>
                        </div>
                    </article>`).join("")}
            </section>

            <div class="overview-charts">
                <section class="overview-panel" aria-labelledby="overview-profit-title">
                    <h2 id="overview-profit-title">Evolução do lucro</h2>
                    <p class="overview-caption">Receitas menos despesas nos últimos seis meses.</p>
                    <div class="overview-data" data-overview="finance" aria-live="polite" aria-busy="true">
                        <p class="overview-message">Carregando financeiro…</p>
                    </div>
                </section>
                <section class="overview-panel" aria-labelledby="overview-efficiency-title">
                    <h2 id="overview-efficiency-title">Eficiência da produção</h2>
                    <p class="overview-caption">Proporção de pedidos concluídos entre todos os pedidos cadastrados.</p>
                    <div class="overview-data" data-overview="production" aria-live="polite" aria-busy="true">
                        <p class="overview-message">Carregando produção…</p>
                    </div>
                </section>
            </div>

            <section class="overview-panel" aria-labelledby="overview-urgent-title">
                <div class="overview-panel-header">
                    <div>
                        <h2 id="overview-urgent-title">Pedidos urgentes</h2>
                        <p class="overview-caption">Pedidos em aberto com prazo vencido ou até os próximos 7 dias.</p>
                    </div>
                    <button type="button" class="overview-link" data-open-orders>Ver todos os pedidos</button>
                </div>
                <div class="overview-data" data-overview="urgent" aria-live="polite" aria-busy="true">
                    <p class="overview-message">Carregando prazos…</p>
                </div>
            </section>
        </div>`;

    const page = content.querySelector(".overview");
    page.querySelector("[data-open-orders]").addEventListener("click", ordersPage);
    lucide.createIcons();

    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const query = new URLSearchParams({ from: months[0].key + "-01", to: localISODate(lastDay) });
    loadOverviewSection(page, ["finance"], `${FINANCE_API_URL}?${query}`, "Não foi possível carregar o financeiro.",
        ({ entries }) => renderOverviewFinance(page, months, entries));
    loadOverviewSection(page, ["production", "urgent"], ORDERS_API_URL, "Não foi possível carregar os pedidos.",
        (orders) => renderOverviewOrders(page, orders, today));
}

async function loadOverviewSection(page, names, url, errorMessage, render) {
    const regions = names.map((name) => page.querySelector(`[data-overview="${name}"]`));
    try {
        const response = await apiFetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const data = await response.json();
        if (page.isConnected) render(data);
    } catch (error) {
        console.error(errorMessage, error);
        if (page.isConnected) {
            regions.forEach((region) => {
                region.innerHTML = `<p class="overview-message" role="alert">${errorMessage}</p>`;
            });
        }
    } finally {
        if (page.isConnected) regions.forEach((region) => region.removeAttribute("aria-busy"));
    }
}

function getOverviewMonths(today) {
    return Array.from({ length: 6 }, (_, index) => {
        const date = new Date(today.getFullYear(), today.getMonth() - 5 + index, 1);
        return { date, key: localISODate(date).slice(0, 7), income: 0, expense: 0 };
    });
}

function setOverviewMetric(page, name, value, warning = false) {
    const metric = page.querySelector(`[data-metric="${name}"]`);
    metric.textContent = value;
    metric.classList.toggle("overview-warning", warning);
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
    const max = Math.max(...profits.map(Math.abs), 1);
    const currentProfit = profits.at(-1);
    setOverviewMetric(page, "profit", formatMoney(currentProfit), currentProfit < 0);
    setOverviewMetric(page, "income", formatMoney(months.at(-1).income / 100));

    const chart = page.querySelector('[data-overview="finance"]');
    if (!entries.length) {
        chart.innerHTML = '<p class="overview-message">Nenhum lançamento no período.</p>';
        return;
    }

    const hasLoss = profits.some((profit) => profit < 0);
    const formatMonth = (date) => overviewShortMonth.format(date).replace(".", "");
    chart.innerHTML = `
        <ul class="overview-profit-chart${hasLoss ? " has-loss" : ""}" aria-label="Lucro por mês">
            ${months.map(({ date }, index) => {
                const profit = profits[index];
                return `<li class="overview-profit-row">
                    <time datetime="${months[index].key}" aria-label="${overviewMonthLabel.format(date)}">${formatMonth(date)}</time>
                    <span class="overview-profit-track" aria-hidden="true">
                        <span class="overview-profit-bar${profit < 0 ? " is-loss" : ""}" style="--bar-size: ${Math.abs(profit) / max * 100}%"></span>
                    </span>
                    <strong${profit < 0 ? ' class="overview-warning"' : ""}>${formatMoney(profit)}</strong>
                </li>`;
            }).join("")}
        </ul>`;
}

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

function renderOverviewOrders(page, orders, today) {
    const { stages, urgent, late, open, completed } = getOverviewOrderSummary(orders, today);
    setOverviewMetric(page, "open", open);
    setOverviewMetric(page, "late", late, late > 0);

    const production = page.querySelector('[data-overview="production"]');
    const completion = orders.length ? completed / orders.length : 0;
    production.innerHTML = orders.length ? `
        <div class="overview-production">
            <div class="overview-completion">
                <div class="overview-ring" style="--completion: ${completion * 100}%">
                    <strong>${overviewPercent.format(completion)}</strong>
                </div>
                <span>${completed} de ${orders.length} concluídos</span>
            </div>
            <ul class="overview-stages" aria-label="Pedidos por etapa">
                ${stages.map(({ value, label, count }) => `
                    <li>
                        <span class="overview-stage-dot" data-stage="${value}" aria-hidden="true"></span>
                        <span>${label}</span>
                        <strong>${count}</strong>
                    </li>`).join("")}
            </ul>
        </div>` : '<p class="overview-message">Nenhum pedido cadastrado.</p>';

    const urgentRegion = page.querySelector('[data-overview="urgent"]');
    const visibleOrders = urgent.slice(0, 5);
    urgentRegion.innerHTML = urgent.length ? `
        <ul class="overview-urgent-list">
            ${visibleOrders.map(({ order, deadline, stage }) => {
                const overdue = deadline < today;
                const dueLabel = overdue ? "Atrasado" : deadline.getTime() === today.getTime() ? "Vence hoje" : "Prazo próximo";
                return `<li class="overview-urgent-row">
                    <div class="overview-order">
                        <span class="overview-caption">${escapeHtml(formatOrderNumber(order.number))}</span>
                        <strong>${escapeHtml(order.customer)}</strong>
                    </div>
                    <span class="overview-order-stage">${stage}</span>
                    <time datetime="${localISODate(deadline)}">${formatFinanceDate(localISODate(deadline))}</time>
                    <span class="overview-deadline${overdue ? " is-overdue" : ""}">${dueLabel}</span>
                </li>`;
            }).join("")}
        </ul>
        ${urgent.length > visibleOrders.length ? `<p class="overview-caption overview-urgent-count">Mostrando ${visibleOrders.length} de ${urgent.length} pedidos urgentes.</p>` : ""}
    ` : '<p class="overview-message">Nenhum pedido urgente no momento.</p>';
}
