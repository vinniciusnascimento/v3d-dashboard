const content = document.querySelector("#content");

const allLinks = document.querySelectorAll("a")
const productsLink = document.querySelector(".linkProducts")
const ordersLink = document.querySelector(".linkOrders")
const financeLink = document.querySelector(".linkFinance")
const budgetsLink = document.querySelector(".linkBudgets")

// Parcelas do cartão de crédito e do parcelado (1x = à vista)
const installmentsOptionsHtml = Array.from({ length: 12 }, (_, i) =>
    `<option value="${i + 1}">${i === 0 ? "À vista (1x)" : `${i + 1}x`}</option>`
).join("");

// Opções de forma de pagamento (opcional: a primeira opção é vazia)
const paymentOptionsHtml = `<option value="">Não informada</option>` + [
    ["pix", "Pix"],
    ["credito", "Cartão de crédito"],
    ["debito", "Cartão de débito"],
    ["dinheiro", "Dinheiro"],
    ["parcelado", "Parcelado"],
].map(([value, label]) => `<option value="${value}">${label}</option>`).join("");

function removeClasses() {
    allLinks.forEach(link => {
        link.classList.remove("active")
        link.removeAttribute("aria-current");
    });
}

/* ---------- Página atual no endereço (/#pedidos) ----------
   Ao atualizar a página, o painel volta para onde estava; o botão Voltar
   do navegador também passa entre as páginas. */
const PAGE_ROUTES = {
    "visao-geral": () => overviewPage(),
    produtos: () => productsPage(),
    "arquivos-stl-3mf": () => modelFilesPage(),
    filamentos: () => filamentsPage(),
    pedidos: () => ordersPage(),
    "ordem-de-impressao": () => printQueuePage(),
    financeiro: () => financePage(),
    orcamentos: () => budgetsPage(),
    promocoes: () => promotionsPage(),
    calculadora: () => calculatorPage(),
};
let currentRoute = null;

// Chamado por cada página ao abrir: grava a rota no endereço.
function setCurrentRoute(route) {
    const firstPage = currentRoute === null;
    currentRoute = route;
    const hash = `#${route}`;
    if (window.location.hash === hash) return;
    // A primeira página só ajusta o endereço (sem criar um passo a mais no Voltar)
    if (firstPage) history.replaceState(null, "", hash);
    else history.pushState(null, "", hash);
}

// Abre a página do endereço (sem rota ou rota desconhecida = Visão geral).
function openRouteFromHash() {
    const route = window.location.hash.slice(1);
    const known = Object.hasOwn(PAGE_ROUTES, route) ? route : "visao-geral";
    if (known === currentRoute) return;
    PAGE_ROUTES[known]();
}

window.addEventListener("hashchange", openRouteFromHash);

function showSkeleton(region, markup) {
    region.setAttribute("aria-busy", "true");
    region.innerHTML = markup;
}

function skeletonLine(size = "") {
    return `<span class="skeleton skeleton-line ${size}" aria-hidden="true"></span>`;
}

/* ---------- Campos do produto: etiquetas, situação no site e oferta ----------
   O mesmo HTML vale para o cadastro (prefixo "product") e a edição ("edit"). */
function tagsFieldHtml(prefix) {
    return `
                    <div class="form-group">
                        <div class="label-row">
                            <span class="form-label" id="${prefix}-tags-label">Etiquetas *</span>
                            <button type="button" class="link-button" data-new-category="${prefix}-tags" aria-expanded="false">
                                <i data-lucide="plus"></i>Nova etiqueta
                            </button>
                        </div>
                        <div class="tag-picker" id="${prefix}-tags" role="group" aria-labelledby="${prefix}-tags-label"></div>
                        <div class="category-new-row" id="${prefix}-tags-new" hidden>
                            <input type="text" maxlength="60" placeholder="Nome da etiqueta" aria-label="Nome da nova etiqueta">
                            <button type="button" class="btn-cancel" data-add-category>Adicionar</button>
                        </div>
                        <small class="form-hint">Marque quantas quiser. No site, o produto aparece no filtro de cada uma.</small>
                    </div>`;
}

// Variações (ex.: 3,5cm e 10cm). Com elas, preço, lucro, filamento e tempo
// ficam em cada variação (ver createVariationsField em app.js).
function variationsFieldHtml(prefix) {
    return `
                    <div class="form-group">
                        <span class="form-label" id="${prefix}-variations-label">Variações</span>
                        <div class="variations" id="${prefix}-variations" role="group" aria-labelledby="${prefix}-variations-label"></div>
                        <button type="button" class="btn-cancel filament-parts-add" id="${prefix}-variations-add">
                            <i data-lucide="plus"></i> Adicionar variação
                        </button>
                        <small class="form-hint">Use quando o produto tem opções, como 3,5cm e 10cm. O cliente precisa escolher uma no site, e você no pedido. Sem opções, deixe vazio.</small>
                    </div>`;
}

function showcaseFieldsHtml(prefix) {
    const flag = (name, label, hint, checked = false) => `
                            <label class="flag-option">
                                <input type="checkbox" id="${prefix}-${name}"${checked ? " checked" : ""}>
                                <span><strong>${label}</strong><small>${hint}</small></span>
                            </label>`;
    return `
                    <fieldset class="form-group form-fieldset">
                        <legend class="form-label">Situação no site</legend>
                        <div class="flag-grid">
                            ${flag("active", "Ativo", "Aparece no site vitrine", true)}
                            ${flag("featured", "Destaque", "Aparece primeiro, com selo")}
                            ${flag("is-new", "Novidade", "Selo “Novo” no site")}
                            ${flag("sold-out", "Esgotado", "Fica no site, sem pedido pelo WhatsApp")}
                        </div>
                    </fieldset>

                    <fieldset class="form-group form-fieldset">
                        <legend class="form-label">Oferta do produto</legend>
                        <div class="form-grid promo-grid">
                            <div class="form-group">
                                <label for="${prefix}-promo-price">Preço de oferta (R$)</label>
                                <input type="number" id="${prefix}-promo-price" min="0" step="0.01" placeholder="Sem oferta">
                            </div>
                            <div class="form-group">
                                <label for="${prefix}-promo-percent">ou desconto (%)</label>
                                <input type="number" id="${prefix}-promo-percent" min="1" max="99" step="1" placeholder="Ex: 10">
                            </div>
                            <div class="form-group">
                                <label for="${prefix}-promo-start">Começa em</label>
                                <input type="date" id="${prefix}-promo-start">
                            </div>
                            <div class="form-group">
                                <label for="${prefix}-promo-end">Termina em</label>
                                <input type="date" id="${prefix}-promo-end">
                            </div>
                        </div>
                        <small class="form-hint">Sem datas, a oferta vale já e não vence. Depois do fim, volta ao preço normal sozinha. Campanhas e cupons ficam na página Promoções.</small>
                    </fieldset>`;
}

const productsTemplate = `
<header class="page-header">
    <div>
        <h1>Produtos</h1>
        <p>Gerencie o catálogo de produtos da V3D.</p>
    </div>

    <div class="finance-header-actions">
        <button type="button" class="btn-cancel" id="manage-categories">
            <i data-lucide="tags"></i>
            Etiquetas
        </button>
        <button class="btn-primary" id="new-product">
            <i data-lucide="plus"></i>
            Novo produto
        </button>
    </div>
</header>

<!-- Indicadores -->
<section class="stats-grid overview-stats" aria-label="Resumo do catálogo">
    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="package"></i></span>
            <span class="overview-stat-label">Total de produtos</span>
        </div>
        <strong class="overview-stat-value" id="total-products">0</strong>
        <small class="overview-stat-caption">Cadastrados no catálogo</small>
    </div>

    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="eye"></i></span>
            <span class="overview-stat-label">Ativos no site</span>
        </div>
        <strong class="overview-stat-value" id="active-products">0</strong>
        <small class="overview-stat-caption">Visíveis para os clientes</small>
    </div>

    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="badge-percent"></i></span>
            <span class="overview-stat-label">Em promoção</span>
        </div>
        <strong class="overview-stat-value" id="low-stock">0</strong>
        <small class="overview-stat-caption">Com preço promocional agora</small>
    </div>
</section>

<!-- Catálogo -->
<section class="products-section">
    <div class="section-header">
        <div>
            <h2>Catálogo de produtos</h2>
            <p>Visualize e organize seus produtos.</p>
        </div>
    </div>

    <!-- Filtros -->
    <div class="filters">
        <div class="search-box">
            <i data-lucide="search"></i>
            <input type="search" id="search-products" aria-label="Buscar produtos" placeholder="Buscar por nome ou código (ex: #012)...">
        </div>

        <select id="category-filter" aria-label="Filtrar por etiqueta">
            <option value="">Todas as etiquetas</option>
        </select>

        <select id="status-filter" aria-label="Filtrar por situação no site">
            <option value="">Todas as situações</option>
            <option value="ativo">Ativos no site</option>
            <option value="inativo">Inativos</option>
            <option value="promocao">Em promoção</option>
            <option value="destaque">Destaques</option>
            <option value="novidade">Novidades</option>
            <option value="esgotado">Esgotados</option>
        </select>
    </div>

    <!-- Cards -->
    <div id="products-list" class="products-grid">
        <!-- Cards inseridos pelo JS -->
    </div>

    <div class="table-footer">
        <span id="products-count" role="status"></span>
    </div>

    <!-- Modal de novo produto -->
    <div class="modal-overlay" id="product-modal" hidden>
        <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">

            <div class="modal-header">
                <div>
                    <h2 id="modal-title">Novo produto</h2>
                    <p>Preencha as informações do produto.</p>
                </div>
                <button type="button" id="close-modal" class="icon-button" aria-label="Fechar">
                    <i data-lucide="x"></i>
                </button>
            </div>

            <form id="product-form">
                <div class="form-body">

                    <div class="form-group">
                        <label for="product-name">Nome do produto *</label>
                        <input type="text" id="product-name" placeholder="Ex: Chaveiro personalizado" required
                            maxlength="120">
                    </div>

                    <div class="form-group">
                        <label for="product-description">Descrição</label>
                        <textarea id="product-description" placeholder="Descreva o produto..." rows="3"></textarea>
                    </div>

                    ${tagsFieldHtml("product")}

                    ${variationsFieldHtml("product")}

                    <div class="form-grid">

                        <div class="form-group">
                            <label for="product-price">Preço (R$) *</label>
                            <input type="number" id="product-price" min="0" step="0.01" placeholder="0,00" required>
                        </div>

                        <div class="form-group">
                            <label for="product-profit">Lucro por unidade (R$)</label>
                            <input type="number" id="product-profit" min="0" step="0.01" placeholder="Venda conta inteira">
                        </div>

                        <div class="form-group">
                            <label for="product-size">Tamanho</label>
                            <input type="text" id="product-size" placeholder="Ex: 10 x 5 cm" maxlength="60">
                        </div>

                        <div class="form-group">
                            <label for="product-material">Material</label>
                            <input type="text" id="product-material" placeholder="Ex: PLA, PETG" maxlength="60">
                        </div>
                    </div>

                    ${showcaseFieldsHtml("product")}

                    <div class="form-group">
                        <label for="product-makerworld">Link do MakerWorld</label>
                        <input type="url" id="product-makerworld"
                            placeholder="https://makerworld.com/pt/models/..." maxlength="500">
                    </div>

                    <div class="form-group">
                        <label for="color-input">Cores disponíveis</label>

                        <div class="color-input-row">
                            <input type="color" id="color-picker" value="#16A34A" aria-label="Escolher cor">
                            <input type="text" id="color-input"
                                placeholder="Nome ou código (ex: Vermelho ou #FF0000)" maxlength="40">
                            <button type="button" id="add-color" class="btn-cancel">Adicionar</button>
                        </div>

                        <div id="selected-colors" class="selected-colors"></div>
                    </div>

                    <div class="form-group">
                        <span class="form-label" id="product-filament-label">Filamento por unidade</span>
                        <div class="filament-parts" id="product-filament-parts" role="group" aria-labelledby="product-filament-label"></div>
                        <button type="button" class="btn-cancel filament-parts-add" id="product-filament-add">
                            <i data-lucide="plus"></i> Adicionar filamento
                        </button>
                        <small class="form-hint">Gramas que uma unidade gasta. Peça com mais de um filamento (ex: duas cores) tem uma linha para cada. Quando o pedido entra em Imprimindo, o painel pergunta de qual carretel sai cada um.</small>
                    </div>

                    <div class="form-group">
                        <span class="form-label" id="product-print-time-label">Tempo de impressão por unidade</span>
                        <div class="print-time-field" role="group" aria-labelledby="product-print-time-label">
                            <label><input type="number" id="product-print-hours" min="0" max="1666" step="1" inputmode="numeric" placeholder="0"> h</label>
                            <label><input type="number" id="product-print-minutes" min="0" max="59" step="1" inputmode="numeric" placeholder="0"> min</label>
                        </div>
                        <small class="form-hint">Quanto tempo a impressora leva para uma unidade (veja no fatiador). A IA organizadora usa isso para montar a Ordem de impressão.</small>
                    </div>

                    <div class="form-group">
                        <label for="product-image">Imagem do produto</label>
                        <label class="upload-area" id="upload-area" for="product-image">
                            <i data-lucide="image-plus"></i>
                            <strong>Selecionar imagem</strong>
                            <span>Arraste uma imagem ou clique para selecionar</span>

                            <input type="file" id="product-image" accept="image/png,image/jpeg,image/webp" hidden>
                        </label>

                        <img id="image-preview" alt="Prévia do produto" hidden>
                    </div>
                </div>

                <div class="modal-footer">
                    <button type="button" class="btn-cancel" id="cancel-product">Cancelar</button>
                    <button type="submit" class="btn-primary" id="save-product">
                        <i data-lucide="check"></i>
                        Salvar produto
                    </button>
                </div>
            </form>
        </div>
    </div>

    <!-- Modal de edição -->
    <div class="modal-overlay" id="edit-modal" hidden>
        <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="edit-modal-title">

            <div class="modal-header">
                <div>
                    <h2 id="edit-modal-title">Editar produto</h2>
                    <p>Altere as informações do produto.</p>
                </div>
                <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                    <i data-lucide="x"></i>
                </button>
            </div>

            <form id="edit-form">
                <div class="form-body">

                    <div class="form-group">
                        <label for="edit-name">Nome do produto *</label>
                        <input type="text" id="edit-name" required maxlength="120">
                    </div>

                    <div class="form-group">
                        <label for="edit-description">Descrição</label>
                        <textarea id="edit-description" rows="3"></textarea>
                    </div>

                    ${tagsFieldHtml("edit")}

                    ${variationsFieldHtml("edit")}

                    <div class="form-grid">

                        <div class="form-group">
                            <label for="edit-price">Preço (R$)</label>
                            <input type="number" id="edit-price" min="0" step="0.01" placeholder="0,00">
                        </div>

                        <div class="form-group">
                            <label for="edit-profit">Lucro por unidade (R$)</label>
                            <input type="number" id="edit-profit" min="0" step="0.01" placeholder="Venda conta inteira">
                        </div>

                        <div class="form-group">
                            <label for="edit-size">Tamanho</label>
                            <input type="text" id="edit-size" maxlength="60">
                        </div>

                        <div class="form-group">
                            <label for="edit-material">Material</label>
                            <input type="text" id="edit-material" maxlength="60">
                        </div>
                    </div>

                    ${showcaseFieldsHtml("edit")}

                    <div class="form-group">
                        <label for="edit-makerworld">Link do MakerWorld</label>
                        <input type="url" id="edit-makerworld"
                            placeholder="https://makerworld.com/pt/models/..." maxlength="500">
                    </div>

                    <div class="form-group">
                        <label for="edit-color-input">Cores disponíveis</label>

                        <div class="color-input-row">
                            <input type="color" id="edit-color-picker" value="#16A34A" aria-label="Escolher cor">
                            <input type="text" id="edit-color-input"
                                placeholder="Nome ou código (ex: Vermelho ou #FF0000)" maxlength="40">
                            <button type="button" id="edit-add-color" class="btn-cancel">Adicionar</button>
                        </div>

                        <div id="edit-selected-colors" class="selected-colors"></div>
                    </div>

                    <div class="form-group">
                        <span class="form-label" id="edit-filament-label">Filamento por unidade</span>
                        <div class="filament-parts" id="edit-filament-parts" role="group" aria-labelledby="edit-filament-label"></div>
                        <button type="button" class="btn-cancel filament-parts-add" id="edit-filament-add">
                            <i data-lucide="plus"></i> Adicionar filamento
                        </button>
                        <small class="form-hint">Gramas que uma unidade gasta. Peça com mais de um filamento (ex: duas cores) tem uma linha para cada. Quando o pedido entra em Imprimindo, o painel pergunta de qual carretel sai cada um.</small>
                    </div>

                    <div class="form-group">
                        <span class="form-label" id="edit-print-time-label">Tempo de impressão por unidade</span>
                        <div class="print-time-field" role="group" aria-labelledby="edit-print-time-label">
                            <label><input type="number" id="edit-print-hours" min="0" max="1666" step="1" inputmode="numeric" placeholder="0"> h</label>
                            <label><input type="number" id="edit-print-minutes" min="0" max="59" step="1" inputmode="numeric" placeholder="0"> min</label>
                        </div>
                        <small class="form-hint">Quanto tempo a impressora leva para uma unidade (veja no fatiador). A IA organizadora usa isso para montar a Ordem de impressão.</small>
                    </div>

                    <div class="form-group">
                        <label for="edit-image">Imagem do produto</label>
                        <label class="upload-area" for="edit-image">
                            <i data-lucide="image-plus"></i>
                            <strong>Trocar imagem</strong>
                            <span>Clique para selecionar</span>
                            <input type="file" id="edit-image" accept="image/png,image/jpeg,image/webp" hidden>
                        </label>
                    </div>
                </div>

                <div class="modal-footer">
                    <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                    <button type="button" class="btn-primary" id="save-edit">
                        <i data-lucide="check"></i>
                        Salvar alterações
                    </button>
                </div>
            </form>
        </div>
    </div>

    <!-- Pergunta sobre exportação após salvar o pedido -->
<!-- Modal de confirmação de exclusão -->
    <div class="modal-overlay" id="delete-modal" hidden>
        <div class="product-modal confirm-modal" role="alertdialog" aria-modal="true"
            aria-labelledby="delete-modal-title" aria-describedby="delete-modal-text">

            <div class="confirm-body">
                <div class="confirm-icon">
                    <i data-lucide="trash-2"></i>
                </div>
                <h2 id="delete-modal-title">Excluir produto?</h2>
                <p id="delete-modal-text">O produto será removido do catálogo. Os arquivos STL/3MF vinculados a ele também serão excluídos.</p>
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="button" class="btn-danger" id="confirm-delete">
                    <i data-lucide="trash-2"></i>
                    Excluir
                </button>
            </div>
        </div>
    </div>

    <!-- Modal de etiquetas: criar, renomear e excluir -->
    <div class="modal-overlay" id="categories-modal" hidden>
        <div class="product-modal categories-modal" role="dialog" aria-modal="true" aria-labelledby="categories-modal-title">

            <div class="modal-header">
                <div>
                    <h2 id="categories-modal-title">Etiquetas</h2>
                    <p>Crie, renomeie ou exclua as etiquetas dos produtos.</p>
                </div>
                <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                    <i data-lucide="x"></i>
                </button>
            </div>

            <div class="form-body">
                <form class="category-new-row" id="categories-add-form">
                    <input type="text" id="categories-add-input" maxlength="60" required
                        placeholder="Nome da nova etiqueta" aria-label="Nome da nova etiqueta">
                    <button type="submit" class="btn-primary">
                        <i data-lucide="plus"></i>
                        Adicionar
                    </button>
                </form>

                <ul class="categories-list" id="categories-list" aria-live="polite"></ul>
                <small class="form-hint">Ao renomear, os produtos com a etiqueta passam a usar o nome novo. Só dá para excluir uma etiqueta que nenhum produto usa.</small>
            </div>
        </div>
    </div>

    <!-- Modal de detalhes do produto -->
    <div class="modal-overlay" id="product-detail-modal" hidden>
        <div class="product-modal order-detail-modal" role="dialog" aria-modal="true" aria-labelledby="product-detail-title">

            <div class="modal-header">
                <div>
                    <span class="order-detail-number" id="product-detail-category"></span>
                    <h2 id="product-detail-title"></h2>
                </div>
                <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                    <i data-lucide="x"></i>
                </button>
            </div>

            <div class="form-body">
                <dl class="order-detail-grid">
                    <div class="order-detail-item">
                        <dt>Preço</dt>
                        <dd id="product-detail-price"></dd>
                    </div>
                    <div class="order-detail-item">
                        <dt>Lucro por unidade</dt>
                        <dd id="product-detail-profit"></dd>
                    </div>
                    <div class="order-detail-item">
                        <dt>Tamanho</dt>
                        <dd id="product-detail-size"></dd>
                    </div>
                    <div class="order-detail-item">
                        <dt>Material</dt>
                        <dd id="product-detail-material"></dd>
                    </div>
                </dl>

                <div class="order-detail-item" id="product-detail-variations-group" hidden>
                    <dt>Variações</dt>
                    <dd><ul class="variation-summary" id="product-detail-variations"></ul></dd>
                </div>

                <div class="order-detail-item">
                    <dt>Filamento por unidade</dt>
                    <dd id="product-detail-filaments"></dd>
                </div>

                <div class="order-detail-item">
                    <dt>Tempo de impressão por unidade</dt>
                    <dd id="product-detail-print-time"></dd>
                </div>

                <div class="order-detail-item">
                    <dt>MakerWorld</dt>
                    <dd id="product-detail-makerworld"></dd>
                </div>

                <div class="order-detail-item">
                    <dt>Descrição</dt>
                    <dd class="order-detail-notes" id="product-detail-description"></dd>
                </div>
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Fechar</button>
                <button type="button" class="btn-primary" id="product-detail-edit">
                    <i data-lucide="pencil"></i> Editar
                </button>
            </div>
        </div>
    </div>
</section>
`;

function productsPage() {
    removeClasses()
    setCurrentRoute("produtos");
    productsLink.classList.add("active")
    productsLink.setAttribute("aria-current", "page")

    content.innerHTML = productsTemplate;
    initProductsPage(); // definida no app.js
}

function ordersPage() {
    removeClasses()
    setCurrentRoute("pedidos");
    ordersLink.classList.add("active")
    ordersLink.setAttribute("aria-current", "page")

    content.innerHTML = `
<header class="page-header">
    <div>
        <h1>Pedidos</h1>
        <p>Arraste os pedidos entre as etapas. Marcou como entregue, o pedido sai do quadro; os pagamentos ficam no Financeiro.</p>
    </div>

    <div class="finance-header-actions">
        <button type="button" class="btn-primary" id="new-order">
            <i data-lucide="plus"></i>
            Novo pedido
        </button>
    </div>
</header>

<!-- Quadro -->
<section class="orders-board" id="orders-board">
    <div class="order-column" data-status="aguardando">
        <div class="column-header">
            <div class="column-title">
                <span class="column-dot"></span>
                <h2>Aguardando</h2>
            </div>
            <span class="column-count">0</span>
        </div>
        <div class="order-list" data-status="aguardando"></div>
    </div>

    <div class="order-column" data-status="imprimindo">
        <div class="column-header">
            <div class="column-title">
                <span class="column-dot"></span>
                <h2>Imprimindo</h2>
            </div>
            <span class="column-count">0</span>
        </div>
        <div class="order-list" data-status="imprimindo"></div>
    </div>

    <div class="order-column" data-status="finalizacao">
        <div class="column-header">
            <div class="column-title">
                <span class="column-dot"></span>
                <h2>Finalização</h2>
            </div>
            <span class="column-count">0</span>
        </div>
        <div class="order-list" data-status="finalizacao"></div>
    </div>

    <div class="order-column" data-status="pronto">
        <div class="column-header">
            <div class="column-title">
                <span class="column-dot"></span>
                <h2>Entrega</h2>
            </div>
            <span class="column-count">0</span>
        </div>
        <p class="column-hint">Prontos para entregar. Marque “Entregue” e o pedido sai do quadro.</p>
        <div class="order-list" data-status="pronto"></div>
    </div>

</section>

<!-- Modal de novo pedido -->
<div class="modal-overlay" id="order-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="order-modal-title">

        <div class="modal-header">
            <div>
                <h2 id="order-modal-title">Novo pedido</h2>
                <p>O pedido entra na coluna Aguardando.</p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                <i data-lucide="x"></i>
            </button>
        </div>

        <form id="order-form">
            <div class="form-body">

                <div class="form-group">
                    <label for="order-customer">Cliente *</label>
                    <input type="text" id="order-customer" placeholder="Nome do cliente" required maxlength="120">
                </div>

<div class="form-group">
                    <label for="order-product">Adicionar produtos *</label>
                    <div class="product-picker" id="product-picker">
                        <input type="text" id="order-product" placeholder="Buscar produto no catálogo ou digitar" maxlength="120" autocomplete="off">
                        <div class="picker-panel" id="picker-panel" hidden><div class="picker-grid" id="picker-grid"></div></div>
                    </div>
                    <select class="order-variation" id="order-variation" aria-label="Variação do produto" hidden></select>
                    <div class="order-add-line">
                        <input type="number" id="order-quantity" min="1" step="1" value="1" aria-label="Quantidade a adicionar">
                        <input type="number" id="order-unit-price" min="0" step="0.01" placeholder="Preço un. (R$)" aria-label="Preço unitário a adicionar">
                        <button type="button" class="btn-cancel" id="order-add-product"><i data-lucide="plus"></i> Adicionar</button>
                    </div>
                    <div id="order-items" class="order-items"></div>
                </div>
                <div class="form-group">
                    <label for="order-price">Valor total (R$)</label>
                    <input type="number" id="order-price" readonly placeholder="0,00">
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="order-deadline">Prazo de entrega</label>
                        <input type="date" id="order-deadline">
                    </div>

                    <div class="form-group">
                        <label for="order-payment">Forma de pagamento</label>
                        <select id="order-payment">${paymentOptionsHtml}</select>
                    </div>
                </div>

                <div class="form-group" hidden>
                    <label for="order-installments">Parcelas</label>
                    <select id="order-installments">${installmentsOptionsHtml}</select>
                </div>

                <div class="form-group">
                    <label for="order-notes">Observações</label>
                    <textarea id="order-notes" rows="3" maxlength="500"
                        placeholder="Cor, tamanho, detalhes da personalização..."></textarea>
                </div>
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary">
                    <i data-lucide="check"></i>
                    Criar pedido
                </button>
            </div>
        </form>
    </div>
</div>

<!-- Modal de confirmação de exclusão -->
<div class="modal-overlay" id="order-quote-modal" hidden>
    <div class="product-modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="order-quote-title">
        <div class="confirm-body">
            <div class="confirm-icon"><i data-lucide="file-text"></i></div>
            <h2 id="order-quote-title">Pedido criado com sucesso!</h2>
            <p>Deseja exportar um PDF com o orçamento para enviar ao cliente?</p>
        </div>
        <div class="modal-footer">
            <button type="button" class="btn-cancel" id="order-quote-no">Agora não</button>
            <button type="button" class="btn-primary" id="order-quote-yes"><i data-lucide="download"></i> Exportar PDF</button>
        </div>
    </div>
</div>

<div class="modal-overlay" id="order-delete-modal" hidden>
    <div class="product-modal confirm-modal" role="alertdialog" aria-modal="true"
        aria-labelledby="order-delete-title" aria-describedby="order-delete-text">

        <div class="confirm-body">
            <div class="confirm-icon">
                <i data-lucide="trash-2"></i>
            </div>
            <h2 id="order-delete-title">Excluir pedido?</h2>
            <p id="order-delete-text">Essa ação não pode ser desfeita. O pedido será removido do quadro.</p>
        </div>

        <div class="modal-footer">
            <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
            <button type="button" class="btn-danger" id="confirm-order-delete">
                <i data-lucide="trash-2"></i>
                Excluir
            </button>
        </div>
    </div>
</div>

<!-- Modal de edição do pedido -->
<div class="modal-overlay" id="order-edit-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="order-edit-title">

        <div class="modal-header">
            <div>
                <h2 id="order-edit-title">Editar pedido</h2>
                <p>Altere as informações do pedido.</p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                <i data-lucide="x"></i>
            </button>
        </div>

        <form id="order-edit-form">
            <div class="form-body">

                <div class="form-group">
                    <label for="edit-order-customer">Cliente *</label>
                    <input type="text" id="edit-order-customer" required maxlength="120">
                </div>

<div class="form-group">
                    <label for="edit-order-product">Adicionar produtos *</label>
                    <div class="product-picker" id="edit-product-picker">
                        <input type="text" id="edit-order-product" placeholder="Buscar produto no catálogo ou digitar" maxlength="120" autocomplete="off">
                        <div class="picker-panel" id="edit-picker-panel" hidden><div class="picker-grid" id="edit-picker-grid"></div></div>
                    </div>
                    <select class="order-variation" id="edit-order-variation" aria-label="Variação do produto" hidden></select>
                    <div class="order-add-line">
                        <input type="number" id="edit-order-quantity" min="1" step="1" value="1" aria-label="Quantidade a adicionar">
                        <input type="number" id="edit-order-unit-price" min="0" step="0.01" placeholder="Preço un. (R$)" aria-label="Preço unitário a adicionar">
                        <button type="button" class="btn-cancel" id="edit-order-add-product"><i data-lucide="plus"></i> Adicionar</button>
                    </div>
                    <div id="edit-order-items" class="order-items"></div>
                </div>
                <div class="form-group">
                    <label for="edit-order-price">Valor total (R$)</label>
                    <input type="number" id="edit-order-price" readonly placeholder="0,00">
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="edit-order-deadline">Prazo de entrega</label>
                        <input type="date" id="edit-order-deadline">
                    </div>

                    <div class="form-group">
                        <label for="edit-order-payment">Forma de pagamento</label>
                        <select id="edit-order-payment">${paymentOptionsHtml}</select>
                    </div>
                </div>

                <div class="form-group" hidden>
                    <label for="edit-order-installments">Parcelas</label>
                    <select id="edit-order-installments">${installmentsOptionsHtml}</select>
                </div>

                <div class="form-group">
                    <label for="edit-order-notes">Observações</label>
                    <textarea id="edit-order-notes" rows="3" maxlength="500"></textarea>
                </div>
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary">
                    <i data-lucide="check"></i>
                    Salvar alterações
                </button>
            </div>
        </form>
    </div>
</div>

<!-- Modal de detalhes do pedido -->
<div class="modal-overlay" id="order-detail-modal" hidden>
    <div class="product-modal order-detail-modal" role="dialog" aria-modal="true" aria-labelledby="order-detail-title">

        <div class="modal-header">
            <div>
                <span class="order-detail-number" id="order-detail-number"></span>
                <h2 id="order-detail-title"></h2>
                <p id="order-detail-created"></p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                <i data-lucide="x"></i>
            </button>
        </div>

        <div class="form-body">
            <div class="order-detail-status">
                <span class="order-detail-badge" id="order-detail-status"></span>
                <span class="order-detail-overdue" id="order-detail-overdue" hidden>
                    <i data-lucide="alarm-clock"></i>Prazo vencido
                </span>
            </div>

            <dl class="order-detail-grid">
                <div class="order-detail-item">
                    <dt>Cliente</dt>
                    <dd id="order-detail-customer"></dd>
                </div>
                <div class="order-detail-item">
                    <dt>Produto</dt>
                    <dd id="order-detail-product"></dd>
                </div>
                <div class="order-detail-item">
                    <dt>Quantidade</dt>
                    <dd id="order-detail-quantity"></dd>
                </div>
                <div class="order-detail-item">
                    <dt>Valor total</dt>
                    <dd id="order-detail-price"></dd>
                </div>
                <div class="order-detail-item">
                    <dt>Prazo de entrega</dt>
                    <dd id="order-detail-deadline"></dd>
                </div>
                <div class="order-detail-item">
                    <dt>Etapa</dt>
                    <dd id="order-detail-stage"></dd>
                </div>
                <div class="order-detail-item">
                    <dt>Pagamento</dt>
                    <dd id="order-detail-payment"></dd>
                </div>
                <div class="order-detail-item">
                    <dt>Entrega</dt>
                    <dd id="order-detail-delivery"></dd>
                </div>
            </dl>

            <div class="order-detail-item" id="order-detail-makerworld-group" hidden>
                <dt>Links do MakerWorld</dt>
                <dd><ul class="makerworld-links" id="order-detail-makerworld"></ul></dd>
            </div>

            <section class="order-detail-item order-stl" aria-labelledby="order-stl-title">
                <h3 id="order-stl-title">Arquivos STL/3MF</h3>
                <div id="order-stl-content"></div>
            </section>

            <div class="order-detail-item">
                <dt>Observações</dt>
                <dd class="order-detail-notes" id="order-detail-notes"></dd>
            </div>

            <section class="order-detail-item order-usage" aria-labelledby="order-usage-title">
                <dt id="order-usage-title">Filamento usado</dt>
                <dd>
                    <ul class="order-usage-list" id="order-usage-list"></ul>
                    <p class="order-usage-summary" id="order-usage-summary"></p>
                    <form class="order-usage-form" id="order-usage-form" novalidate>
                        <select id="order-usage-filament" aria-label="Carretel" required></select>
                        <input type="number" id="order-usage-grams" min="1" step="1" inputmode="numeric"
                            placeholder="Gramas" aria-label="Gramas usados" required>
                        <button type="submit" class="btn-primary" id="order-usage-submit">
                            <i data-lucide="minus-circle"></i> Descontar
                        </button>
                    </form>
                    <p class="order-usage-error" id="order-usage-error" role="alert" hidden></p>
                </dd>
            </section>
        </div>

        <div class="modal-footer">
            <button type="button" class="btn-cancel" data-close-modal>Fechar</button>
            <button type="button" class="btn-primary" id="order-detail-export-pdf">
                <i data-lucide="download"></i> Exportar PDF
            </button>
        </div>
    </div>
</div>
        `;
    lucide.createIcons();
    initOrdersPage();
}

function financePage() {
    removeClasses()
    setCurrentRoute("financeiro");
    financeLink.classList.add("active")
    financeLink.setAttribute("aria-current", "page")

    content.innerHTML = `
<header class="page-header">
    <div>
        <h1>Financeiro</h1>
        <p>Quanto entrou, quanto saiu e quanto sobrou.</p>
    </div>

    <div class="finance-header-actions">
        <button type="button" class="btn-cancel" id="finance-export-pdf">
            <i data-lucide="download"></i>
            Exportar PDF
        </button>
        <button type="button" class="btn-primary" id="new-finance-entry">
            <i data-lucide="plus"></i>
            Novo lançamento
        </button>
    </div>
</header>

<!-- Período: vale para o resumo e para a lista de lançamentos -->
<div class="finance-period-bar">
    <label for="finance-period">Mostrando:</label>
    <select id="finance-period">
        <option value="month">Este mês</option>
        <option value="last-month">Mês passado</option>
        <option value="year">Este ano</option>
        <option value="all">Todo o período</option>
    </select>
    <button type="button" class="finance-eye-btn" id="finance-toggle-values" aria-pressed="false"
        aria-label="Mostrar valores" title="Mostrar valores">
        <i data-lucide="eye"></i>
    </button>
</div>

<!-- Resumo do período (mesmo visual dos cards da Visão geral) -->
<section class="stats-grid overview-stats is-masked" id="finance-summary" aria-label="Resumo do período">
    <div class="stat-card overview-stat finance-income-card">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="trending-up"></i></span>
            <span class="overview-stat-label">Receitas</span>
        </div>
        <strong class="overview-stat-value" id="finance-income">R$ 0,00</strong>
        <small class="overview-stat-caption">Dinheiro que entrou</small>
        <small class="finance-projected" id="finance-income-projected" hidden>Com o que falta receber: <strong>R$ 0,00</strong></small>
    </div>

    <div class="stat-card overview-stat finance-expense-card">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="trending-down"></i></span>
            <span class="overview-stat-label">Despesas</span>
        </div>
        <strong class="overview-stat-value" id="finance-expense">R$ 0,00</strong>
        <small class="overview-stat-caption">Dinheiro que saiu</small>
    </div>

    <div class="stat-card overview-stat finance-profit-card" id="finance-profit-card">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="wallet"></i></span>
            <span class="overview-stat-label">Lucro</span>
        </div>
        <strong class="overview-stat-value" id="finance-profit">R$ 0,00</strong>
        <small class="overview-stat-caption">Lucro das vendas, sem descontar despesas</small>
    </div>
</section>

<!-- A receber: pedidos ainda não pagos (não depende do período) -->
<section class="products-section overview-section">
    <div class="overview-section-header">
        <div>
            <h2>Falta receber</h2>
            <p>Pedidos que ainda não foram pagos. Crédito e parcelado ficam em Parcelas dos pedidos.</p>
        </div>
        <div class="receivables-total">
            <span>Total</span>
            <strong id="finance-receivable-total">R$ 0,00</strong>
        </div>
    </div>
    <div id="finance-receivables" aria-live="polite"></div>
</section>

<!-- Lançamentos -->
<section class="products-section overview-section">
    <div class="overview-section-header">
        <div>
            <h2>Lançamentos</h2>
            <p>Tudo o que entrou e saiu no período escolhido lá em cima.</p>
        </div>
    </div>

    <div class="filters">
        <div class="search-box">
            <i data-lucide="search"></i>
            <input type="search" id="finance-search" placeholder="Buscar lançamentos..." aria-label="Buscar lançamentos">
        </div>

        <select id="finance-type-filter" aria-label="Tipo de lançamento">
            <option value="">Receitas e despesas</option>
            <option value="receita">Só receitas</option>
            <option value="despesa">Só despesas</option>
        </select>
    </div>

    <div id="finance-list"></div>

    <div class="table-footer">
        <span id="finance-count" role="status"></span>
        <nav id="finance-pagination" class="finance-pagination" aria-label="Páginas dos lançamentos" hidden>
            <button type="button" class="btn-cancel" id="finance-previous-page" data-page-step="-1" disabled>Anterior</button>
            <span id="finance-page-status" role="status"></span>
            <button type="button" class="btn-cancel" id="finance-next-page" data-page-step="1">Próxima</button>
        </nav>
    </div>
</section>

<!-- Parcelas dos pedidos no crédito -->
<section class="products-section overview-section">
    <div class="overview-section-header">
        <div>
            <h2>Parcelas dos pedidos</h2>
            <p>Pedidos pagos no crédito ou parcelados. Cada parcela paga já entra como receita.</p>
        </div>
    </div>
    <div id="finance-order-installments" aria-live="polite"></div>
</section>
<div class="modal-overlay" id="installments-modal" hidden>
  <div class="product-modal" role="dialog" aria-modal="true" aria-label="Gerenciar parcelas">
    <div class="modal-header"><div><h2>Gerenciar parcelas</h2><p></p></div><button type="button" class="icon-button" data-close-installments aria-label="Fechar"><i data-lucide="x"></i></button></div>
    <div class="form-body" id="installments-list"></div>
  </div>
</div>
<!-- Modal de novo / editar lançamento -->
<div class="modal-overlay" id="finance-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="finance-modal-title">

        <div class="modal-header">
            <div>
                <h2 id="finance-modal-title">Novo lançamento</h2>
                <p>Registre uma despesa ou uma receita avulsa.</p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                <i data-lucide="x"></i>
            </button>
        </div>

        <form id="finance-form">
            <div class="form-body">

                <div class="form-grid">
                    <div class="form-group">
                        <label for="finance-type">Tipo *</label>
                        <select id="finance-type" required>
                            <option value="despesa">Despesa</option>
                            <option value="receita">Receita</option>
                        </select>
                    </div>

                    <div class="form-group">
                        <label for="finance-category">Categoria *</label>
                        <select id="finance-category" required></select>
                    </div>
                </div>

                <div class="form-group">
                    <label for="finance-description">Descrição *</label>
                    <input type="text" id="finance-description" placeholder="Ex: Filamento PLA preto 1kg"
                        required maxlength="255" autocomplete="off">
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="finance-amount">Valor (R$) *</label>
                        <input type="number" id="finance-amount" min="0.01" step="0.01" placeholder="0,00" required>
                    </div>

                    <div class="form-group">
                        <label for="finance-date">Data *</label>
                        <input type="date" id="finance-date" required>
                    </div>
                </div>

                <div class="form-group" id="finance-payment-group" hidden>
                    <label for="finance-payment">Forma de pagamento</label>
                    <select id="finance-payment">${paymentOptionsHtml}</select>
                </div>

                <div class="form-group" id="finance-installments-group" hidden>
                    <label for="finance-installments">Parcelas</label>
                    <select id="finance-installments">${installmentsOptionsHtml}</select>
                </div>
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary">
                    <i data-lucide="check"></i>
                    Salvar lançamento
                </button>
            </div>
        </form>
    </div>
</div>

<!-- Modal de confirmação de exclusão -->
<div class="modal-overlay" id="finance-delete-modal" hidden>
    <div class="product-modal confirm-modal" role="alertdialog" aria-modal="true"
        aria-labelledby="finance-delete-title" aria-describedby="finance-delete-text">

        <div class="confirm-body">
            <div class="confirm-icon">
                <i data-lucide="trash-2"></i>
            </div>
            <h2 id="finance-delete-title">Excluir lançamento?</h2>
            <p id="finance-delete-text">Essa ação não pode ser desfeita. O valor deixa de contar no resumo.</p>
        </div>

        <div class="modal-footer">
            <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
            <button type="button" class="btn-danger" id="confirm-finance-delete">
                <i data-lucide="trash-2"></i>
                Excluir
            </button>
        </div>
    </div>
</div>
    `;
    lucide.createIcons();
    initFinancePage(); // definida no finance.js
}

function budgetsPage() {
    removeClasses()
    setCurrentRoute("orcamentos");
    budgetsLink.classList.add("active")
    budgetsLink.setAttribute("aria-current", "page")

    content.innerHTML = `
<header class="page-header">
    <div>
        <h1>Orçamentos</h1>
        <p>Pedidos de orçamento que precisamos montar e enviar aos clientes.</p>
    </div>

    <button type="button" class="btn-primary" id="new-budget">
        <i data-lucide="plus"></i>
        Novo orçamento
    </button>
</header>

<!-- Indicadores -->
<section class="stats-grid overview-stats budget-stats" aria-label="Resumo dos orçamentos">
    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="file-pen-line"></i></span>
            <span class="overview-stat-label">A fazer</span>
        </div>
        <strong class="overview-stat-value" id="budget-stat-pending">0</strong>
        <small class="overview-stat-caption">Para montar e enviar</small>
    </div>

    <div class="stat-card overview-stat budget-stat-late">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="alarm-clock"></i></span>
            <span class="overview-stat-label">Atrasados para envio</span>
        </div>
        <strong class="overview-stat-value" id="budget-stat-late">0</strong>
        <small class="overview-stat-caption">Passaram do prazo de envio</small>
    </div>

    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="send"></i></span>
            <span class="overview-stat-label">Aguardando resposta</span>
        </div>
        <strong class="overview-stat-value" id="budget-stat-sent">0</strong>
        <small class="overview-stat-caption">Enviados, sem resposta do cliente</small>
    </div>

    <div class="stat-card overview-stat">
        <div class="overview-stat-top">
            <span class="overview-stat-icon"><i data-lucide="hand-coins"></i></span>
            <span class="overview-stat-label">Valor em negociação</span>
        </div>
        <strong class="overview-stat-value" id="budget-stat-value">R$ 0,00</strong>
        <small class="overview-stat-caption">Soma dos orçamentos em aberto</small>
    </div>
</section>

<section class="products-section">
    <div class="budget-toolbar">
        <div class="budget-tabs" role="tablist" aria-label="Filtrar orçamentos por situação" id="budget-tabs">
            <button type="button" role="tab" class="budget-tab" data-filter="pendente" aria-selected="true">A fazer <span class="budget-tab-count" data-count="pendente">0</span></button>
            <button type="button" role="tab" class="budget-tab" data-filter="enviado" aria-selected="false">Enviados <span class="budget-tab-count" data-count="enviado">0</span></button>
            <button type="button" role="tab" class="budget-tab" data-filter="aprovado" aria-selected="false">Aprovados <span class="budget-tab-count" data-count="aprovado">0</span></button>
            <button type="button" role="tab" class="budget-tab" data-filter="recusado" aria-selected="false">Recusados <span class="budget-tab-count" data-count="recusado">0</span></button>
            <button type="button" role="tab" class="budget-tab" data-filter="todos" aria-selected="false">Todos <span class="budget-tab-count" data-count="todos">0</span></button>
        </div>

        <div class="search-box">
            <i data-lucide="search"></i>
            <input type="search" id="search-budgets" aria-label="Buscar orçamentos" placeholder="Buscar por cliente, produto ou número (ex: ORC-004)...">
        </div>
    </div>

    <div id="budgets-list" class="budgets-grid" aria-live="polite"></div>
</section>

<!-- Modal de novo / editar orçamento -->
<div class="modal-overlay" id="budget-modal" hidden>
    <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="budget-modal-title">

        <div class="modal-header">
            <div>
                <h2 id="budget-modal-title">Novo orçamento</h2>
                <p id="budget-modal-subtitle">Adicione os produtos; os valores podem ser definidos depois.</p>
            </div>
            <button type="button" class="icon-button" data-close-modal aria-label="Fechar">
                <i data-lucide="x"></i>
            </button>
        </div>

        <form id="budget-form">
            <div class="form-body">

                <div class="form-grid">
                    <div class="form-group">
                        <label for="budget-customer">Cliente *</label>
                        <input type="text" id="budget-customer" placeholder="Nome do cliente" required maxlength="120">
                    </div>

                    <div class="form-group">
                        <label for="budget-contact">Contato</label>
                        <input type="text" id="budget-contact" placeholder="WhatsApp, e-mail ou @instagram" maxlength="120">
                    </div>
                </div>

                <div class="form-group" role="group" aria-labelledby="budget-items-title">
                    <span class="budget-items-title" id="budget-items-title">Produtos *</span>
                    <div class="budget-old-request" id="budget-old-request" hidden>
                        <strong>Pedido original do cliente</strong>
                        <p id="budget-old-request-text"></p>
                    </div>
                    <div class="budget-items" id="budget-items"></div>
                    <button type="button" class="btn-cancel budget-add-item" id="budget-add-item">
                        <i data-lucide="plus"></i>
                        Adicionar produto
                    </button>
                </div>

                <div class="form-group">
                    <label for="budget-images-input">Imagens de referência</label>
                    <label class="upload-area budget-upload" id="budget-upload-area" for="budget-images-input">
                        <i data-lucide="image-plus"></i>
                        <strong>Adicionar imagens</strong>
                        <span>Arraste ou clique para selecionar · PNG, JPG ou WebP até 2 MB · máx. 8</span>
                        <input type="file" id="budget-images-input" accept="image/png,image/jpeg,image/webp" multiple hidden>
                    </label>
                    <div class="budget-thumbs" id="budget-thumbs"></div>
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="budget-price">Valor total do orçamento</label>
                        <input type="text" id="budget-price" placeholder="A definir" readonly>
                    </div>

                    <div class="form-group">
                        <label for="budget-due">Enviar orçamento até</label>
                        <input type="date" id="budget-due">
                    </div>
                </div>

                <div class="form-grid">
                    <div class="form-group">
                        <label for="budget-payment">Forma de pagamento</label>
                        <select id="budget-payment">${paymentOptionsHtml}</select>
                    </div>

                    <div class="form-group">
                        <label for="budget-installments">Parcelas</label>
                        <select id="budget-installments">${installmentsOptionsHtml}</select>
                    </div>
                </div>

                <div class="form-group">
                    <label for="budget-notes">Observações (saem no PDF)</label>
                    <textarea id="budget-notes" rows="3" maxlength="500"
                        placeholder="Ex: prazo de produção de 7 dias úteis após aprovação"></textarea>
                </div>
            </div>

            <div class="modal-footer">
                <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
                <button type="submit" class="btn-primary" id="budget-submit">
                    <i data-lucide="check"></i>
                    Salvar orçamento
                </button>
            </div>
        </form>
    </div>
</div>

<!-- Modal: aprovar e converter em pedido -->
<div class="modal-overlay" id="budget-convert-modal" hidden>
    <div class="product-modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="budget-convert-title">
        <div class="confirm-body">
            <div class="confirm-icon budget-confirm-success"><i data-lucide="badge-check"></i></div>
            <h2 id="budget-convert-title">Cliente aprovou?</h2>
            <p id="budget-convert-text">O orçamento vira um pedido na coluna Aguardando.</p>
            <div class="form-group budget-convert-deadline">
                <label for="budget-convert-deadline">Prazo de entrega do pedido</label>
                <input type="date" id="budget-convert-deadline">
            </div>
        </div>
        <div class="modal-footer">
            <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
            <button type="button" class="btn-primary" id="confirm-budget-convert">
                <i data-lucide="clipboard-check"></i>
                Criar pedido
            </button>
        </div>
    </div>
</div>

<!-- Modal: excluir orçamento -->
<div class="modal-overlay" id="budget-delete-modal" hidden>
    <div class="product-modal confirm-modal" role="alertdialog" aria-modal="true"
        aria-labelledby="budget-delete-title" aria-describedby="budget-delete-text">
        <div class="confirm-body">
            <div class="confirm-icon"><i data-lucide="trash-2"></i></div>
            <h2 id="budget-delete-title">Excluir orçamento?</h2>
            <p id="budget-delete-text">Essa ação não pode ser desfeita. Pedidos já criados a partir dele continuam no quadro.</p>
        </div>
        <div class="modal-footer">
            <button type="button" class="btn-cancel" data-close-modal>Cancelar</button>
            <button type="button" class="btn-danger" id="confirm-budget-delete">
                <i data-lucide="trash-2"></i>
                Excluir
            </button>
        </div>
    </div>
</div>
`;

    initBudgetsPage(); // definida no budgets.js
}
