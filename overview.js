/* ============================================================
   Visão geral: um resumo simples do mês, dos pedidos e do lucro.
   Pensada para leitura fácil: poucos blocos, letras grandes e
   frases curtas, com o que precisa de atenção logo no começo.
   Depende de: pages.js (content, removeClasses, showSkeleton, skeletonLine),
   orders.js (ORDER_STATUSES, parseDeadline, formatOrderNumber, productImageSrc) e
   finance.js (formatMoney, animateNumber, localISODate, formatFinanceDate)
   ============================================================ */

const overviewMonthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" });
const overviewMonthName = new Intl.DateTimeFormat("pt-BR", { month: "long" });
const overviewShortMonth = new Intl.DateTimeFormat("pt-BR", { month: "short" });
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
    setCurrentRoute("visao-geral");
    const link = document.querySelector(".linkOverview");
    link.classList.add("active");
    link.setAttribute("aria-current", "page");

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const months = getOverviewMonths(today);
    const monthName = overviewMonthName.format(today);

    const metrics = [
        ["profit", `Lucro de ${monthName}`, "wallet", "Vendas do mês menos as despesas"],
        ["open", "Pedidos em andamento", "clipboard-list", "Ainda não concluídos"],
        ["late", "Pedidos atrasados", "alarm-clock", "Com o prazo já vencido"],
    ];

    content.innerHTML = `
<div class="overview">
<header class="page-header overview-header">
    <div>
        <h1>${overviewGreeting()}</h1>
        <p class="overview-today">Hoje é ${overviewTodayLabel.format(today)}.</p>
    </div>
    <button type="button" class="finance-eye-btn" id="finance-toggle-values" aria-pressed="false"
        aria-label="Mostrar valores" title="Mostrar valores">
        <i data-lucide="eye"></i>
    </button>
</header>

<!-- Números principais -->
<section class="stats-grid overview-stats" aria-label="Resumo">
    ${metrics.map(([id, label, icon, caption]) => `
    <div class="stat-card overview-stat" data-metric-card="${id}">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="${icon}"></i></span>
            <span class="overview-stat-label">${label}</span>
        </div>
        <strong class="overview-stat-value${id === "profit" ? " finance-money" : ""}" data-metric="${id}">${skeletonLine("skeleton-metric")}</strong>
        <small class="overview-stat-caption" data-caption="${id}">${caption}</small>
    </div>`).join("")}
</section>

<!-- O que precisa de atenção -->
<section class="products-section overview-section" aria-labelledby="overview-urgent-title">
    <div class="overview-section-header">
        <div>
            <h2 id="overview-urgent-title">Precisam de atenção</h2>
            <p>Pedidos atrasados ou que vencem nos próximos 7 dias.</p>
        </div>
        <button type="button" class="btn-cancel overview-button" data-open-orders>
            Ver todos os pedidos
            <i data-lucide="arrow-right"></i>
        </button>
    </div>
    <div data-overview="urgent" aria-live="polite"></div>
</section>

<!-- Mais vendidos do mês -->
<section class="products-section overview-section" aria-labelledby="overview-best-title">
    <div class="overview-section-header">
        <div>
            <h2 id="overview-best-title">Mais vendidos do mês</h2>
            <p>Peças dos pedidos com pagamento recebido.</p>
        </div>
        <div class="overview-month-nav" role="group" aria-label="Mês dos mais vendidos">
            <button type="button" class="btn-cancel" data-best-step="-1" aria-label="Mês anterior"><i data-lucide="chevron-left"></i></button>
            <strong data-best-month aria-live="polite"></strong>
            <button type="button" class="btn-cancel" data-best-step="1" aria-label="Próximo mês"><i data-lucide="chevron-right"></i></button>
        </div>
    </div>
    <div data-overview="best" aria-live="polite"></div>
</section>

<!-- Lucro dos últimos meses -->
<section class="products-section overview-section" aria-labelledby="overview-profit-title">
    <div class="overview-section-header">
        <div>
            <h2 id="overview-profit-title">Lucro dos últimos 6 meses</h2>
            <p>Lucro das vendas do mês menos as despesas.</p>
        </div>
    </div>
    <div data-overview="finance" aria-live="polite"></div>
</section>
</div>`;

    const page = content.querySelector(".overview");
    initFinanceVisibilityToggle(); // finance.js: o lucro começa escondido
    page.querySelector("[data-open-orders]").addEventListener("click", () => ordersPage());
    page.querySelectorAll("[data-metric]").forEach((metric) => metric.setAttribute("aria-busy", "true"));
    showSkeleton(page.querySelector('[data-overview="finance"]'), overviewChartSkeleton());
    showSkeleton(page.querySelector('[data-overview="urgent"]'), overviewListSkeleton());
    lucide.createIcons();

    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const query = new URLSearchParams({ from: months[0].key + "-01", to: localISODate(lastDay) });
    loadOverviewSection(page, ["finance"], ["profit"], `${FINANCE_API_URL}?${query}`,
        "Não foi possível carregar o financeiro.",
        ({ entries }) => renderOverviewFinance(page, months, entries || []));
    loadOverviewSection(page, ["urgent"], ["open", "late"], ORDERS_API_URL,
        "Não foi possível carregar os pedidos.",
        (orders) => renderOverviewOrders(page, orders, today));
    initOverviewBestSellers(page, today);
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
                region.innerHTML = `<p class="products-empty overview-empty" role="alert">${errorMessage}</p>`;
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

function overviewListSkeleton() {
    return `<ul class="overview-list" aria-hidden="true">${Array.from({ length: 3 }, () => `
        <li class="overview-item">
            <div class="overview-item-info">${skeletonLine("skeleton-medium")}${skeletonLine("skeleton-short")}</div>
        </li>`).join("")}</ul>`;
}

/* ---------- Financeiro ---------- */

function getOverviewMonths(today) {
    return Array.from({ length: 6 }, (_, index) => {
        const date = new Date(today.getFullYear(), today.getMonth() - 5 + index, 1);
        return { date, key: localISODate(date).slice(0, 7), income: 0, profit: 0 };
    });
}

function renderOverviewFinance(page, months, entries) {
    const byMonth = new Map(months.map((month) => [month.key, month]));
    for (const entry of entries) {
        const month = byMonth.get(entry.entry_date.slice(0, 7));
        if (!month) continue;
        if (entry.type === "despesa") {
            // Despesas descontam do lucro do mês
            month.profit -= Math.round(Number(entry.amount) * 100);
            continue;
        }
        // Lucro salvo da venda; lançamentos antigos ou avulsos contam pelo valor inteiro
        month.income += Math.round(Number(entry.amount) * 100);
        month.profit += Math.round(Number(entry.profit ?? entry.amount) * 100);
    }

    const profits = months.map(({ profit }) => profit / 100);
    const currentProfit = profits.at(-1);
    animateNumber(page.querySelector('[data-metric="profit"]'), currentProfit);
    page.querySelector('[data-metric-card="profit"]').classList.toggle("is-negative", currentProfit < 0);
    renderOverviewTrend(page, currentProfit - profits.at(-2), overviewMonthName.format(months.at(-2).date));

    const chart = page.querySelector('[data-overview="finance"]');
    chart.removeAttribute("aria-busy");
    if (!entries.length) {
        chart.innerHTML = '<p class="products-empty overview-empty">Nenhuma venda ou despesa nos últimos seis meses.</p>';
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
            ${months.map(({ date, key, income }, index) => {
                const profit = profits[index];
                const size = Math.abs(profit) / range * 100;
                const position = profit < 0 ? zero - size : zero;
                const isCurrent = index === months.length - 1;
                return `<div class="overview-col${isCurrent ? " is-current" : ""}" role="listitem" style="--i: ${index}"
                        aria-label="${overviewMonthLabel.format(date)}: lucro ${formatMoney(profit)}, vendas ${formatMoney(income / 100)}">
                    <span class="overview-col-value${profit < 0 ? " is-loss" : ""}" aria-hidden="true">${financeMaskHtml(formatOverviewCompact(profit))}</span>
                    <span class="overview-col-plot" aria-hidden="true">
                        <span class="overview-col-bar${profit < 0 ? " is-loss" : ""}" style="bottom: ${position}%; height: ${size}%"></span>
                    </span>
                    <time class="overview-col-month" datetime="${key}" aria-hidden="true">${isCurrent ? "Este mês" : formatMonth(date)}</time>
                </div>`;
            }).join("")}
        </div>`;
}

// Valores curtos em cima das colunas ("R$ 1,2 mil"). Espaços comuns no lugar
// dos inquebráveis do Intl, para o texto poder quebrar linha no celular.
function formatOverviewCompact(value) {
    const text = Math.abs(value) < 1000 ? formatMoney(Math.round(value)).replace(/,00$/, "") : overviewCompact.format(value);
    return text.replace(/ /g, " ");
}

// "R$ 120,00 a mais que em outubro", embaixo do lucro
function renderOverviewTrend(page, difference, previousName) {
    const caption = page.querySelector('[data-caption="profit"]');
    const cents = Math.round(difference * 100);
    const state = cents > 0 ? "up" : cents < 0 ? "down" : "flat";
    caption.dataset.trend = state;
    // A frase inteira fica escondida: "a menos/a mais" já entrega se o lucro caiu.
    caption.innerHTML = financeMaskHtml(state === "flat"
        ? `O mesmo que em ${previousName}`
        : `${formatMoney(Math.abs(cents) / 100)} a ${state === "up" ? "mais" : "menos"} que em ${previousName}`);
}

/* ---------- Mais vendidos do mês ---------- */

function initOverviewBestSellers(page, today) {
    const region = page.querySelector('[data-overview="best"]');
    const next = page.querySelector('[data-best-step="1"]');
    let month = new Date(today.getFullYear(), today.getMonth(), 1);

    const load = () => {
        const shown = month;
        page.querySelector("[data-best-month]").textContent = overviewMonthLabel.format(shown);
        next.disabled = shown.getFullYear() === today.getFullYear() && shown.getMonth() === today.getMonth();
        showSkeleton(region, overviewListSkeleton());
        fetchBestSellers(localISODate(shown).slice(0, 7))
            .then((items) => renderBestSellers(items, overviewMonthLabel.format(shown)), (error) => {
                console.error("Erro ao carregar os mais vendidos:", error);
                return '<p class="products-empty overview-empty" role="alert">Não foi possível carregar os mais vendidos.</p>';
            })
            .then((markup) => {
                // Se o mês mudou enquanto carregava, esta resposta não vale mais
                if (!page.isConnected || shown !== month) return;
                region.innerHTML = markup;
                region.removeAttribute("aria-busy");
                lucide.createIcons();
            });
    };

    page.querySelectorAll("[data-best-step]").forEach((button) => button.addEventListener("click", () => {
        month = new Date(month.getFullYear(), month.getMonth() + Number(button.dataset.bestStep), 1);
        load();
    }));
    load();
}

async function fetchBestSellers(month) {
    const response = await apiFetch(`/api/mais-vendidos?month=${month}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).items;
}

function renderBestSellers(items, monthLabel) {
    if (!items.length) return `<p class="products-empty overview-empty">Nenhum item vendido em ${monthLabel}.</p>`;

    const visible = items.slice(0, 5);
    const hidden = items.length - visible.length;
    return `
        <ol class="overview-list">
            ${visible.map((item, index) => {
                const src = productImageSrc(item);
                return `<li class="overview-item overview-best-item" style="--i: ${index}">
                    <span class="overview-best-position" aria-hidden="true">${index + 1}º</span>
                    <span class="overview-best-image">${src
                        ? `<img src="${escapeHtml(src).replace(/"/g, "&quot;")}" alt="" loading="lazy">`
                        : '<i data-lucide="package"></i>'}</span>
                    <div class="overview-item-info">
                        <strong>${escapeHtml(item.name)}</strong>
                        <span>${formatMoney(item.total)} em vendas</span>
                    </div>
                    <span class="overview-due">${item.quantity} ${item.quantity === 1 ? "peça" : "peças"}</span>
                </li>`;
            }).join("")}
        </ol>
        ${hidden > 0 ? `<p class="overview-more">E mais ${hidden} ${hidden === 1 ? "item vendido" : "itens vendidos"} no mês.</p>` : ""}`;
}

/* ---------- Pedidos ---------- */

function getOverviewOrderSummary(orders, today) {
    const stageLabels = new Map(ORDER_STATUSES.map((status) => [status.value, status.label]));
    const limit = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
    const urgent = [];
    let late = 0;
    let open = 0;

    for (const order of orders) {
        if (order.is_delivered) continue; // entregue: só falta receber
        open++;

        const deadline = parseDeadline(order.deadline);
        if (!deadline || deadline > limit) continue;
        if (deadline < today) late++;
        urgent.push({ order, deadline, stage: stageLabels.get(order.status) || "Etapa não informada" });
    }

    urgent.sort((a, b) => a.deadline - b.deadline || a.order.number - b.order.number);
    return { urgent, late, open };
}

function overviewDueLabel(deadline, today) {
    const days = Math.round((deadline - today) / 86400000);
    if (days < 0) return { label: days === -1 ? "Atrasado 1 dia" : `Atrasado ${-days} dias`, state: "late" };
    if (days === 0) return { label: "Vence hoje", state: "today" };
    if (days <= 2) return { label: days === 1 ? "Vence amanhã" : "Vence em 2 dias", state: "today" };
    return { label: `Vence em ${days} dias`, state: "soon" };
}

function renderOverviewOrders(page, orders, today) {
    const { urgent, late, open } = getOverviewOrderSummary(orders, today);
    animateNumber(page.querySelector('[data-metric="open"]'), open, renderOverviewCount);
    animateNumber(page.querySelector('[data-metric="late"]'), late, renderOverviewCount);
    page.querySelector('[data-metric-card="late"]').classList.toggle("is-negative", late > 0);
    page.querySelector('[data-caption="late"]').textContent = late > 0 ? "Com o prazo já vencido" : "Tudo dentro do prazo";

    const urgentRegion = page.querySelector('[data-overview="urgent"]');
    urgentRegion.removeAttribute("aria-busy");
    if (!urgent.length) {
        urgentRegion.innerHTML = `
            <p class="overview-all-good">
                <i data-lucide="circle-check"></i>
                Tudo em dia! Nenhum pedido atrasado ou vencendo esta semana.
            </p>`;
        lucide.createIcons();
        return;
    }

    const visibleOrders = urgent.slice(0, 5);
    const hidden = urgent.length - visibleOrders.length;
    urgentRegion.innerHTML = `
        <ul class="overview-list">
            ${visibleOrders.map(({ order, deadline, stage }, index) => {
                const due = overviewDueLabel(deadline, today);
                return `<li class="overview-item" style="--i: ${index}">
                    <div class="overview-item-info">
                        <strong>${escapeHtml(order.customer)}</strong>
                        <span>Pedido ${escapeHtml(formatOrderNumber(order.number))} · ${escapeHtml(stage)} · prazo
                            <time datetime="${localISODate(deadline)}">${formatFinanceDate(localISODate(deadline))}</time></span>
                    </div>
                    <span class="overview-due" data-state="${due.state}">${due.label}</span>
                </li>`;
            }).join("")}
        </ul>
        ${hidden > 0 ? `<p class="overview-more">E mais ${hidden} ${hidden === 1 ? "pedido" : "pedidos"} em “Ver todos os pedidos”.</p>` : ""}`;
}
