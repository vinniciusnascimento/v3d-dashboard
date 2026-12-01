/* ============================================================
   Calculadora de preços (antes em calculadora-precos-v3d.vercel.app)
   Mesma fórmula da calculadora original:
     custo = filamento + horas de impressão + adicionais
     preço = custo × (1 + lucro%) + mão de obra + garantia de falha (5% do filamento)
   Depende de: app.js (escapeHtml, formatPrice), pages.js (content, removeClasses,
               setCurrentRoute), filaments.js (FILAMENTS_API_URL, filamentRequest,
               filamentName, formatWeight), budgets.js (BUDGET_VALIDITY_DAYS),
               app.js/pages.js (productsPage, newFilamentParts), orders.js (exportOrderQuotePDF)
   ============================================================ */

const CALC_HOUR_COST = 0.2;          // R$ por hora de impressão
const CALC_FAILURE_RATE = 0.05;      // garantia de falha: 5% sobre o custo do filamento
const CALC_STORAGE_KEY = "v3d-calculadora";

// Taxas da Shopee por faixa de preço do produto (desde 1º de outubro de 2026).
// Acima de R$ 499,99 usa a última faixa.
const SHOPEE_FEES = [
    { min: 0,   max: 79.99,    rate: 0.20, fixed: 4.5 },
    { min: 80,  max: 99.99,    rate: 0.14, fixed: 16 },
    { min: 100, max: 199.99,   rate: 0.14, fixed: 20 },
    { min: 200, max: Infinity, rate: 0.14, fixed: 26 },
];

// Campos guardados no navegador (para não perder a conta ao trocar de página)
const CALC_FIELDS = ["time", "grams", "kg-price", "profit", "labor", "description", "customer", "contact", "delivery", "channel"];

let calcAdds = [];        // [{ id, name, price, quantity }]
let calcSpools = [];      // carretéis do estoque com preço

function calcRound(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

function calcField(id) {
    return document.getElementById(`calc-${id}`);
}

// Lê um número do campo; vazio, inválido ou negativo vira 0
function calcNumber(id) {
    const value = Number(calcField(id)?.value);
    return Number.isFinite(value) && value > 0 ? value : 0;
}

// Menor preço de anúncio na Shopee que, tirando comissão e taxa fixa, deixa "net" para você.
function shopeePrice(net) {
    if (!(net > 0)) return null;
    for (const fee of SHOPEE_FEES) {
        const price = Math.ceil(((net + fee.fixed) / (1 - fee.rate)) * 100) / 100;
        if (price >= fee.min && price <= fee.max) {
            const commission = calcRound(price * fee.rate);
            return { price, commission, fixed: fee.fixed, rate: fee.rate };
        }
    }
    return null;
}

function calcValues() {
    const hours = calcNumber("time");
    const grams = calcNumber("grams");
    const kgPrice = calcNumber("kg-price");
    const profit = Math.min(calcNumber("profit"), 100);
    const labor = calcRound(calcNumber("labor"));

    const printCost = calcRound(hours * CALC_HOUR_COST);
    const filamentCost = calcRound((grams / 1000) * kgPrice);
    const failure = calcRound(filamentCost * CALC_FAILURE_RATE);
    const addsCost = calcRound(calcAdds.reduce((sum, item) => sum + calcRound(item.price * item.quantity), 0));

    const cost = calcRound(filamentCost + printCost + addsCost);
    const withProfit = calcRound(cost * (1 + profit / 100));
    const profitValue = calcRound(withProfit - cost);
    const direct = calcRound(withProfit + labor + failure);

    const shopee = calcField("channel")?.value === "shopee" ? shopeePrice(direct) : null;
    const total = shopee ? shopee.price : direct;

    return { hours, grams, kgPrice, profit, labor, printCost, filamentCost, failure, addsCost, cost, profitValue, direct, shopee, total };
}

/* ---------- Guardar / restaurar ---------- */

function calcSave() {
    const data = { adds: calcAdds };
    CALC_FIELDS.forEach((id) => { data[id] = calcField(id)?.value ?? ""; });
    data.spool = calcField("spool")?.value ?? "";
    try { localStorage.setItem(CALC_STORAGE_KEY, JSON.stringify(data)); } catch { /* sem espaço: ignora */ }
}

function calcRestore() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(CALC_STORAGE_KEY) || "null"); } catch { data = null; }
    if (!data) return;
    CALC_FIELDS.forEach((id) => {
        if (typeof data[id] === "string" && calcField(id)) calcField(id).value = data[id];
    });
    calcAdds = Array.isArray(data.adds)
        ? data.adds.filter((item) => item && item.name && Number(item.price) > 0 && Number(item.quantity) > 0)
        : [];
    if (data.spool) calcField("spool").dataset.restore = data.spool;
}

/* ---------- Tela ---------- */

function renderCalcAdds() {
    const body = document.getElementById("calc-adds-body");
    const empty = document.getElementById("calc-adds-empty");
    const table = document.getElementById("calc-adds-table");
    if (!body) return;

    empty.hidden = calcAdds.length > 0;
    table.hidden = calcAdds.length === 0;

    body.innerHTML = calcAdds.map((item) => `
        <tr>
            <td>${escapeHtml(item.name)}</td>
            <td>${formatPrice(item.price)}</td>
            <td>${item.quantity}</td>
            <td>${formatPrice(calcRound(item.price * item.quantity))}</td>
            <td class="calc-adds-action">
                <button type="button" class="order-delete" data-remove-add="${item.id}" aria-label="Remover ${escapeHtml(item.name)}" title="Remover">
                    <i data-lucide="trash-2"></i>
                </button>
            </td>
        </tr>`).join("");
    lucide.createIcons();
}

function renderCalcResult() {
    const v = calcValues();
    const set = (key, value) => {
        const el = document.querySelector(`[data-calc="${key}"]`);
        if (el) el.textContent = formatPrice(value);
    };

    set("filament", v.filamentCost);
    set("print", v.printCost);
    set("adds", v.addsCost);
    set("profit", v.profitValue);
    set("labor", v.labor);
    set("failure", v.failure);
    set("total", v.total);

    const isShopee = calcField("channel").value === "shopee";
    document.querySelectorAll("[data-shopee-row]").forEach((row) => { row.hidden = !isShopee; });
    set("direct", v.direct);
    set("shopee-commission", v.shopee?.commission ?? 0);
    set("shopee-fixed", v.shopee?.fixed ?? 0);
    const commissionLabel = document.getElementById("calc-shopee-commission-label");
    if (commissionLabel) commissionLabel.textContent = v.shopee
        ? `Comissão Shopee (${Math.round(v.shopee.rate * 100)}%)`
        : "Comissão Shopee";
    document.getElementById("calc-total-label").textContent = isShopee ? "Preço na Shopee" : "Preço final";
    document.getElementById("calc-fees-hint").textContent = isShopee
        ? "Preço para anunciar na Shopee: já descontadas a comissão e a taxa fixa, sobra para você o mesmo valor da venda direta. Não inclui embalagem nem frete."
        : "Não inclui taxas de marketplace, embalagem nem frete.";

    const profitLabel = document.getElementById("calc-profit-label");
    if (profitLabel) profitLabel.textContent = `Lucro (${v.profit.toLocaleString("pt-BR")}%)`;

    const hasTotal = v.total > 0;
    document.getElementById("calc-to-product").disabled = !hasTotal;
    document.getElementById("calc-pdf").disabled = !hasTotal;

    renderSpoolWarning(v.grams);
    calcSave();
}

// Avisa quando o carretel escolhido não tem filamento suficiente
function renderSpoolWarning(grams) {
    const hint = document.getElementById("calc-spool-hint");
    const spool = calcSpools.find((s) => String(s.id) === calcField("spool")?.value);
    if (!hint) return;
    if (!spool) {
        hint.textContent = "Escolha um carretel para usar o preço que você pagou, ou digite o preço.";
        hint.classList.remove("is-warning");
        return;
    }
    const left = Number(spool.peso_g) || 0;
    if (grams > left) {
        hint.textContent = `Atenção: esse carretel tem só ${formatWeight(left)}. A peça precisa de ${formatWeight(grams)}.`;
        hint.classList.add("is-warning");
    } else {
        hint.textContent = `Restam ${formatWeight(left)} nesse carretel.`;
        hint.classList.remove("is-warning");
    }
}

// Preço por kg de um carretel: preço pago ÷ peso quando novo
function spoolKgPrice(spool) {
    const price = Number(spool.preco);
    const weight = Number(spool.peso_inicial_g) || 1000;
    if (!(price > 0) || !(weight > 0)) return null;
    return calcRound(price / weight * 1000);
}

async function loadCalcSpools() {
    const select = calcField("spool");
    if (!select) return;
    try {
        const data = await filamentRequest(FILAMENTS_API_URL);
        if (!select.isConnected) return;
        calcSpools = (Array.isArray(data) ? data : [])
            .filter((s) => spoolKgPrice(s) !== null)
            .sort((a, b) => filamentName(a).localeCompare(filamentName(b), "pt-BR"));

        select.innerHTML = `<option value="">Digitar o preço</option>` + calcSpools.map((s) =>
            `<option value="${s.id}">${escapeHtml(filamentName(s))}${s.marca ? ` (${escapeHtml(s.marca)})` : ""} · ${formatPrice(spoolKgPrice(s))}/kg</option>`).join("");
        select.disabled = calcSpools.length === 0;
        if (!calcSpools.length) select.innerHTML = `<option value="">Nenhum carretel com preço cadastrado</option>`;

        const restore = select.dataset.restore;
        if (restore && calcSpools.some((s) => String(s.id) === restore)) select.value = restore;
        delete select.dataset.restore;
        renderSpoolWarning(calcValues().grams);
    } catch (erro) {
        console.error("Erro ao carregar carretéis:", erro);
        if (!select.isConnected) return;
        select.innerHTML = `<option value="">Estoque indisponível</option>`;
        select.disabled = true;
    }
}

function calculatorTemplate() {
    const breakdown = [
        ["filament", "Filamento"],
        ["print", "Horas de impressão"],
        ["adds", "Adicionais"],
        ["profit", "Lucro", "calc-profit-label"],
        ["labor", "Mão de obra"],
        ["failure", "Garantia de falha (5%)"],
        ["direct", "Você recebe", null, true],
        ["shopee-commission", "Comissão Shopee", "calc-shopee-commission-label", true],
        ["shopee-fixed", "Taxa fixa Shopee", null, true],
    ];

    return `
<header class="page-header">
    <div>
        <h1>Calculadora</h1>
        <p>Calcule o preço de uma peça e cadastre como produto, com o lucro salvo.</p>
    </div>

    <button type="button" class="btn-cancel" id="calc-clear">
        <i data-lucide="eraser"></i>
        Limpar
    </button>
</header>

<div class="calc-layout">
    <div class="calc-main">
        <section class="products-section overview-section" aria-labelledby="calc-print-title">
            <div class="overview-section-header">
                <div>
                    <h2 id="calc-print-title">Impressão</h2>
                    <p>Os dados que o fatiador mostra para a peça.</p>
                </div>
            </div>

            <div class="calc-grid">
                <div class="form-group">
                    <label for="calc-time">Tempo de impressão (h)</label>
                    <input type="number" id="calc-time" min="0" step="0.1" inputmode="decimal" placeholder="Ex: 4,5">
                </div>
                <div class="form-group">
                    <label for="calc-grams">Filamento usado (g)</label>
                    <input type="number" id="calc-grams" min="0" step="1" inputmode="decimal" placeholder="Ex: 120">
                </div>
            </div>

            <div class="calc-grid">
                <div class="form-group">
                    <label for="calc-spool">Carretel do estoque</label>
                    <select id="calc-spool"><option value="">Carregando carretéis…</option></select>
                </div>
                <div class="form-group">
                    <label for="calc-kg-price">Preço do filamento (R$/kg)</label>
                    <input type="number" id="calc-kg-price" min="0" step="0.01" inputmode="decimal" placeholder="Ex: 99,90">
                </div>
            </div>
            <small class="form-hint calc-spool-hint" id="calc-spool-hint" aria-live="polite"></small>
        </section>

        <section class="products-section overview-section" aria-labelledby="calc-adds-title">
            <div class="overview-section-header">
                <div>
                    <h2 id="calc-adds-title">Adicionais</h2>
                    <p>Peças compradas, ímãs, argolas, tinta, embalagem…</p>
                </div>
            </div>

            <form class="calc-add-row" id="calc-add-form">
                <div class="form-group">
                    <label for="calc-add-name">Item</label>
                    <input type="text" id="calc-add-name" maxlength="80" placeholder="Ex: Argola de chaveiro" autocomplete="off">
                </div>
                <div class="form-group">
                    <label for="calc-add-price">Preço (R$)</label>
                    <input type="number" id="calc-add-price" min="0" step="0.01" inputmode="decimal" placeholder="0,00">
                </div>
                <div class="form-group">
                    <label for="calc-add-qty">Qtd.</label>
                    <input type="number" id="calc-add-qty" min="1" step="1" inputmode="numeric" placeholder="1">
                </div>
                <button type="submit" class="btn-cancel calc-add-button">
                    <i data-lucide="plus"></i>
                    Adicionar
                </button>
            </form>

            <p class="form-hint calc-adds-empty" id="calc-adds-empty">Nenhum adicional.</p>
            <div class="table-wrapper">
                <table class="products-table calc-adds-table" id="calc-adds-table" hidden>
                    <thead>
                        <tr>
                            <th>Item</th>
                            <th>Preço</th>
                            <th>Qtd.</th>
                            <th>Subtotal</th>
                            <th aria-label="Remover"></th>
                        </tr>
                    </thead>
                    <tbody id="calc-adds-body"></tbody>
                </table>
            </div>
        </section>

        <section class="products-section overview-section" aria-labelledby="calc-client-title">
            <div class="overview-section-header">
                <div>
                    <h2 id="calc-client-title">Peça e cliente</h2>
                    <p>O nome da peça vira o nome do produto. Cliente e prazo saem só no PDF.</p>
                </div>
            </div>

            <div class="form-group calc-description">
                <label for="calc-description">Nome da peça</label>
                <input type="text" id="calc-description" maxlength="200" placeholder="Ex: Vaso decorativo 15 cm, PLA branco">
            </div>

            <div class="calc-grid calc-grid-3">
                <div class="form-group">
                    <label for="calc-customer">Cliente</label>
                    <input type="text" id="calc-customer" maxlength="120" placeholder="Nome do cliente">
                </div>
                <div class="form-group">
                    <label for="calc-contact">Contato</label>
                    <input type="text" id="calc-contact" maxlength="120" placeholder="WhatsApp ou @instagram">
                </div>
                <div class="form-group">
                    <label for="calc-delivery">Prazo de entrega</label>
                    <input type="text" id="calc-delivery" maxlength="80" placeholder="Ex: 5 dias úteis">
                </div>
            </div>
        </section>
    </div>

    <aside class="products-section calc-summary" aria-labelledby="calc-summary-title">
        <h2 id="calc-summary-title">Preço</h2>

        <div class="form-group calc-channel">
            <label for="calc-channel">Onde vai vender</label>
            <select id="calc-channel">
                <option value="">Venda direta</option>
                <option value="shopee">Shopee</option>
            </select>
        </div>

        <div class="calc-grid calc-margin">
            <div class="form-group">
                <label for="calc-profit">Lucro (%)</label>
                <input type="number" id="calc-profit" min="0" max="100" step="1" inputmode="numeric" placeholder="0 a 100">
            </div>
            <div class="form-group">
                <label for="calc-labor">Mão de obra (R$)</label>
                <input type="number" id="calc-labor" min="0" step="0.01" inputmode="decimal" placeholder="0,00">
            </div>
        </div>

        <dl class="calc-breakdown">
            ${breakdown.map(([key, label, id, shopeeOnly]) => `
            <div${shopeeOnly ? " data-shopee-row hidden" : ""}>
                <dt${id ? ` id="${id}"` : ""}>${label}</dt>
                <dd data-calc="${key}">R$ 0,00</dd>
            </div>`).join("")}
        </dl>

        <div class="calc-total" aria-live="polite">
            <span id="calc-total-label">Preço final</span>
            <strong data-calc="total">R$ 0,00</strong>
        </div>

        <small class="form-hint"><span id="calc-fees-hint">Não inclui taxas de marketplace, embalagem nem frete.</span> Ao criar o produto, o lucro acima fica salvo nele e é o que conta no Financeiro.</small>

        <div class="calc-actions">
            <button type="button" class="btn-primary" id="calc-to-product" disabled>
                <i data-lucide="package-plus"></i>
                Criar produto
            </button>
            <button type="button" class="btn-cancel" id="calc-pdf" disabled>
                <i data-lucide="file-down"></i>
                Gerar PDF
            </button>
        </div>
    </aside>
</div>
`;
}

/* ---------- Ações ---------- */

function calcClientData() {
    const text = (id) => calcField(id).value.trim();
    const v = calcValues();
    const description = text("description") || "Peça impressa em 3D";
    const delivery = text("delivery");
    return {
        v,
        description,
        customer: text("customer"),
        contact: text("contact"),
        notes: delivery ? `Prazo de entrega: ${delivery}` : "",
    };
}

function initCalculator() {
    const addForm = document.getElementById("calc-add-form");

    // Todo campo numérico: nada de negativo; lucro até 100%
    document.querySelectorAll(".calc-layout input").forEach((input) => {
        input.addEventListener("input", () => {
            if (input.type === "number" && Number(input.value) < 0) input.value = 0;
            if (input.id === "calc-profit" && Number(input.value) > 100) input.value = 100;
            if (input.id === "calc-kg-price") calcField("spool").value = "";
            if (!addForm.contains(input)) renderCalcResult();
        });
    });

    calcField("channel").addEventListener("change", renderCalcResult);

    calcField("spool").addEventListener("change", (event) => {
        const spool = calcSpools.find((s) => String(s.id) === event.target.value);
        if (spool) calcField("kg-price").value = spoolKgPrice(spool).toFixed(2);
        renderCalcResult();
    });

    addForm.addEventListener("submit", (event) => {
        event.preventDefault();
        const name = calcField("add-name");
        const price = calcField("add-price");
        const qty = calcField("add-qty");
        const priceValue = Number(price.value);
        const qtyValue = qty.value === "" ? 1 : Number(qty.value);

        if (!name.value.trim()) {
            alert("Informe o nome do adicional.");
            name.focus();
            return;
        }
        if (price.value === "" || !(priceValue > 0)) {
            alert("Informe um preço maior que zero para o adicional.");
            price.focus();
            return;
        }
        if (!(qtyValue > 0)) {
            alert("Informe uma quantidade maior que zero.");
            qty.focus();
            return;
        }

        calcAdds.push({ id: Date.now() + Math.random(), name: name.value.trim(), price: calcRound(priceValue), quantity: qtyValue });
        addForm.reset();
        name.focus();
        renderCalcAdds();
        renderCalcResult();
    });

    document.getElementById("calc-adds-body").addEventListener("click", (event) => {
        const button = event.target.closest("[data-remove-add]");
        if (!button) return;
        calcAdds = calcAdds.filter((item) => String(item.id) !== button.dataset.removeAdd);
        renderCalcAdds();
        renderCalcResult();
    });

    document.getElementById("calc-clear").addEventListener("click", () => {
        document.querySelectorAll(".calc-layout input").forEach((input) => { input.value = ""; });
        calcField("spool").value = "";
        calcField("channel").value = "";
        calcAdds = [];
        renderCalcAdds();
        renderCalcResult();
        calcField("time").focus();
    });

    document.getElementById("calc-to-product").addEventListener("click", () => {
        const v = calcValues();
        openProductFromCalculator({
            name: calcField("description").value.trim(),
            price: v.total,
            profit: v.profitValue,
            grams: v.grams,
        });
    });

    document.getElementById("calc-pdf").addEventListener("click", async (event) => {
        const button = event.currentTarget;
        const { v, description, customer, notes } = calcClientData();
        button.disabled = true;
        try {
            await exportOrderQuotePDF(
                {
                    customer: customer || "Cliente",
                    created_at: null,
                    status: null,
                    items: [{ name: description, quantity: 1, unit_price: v.total }],
                    notes,
                },
                {
                    numberLabel: "Proposta comercial",
                    statusTitle: "Validade",
                    statusLabel: `${BUDGET_VALIDITY_DAYS} dias`,
                    extraTerms: [`Proposta válida por ${BUDGET_VALIDITY_DAYS} dias a partir da data de emissão.`],
                    filePrefix: "proposta-v3d",
                }
            );
        } finally {
            button.disabled = false;
        }
    });
}

// Abre Produtos com o cadastro de novo produto já preenchido (nome, preço, lucro e filamento).
function openProductFromCalculator({ name, price, profit, grams }) {
    productsPage();
    const modal = document.getElementById("product-modal");
    if (!modal) return;

    document.getElementById("product-name").value = name;
    document.getElementById("product-price").value = price.toFixed(2);
    document.getElementById("product-profit").value = profit.toFixed(2);
    if (grams > 0) newFilamentParts.set([grams]);

    modal.hidden = false;
    document.getElementById(name ? "product-description" : "product-name").focus();
}

function calculatorPage() {
    const link = document.querySelector(".linkCalculator");
    removeClasses();
    setCurrentRoute("calculadora");
    link?.classList.add("active");
    link?.setAttribute("aria-current", "page");

    content.innerHTML = calculatorTemplate();

    calcAdds = [];
    calcRestore();
    initCalculator();
    renderCalcAdds();
    renderCalcResult();
    lucide.createIcons();
    loadCalcSpools();
}
