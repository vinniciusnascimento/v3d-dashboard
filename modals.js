/* ============================================================
   Modais: comportamento comum a todos
   ------------------------------------------------------------
   Cada página abre e fecha seus modais mudando o atributo
   "hidden" do .modal-overlay. Este arquivo observa essas
   mudanças e cuida do que vale para todos eles:
   - foco: entra no modal, fica preso nele e volta ao botão
     que abriu quando ele fecha;
   - a página de trás não rola com um modal aberto;
   - formulário com alterações não fecha sem perguntar
     (clique fora ou Esc);
   - um clique que começou dentro do modal e terminou fora
     (ex.: selecionando texto) não fecha o modal;
   - v3dConfirm() e alert() com o visual do painel.
   ============================================================ */

(function () {
    const FOCUSABLE = [
        "a[href]", "button:not([disabled])", "input:not([disabled]):not([type=hidden])",
        "select:not([disabled])", "textarea:not([disabled])", "[tabindex]:not([tabindex='-1'])",
    ].join(",");

    let pressStartedOn = null;     // onde começou o último clique/toque
    document.addEventListener("pointerdown", (event) => { pressStartedOn = event.target; }, true);

    let lastOutsideFocus = null;   // último elemento focado fora de um modal aberto
    document.addEventListener("focusin", (event) => {
        if (!event.target.closest?.(".modal-overlay:not([hidden])")) lastOutsideFocus = event.target;
    }, true);

    const openStack = [];
    const openers = new WeakMap(); // overlay -> elemento que tinha o foco antes

    const isOverlay = (el) => el instanceof HTMLElement && el.classList.contains("modal-overlay");
    const isOpen = (el) => el.isConnected && !el.hidden;
    const topOverlay = () => openStack[openStack.length - 1] || null;

    function visibleFocusables(container) {
        return [...container.querySelectorAll(FOCUSABLE)].filter((el) => {
            if (el.closest("[hidden]")) return false;
            const rect = el.getBoundingClientRect();
            return rect.width > 0 || rect.height > 0;
        });
    }

    function initialFocusTarget(overlay) {
        const dialog = overlay.querySelector("[role=dialog], [role=alertdialog]") || overlay;
        const explicit = dialog.querySelector("[autofocus], [data-autofocus]");
        if (explicit) return explicit;

        // Confirmações destrutivas: o foco começa no "Cancelar", nunca no "Excluir"
        if (dialog.getAttribute("role") === "alertdialog") {
            return dialog.querySelector(".btn-cancel, [data-close-modal]") || visibleFocusables(dialog)[0];
        }

        const field = visibleFocusables(dialog).find((el) =>
            el.matches("input, select, textarea") && !el.closest(".modal-header"));
        return field || visibleFocusables(dialog)[0] || dialog;
    }

    function onOpen(overlay) {
        if (openStack.includes(overlay)) return;
        // A página pode já ter focado um campo do modal antes deste aviso chegar;
        // no toque, o botão às vezes nem recebe foco. Por isso guarda o último
        // elemento focado (ou tocado) fora dos modais.
        let active = document.activeElement;
        if (!active || active === document.body || overlay.contains(active)) {
            active = lastOutsideFocus?.isConnected ? lastOutsideFocus : pressStartedOn?.closest?.(FOCUSABLE) || null;
        }
        if (active && !overlay.contains(active)) openers.set(overlay, active);
        openStack.push(overlay);
        delete overlay.dataset.dirty;
        document.documentElement.classList.add("modal-open");

        // Espera a página terminar de preencher o modal (ela pode focar um campo por conta própria)
        // (setTimeout e não requestAnimationFrame: este para quando a aba está em segundo plano)
        setTimeout(() => {
            if (!isOpen(overlay) || overlay.contains(document.activeElement)) return;
            const target = initialFocusTarget(overlay);
            if (target === overlay.firstElementChild && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
            target?.focus({ preventScroll: true });
        }, 30);
    }

    function onClose(overlay) {
        const index = openStack.indexOf(overlay);
        if (index === -1) return;
        openStack.splice(index, 1);
        delete overlay.dataset.dirty;
        if (!openStack.length) document.documentElement.classList.remove("modal-open");

        const opener = openers.get(overlay);
        openers.delete(overlay);
        const focusLost = !document.activeElement || document.activeElement === document.body || overlay.contains(document.activeElement);
        if (opener?.isConnected && focusLost) opener.focus({ preventScroll: true });
        else if (focusLost && topOverlay()) initialFocusTarget(topOverlay())?.focus({ preventScroll: true });
    }

    function sync(el) {
        if (!isOverlay(el)) return;
        if (isOpen(el)) onOpen(el); else onClose(el);
    }

    new MutationObserver((mutations) => {
        for (const m of mutations) {
            if (m.type === "attributes") { sync(m.target); continue; }
            m.addedNodes.forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                sync(node);
                node.querySelectorAll?.(".modal-overlay").forEach(sync);
            });
            m.removedNodes.forEach((node) => {
                if (!(node instanceof HTMLElement)) return;
                [node, ...(node.querySelectorAll?.(".modal-overlay") || [])].filter(isOverlay).forEach(onClose);
            });
        }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });

    document.querySelectorAll(".modal-overlay").forEach(sync);

    /* ---------- alterações não salvas ---------- */
    document.addEventListener("input", (event) => {
        const overlay = event.target.closest?.(".modal-overlay");
        if (overlay && overlay.querySelector("form") && !overlay.hasAttribute("data-no-dirty")) overlay.dataset.dirty = "1";
    }, true);

    async function askDiscard() {
        return v3dConfirm({
            title: "Descartar alterações?",
            message: "O que você preencheu neste formulário ainda não foi salvo.",
            confirmText: "Descartar",
            cancelText: "Continuar editando",
            tone: "danger",
            icon: "file-x",
        });
    }

    /* ---------- clique fora ---------- */

    document.addEventListener("click", async (event) => {
        const overlay = event.target;
        if (!isOverlay(overlay) || overlay !== topOverlay() || overlay.dataset.dismissing) return;

        // Clique que começou dentro da caixa (ex.: selecionando texto) não fecha o modal
        if (pressStartedOn && pressStartedOn !== overlay) {
            event.stopImmediatePropagation();
            return;
        }
        if (overlay.dataset.dirty !== "1") return;

        event.stopImmediatePropagation();
        if (!await askDiscard()) return;
        delete overlay.dataset.dirty;
        overlay.dataset.dismissing = "1";
        overlay.click();
        delete overlay.dataset.dismissing;
    }, true);

    /* ---------- teclado: Tab preso no modal e Esc ---------- */
    window.addEventListener("keydown", async (event) => {
        const overlay = topOverlay();
        if (!overlay) return;

        if (event.key === "Tab") {
            const items = visibleFocusables(overlay);
            if (!items.length) { event.preventDefault(); return; }
            const first = items[0], last = items[items.length - 1];
            const outside = !overlay.contains(document.activeElement);
            if (event.shiftKey && (document.activeElement === first || outside)) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || outside)) { event.preventDefault(); first.focus(); }
            return;
        }

        if (event.key !== "Escape") return;

        // As páginas fecham todos os seus modais no Esc. Com outro modal por cima
        // (confirmação do painel), o Esc só pode fechar esse de cima.
        if (overlay.dataset.v3dDialog) return; // tratado pelo próprio diálogo

        if (overlay.dataset.dismissing) return;

        if (overlay.dataset.dirty === "1") {
            event.stopImmediatePropagation();
            event.preventDefault();
            if (!await askDiscard()) return;
            delete overlay.dataset.dirty;
            overlay.dataset.dismissing = "1";
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            delete overlay.dataset.dismissing;
        }

        // Nem toda página fecha seus modais no Esc: se este continuar aberto
        // depois que a página tratou a tecla, fecha pelo próprio botão de fechar.
        setTimeout(() => {
            if (isOpen(overlay) && topOverlay() === overlay) closeByButton(overlay);
        }, 0);
    }, true);

    function closeByButton(overlay) {
        const button = overlay.querySelector(
            ".modal-header .icon-button, [aria-label='Fechar'], [data-close-modal], .btn-cancel");
        if (button) button.click();
        else overlay.hidden = true;
    }

    /* ---------- confirmação e aviso no visual do painel ---------- */
    const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    function openDialog({ title, message, confirmText, cancelText, tone, icon }) {
        return new Promise((resolve) => {
            const id = `v3d-dialog-${Date.now()}`;
            const overlay = document.createElement("div");
            overlay.className = "modal-overlay v3d-dialog";
            overlay.dataset.v3dDialog = "1";
            overlay.hidden = true;
            overlay.innerHTML = `
                <div class="product-modal confirm-modal" role="alertdialog" aria-modal="true"
                    ${title ? `aria-labelledby="${id}-title"` : `aria-label="Aviso"`} aria-describedby="${id}-text">
                    <div class="confirm-body">
                        <div class="confirm-icon" data-tone="${tone}"><i data-lucide="${icon}"></i></div>
                        ${title ? `<h2 id="${id}-title">${escapeHtml(title)}</h2>` : ""}
                        <p id="${id}-text">${escapeHtml(message)}</p>
                    </div>
                    <div class="modal-footer">
                        ${cancelText ? `<button type="button" class="btn-cancel" data-answer="no">${escapeHtml(cancelText)}</button>` : ""}
                        <button type="button" class="${tone === "danger" ? "btn-danger" : "btn-primary"}" data-answer="yes">${escapeHtml(confirmText)}</button>
                    </div>
                </div>`;

            const finish = (answer) => {
                window.removeEventListener("keydown", onKey, true);
                overlay.hidden = true;
                overlay.remove();
                resolve(answer);
            };
            const onKey = (event) => {
                if (topOverlay() !== overlay || event.key !== "Escape") return;
                event.stopImmediatePropagation();
                event.preventDefault();
                finish(false);
            };

            overlay.addEventListener("click", (event) => {
                const button = event.target.closest("[data-answer]");
                if (button) finish(button.dataset.answer === "yes");
                else if (event.target === overlay && cancelText) finish(false);
            });
            window.addEventListener("keydown", onKey, true);

            document.body.appendChild(overlay);
            if (window.lucide) lucide.createIcons();
            overlay.hidden = false;
            // Confirmação perigosa começa no "Cancelar"; aviso simples, no único botão
            const focusTarget = tone === "danger" && cancelText ? "[data-answer=no]" : "[data-answer=yes]";
            setTimeout(() => overlay.querySelector(focusTarget)?.focus(), 30);
        });
    }

    window.v3dConfirm = function ({ title, message = "", confirmText = "Confirmar", cancelText = "Cancelar", tone = "default", icon } = {}) {
        return openDialog({ title, message, confirmText, cancelText, tone, icon: icon || (tone === "danger" ? "triangle-alert" : "circle-help") });
    };

    window.v3dAlert = function (message, { title = "" } = {}) {
        const text = String(message ?? "");
        const isError = /^(não foi possível|erro|falha)/i.test(text);
        return openDialog({
            title: title || (isError ? "Algo deu errado" : ""),
            message: text,
            confirmText: "Entendi",
            cancelText: "",
            tone: isError ? "error" : "info",
            icon: isError ? "circle-alert" : "info",
        });
    };

    // Os avisos do painel passam a usar o mesmo visual dos modais
    window.alert = (message) => { window.v3dAlert(message); };
})();
