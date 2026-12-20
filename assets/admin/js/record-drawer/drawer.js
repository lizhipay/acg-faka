/**
 * 记录抽屉（会员、商品详情）：电脑版从右侧滑出，手机版（AdminMobile 启用时）是整页推入的 App 式详情页。
 * 页面控制器用 RecordDrawer.create() 建一个实例，attach() 到表格：单击行打开、↑/↓ 切换上下一条、Esc 关闭；
 * 打开时往历史里压一条（网址带 ?view=ID，可以直接分享或刷新还原），浏览器/手势返回就是关闭。
 * 内容由页面的 render(ctx, data) 用 RecordDrawer.ui（ui.js）的组件拼出来。
 */
window.RecordDrawer = window.RecordDrawer || {};
(function (RD) {
    'use strict';
    if (RD.create) return;

    const STYLE_HREF = '/assets/admin/css/record-drawer.css';
    const STYLE_REV = 'rd-4';
    const PARAM = 'view';
    //行里这些元素有自己的交互（勾选、开关、复制、拖动、放大图片、链接），点它们不打开抽屉
    const ROW_IGNORE = 'a, button, input, label, select, textarea, [role="button"], [contenteditable], .layui-form-switch, .layui-form-checkbox, .layui-form-radio, .md-drag-handle, [data-preview], .bs-checkbox, .detail-icon, [data-no-drawer], .layui-table-tips';
    let styleReady = null;
    let instanceSeq = 0;

    const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const isMobile = () => !!(window.AdminMobile && typeof window.AdminMobile.isEnabled === 'function' && window.AdminMobile.isEnabled());

    function ensureStyle() {
        if (styleReady) return styleReady;
        const existing = document.querySelector('link[data-record-drawer-style]');
        if (existing && existing.sheet) return (styleReady = Promise.resolve());
        styleReady = new Promise(resolve => {
            const link = existing || document.createElement('link');
            const done = () => resolve();
            link.addEventListener('load', done, {once: true});
            link.addEventListener('error', done, {once: true});
            if (!existing) {
                const query = (typeof util !== 'undefined' && util.assetQuery) ? util.assetQuery + '&' : '';
                link.rel = 'stylesheet';
                link.href = `${STYLE_HREF}?${query}rev=${STYLE_REV}`;
                link.setAttribute('data-record-drawer-style', '');
                document.head.appendChild(link);
            }
            setTimeout(done, 1200);
        });
        return styleReady;
    }

    function urlWithView(id) {
        const url = new URL(window.location.href);
        if (id === null || id === undefined || id === '') url.searchParams.delete(PARAM);
        else url.searchParams.set(PARAM, String(id));
        return url.pathname + url.search + url.hash;
    }

    function viewFromUrl() {
        const value = new URL(window.location.href).searchParams.get(PARAM);
        return value && /^\d{1,12}$/.test(value) ? value : null;
    }

    function focusables(root) {
        return Array.from(root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
            .filter(element => element.offsetParent !== null || element === document.activeElement);
    }

    //抽屉上面又开了 layui 弹层、SweetAlert 或手机版的底部面板时，键盘交给它们
    function overlayAbove() {
        return !!document.querySelector('.layui-layer:not(.layui-layer-tips):not(.layui-layer-msg):not(.layui-layer-loading), .swal2-container, .admin-mobile-overlay-host .admin-mobile-overlay');
    }

    function typingTarget(target) {
        return !!(target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]'));
    }

    RD.isMobile = isMobile;
    RD.viewFromUrl = viewFromUrl;
    RD.ensureStyle = ensureStyle;

    /**
     * @param {object} options
     *   key: 实例名（会员 user / 商品 commodity）；title: 载入时的标题；backLabel: 手机版返回按钮上的上一页名称
     *   load(id): Promise<data>；render(ctx, data)：把 data 画进 ctx.body
     *   rowId(row)：行 → 记录 ID；rows()：当前页的行（上一条 / 下一条用）
     */
    RD.create = function (options) {
        const opts = Object.assign({key: 'record', title: '', backLabel: '', rowId: row => row && row.id, rows: () => []}, options || {});
        const seq = ++instanceSeq;
        const token = `${opts.key}-${seq}-${Date.now().toString(36)}`;
        const namespace = `.recordDrawer${seq}`;
        let root = null;
        let panel = null;
        let body = null;
        let titleEl = null;
        let subEl = null;
        let toolsEl = null;
        let menuButton = null;
        let prevButton = null;
        let nextButton = null;
        let open = false;
        let pushed = false;
        let ignorePop = 0;
        let currentId = null;
        let loadSeq = 0;
        let lastData = null;
        let menuActions = [];
        let returnFocus = null;
        let tableEl = null;
        let destroyed = false;
        let condenseObserver = null;

        const ui = () => RD.ui;

        function build() {
            const mobile = isMobile();
            root = document.createElement('div');
            root.className = `md-rd md-rd--${opts.key}` + (mobile ? ' md-rd--app' : '');
            root.setAttribute('data-record-drawer', opts.key);
            const titleId = `md-rd-title-${seq}`;
            root.innerHTML = `
                <div class="md-rd__scrim" data-rd-close></div>
                <section class="md-rd__panel" role="dialog" aria-modal="true" aria-labelledby="${titleId}" tabindex="-1">
                    <header class="md-rd__head">
                        <button type="button" class="md-rd__back" data-rd-close aria-label=""><i class="fa-duotone fa-regular fa-chevron-left" aria-hidden="true"></i><span></span></button>
                        <div class="md-rd__titles"><h2 class="md-rd__title" id="${titleId}"></h2><div class="md-rd__sub"></div></div>
                        <div class="md-rd__tools">
                            <span class="md-rd__custom-tools"></span>
                            <button type="button" class="md-rd__icon-btn md-rd__nav" data-rd-step="-1"><i class="fa-duotone fa-regular fa-chevron-up" aria-hidden="true"></i></button>
                            <button type="button" class="md-rd__icon-btn md-rd__nav" data-rd-step="1"><i class="fa-duotone fa-regular fa-chevron-down" aria-hidden="true"></i></button>
                            <button type="button" class="md-rd__icon-btn md-rd__menu-btn" data-rd-menu><i class="fa-duotone fa-regular fa-ellipsis" aria-hidden="true"></i></button>
                            <button type="button" class="md-rd__icon-btn md-rd__close" data-rd-close><i class="fa-duotone fa-regular fa-xmark" aria-hidden="true"></i></button>
                        </div>
                    </header>
                    <div class="md-rd__body"></div>
                </section>`;
            panel = root.querySelector('.md-rd__panel');
            body = root.querySelector('.md-rd__body');
            titleEl = root.querySelector('.md-rd__title');
            subEl = root.querySelector('.md-rd__sub');
            toolsEl = root.querySelector('.md-rd__custom-tools');
            menuButton = root.querySelector('[data-rd-menu]');
            prevButton = root.querySelector('[data-rd-step="-1"]');
            nextButton = root.querySelector('[data-rd-step="1"]');
            const back = root.querySelector('.md-rd__back');
            back.querySelector('span').textContent = opts.backLabel || i18n('返回');
            back.setAttribute('aria-label', i18n('返回') + (opts.backLabel ? ' ' + opts.backLabel : ''));
            prevButton.setAttribute('aria-label', i18n('上一条') + '（↑）');
            prevButton.title = i18n('上一条') + '（↑）';
            nextButton.setAttribute('aria-label', i18n('下一条') + '（↓）');
            nextButton.title = i18n('下一条') + '（↓）';
            menuButton.setAttribute('aria-label', i18n('全部操作'));
            menuButton.title = i18n('全部操作');
            const close = root.querySelector('.md-rd__close');
            close.setAttribute('aria-label', i18n('关闭') + '（Esc）');
            close.title = i18n('关闭') + '（Esc）';

            root.addEventListener('click', event => {
                const closer = event.target.closest('[data-rd-close]');
                if (closer && root.contains(closer)) {
                    event.preventDefault();
                    api.close();
                    return;
                }
                const step = event.target.closest('[data-rd-step]');
                if (step) {
                    event.preventDefault();
                    api.step(Number(step.getAttribute('data-rd-step')));
                    return;
                }
                if (event.target.closest('[data-rd-menu]')) {
                    event.preventDefault();
                    openMenu();
                }
            });
            if (mobile) setupSwipeBack();
            document.body.appendChild(root);
        }

        function setupCondense() {
            if (condenseObserver) condenseObserver.disconnect();
            condenseObserver = null;
            if (!root || !root.classList.contains('md-rd--app') || typeof IntersectionObserver !== 'function') return;
            const anchor = body.querySelector('.md-rd-hero__name');
            if (!anchor) return;
            condenseObserver = new IntersectionObserver(entries => {
                const visible = entries.some(entry => entry.isIntersecting);
                root.classList.toggle('is-condensed', !visible);
            }, {root: body, threshold: 0});
            condenseObserver.observe(anchor);
        }

        //手机版：从左边缘往右拖，页面跟着手指走，放开时过三分之一或甩得够快就返回
        function setupSwipeBack() {
            let startX = 0;
            let startY = 0;
            let startTime = 0;
            let tracking = false;
            let dragging = false;
            let width = 1;
            panel.addEventListener('touchstart', event => {
                if (event.touches.length !== 1) return;
                const touch = event.touches[0];
                if (touch.clientX > 28) return;
                tracking = true;
                dragging = false;
                startX = touch.clientX;
                startY = touch.clientY;
                startTime = performance.now();
                width = panel.offsetWidth || window.innerWidth;
            }, {passive: true});
            panel.addEventListener('touchmove', event => {
                if (!tracking) return;
                const touch = event.touches[0];
                const dx = touch.clientX - startX;
                const dy = touch.clientY - startY;
                if (!dragging) {
                    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
                        tracking = false;
                        return;
                    }
                    if (dx < 8) return;
                    dragging = true;
                    root.classList.add('is-dragging');
                }
                const offset = Math.max(0, dx);
                panel.style.transform = `translateX(${offset}px)`;
                root.style.setProperty('--md-rd-drag', String(Math.max(0, 1 - offset / width)));
            }, {passive: true});
            const finish = event => {
                if (!tracking) return;
                tracking = false;
                if (!dragging) return;
                dragging = false;
                const touch = event.changedTouches && event.changedTouches[0];
                const dx = touch ? touch.clientX - startX : 0;
                const velocity = dx / Math.max(1, performance.now() - startTime);
                root.classList.remove('is-dragging');
                if (dx > width * 0.33 || velocity > 0.55) {
                    panel.style.transform = '';
                    root.style.removeProperty('--md-rd-drag');
                    api.close({swiped: true});
                } else {
                    panel.style.transform = '';
                    root.style.removeProperty('--md-rd-drag');
                }
            };
            panel.addEventListener('touchend', finish);
            panel.addEventListener('touchcancel', finish);
        }

        function openMenu() {
            const actions = menuActions.filter(action => action && !action.hidden);
            if (!actions.length) return;
            if (isMobile() && ui().sheet(actions)) return;
            ui().menu(menuButton, actions);
        }

        function syncNav() {
            const rows = safeRows();
            const index = rows.findIndex(row => String(opts.rowId(row)) === String(currentId));
            const mobile = root && root.classList.contains('md-rd--app');
            prevButton.hidden = mobile || index < 0;
            nextButton.hidden = mobile || index < 0;
            prevButton.disabled = index <= 0;
            nextButton.disabled = index < 0 || index >= rows.length - 1;
            markActiveRow();
        }

        function safeRows() {
            try {
                const rows = opts.rows();
                return Array.isArray(rows) ? rows : [];
            } catch (error) {
                return [];
            }
        }

        function rowElementFor(id) {
            if (!tableEl) return null;
            const rows = safeRows();
            const index = rows.findIndex(row => String(opts.rowId(row)) === String(id));
            if (index < 0) return null;
            return tableEl.querySelector(`tbody > tr[data-index="${index}"]`);
        }

        function markActiveRow() {
            if (!tableEl) return;
            tableEl.querySelectorAll('tbody > tr.is-rd-active').forEach(tr => tr.classList.remove('is-rd-active'));
            if (!open) return;
            const tr = rowElementFor(currentId);
            if (tr) tr.classList.add('is-rd-active');
        }

        function setLoading(id, keep) {
            if (!keep) {
                titleEl.textContent = opts.title || '';
                subEl.textContent = '';
                toolsEl.replaceChildren();
                menuActions = [];
                menuButton.hidden = true;
                body.replaceChildren(ui().skeleton());
                body.scrollTop = 0;
                root.classList.remove('is-condensed');
            } else {
                body.classList.add('is-refreshing');
            }
        }

        function fill(id, {keep = false} = {}) {
            const seqNow = ++loadSeq;
            setLoading(id, keep);
            const scroll = body.scrollTop;
            let result;
            try {
                result = Promise.resolve(opts.load(id));
            } catch (error) {
                result = Promise.reject(error);
            }
            result.then(data => {
                if (destroyed || seqNow !== loadSeq || String(id) !== String(currentId)) return;
                body.classList.remove('is-refreshing');
                lastData = data;
                const ctx = context(id, data);
                body.replaceChildren();
                opts.render(ctx, data);
                if (keep) body.scrollTop = scroll;
                setupCondense();
                syncNav();
            }).catch(error => {
                if (destroyed || seqNow !== loadSeq || String(id) !== String(currentId)) return;
                body.classList.remove('is-refreshing');
                if (keep) {
                    message && message.error && message.error((error && error.msg) || (error && error.message) || i18n('刷新失败，请稍后再试'));
                    return;
                }
                titleEl.textContent = opts.title || '';
                body.replaceChildren(ui().error((error && (error.msg || error.message)) || i18n('加载失败'), () => fill(id)));
            });
        }

        function context(id, data) {
            return {
                id: id,
                data: data,
                mobile: root.classList.contains('md-rd--app'),
                body: body,
                root: root,
                setTitle: value => {
                    titleEl.replaceChildren();
                    if (value instanceof Node) titleEl.appendChild(value);
                    else titleEl.textContent = String(value ?? '');
                },
                setSubtitle: value => {
                    subEl.replaceChildren();
                    if (value instanceof Node) subEl.appendChild(value);
                    else subEl.textContent = String(value ?? '');
                    subEl.hidden = !value;
                },
                setTools: (...nodes) => toolsEl.replaceChildren(...nodes.flat().filter(Boolean)),
                setMenu: actions => {
                    menuActions = (actions || []).filter(Boolean);
                    menuButton.hidden = !menuActions.some(action => !action.hidden && !action.divider);
                },
                refresh: () => api.refresh(),
                close: () => api.close(),
                open: nextId => api.open(nextId)
            };
        }

        function trapFocus(event) {
            if (event.key !== 'Tab' || overlayAbove()) return;
            const items = focusables(panel);
            if (!items.length) {
                event.preventDefault();
                panel.focus();
                return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        }

        function onKeydown(event) {
            //抽屉自己的下拉选单开着时，Esc 与方向键交给选单
            if (!open || overlayAbove() || document.querySelector('.md-rd-menu')) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                api.close();
                return;
            }
            if (event.key === 'Tab') {
                trapFocus(event);
                return;
            }
            if (typingTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
            if (root.classList.contains('md-rd--app')) return;
            if (event.key === 'ArrowUp' || event.key === 'k') {
                if (!prevButton.disabled && !prevButton.hidden) {
                    event.preventDefault();
                    api.step(-1);
                }
            } else if (event.key === 'ArrowDown' || event.key === 'j') {
                if (!nextButton.disabled && !nextButton.hidden) {
                    event.preventDefault();
                    api.step(1);
                }
            }
        }

        function onPopstate() {
            const state = window.history.state || {};
            if (ignorePop > 0) {
                ignorePop--;
                return;
            }
            if (open && state.recordDrawer !== token) {
                pushed = false;
                hide();
                return;
            }
            if (!open && state.recordDrawer === token) {
                const id = viewFromUrl();
                if (id) show(id, {history: 'none', pushedEntry: !state.recordDrawerRoot});
            }
        }

        function bindGlobal() {
            document.addEventListener('keydown', onKeydown, true);
            window.addEventListener('popstate', onPopstate);
        }

        function unbindGlobal() {
            document.removeEventListener('keydown', onKeydown, true);
            window.removeEventListener('popstate', onPopstate);
        }

        function show(id, {history: historyMode = 'push', pushedEntry = false} = {}) {
            id = String(id);
            const wasOpen = open;
            currentId = id;
            if (!root) build();
            if (!wasOpen) {
                returnFocus = document.activeElement;
                open = true;
                root.classList.toggle('md-rd--app', isMobile());
                document.documentElement.classList.add('md-rd-open');
                root.classList.remove('is-closing');
                if (reducedMotion()) root.classList.add('is-static');
                requestAnimationFrame(() => {
                    if (!open) return;
                    root.classList.add('is-open');
                    panel.focus({preventScroll: true});
                });
            }
            if (historyMode === 'push' && !wasOpen) {
                const state = Object.assign({}, window.history.state || {}, {recordDrawer: token});
                delete state.recordDrawerRoot;
                window.history.pushState(state, '', urlWithView(id));
                pushed = true;
            } else if (historyMode !== 'none') {
                const state = Object.assign({}, window.history.state || {}, {recordDrawer: token});
                window.history.replaceState(state, '', urlWithView(id));
            } else if (pushedEntry) {
                pushed = true;
            }
            fill(id);
            syncNav();
        }

        function hide() {
            if (!open) return;
            open = false;
            loadSeq++;
            document.documentElement.classList.remove('md-rd-open');
            if (condenseObserver) condenseObserver.disconnect();
            condenseObserver = null;
            const node = root;
            node.classList.remove('is-open');
            node.classList.add('is-closing');
            markActiveRow();
            const finish = () => {
                if (open || !node.isConnected) return;
                node.classList.remove('is-closing');
                body.replaceChildren();
            };
            if (reducedMotion()) finish();
            else setTimeout(finish, 340);
            const target = returnFocus;
            returnFocus = null;
            if (target && typeof target.focus === 'function' && document.contains(target)) {
                target.focus({preventScroll: true});
            }
        }

        const api = {
            get isOpen() {
                return open;
            },
            get current() {
                return currentId;
            },
            get data() {
                return lastData;
            },
            open(id, extra = {}) {
                if (destroyed || id === null || id === undefined || id === '') return;
                ensureStyle().then(() => {
                    if (destroyed) return;
                    if (open && String(id) === String(currentId)) return;
                    show(id, {history: extra.history || (open ? 'replace' : 'push')});
                });
            },
            //打开页面时网址带了 ?view=ID：直接还原（这一条历史不是我们压的，关闭时只把参数去掉）
            openFromUrl() {
                const id = viewFromUrl();
                if (!id) return false;
                ensureStyle().then(() => {
                    if (destroyed || open) return;
                    //从别的页面「返回」到当初开着抽屉的那一条历史：认领它，关闭时退回上一条，不留空步。
                    //直接打开带 ?view= 的网址（分享、刷新）：这一条不是我们压的，也盖上记号并标成 root——
                    //否则上面再叠一层（手机操作面板、预览）时，按返回关掉那一层会连详情页一起关掉；root 关闭时只去掉参数，不往回退
                    const state = window.history.state || {};
                    const drawerEntry = !!state.recordDrawer && !state.recordDrawerRoot;
                    const stamped = Object.assign({}, state, {recordDrawer: token});
                    if (!drawerEntry) stamped.recordDrawerRoot = true;
                    window.history.replaceState(stamped, '', window.location.href);
                    show(id, {history: 'none', pushedEntry: drawerEntry});
                });
                return true;
            },
            step(delta) {
                const rows = safeRows();
                const index = rows.findIndex(row => String(opts.rowId(row)) === String(currentId));
                const next = rows[index + delta];
                if (index < 0 || !next) return;
                show(opts.rowId(next), {history: 'replace'});
                const tr = rowElementFor(opts.rowId(next));
                if (tr && typeof tr.scrollIntoView === 'function') tr.scrollIntoView({block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth'});
            },
            refresh() {
                if (open && currentId) fill(currentId, {keep: true});
            },
            close() {
                if (!open) return;
                const state = window.history.state || {};
                if (pushed && state.recordDrawer === token) {
                    pushed = false;
                    ignorePop++;
                    hide();
                    window.history.back();
                    return;
                }
                pushed = false;
                hide();
                const clean = Object.assign({}, state);
                delete clean.recordDrawer;
                delete clean.recordDrawerRoot;
                window.history.replaceState(clean, '', urlWithView(null));
            },
            /**
             * 单击表格行打开；Ctrl/⌘ + 单击在新分页打开这条记录
             * @param {HTMLElement|string} table 表格元素或选择器
             */
            attach(table) {
                tableEl = typeof table === 'string' ? document.querySelector(table) : (table && table.jquery ? table.get(0) : table);
                if (!tableEl) return api;
                tableEl.classList.add('md-rd-clickable');
                $(tableEl).off(namespace)
                    .on(`click${namespace}`, 'tbody > tr[data-index]', function (event) {
                        if (event.target.closest(ROW_IGNORE)) return;
                        const selection = window.getSelection && window.getSelection();
                        if (selection && !selection.isCollapsed && this.contains(selection.anchorNode)) return;
                        const row = safeRows()[Number(this.getAttribute('data-index'))];
                        const id = row ? opts.rowId(row) : null;
                        if (id === null || id === undefined || id === '') return;
                        if (event.metaKey || event.ctrlKey) {
                            window.open(urlWithView(id), '_blank', 'noopener');
                            return;
                        }
                        api.open(id);
                    })
                    .on(`post-body.bs.table${namespace}`, () => {
                        if (open) syncNav();
                    });
                return api;
            },
            destroy() {
                if (destroyed) return;
                destroyed = true;
                open = false;
                unbindGlobal();
                if (condenseObserver) condenseObserver.disconnect();
                document.documentElement.classList.remove('md-rd-open');
                if (tableEl) {
                    $(tableEl).off(namespace);
                    tableEl.querySelectorAll('tbody > tr.is-rd-active').forEach(tr => tr.classList.remove('is-rd-active'));
                }
                if (root) root.remove();
                root = null;
            }
        };

        bindGlobal();
        ensureStyle();
        $(document).one(`pjax:beforeReplace${namespace}`, () => api.destroy());
        return api;
    };
})(window.RecordDrawer);
