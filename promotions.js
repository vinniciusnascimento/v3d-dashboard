/* ============================================================
   Promoções: ofertas dos produtos, campanhas e cupons
   Depende de: app.js (apiFetch, escapeHtml, formatPrice, API_URL),
               pages.js (removeClasses, setCurrentRoute, content) e lucide
   ============================================================ */

const PROMOTIONS_API_URL = "/api/promocoes";

let promoCampaigns = [];
let promoCoupons = [];
let promoProducts = [];
let promoTags = [];
let promoEscHandler = null;

const PROMO_STATUS = {
    valendo: ["Valendo", "active"],
    agendada: ["Agendada", "scheduled"],
    encerrada: ["Encerrada", "ended"],
    pausada: ["Pausada", "paused"],
    esgotado: ["Limite atingido", "ended"],
};

function promoDate(iso) {
    return iso ? iso.split("-").reverse().join("/") : "";
}

function promoPeriod(start, end) {
    if (start && end) return `${promoDate(start)} a ${promoDate(end)}`;
    if (start) return `A partir de ${promoDate(start)}`;
    if (end) return `Até ${promoDate(end)}`;
    return "Sem prazo";
}

function promoStatusHtml(status) {
    const [label, kind] = PROMO_STATUS[status] || [status, "paused"];
    return `<span class="promo-status" data-kind="${kind}">${label}</span>`;
}

const promoAttr = (text) => escapeHtml(String(text ?? "")).replace(/"/g, "&quot;");

/* ---------- Página ---------- */

function promotionsPage() {
    removeClasses();
    setCurrentRoute("promocoes");
    const link = document.querySelector(".linkPromotions");
    link?.classList.add("active");
    link?.setAttribute("aria-current", "page");

    content.innerHTML = `
<header class="page-header">
    <div>
        <h1>Promoções</h1>
        <p>Ofertas dos produtos, campanhas e cupons de desconto.</p>
    </div>
</header>

<section class="stats-grid overview-stats" aria-label="Resumo das promoções">
    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="badge-percent"></i></span>
            <span class="overview-stat-label">Produtos em oferta</span>
        </div>
        <strong class="overview-stat-value" id="promo-stat-products">—</strong>
        <small class="overview-stat-caption">Com preço promocional no site</small>
    </div>

    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="megaphone"></i></span>
            <span class="overview-stat-label">Campanhas valendo</span>
        </div>
        <strong class="overview-stat-value" id="promo-stat-campaigns">—</strong>
        <small class="overview-stat-caption">Descontos ativos hoje</small>
    </div>

    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="ticket-percent"></i></span>
            <span class="overview-stat-label">Cupons valendo</span>
        </div>
        <strong class="overview-stat-value" id="promo-stat-coupons">—</strong>
        <small class="overview-stat-caption">Podem ser usados no site</small>
    </div>
</section>

<section class="products-section promo-section">
    <div class="section-header promo-section-header">
        <div>
            <h2>Campanhas</h2>
            <p>Desconto em % para vários produtos ou etiquetas de uma vez (ex: Black Friday).</p>
        </div>
        <button type="button" class="btn-primary" id="new-campaign"><i data-lucide="plus"></i>Nova campanha</button>
    </div>
    <ul class="promo-list" id="campaigns-list" aria-live="polite"></ul>
</section>

<section class="products-section promo-section">
    <div class="section-header promo-section-header">
        <div>
            <h2>Cupons</h2>
            <p>Código que o cliente digita no site. O desconto vai junto na mensagem do WhatsApp.</p>
        </div>
        <button type="button" class="btn-primary" id="new-coupon"><i data-lucide="plus"></i>Novo cupom</button>
    </div>
    <ul class="promo-list" id="coupons-list" aria-live="polite"></ul>
</section>

<section class="products-section promo-section">
    <div class="section-header">
        <div>
            <h2>Produtos com preço promocional</h2>
            <p>Ofertas valendo agora, do produto ou de campanha. A oferta de um produto se edita no próprio produto.</p>
        </div>
    </div>
    <ul class="promo-list" id="promo-products-list" aria-live="polite"></ul>
</section>

<!-- Modal de campanha -->
<div class="modal-overlay" id="campaign-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="campaign-modal-title">
        <div class="modal-header">
            <div>
                <h2 id="campaign-modal-title">Nova campanha</h2>
                <p>O desconto vale para os produtos escolhidos no período.</p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar"><i data-lucide="x"></i></button>
        </div>
        <form id="campaign-form">
            <div class="form-body">
                <div class="form-group">
                    <label for="campaign-name">Nome *</label>
                    <input type="text" id="campaign-name" maxlength="80" required placeholder="Ex: Black Friday">
                </div>
                <div class="form-grid">
                    <div class="form-group">
                        <label for="campaign-percent">Desconto (%) *</label>
                        <input type="number" id="campaign-percent" min="1" max="99" step="0.5" required placeholder="Ex: 15">
                    </div>
                    <div class="form-group">
                        <span class="form-label">Situação</span>
                        <label class="flag-option"><input type="checkbox" id="campaign-active" checked>
                            <span><strong>Ativa</strong><small>Desmarque para pausar</small></span></label>
                    </div>
                    <div class="form-group">
                        <label for="campaign-start">Começa em</label>
                        <input type="date" id="campaign-start">
                    </div>
                    <div class="form-group">
                        <label for="campaign-end">Termina em</label>
                        <input type="date" id="campaign-end">
                    </div>
                </div>
                <fieldset class="form-group form-fieldset">
                    <legend class="form-label">Vale para *</legend>
                    <label class="flag-option"><input type="checkbox" id="campaign-all">
                        <span><strong>Todos os produtos</strong><small>Inclusive os cadastrados depois</small></span></label>
                    <div id="campaign-targets" class="campaign-targets">
                        <span class="form-label">Etiquetas</span>
                        <div class="tag-picker" id="campaign-tags"></div>
                        <span class="form-label">Produtos</span>
                        <div class="tag-picker" id="campaign-products"></div>
                    </div>
                </fieldset>
                <small class="form-hint">Se o produto também tiver oferta própria, vale o menor preço.</small>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary" id="save-campaign"><i data-lucide="check"></i>Salvar campanha</button>
            </div>
        </form>
    </div>
</div>

<!-- Modal de cupom -->
<div class="modal-overlay" id="coupon-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="coupon-modal-title">
        <div class="modal-header">
            <div>
                <h2 id="coupon-modal-title">Novo cupom</h2>
                <p>O cliente digita o código na página do produto, no site.</p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar"><i data-lucide="x"></i></button>
        </div>
        <form id="coupon-form">
            <div class="form-body">
                <div class="form-grid">
                    <div class="form-group">
                        <label for="coupon-code">Código *</label>
                        <input type="text" id="coupon-code" maxlength="30" required placeholder="Ex: NATAL10"
                            pattern="[A-Za-z0-9_\\-]{3,30}" title="De 3 a 30 letras, números, - ou _" autocapitalize="characters">
                    </div>
                    <div class="form-group">
                        <span class="form-label">Situação</span>
                        <label class="flag-option"><input type="checkbox" id="coupon-active" checked>
                            <span><strong>Ativo</strong><small>Desmarque para pausar</small></span></label>
                    </div>
                    <div class="form-group">
                        <label for="coupon-type">Tipo de desconto</label>
                        <select id="coupon-type">
                            <option value="percent">Porcentagem (%)</option>
                            <option value="fixed">Valor fixo (R$)</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="coupon-value" id="coupon-value-label">Desconto (%) *</label>
                        <input type="number" id="coupon-value" min="0.01" step="0.01" required placeholder="Ex: 10">
                    </div>
                    <div class="form-group">
                        <label for="coupon-start">Começa em</label>
                        <input type="date" id="coupon-start">
                    </div>
                    <div class="form-group">
                        <label for="coupon-end">Vence em</label>
                        <input type="date" id="coupon-end">
                    </div>
                    <div class="form-group">
                        <label for="coupon-max">Limite de usos</label>
                        <input type="number" id="coupon-max" min="1" step="1" placeholder="Sem limite">
                    </div>
                </div>
                <small class="form-hint">Como a venda fecha no WhatsApp, registre cada uso no botão +1 da lista. Ao chegar no limite, o site para de aceitar o cupom.</small>
            </div>
            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary" id="save-coupon"><i data-lucide="check"></i>Salvar cupom</button>
            </div>
        </form>
    </div>
</div>
    `;

    lucide.createIcons();
    initPromotionsPage();
}

/* ---------- Carregamento ---------- */

async function promoFetch(url, options) {
    const response = await apiFetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.erro || `HTTP ${response.status}`), { userMessage: data.erro });
    return data;
}

async function loadPromotions() {
    const lists = ["campaigns-list", "coupons-list", "promo-products-list"].map((id) => document.getElementById(id));
    lists.forEach((list) => { if (list) list.innerHTML = '<li class="promo-empty">Carregando…</li>'; });

    const results = await Promise.allSettled([
        promoFetch(`${PROMOTIONS_API_URL}/campanhas`),
        promoFetch(`${PROMOTIONS_API_URL}/cupons`),
        promoFetch("/api/produtos"),
        promoFetch("/api/produtos/categorias"),
    ]);
    if (!document.getElementById("campaigns-list")) return;   // saiu da página

    const [campaigns, coupons, products, tags] = results;
    promoCampaigns = campaigns.status === "fulfilled" ? campaigns.value : [];
    promoCoupons = coupons.status === "fulfilled" ? coupons.value : [];
    promoProducts = products.status === "fulfilled" ? products.value : [];
    promoTags = tags.status === "fulfilled" ? tags.value : [];

    renderCampaigns(campaigns.status === "rejected");
    renderCoupons(coupons.status === "rejected");
    renderPromoProducts(products.status === "rejected");
    renderPromoStats();
}

function renderPromoStats() {
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
    set("promo-stat-products", promoProducts.filter((p) => p.on_sale && p.active !== false).length);
    set("promo-stat-campaigns", promoCampaigns.filter((c) => c.status === "valendo").length);
    set("promo-stat-coupons", promoCoupons.filter((c) => c.status === "valendo").length);
}

/* ---------- Listas ---------- */

function campaignScope(campaign) {
    if (campaign.all_products) return "Todos os produtos";
    const tagNames = campaign.tag_ids.map((id) => promoTags.find((t) => t.id === id)?.name).filter(Boolean);
    const productNames = campaign.product_ids.map((id) => promoProducts.find((p) => p.id === id)?.name).filter(Boolean);
    const parts = [];
    if (tagNames.length) parts.push(`Etiquetas: ${tagNames.join(", ")}`);
    if (productNames.length) parts.push(`Produtos: ${productNames.join(", ")}`);
    return parts.join(" · ") || "Nenhum produto (os escolhidos foram excluídos)";
}

function promoActionsHtml(kind, id, name) {
    return `
        <span class="category-actions">
            <button type="button" class="icon-button" data-edit-${kind}="${id}" aria-label="Editar ${promoAttr(name)}" title="Editar">
                <i data-lucide="pencil"></i></button>
            <button type="button" class="icon-button category-delete" data-delete-${kind}="${id}" aria-label="Excluir ${promoAttr(name)}" title="Excluir">
                <i data-lucide="trash-2"></i></button>
        </span>`;
}

function renderCampaigns(failed = false) {
    const list = document.getElementById("campaigns-list");
    if (!list) return;
    if (failed) {
        list.innerHTML = '<li class="promo-empty" role="alert">Não foi possível carregar as campanhas.</li>';
        return;
    }
    list.innerHTML = promoCampaigns.length ? promoCampaigns.map((c) => `
        <li>
            <span class="promo-main">
                <span class="promo-title"><strong>${escapeHtml(c.name)}</strong>${promoStatusHtml(c.status)}</span>
                <small>−${String(c.discount_percent).replace(".", ",")}% · ${promoPeriod(c.starts_on, c.ends_on)}</small>
                <small>${escapeHtml(campaignScope(c))}</small>
            </span>
            ${promoActionsHtml("campaign", c.id, c.name)}
        </li>`).join("")
        : '<li class="promo-empty">Nenhuma campanha ainda. Crie uma em "Nova campanha".</li>';
    lucide.createIcons();
}

function couponDiscount(c) {
    return c.discount_type === "fixed" ? `−${formatPrice(c.value)}` : `−${String(c.value).replace(".", ",")}%`;
}

function renderCoupons(failed = false) {
    const list = document.getElementById("coupons-list");
    if (!list) return;
    if (failed) {
        list.innerHTML = '<li class="promo-empty" role="alert">Não foi possível carregar os cupons.</li>';
        return;
    }
    list.innerHTML = promoCoupons.length ? promoCoupons.map((c) => `
        <li>
            <span class="promo-main">
                <span class="promo-title"><strong class="coupon-code">${escapeHtml(c.code)}</strong>${promoStatusHtml(c.status)}</span>
                <small>${couponDiscount(c)} · ${promoPeriod(c.starts_on, c.ends_on)}</small>
            </span>
            <span class="coupon-uses" aria-label="Usos do cupom ${promoAttr(c.code)}">
                <button type="button" class="icon-button" data-coupon-use="${c.id}" data-delta="-1"
                    aria-label="Tirar um uso de ${promoAttr(c.code)}" title="Tirar um uso" ${c.uses ? "" : "disabled"}><i data-lucide="minus"></i></button>
                <span><strong>${c.uses}</strong>${c.max_uses ? ` / ${c.max_uses}` : ""} ${c.uses === 1 ? "uso" : "usos"}</span>
                <button type="button" class="icon-button" data-coupon-use="${c.id}" data-delta="1"
                    aria-label="Registrar um uso de ${promoAttr(c.code)}" title="Registrar uso"><i data-lucide="plus"></i></button>
            </span>
            ${promoActionsHtml("coupon", c.id, c.code)}
        </li>`).join("")
        : '<li class="promo-empty">Nenhum cupom ainda. Crie um em "Novo cupom".</li>';
    lucide.createIcons();
}

function renderPromoProducts(failed = false) {
    const list = document.getElementById("promo-products-list");
    if (!list) return;
    if (failed) {
        list.innerHTML = '<li class="promo-empty" role="alert">Não foi possível carregar os produtos.</li>';
        return;
    }
    const onSale = promoProducts.filter((p) => p.on_sale);
    list.innerHTML = onSale.length ? onSale.map((p) => `
        <li>
            <span class="promo-main">
                <span class="promo-title"><strong>${escapeHtml(p.name)}</strong>
                    ${p.active === false ? '<span class="promo-status" data-kind="paused">Inativo no site</span>' : ""}</span>
                <small><s>${formatPrice(p.price)}</s> → <strong class="promo-sale-price">${formatPrice(p.sale_price)}</strong>
                    (−${p.discount_percent}%) · ${escapeHtml(p.sale_label || "Oferta")}${p.sale_ends ? ` até ${promoDate(p.sale_ends)}` : ""}</small>
            </span>
        </li>`).join("")
        : '<li class="promo-empty">Nenhum produto com preço promocional agora. Coloque a oferta no cadastro do produto ou crie uma campanha.</li>';
}

/* ---------- Seletores do modal de campanha ---------- */

function renderChoiceButtons(container, items, selectedIds) {
    container.innerHTML = items.length
        ? items.map((item) => {
            const on = selectedIds.has(item.id);
            return `<button type="button" class="tag-option" aria-pressed="${on}" data-choice="${item.id}">
                <i data-lucide="${on ? "check" : "plus"}"></i>${escapeHtml(item.name)}</button>`;
        }).join("")
        : '<span class="form-hint">Nada cadastrado.</span>';
    lucide.createIcons();
}

/* ---------- Inicialização ---------- */

function initPromotionsPage() {
    const campaignModal = document.getElementById("campaign-modal");
    const couponModal = document.getElementById("coupon-modal");
    const campaignForm = document.getElementById("campaign-form");
    const couponForm = document.getElementById("coupon-form");
    const field = (id) => document.getElementById(id);

    let editingCampaign = null;
    let editingCoupon = null;
    const chosenTags = new Set();
    const chosenProducts = new Set();

    const close = (modal) => { modal.hidden = true; };
    [campaignModal, couponModal].forEach((modal) => {
        modal.querySelectorAll("[data-close-modal]").forEach((b) => b.addEventListener("click", () => close(modal)));
        modal.addEventListener("click", (event) => { if (event.target === modal) close(modal); });
    });
    if (promoEscHandler) document.removeEventListener("keydown", promoEscHandler);
    promoEscHandler = (event) => {
        if (event.key === "Escape") [campaignModal, couponModal].forEach(close);
    };
    document.addEventListener("keydown", promoEscHandler);

    /* Campanha */
    function renderTargets() {
        const all = field("campaign-all").checked;
        field("campaign-targets").hidden = all;
        renderChoiceButtons(field("campaign-tags"), promoTags, chosenTags);
        renderChoiceButtons(field("campaign-products"), promoProducts.map((p) => ({ id: p.id, name: p.name })), chosenProducts);
    }

    function openCampaign(campaign = null) {
        editingCampaign = campaign;
        field("campaign-modal-title").textContent = campaign ? "Editar campanha" : "Nova campanha";
        field("campaign-name").value = campaign?.name ?? "";
        field("campaign-percent").value = campaign?.discount_percent ?? "";
        field("campaign-active").checked = campaign ? campaign.active : true;
        field("campaign-start").value = campaign?.starts_on ?? "";
        field("campaign-end").value = campaign?.ends_on ?? "";
        field("campaign-all").checked = Boolean(campaign?.all_products);
        chosenTags.clear(); (campaign?.tag_ids || []).forEach((id) => chosenTags.add(id));
        chosenProducts.clear(); (campaign?.product_ids || []).forEach((id) => chosenProducts.add(id));
        renderTargets();
        campaignModal.hidden = false;
        field("campaign-name").focus();
    }

    field("campaign-all").addEventListener("change", renderTargets);
    [["campaign-tags", chosenTags], ["campaign-products", chosenProducts]].forEach(([id, set]) => {
        field(id).addEventListener("click", (event) => {
            const button = event.target.closest("[data-choice]");
            if (!button) return;
            const choice = Number(button.dataset.choice);
            set.has(choice) ? set.delete(choice) : set.add(choice);
            renderTargets();
            field(id).querySelector(`[data-choice="${choice}"]`)?.focus();
        });
    });

    field("new-campaign").addEventListener("click", () => openCampaign());

    campaignForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const all = field("campaign-all").checked;
        if (!all && !chosenTags.size && !chosenProducts.size) {
            return alert("Escolha em quais etiquetas ou produtos a campanha vale (ou marque Todos os produtos).");
        }
        const body = {
            name: field("campaign-name").value.trim(),
            discount_percent: field("campaign-percent").value,
            active: field("campaign-active").checked ? 1 : 0,
            starts_on: field("campaign-start").value,
            ends_on: field("campaign-end").value,
            all_products: all ? 1 : 0,
            tag_ids: [...chosenTags],
            product_ids: [...chosenProducts],
        };
        const save = field("save-campaign");
        save.disabled = true;
        try {
            await promoFetch(`${PROMOTIONS_API_URL}/campanhas${editingCampaign ? `/${editingCampaign.id}` : ""}`, {
                method: editingCampaign ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            close(campaignModal);
            await loadPromotions();   // o preço dos produtos pode ter mudado
        } catch (erro) {
            console.error("Erro ao salvar campanha:", erro);
            alert(erro.userMessage || "Não foi possível salvar a campanha.");
        } finally {
            save.disabled = false;
        }
    });

    /* Cupom */
    function syncCouponType() {
        const fixed = field("coupon-type").value === "fixed";
        field("coupon-value-label").textContent = fixed ? "Desconto (R$) *" : "Desconto (%) *";
        field("coupon-value").max = fixed ? "" : "99.99";
        field("coupon-value").placeholder = fixed ? "Ex: 15,00" : "Ex: 10";
    }
    field("coupon-type").addEventListener("change", syncCouponType);
    field("coupon-code").addEventListener("input", (event) => {
        const input = event.target;
        const pos = input.selectionStart;
        input.value = input.value.toUpperCase().replace(/\s+/g, "");
        input.setSelectionRange(pos, pos);
    });

    function openCoupon(coupon = null) {
        editingCoupon = coupon;
        field("coupon-modal-title").textContent = coupon ? "Editar cupom" : "Novo cupom";
        field("coupon-code").value = coupon?.code ?? "";
        field("coupon-active").checked = coupon ? coupon.active : true;
        field("coupon-type").value = coupon?.discount_type ?? "percent";
        field("coupon-value").value = coupon?.value ?? "";
        field("coupon-start").value = coupon?.starts_on ?? "";
        field("coupon-end").value = coupon?.ends_on ?? "";
        field("coupon-max").value = coupon?.max_uses ?? "";
        syncCouponType();
        couponModal.hidden = false;
        field("coupon-code").focus();
    }

    field("new-coupon").addEventListener("click", () => openCoupon());

    couponForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = {
            code: field("coupon-code").value,
            active: field("coupon-active").checked ? 1 : 0,
            discount_type: field("coupon-type").value,
            value: field("coupon-value").value,
            starts_on: field("coupon-start").value,
            ends_on: field("coupon-end").value,
            max_uses: field("coupon-max").value,
        };
        const save = field("save-coupon");
        save.disabled = true;
        try {
            const data = await promoFetch(`${PROMOTIONS_API_URL}/cupons${editingCoupon ? `/${editingCoupon.id}` : ""}`, {
                method: editingCoupon ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            promoCoupons = data.coupons || promoCoupons;
            close(couponModal);
            renderCoupons();
            renderPromoStats();
        } catch (erro) {
            console.error("Erro ao salvar cupom:", erro);
            alert(erro.userMessage || "Não foi possível salvar o cupom.");
        } finally {
            save.disabled = false;
        }
    });

    /* Ações das listas */
    field("campaigns-list").addEventListener("click", async (event) => {
        const edit = event.target.closest("[data-edit-campaign]");
        const del = event.target.closest("[data-delete-campaign]");
        if (edit) openCampaign(promoCampaigns.find((c) => String(c.id) === edit.dataset.editCampaign));
        if (!del) return;

        const campaign = promoCampaigns.find((c) => String(c.id) === del.dataset.deleteCampaign);
        if (!campaign || !await v3dConfirm({
            title: "Excluir campanha?",
            message: `Os produtos da campanha "${campaign.name}" voltam ao preço normal.`,
            confirmText: "Excluir campanha",
            tone: "danger",
            icon: "trash-2",
        })) return;
        try {
            await promoFetch(`${PROMOTIONS_API_URL}/campanhas/${campaign.id}`, { method: "DELETE" });
            await loadPromotions();
        } catch (erro) {
            console.error("Erro ao excluir campanha:", erro);
            alert(erro.userMessage || "Não foi possível excluir a campanha.");
        }
    });

    field("coupons-list").addEventListener("click", async (event) => {
        const edit = event.target.closest("[data-edit-coupon]");
        const del = event.target.closest("[data-delete-coupon]");
        const use = event.target.closest("[data-coupon-use]");
        if (edit) return openCoupon(promoCoupons.find((c) => String(c.id) === edit.dataset.editCoupon));

        try {
            if (use) {
                use.disabled = true;
                const data = await promoFetch(`${PROMOTIONS_API_URL}/cupons/${use.dataset.couponUse}/usos`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ delta: Number(use.dataset.delta) }),
                });
                promoCoupons = data.coupons || promoCoupons;
            } else if (del) {
                const coupon = promoCoupons.find((c) => String(c.id) === del.dataset.deleteCoupon);
                if (!coupon || !await v3dConfirm({
                    title: "Excluir cupom?",
                    message: `O cupom ${coupon.code} deixa de valer no site.`,
                    confirmText: "Excluir cupom",
                    tone: "danger",
                    icon: "trash-2",
                })) return;
                const data = await promoFetch(`${PROMOTIONS_API_URL}/cupons/${coupon.id}`, { method: "DELETE" });
                promoCoupons = data.coupons || promoCoupons;
            } else {
                return;
            }
            renderCoupons();
            renderPromoStats();
        } catch (erro) {
            console.error("Erro no cupom:", erro);
            alert(erro.userMessage || "Não foi possível atualizar o cupom.");
            if (use) use.disabled = false;
        }
    });

    loadPromotions();
}
