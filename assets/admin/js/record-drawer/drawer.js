/**
 * 记录抽屉（会员、商品详情）：电脑版从右侧滑出；手机版（AdminMobile 启用时）由 phone.js 换成整页推入的详情页。
 * 页面控制器用 RecordDrawer.create() 建一个实例，attach() 到表格：单击行打开、↑/↓ 切换上下一条、Esc 关闭；
 * 打开时往历史里压一条（网址带 ?view=ID，可以直接分享或刷新还原），浏览器/手势返回就是关闭。
 * 内容由页面的 render(ctx, data) 用 RecordDrawer.ui（ui.js）的组件拼出来。
 */
window.RecordDrawer = window.RecordDrawer || {};
(function (RD) {
    'use strict';
    if (RD.create) return;

    const STYLE_HREF = '/assets/admin/css/record-drawer.css';
    const STYLE_REV = 'rd-7';
    const PHONE_SRC = '/assets/admin/js/record-drawer/phone.js';
    const PHONE_REV = 'rp-3';
    const PARAM = 'view';
    //行里这些元素有自己的交互（勾选、开关、复制、拖动、放大图片、链接），点它们不打开抽屉
    const ROW_IGNORE = 'a, button, input, label, select, textarea, [role="button"], [contenteditable], .layui-form-switch, .layui-form-checkbox, .layui-form-radio, .md-drag-handle, [data-preview], .bs-checkbox, .detail-icon, [data-no-drawer], .layui-table-tips';
    let styleReady = null;
    let phoneReady = null;
    let instanceSeq = 0;

    const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const isMobile = () => !!(window.AdminMobile && typeof window.AdminMobile.isEnabled === 'function' && window.AdminMobile.isEnabled());
    const versioned = (path, rev) => `${path}?${(typeof util !== 'undefined' && util.assetQuery) ? util.assetQuery + '&' : ''}rev=${rev}`;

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
                link.rel = 'stylesheet';
                link.href = versioned(STYLE_HREF, STYLE_REV);
                link.setAttribute('data-record-drawer-style', '');
                document.head.appendChild(link);
            }
            setTimeout(done, 1200);
        });
        return styleReady;
    }

    /** The pages and components of the phone; a desktop never asks for them */
    function ensurePhone() {
        if (RD.phone) return Promise.resolve();
        if (!phoneReady) phoneReady = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = versioned(PHONE_SRC, PHONE_REV);
            script.addEventListener('load', () => resolve(), {once: true});
            script.addEventListener('error', () => {
                phoneReady = null;
                script.remove();
                reject(new Error('phone.js'));
            }, {once: true});
            document.head.appendChild(script);
        });
        return phoneReady;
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

    //抽屉上面又开了 layui 弹层或 SweetAlert 时，键盘交给它们
    function overlayAbove() {
        return !!document.querySelector('.layui-layer:not(.layui-layer-tips):not(.layui-layer-msg):not(.layui-layer-loading), .swal2-container');
    }

    function typingTarget(target) {
        return !!(target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]'));
    }

    RD.isMobile = isMobile;
    RD.viewFromUrl = viewFromUrl;
    RD.ensureStyle = ensureStyle;

    /**
     * @param {object} options
     *   key: 实例名（会员 user / 商品 commodity）；title: 载入时的标题
     *   load(id): Promise<data>；render(ctx, data)：把 data 画进 ctx.body
     *   rowId(row)：行 → 记录 ID；rows()：当前页的行（上一条 / 下一条用）
     */
    RD.create = function (options) {
        const opts = Object.assign({key: 'record', title: '', rowId: row => row && row.id, rows: () => []}, options || {});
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
        let phone = null;
        const memory = {};

        const ui = () => RD.ui;

        function onPhone(run) {
            ensurePhone().then(() => {
                if (destroyed) return;
                phone = phone || RD.phone(opts);
                run(phone);
            }).catch(() => message.error(i18n('加载失败')));
        }

        function build() {
            root = document.createElement('div');
            root.className = `md-rd md-rd--${opts.key}`;
            root.setAttribute('data-record-drawer', opts.key);
            const titleId = `md-rd-title-${seq}`;
            root.innerHTML = `
                <div class="md-rd__scrim" data-rd-close></div>
                <section class="md-rd__panel" role="dialog" aria-modal="true" aria-labelledby="${titleId}" tabindex="-1">
                    <header class="md-rd__head">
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
            document.body.appendChild(root);
        }

        function openMenu() {
            const actions = menuActions.filter(action => action && !action.hidden);
            if (actions.length) ui().menu(menuButton, actions);
        }

        function syncNav() {
            const rows = safeRows();
            const index = rows.findIndex(row => String(opts.rowId(row)) === String(currentId));
            prevButton.hidden = index < 0;
            nextButton.hidden = index < 0;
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
                mobile: false,
                memory: memory,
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

        /** A tablet turned upright: the record goes on as a page of the phone, over the same step of the history */
        function onLayout() {
            if (!open || !isMobile()) return;
            const id = currentId;
            const again = () => api.open(id);
            if (api.close()) window.addEventListener('popstate', again, {once: true});
            else again();
        }

        /** The other way round, when the window becomes wide again: the drawer takes over from the page, on the same step of the history */
        function onWide() {
            if (open || !phone || !phone.isOpen) return;
            const id = phone.handOver();
            const state = Object.assign({}, window.history.state || {}, {recordDrawer: token});
            delete state.recordDrawerRoot;
            window.history.replaceState(state, '', urlWithView(id));
            ensureStyle().then(() => {
                if (!destroyed && !open && !isMobile()) show(id, {history: 'none', pushedEntry: true});
            });
        }

        function bindGlobal() {
            document.addEventListener('keydown', onKeydown, true);
            document.addEventListener('admin:mobile:mount', onLayout);
            document.addEventListener('admin:mobile:unmount', onWide);
            window.addEventListener('popstate', onPopstate);
        }

        function unbindGlobal() {
            document.removeEventListener('keydown', onKeydown, true);
            document.removeEventListener('admin:mobile:mount', onLayout);
            document.removeEventListener('admin:mobile:unmount', onWide);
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
                return open || !!(phone && phone.isOpen);
            },
            get current() {
                return phone && phone.isOpen ? phone.current : currentId;
            },
            get data() {
                return phone && phone.isOpen ? phone.data : lastData;
            },
            open(id, extra = {}) {
                if (destroyed || id === null || id === undefined || id === '') return;
                if (isMobile()) {
                    onPhone(pages => pages.open(id));
                    return;
                }
                ensureStyle().then(() => {
                    if (destroyed) return;
                    if (open && String(id) === String(currentId)) return;
                    show(id, {history: extra.history || (open ? 'replace' : 'push')});
                });
            },
            //打开页面时网址带了 ?view=ID：直接还原（这一条历史不是我们压的，关闭时只把参数去掉）
            openFromUrl() {
                const id = viewFromUrl();
                if (isMobile()) {
                    onPhone(pages => pages.openFromUrl());
                    return !!id;
                }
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
                if (phone) phone.refresh();
                if (open && currentId) fill(currentId, {keep: true});
            },
            /** Whether it takes a step back in the history, which is done at the next popstate */
            close() {
                if (phone) phone.close();
                if (!open) return false;
                const state = window.history.state || {};
                if (pushed && state.recordDrawer === token) {
                    pushed = false;
                    ignorePop++;
                    hide();
                    window.history.back();
                    return true;
                }
                pushed = false;
                hide();
                const clean = Object.assign({}, state);
                delete clean.recordDrawer;
                delete clean.recordDrawerRoot;
                window.history.replaceState(clean, '', urlWithView(null));
                return false;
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
                if (phone) phone.destroy();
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
        if (isMobile()) ensurePhone().catch(() => {});
        else ensureStyle();
        $(document).one(`pjax:beforeReplace${namespace}`, () => api.destroy());
        return api;
    };
})(window.RecordDrawer);
