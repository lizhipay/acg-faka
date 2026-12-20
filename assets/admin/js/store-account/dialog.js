/* Modal dialog shell for the store-account tools: centred card on desktop, bottom sheet on mobile.
   Focus is trapped, Esc / scrim / close ask `canClose` first, and views can be swapped in place. */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.dialog) return;

    const {h, mi, uid} = SA;
    const stack = [];

    const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    const scrollbarWidth = () => Math.max(0, window.innerWidth - document.documentElement.clientWidth);

    /**
     * options: {title, size: 'sm'|'md', className, canClose(): bool|Promise<bool>, onClose(), opener}
     * returns: {root, panel, body, footer, setView({title, back, body, footer}), setBusy(bool), lockBack(bool), close(force), announce(text)}
     */
    const open = options => {
        const opts = options || {};
        const sheet = SA.sheetMode();
        const titleId = uid('sa-dlg-title');
        const title = h('h2', {class: 'sa-dlg__title', id: titleId});
        const back = h('button', {type: 'button', class: 'sa-icon-btn sa-dlg__back', 'aria-label': i18n('返回'), hidden: true}, mi('arrow_back'));
        const closeBtn = h('button', {type: 'button', class: 'sa-icon-btn sa-dlg__close', 'aria-label': i18n('关闭')}, mi('close'));
        const body = h('div', {class: 'sa-dlg__body'});
        const footer = h('div', {class: 'sa-dlg__footer', hidden: true});
        const live = h('div', {class: 'sa-sr', 'aria-live': 'polite', 'aria-atomic': 'true'});
        const grip = sheet ? h('div', {class: 'sa-sheet__grip', 'aria-hidden': 'true'}, h('span')) : null;
        const panel = h('div', {
            class: 'sa-dlg sa-scope ' + (sheet ? 'sa-dlg--sheet' : 'sa-dlg--' + (opts.size || 'md')) + (opts.className ? ' ' + opts.className : ''),
            role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1'
        }, grip, h('div', {class: 'sa-dlg__head'}, back, title, closeBtn), body, footer, live);
        const scrim = h('div', {class: 'sa-scrim'});
        const root = h('div', {class: 'sa-dialog-root sa-scope' + (sheet ? ' is-sheet' : '')}, scrim, panel);
        const opener = opts.opener && opts.opener.isConnected ? opts.opener : document.activeElement;

        let closed = false;
        let busy = false;
        let backHandler = null;

        const ask = () => {
            if (busy) return Promise.resolve(false);
            if (typeof opts.canClose !== 'function') return Promise.resolve(true);
            return Promise.resolve(opts.canClose()).then(Boolean, () => true);
        };
        const requestClose = () => ask().then(ok => {
            if (ok) api.close(true);
        });

        const onKeydown = event => {
            if (stack[stack.length - 1] !== api) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (backHandler && !back.hidden && !back.disabled) backHandler();
                else requestClose();
                return;
            }
            if (event.key !== 'Tab') return;
            const list = Array.from(panel.querySelectorAll(FOCUSABLE)).filter(node => !node.hidden && node.offsetParent !== null);
            if (!list.length) {
                event.preventDefault();
                panel.focus();
                return;
            }
            const first = list[0];
            const last = list[list.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        const onFocusIn = event => {
            if (stack[stack.length - 1] !== api || panel.contains(event.target)) return;
            if (event.target.closest && event.target.closest('.layui-layer, #toast-container, .sa-dialog-root')) return;
            panel.focus({preventScroll: true});
        };

        if (grip) {
            let start = null;
            grip.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                start = {y: event.clientY, t: performance.now(), id: event.pointerId};
                grip.setPointerCapture(event.pointerId);
                panel.classList.add('is-dragging');
            });
            grip.addEventListener('pointermove', event => {
                if (start && event.pointerId === start.id) panel.style.transform = `translateY(${Math.max(0, event.clientY - start.y)}px)`;
            });
            const end = event => {
                if (!start || event.pointerId !== start.id) return;
                const dy = Math.max(0, event.clientY - start.y);
                const fast = dy / Math.max(1, performance.now() - start.t) > .6;
                start = null;
                panel.classList.remove('is-dragging');
                panel.style.transform = '';
                if (dy > 120 || fast) requestClose();
            };
            grip.addEventListener('pointerup', end);
            grip.addEventListener('pointercancel', end);
        }

        const api = {
            root, panel, body, footer, titleId,
            setView(view) {
                const v = view || {};
                title.textContent = v.title || '';
                backHandler = typeof v.back === 'function' ? v.back : null;
                back.hidden = !backHandler;
                body.replaceChildren(...[].concat(v.body || []));
                footer.replaceChildren(...[].concat(v.footer || []));
                footer.hidden = !footer.childNodes.length;
                body.scrollTop = 0;
            },
            setBusy(value) {
                busy = !!value;
                panel.classList.toggle('is-busy', busy);
                closeBtn.disabled = busy;
                back.disabled = busy;
            },
            // Keeps the view in place (back arrow inert) while closing stays possible.
            lockBack(value) {
                back.disabled = !!value || busy;
            },
            announce(text) {
                live.textContent = '';
                window.setTimeout(() => {
                    live.textContent = text || '';
                }, 60);
            },
            focusFirst() {
                const target = body.querySelector('[data-autofocus]') || body.querySelector(FOCUSABLE) || panel;
                target.focus({preventScroll: true});
            },
            close(force) {
                if (closed) return;
                if (!force) {
                    requestClose();
                    return;
                }
                closed = true;
                const index = stack.indexOf(api);
                if (index >= 0) stack.splice(index, 1);
                document.removeEventListener('keydown', onKeydown, true);
                document.removeEventListener('focusin', onFocusIn);
                if (!stack.length) {
                    document.documentElement.classList.remove('sa-lock-scroll');
                    document.documentElement.style.removeProperty('--sa-scrollbar');
                }
                if (typeof opts.onClose === 'function') {
                    try {
                        opts.onClose();
                    } catch (error) {
                        console.error(error);
                    }
                }
                if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({preventScroll: true});
                else if (stack.length) stack[stack.length - 1].panel.focus({preventScroll: true});
                if (SA.reducedMotion()) {
                    root.remove();
                    return;
                }
                root.classList.remove('is-open');
                root.classList.add('is-closing');
                window.setTimeout(() => root.remove(), 220);
            }
        };

        back.addEventListener('click', () => {
            if (backHandler) backHandler();
        });
        closeBtn.addEventListener('click', requestClose);
        scrim.addEventListener('click', requestClose);

        api.setView({title: opts.title || '', body: opts.body, footer: opts.footer});
        if (!stack.length) {
            document.documentElement.style.setProperty('--sa-scrollbar', scrollbarWidth() + 'px');
            document.documentElement.classList.add('sa-lock-scroll');
        }
        stack.push(api);
        document.body.append(root);
        document.addEventListener('keydown', onKeydown, true);
        document.addEventListener('focusin', onFocusIn);
        requestAnimationFrame(() => {
            if (!closed) root.classList.add('is-open');
        });
        api.focusFirst();
        return api;
    };

    /* ---------- small shared building blocks ---------- */

    const button = (text, opts) => {
        const o = opts || {};
        const node = h('button', {type: o.type || 'button', class: 'sa-btn sa-btn--' + (o.variant || 'text') + (o.className ? ' ' + o.className : '')},
            o.icon ? mi(o.icon, 'sa-btn__icon') : null, h('span', {class: 'sa-btn__label', text: text}));
        if (o.onClick) node.addEventListener('click', o.onClick);
        return node;
    };
    const setLoading = (node, loading, text) => {
        node.disabled = !!loading;
        node.classList.toggle('is-loading', !!loading);
        node.setAttribute('aria-busy', loading ? 'true' : 'false');
        const label = node.querySelector('.sa-btn__label');
        if (label && text) label.textContent = text;
    };
    const callout = (tone, title, body, icon) => h('div', {class: 'sa-callout sa-callout--' + tone},
        mi(icon || ({warning: 'warning_amber', danger: 'error_outline', success: 'check_circle', info: 'info'})[tone] || 'info', 'sa-callout__icon'),
        h('div', {class: 'sa-callout__main'},
            title ? h('strong', {class: 'sa-callout__title', text: title}) : null,
            [].concat(body || []).map(part => part instanceof Node ? part : h('p', {text: String(part)}))));

    // Confirm inside the current dialog's look (layer's confirm would sit under our scrim).
    const confirm = options => new Promise(resolve => {
        const o = options || {};
        let settled = false;
        const finish = value => {
            if (settled) return;
            settled = true;
            dlg.close(true);
            resolve(value);
        };
        const cancel = button(o.cancelText || i18n('取消'), {variant: 'text', onClick: () => finish(false)});
        const ok = button(o.okText || i18n('确定'), {variant: o.danger ? 'danger' : 'primary', onClick: () => finish(true)});
        const dlg = open({
            title: o.title || '',
            size: 'sm',
            className: 'sa-dlg--confirm',
            body: h('p', {class: 'sa-dlg__text', text: o.text || ''}),
            footer: [cancel, ok],
            onClose: () => {
                if (!settled) {
                    settled = true;
                    resolve(false);
                }
            }
        });
        // destructive choices start on the safe button
        (o.danger ? cancel : ok).focus({preventScroll: true});
    });

    SA.dialog = {open, button, setLoading, callout, confirm};
})(window, document);
