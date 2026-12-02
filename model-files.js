const MODEL_FILES_API = "/api/arquivos-3d";

async function modelFileRequest(url, options, fallback) {
    const response = await apiFetch(url, options);
    if (!response.ok) {
        const { erro, error } = await response.json().catch(() => ({}));
        throw new Error(erro || error || fallback);
    }
    return response;
}

function modelFileUrl(file) {
    return `${MODEL_FILES_API}/produtos/${file.product_id ?? "avulsos"}/${file.id}`;
}

async function downloadModelFile(file, partSize, status) {
    const url = modelFileUrl(file);
    const parts = [];
    const total = Math.ceil(file.size_bytes / partSize);
    for (let index = 0; index < total; index++) {
        status.textContent = `Baixando ${file.name} (${index + 1}/${total})…`;
        const response = await modelFileRequest(`${url}/partes/${index}`, undefined, "Não foi possível baixar o arquivo.");
        parts.push(await response.blob());
    }
    const objectUrl = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = file.name;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    status.textContent = `Download de ${file.name} pronto.`;
}

function formatModelFileSize(bytes) {
    return bytes >= 1024 * 1024
        ? `${(bytes / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`
        : `${Math.max(1, Math.ceil(bytes / 1024)).toLocaleString("pt-BR")} KB`;
}

async function loadOrderStl(orderId, modal) {
    const region = modal.querySelector("#order-stl-content");
    const status = document.createElement("p");
    status.className = "model-files-note";
    status.setAttribute("role", "status");
    const list = document.createElement("ul");
    list.className = "order-stl-list";
    region.replaceChildren(status, list);
    status.textContent = "Carregando arquivos…";
    try {
        const response = await modelFileRequest(`${MODEL_FILES_API}/pedidos/${orderId}`, undefined,
            "Não foi possível carregar os arquivos STL.");
        const { files, partSize } = await response.json();
        if (!list.isConnected || modal.hidden) return;
        status.textContent = files.length ? "" : "Nenhum arquivo STL/3MF vinculado aos produtos deste pedido.";
        status.classList.toggle("is-empty", !files.length);
        for (const file of files) {
            const row = document.createElement("li");
            row.innerHTML = `
                <div class="model-files-info">
                    <span class="model-file-icon" aria-hidden="true"><i data-lucide="file-box"></i></span>
                    <div><strong></strong><small></small></div>
                </div>
                <button type="button" class="btn-cancel"><i data-lucide="download"></i>Baixar</button>`;
            row.querySelector("strong").textContent = file.name;
            row.querySelector("small").textContent = `${file.product_name} · ${formatModelFileSize(file.size_bytes)}`;
            const button = row.querySelector("button");
            button.setAttribute("aria-label", `Baixar ${file.name} de ${file.product_name}`);
            button.addEventListener("click", async () => {
                const buttons = list.querySelectorAll("button");
                buttons.forEach(control => { control.disabled = true; });
                try {
                    await downloadModelFile(file, partSize, status);
                } catch (failure) {
                    status.textContent = failure.message;
                    status.classList.add("is-error");
                } finally {
                    buttons.forEach(control => { control.disabled = false; });
                }
            });
            list.append(row);
        }
        lucide.createIcons();
    } catch (failure) {
        status.textContent = failure.message;
        status.classList.add("is-error");
    }
}

async function modelFilesPage() {
    removeClasses();
    setCurrentRoute("arquivos-stl-3mf");
    const link = document.querySelector(".linkModelFiles");
    link.classList.add("active");
    link.setAttribute("aria-current", "page");

    content.innerHTML = `
        <header class="page-header">
            <div>
                <h1>Arquivos STL/3MF</h1>
                <p>Guarde e baixe os arquivos de impressão de cada produto ou arquivos avulsos.</p>
            </div>
        </header>
        <section class="model-files-panel" aria-label="Biblioteca de arquivos de impressão">
            <fieldset class="model-files-target">
                <legend>Onde guardar</legend>
                <label><input type="radio" name="model-files-target" value="produto" checked><i data-lucide="package" aria-hidden="true"></i>Em um produto</label>
                <label><input type="radio" name="model-files-target" value="avulsos"><i data-lucide="file-plus" aria-hidden="true"></i>Avulso, sem produto</label>
            </fieldset>
            <div class="form-group" id="model-files-product-group">
                <label for="model-files-product">Produto para envio</label>
                <button type="button" class="btn-cancel model-files-picker-trigger" id="model-files-product"
                    aria-haspopup="dialog" aria-controls="model-files-picker" disabled>
                    <span>Carregando produtos…</span><i data-lucide="chevron-down" aria-hidden="true"></i>
                </button>
            </div>
            <form id="model-files-upload" hidden>
                <div class="form-group">
                    <label for="model-files-input">Selecionar arquivos</label>
                    <input id="model-files-input" type="file" accept=".stl,.3mf" multiple required aria-describedby="model-files-limit">
                </div>
                <button type="submit" class="btn-primary"><i data-lucide="upload"></i>Enviar arquivos</button>
                <p id="model-files-limit" class="model-files-note"></p>
            </form>
            <progress id="model-files-progress" class="model-files-progress" max="100" value="0" hidden aria-label="Progresso do envio"></progress>
            <p id="model-files-status" class="model-files-note" role="status"></p>
            <p id="model-files-error" class="model-files-error" role="alert"></p>
        </section>
        <section class="model-files-results" aria-labelledby="model-files-results-title">
            <div class="model-files-results-head">
                <h2 id="model-files-results-title">Todos os arquivos <span id="model-files-count" class="model-files-count"></span></h2>
                <div class="model-files-search">
                    <i data-lucide="search" aria-hidden="true"></i>
                    <input type="search" id="model-files-filter" placeholder="Buscar por arquivo ou produto"
                        aria-label="Buscar arquivos" autocomplete="off">
                </div>
            </div>
            <p id="model-files-list-status" class="model-files-note" role="status"></p>
            <section class="model-files-group" aria-labelledby="model-files-products-title">
                <h3 id="model-files-products-title"><i data-lucide="package" aria-hidden="true"></i>Arquivos de produtos <span class="model-files-count" data-count="produtos"></span></h3>
                <p class="model-files-note" data-empty="produtos"></p>
                <ul id="model-files-list" class="model-files-list"></ul>
            </section>
            <section class="model-files-group" aria-labelledby="model-files-loose-title">
                <h3 id="model-files-loose-title"><i data-lucide="file-plus" aria-hidden="true"></i>Arquivos avulsos <span class="model-files-count" data-count="avulsos"></span></h3>
                <p class="model-files-note" data-empty="avulsos"></p>
                <ul id="model-files-loose-list" class="model-files-list"></ul>
            </section>
        </section>
        <div class="modal-overlay" id="model-files-picker" hidden>
            <div class="product-modal" role="dialog" aria-modal="true" aria-labelledby="model-files-picker-title">
                <header class="modal-header">
                    <h2 id="model-files-picker-title">Selecione um produto</h2>
                    <button type="button" class="icon-button" aria-label="Fechar" data-close-modal><i data-lucide="x"></i></button>
                </header>
                <div class="model-files-picker-body">
                    <div class="form-group">
                        <label for="model-files-product-search">Buscar produto</label>
                        <input type="search" id="model-files-product-search" autocomplete="off" data-autofocus>
                    </div>
                    <div class="picker-grid"></div>
                </div>
            </div>
        </div>
    `;
    lucide.createIcons();

    const root = content.querySelector(".model-files-panel");
    const product = root.querySelector("#model-files-product");
    const uploadForm = root.querySelector("#model-files-upload");
    const fileInput = root.querySelector("#model-files-input");
    const limit = root.querySelector("#model-files-limit");
    const status = root.querySelector("#model-files-status");
    const error = root.querySelector("#model-files-error");
    const progress = root.querySelector("#model-files-progress");
    const results = content.querySelector(".model-files-results");
    const filter = results.querySelector("#model-files-filter");
    const count = results.querySelector("#model-files-count");
    const listStatus = results.querySelector("#model-files-list-status");
    const list = results.querySelector("#model-files-list");
    const looseList = results.querySelector("#model-files-loose-list");
    const productGroup = root.querySelector("#model-files-product-group");
    const targets = root.querySelectorAll('input[name="model-files-target"]');
    const picker = content.querySelector("#model-files-picker");
    const search = picker.querySelector("input");
    const grid = picker.querySelector(".picker-grid");
    let catalog = [];
    let selectedProduct = null;
    let looseTarget = false;
    let partSize;
    let maxSize;
    let busy = false;
    let allFiles = [];

    function setBusy(value) {
        busy = value;
        for (const control of uploadForm.querySelectorAll("input, button")) control.disabled = value;
        for (const control of results.querySelectorAll(".model-files-list button")) control.disabled = value;
        for (const control of targets) control.disabled = value;
        product.disabled = value || !catalog.length || !partSize;
    }

    async function loadFiles() {
        listStatus.textContent = "Carregando arquivos…";
        try {
            const response = await modelFileRequest(`${MODEL_FILES_API}/arquivos`, undefined, "Não foi possível carregar os arquivos.");
            const data = await response.json();
            if (!root.isConnected) return;
            ({ partSize, maxSize } = data);
            limit.textContent = `Formatos STL e 3MF. Até ${maxSize / (1024 * 1024)} MB por arquivo.`;
            allFiles = data.files;
            renderFiles();
        } catch (failure) {
            listStatus.textContent = failure.message;
            listStatus.classList.add("is-error");
        } finally {
            product.disabled = busy || !catalog.length || !partSize;
        }
    }

    function fileCard(file) {
        const row = document.createElement("li");
        row.className = "model-file-card";
        row.innerHTML = `
            <div class="model-files-info">
                <span class="model-file-icon"><i data-lucide="file-box" aria-hidden="true"></i></span>
                <span class="model-file-format"></span>
            </div>
            <div><strong></strong><small class="model-file-product"></small><small class="model-file-size"></small></div>
            <div class="model-files-actions">
                <button type="button" class="btn-cancel"><i data-lucide="download"></i>Baixar</button>
                <button type="button" class="btn-cancel model-file-delete"><i data-lucide="trash-2"></i>Excluir</button>
            </div>
        `;
        row.querySelector("strong").textContent = file.name;
        const format = file.name.split(".").pop().toUpperCase();
        row.querySelector(".model-file-format").textContent = format;
        row.querySelector(".model-file-format").dataset.format = format;
        row.querySelector(".model-file-product").textContent = file.product_name ?? "Sem produto";
        row.querySelector(".model-file-size").textContent = formatModelFileSize(file.size_bytes);
        const [download, remove] = row.querySelectorAll("button");
        download.setAttribute("aria-label", `Baixar ${file.name}`);
        remove.setAttribute("aria-label", `Excluir ${file.name}`);
        download.disabled = remove.disabled = busy;
        download.addEventListener("click", () => downloadFile(file));
        remove.addEventListener("click", () => deleteFile(file));
        return row;
    }

    function renderFiles() {
        listStatus.classList.remove("is-error");
        listStatus.textContent = "";
        const term = filter.value.trim().toLowerCase();
        const matches = term
            ? allFiles.filter(file => `${file.name} ${file.product_name ?? "avulso sem produto"}`.toLowerCase().includes(term))
            : allFiles;
        count.textContent = allFiles.length ? `(${matches.length}${term ? ` de ${allFiles.length}` : ""})` : "";
        const groups = [
            { key: "produtos", target: list, loose: false, empty: "Nenhum arquivo vinculado a produtos." },
            { key: "avulsos", target: looseList, loose: true, empty: "Nenhum arquivo avulso. Escolha “Avulso, sem produto” acima para enviar." },
        ];
        for (const group of groups) {
            const all = allFiles.filter(file => (file.product_id == null) === group.loose);
            const files = matches.filter(file => (file.product_id == null) === group.loose);
            results.querySelector(`[data-count="${group.key}"]`).textContent = all.length
                ? `(${files.length}${term ? ` de ${all.length}` : ""})` : "";
            results.querySelector(`[data-empty="${group.key}"]`).textContent = files.length ? ""
                : all.length ? "Nenhum arquivo encontrado para essa busca." : group.empty;
            group.target.replaceChildren(...files.map(fileCard));
        }
        lucide.createIcons();
    }
    filter.addEventListener("input", renderFiles);

    async function downloadFile(file) {
        setBusy(true);
        error.textContent = "";
        try {
            await downloadModelFile(file, partSize, status);
        } catch (failure) {
            status.textContent = "";
            error.textContent = failure.message;
        } finally {
            setBusy(false);
        }
    }

    async function deleteFile(file) {
        const confirmed = await v3dConfirm({
            title: "Excluir arquivo?",
            message: file.product_name
                ? `“${file.name}” será removido de ${file.product_name}. Essa ação não pode ser desfeita.`
                : `O arquivo avulso “${file.name}” será removido. Essa ação não pode ser desfeita.`,
            confirmText: "Excluir",
            tone: "danger",
        });
        if (!confirmed) return;
        setBusy(true);
        error.textContent = "";
        status.textContent = "Excluindo arquivo…";
        try {
            await modelFileRequest(modelFileUrl(file), { method: "DELETE" }, "Não foi possível excluir o arquivo.");
            await loadFiles();
            status.textContent = "Arquivo excluído.";
        } catch (failure) {
            status.textContent = "";
            error.textContent = failure.message;
        } finally {
            setBusy(false);
        }
    }

    function renderPicker() {
        renderProductPickerCards(grid, catalog, search.value, "Nenhum produto encontrado.");
    }
    product.addEventListener("click", () => {
        search.value = "";
        renderPicker();
        picker.hidden = false;
    });
    picker.addEventListener("click", event => {
        if (event.target === picker || event.target.closest("[data-close-modal]")) picker.hidden = true;
    });
    search.addEventListener("input", renderPicker);
    for (const target of targets) {
        target.addEventListener("change", () => {
            if (!target.checked) return;
            looseTarget = target.value === "avulsos";
            productGroup.hidden = looseTarget;
            uploadForm.reset();
            uploadForm.hidden = !looseTarget && !selectedProduct;
            status.textContent = error.textContent = "";
        });
    }
    grid.addEventListener("click", event => {
        const card = event.target.closest(".picker-card");
        const item = catalog.find(candidate => String(candidate.id) === card?.dataset.id);
        if (!item) return;
        if (selectedProduct?.id !== item.id) uploadForm.reset();
        selectedProduct = item;
        product.querySelector("span").textContent = item.name;
        uploadForm.hidden = false;
        status.textContent = error.textContent = "";
        picker.hidden = true;
    });

    uploadForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy || (!looseTarget && !selectedProduct) || !fileInput.files.length) return;
        const files = Array.from(fileInput.files);
        error.textContent = status.textContent = "";
        const invalid = files.find((file) => !/\.(stl|3mf)$/i.test(file.name) || !file.size || file.size > maxSize);
        if (invalid) {
            error.textContent = `“${invalid.name}” deve ser um arquivo STL ou 3MF de até ${maxSize / (1024 * 1024)} MB.`;
            return;
        }

        const url = `${MODEL_FILES_API}/produtos/${looseTarget ? "avulsos" : selectedProduct.id}`;
        setBusy(true);
        let sent = 0;
        try {
            for (const file of files) {
                const total = Math.ceil(file.size / partSize);
                status.textContent = `Preparando envio de ${file.name}…`;
                const response = await modelFileRequest(url, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: file.name, size: file.size }),
                }, "Não foi possível iniciar o envio.");
                const { id } = await response.json();
                progress.hidden = false;
                progress.value = 0;
                for (let index = 0; index < total; index++) {
                    status.textContent = `Enviando ${file.name} (${index + 1}/${total})…`;
                    await modelFileRequest(`${url}/${id}/partes/${index}`, {
                        method: "PUT",
                        headers: { "Content-Type": "application/octet-stream" },
                        body: file.slice(index * partSize, (index + 1) * partSize),
                    }, "Não foi possível enviar o arquivo.");
                    progress.value = Math.round(((index + 1) / total) * 100);
                }
                sent++;
            }
        } catch (failure) {
            error.textContent = `Erro ao enviar “${files[sent].name}”. ${failure.message}`;
        } finally {
            progress.hidden = true;
            uploadForm.reset();
            await loadFiles();
            status.textContent = sent ? (sent === 1 ? "1 arquivo enviado." : `${sent} arquivos enviados.`) : "";
            setBusy(false);
        }
    });

    const loadingFiles = loadFiles();
    try {
        const response = await modelFileRequest(API_URL, undefined, "Não foi possível carregar os produtos.");
        catalog = await response.json();
        product.querySelector("span").textContent = catalog.length ? "Selecione um produto" : "Nenhum produto cadastrado";
        await loadingFiles;
        product.disabled = !catalog.length || !partSize;
    } catch (failure) {
        product.querySelector("span").textContent = "Produtos indisponíveis";
        error.textContent = failure.message;
    }
}
