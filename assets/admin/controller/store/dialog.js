!function () {
    'use strict';
    /* 开发者中心弹窗的统一外观：标题区（图标、标题、插件）、分区标题、说明与行内错误、右对齐的按钮栏、
       提交中状态、Esc 关闭，以及同一套样子的确认框。表单仍由 component.popup 生成，提交流程不变；
       手机上沿用后台自己的底部面板，这里只补插件名称、分区、说明和错误提示。
       pjax 每次进开发者中心都会重新执行本文件。 */

    const previous = window.StoreDialog;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // 旧实例收不干净也不能挡住新实例
        }
    }

    const STYLE_ID = 'store-dialog-style';
    const STYLE_REV = 'store-dialog-1';
    const SIZES = ['sm', 'md', 'lg'];
    const TONES = ['primary', 'success', 'warning', 'danger'];

    const hasComponent = name => typeof component !== 'undefined' && component && typeof component[name] === 'function';
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
    //商店给的插件名保留粗体和颜色（同一个过滤器）；放在标题、按钮旁边时链接和换行拆成文字
    const inlineHtml = value => {
        const template = document.createElement('template');
        template.innerHTML = hasComponent('sanitizeInlineHtml') ? component.sanitizeInlineHtml(value) : escapeHtml(value);
        template.content.querySelectorAll('a').forEach(link => link.replaceWith(...link.childNodes));
        template.content.querySelectorAll('br').forEach(br => br.replaceWith(' '));
        return template.innerHTML;
    };
    const httpUrl = value => {
        if (!value) return '';
        try {
            const url = new URL(String(value), window.location.origin);
            return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };
    const cssEscape = value => window.CSS && typeof window.CSS.escape === 'function'
        ? window.CSS.escape(String(value))
        : String(value).replace(/[^a-zA-Z0-9_-]/g, ch => '\\' + ch);
    const matches = query => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
    const reducedMotion = () => matches('(prefers-reduced-motion: reduce)');
    const mobileLayout = () => document.documentElement.getAttribute('data-admin-layout') === 'mobile';
    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else if (key === 'html') node.innerHTML = value; // 只收已过滤的商店富文本
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    const mi = (name, cls) => h('span', {class: 'material-icons-outlined' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', text: name});
    let seq = 0;

    /* ---------- 插件小标签：图标、名称、版本 ---------- */

    const chip = (plugin, cls) => {
        if (!plugin || typeof plugin !== 'object') return null;
        const icon = h('span', {class: 'sd-plugin__icon'});
        const url = httpUrl(plugin.icon);
        if (url) {
            const img = h('img', {src: url, alt: '', decoding: 'async'});
            img.addEventListener('error', () => img.replaceWith(mi('extension')), {once: true});
            icon.append(img);
        } else {
            icon.append(mi('extension'));
        }
        const name = h('span', {class: 'sd-plugin__name', html: inlineHtml(plugin.plugin_name || '')});
        name.title = (name.textContent || '').trim();
        const version = String(plugin.version ?? '').trim().replace(/^v/i, '');
        return h('span', {class: 'sd-plugin' + (cls ? ' ' + cls : '')}, icon, name,
            version && version !== '-' ? h('span', {class: 'sd-plugin__ver', text: 'v' + version}) : null);
    };

    //提示块：审核意见、审核中提醒、自动打包说明都用它；正文是节点或纯文字
    const callout = options => {
        const opts = options || {};
        const tone = ['danger', 'warning', 'success', 'info'].includes(opts.tone) ? opts.tone : 'info';
        const body = h('div', {class: 'sd-callout__body'});
        (Array.isArray(opts.body) ? opts.body : [opts.body]).forEach(part => {
            if (part instanceof Node) body.append(part);
            else if (part !== null && part !== undefined && part !== '') body.append(h('p', {text: String(part)}));
        });
        return h('div', {class: 'sd-callout sd-callout--' + tone, role: opts.role || null},
            mi(opts.icon || 'info', 'sd-callout__icon'),
            h('div', {class: 'sd-callout__main'},
                opts.title ? h('strong', {class: 'sd-callout__title', text: opts.title}) : null,
                body.childNodes.length ? body : null));
    };

    /* ---------- 给 component.popup 打开的弹窗换上统一外观 ---------- */

    const controllers = new Set();
    //打开弹窗的按钮：layer 打开时会把焦点移走，所以先记下最近一次点到或聚焦的按钮（弹窗里面的不算）
    let lastTrigger = null;
    const noteTrigger = event => {
        const node = event.target && event.target.closest ? event.target.closest('button, a[href], [role="button"], [tabindex]:not([tabindex="-1"])') : null;
        if (node && !node.closest('.layui-layer')) lastTrigger = {node: node, at: Date.now()};
    };
    document.addEventListener('pointerdown', noteTrigger, true);
    document.addEventListener('focusin', noteTrigger, true);
    const openerNow = el => {
        const active = document.activeElement;
        if (active && active !== document.body && !el.contains(active) && !active.closest('.layui-layer')) return active;
        return lastTrigger && Date.now() - lastTrigger.at < 2000 && lastTrigger.node.isConnected ? lastTrigger.node : null;
    };
    //弹窗关掉（layer 把节点从 body 移走）后马上收掉它的监听，焦点还给打开它的按钮
    let reaper = null;
    const watchRemoval = () => {
        if (reaper || !('MutationObserver' in window) || !document.body) return;
        reaper = new MutationObserver(() => {
            controllers.forEach(ctrl => {
                if (!ctrl.el.isConnected) ctrl.dispose();
            });
            if (!controllers.size && reaper) {
                reaper.disconnect();
                reaper = null;
            }
        });
        reaper.observe(document.body, {childList: true});
    };
    const layerOf = (index, unique) => {
        const byIndex = index !== undefined && index !== null ? document.getElementById('layui-layer' + index) : null;
        if (byIndex) return byIndex;
        return unique ? document.querySelector('.layui-layer.' + cssEscape(unique)) : null;
    };
    //最上面那一层弹窗（提示气泡、加载圈不算）
    const topLayer = () => {
        let top = null;
        let best = -Infinity;
        document.querySelectorAll('.layui-layer').forEach(node => {
            if (node.matches('.layui-layer-msg, .layui-layer-tips, .layui-layer-loading') || node.offsetParent === null && getComputedStyle(node).position !== 'fixed') return;
            if (getComputedStyle(node).display === 'none') return;
            const z = Number(node.style.zIndex) || Number(getComputedStyle(node).zIndex) || 0;
            if (z >= best) {
                best = z;
                top = node;
            }
        });
        return top;
    };
    const swalOpen = () => Boolean(document.querySelector('.swal2-container.swal2-backdrop-show, .swal2-container.swal2-shown'));

    const decorate = (index, options) => {
        const opts = options || {};
        const el = layerOf(index, opts.unique);
        if (!el) return null;
        if (el.__storeDialog) return el.__storeDialog;
        ensureStyle();
        const mobile = el.classList.contains('admin-mobile-layer-popup') || mobileLayout();
        const tone = TONES.includes(opts.tone) ? opts.tone : 'primary';
        el.classList.add('sd', 'sd--' + (SIZES.includes(opts.size) ? opts.size : 'md'));
        el.setAttribute('data-sd-tone', tone);
        if (mobile) el.classList.add('sd--mobile');
        const content = el.querySelector('.layui-layer-content');
        //opener：关窗后焦点还给打开它的按钮；touched：用户动过表单（Esc 关窗前要先问）
        const ctrl = {el: el, index: index, mobile: mobile, alive: true, busy: false, touched: false, rules: [], listeners: [], observers: [], opener: openerNow(el)};
        const listen = (target, type, fn, extra) => {
            target.addEventListener(type, fn, extra);
            ctrl.listeners.push(() => target.removeEventListener(type, fn, extra));
        };

        if (!mobile) {
            const title = el.querySelector('.layui-layer-title');
            if (title) {
                const id = 'sd-title-' + (++seq);
                const text = String(opts.title || title.textContent || '').trim();
                title.replaceChildren(h('div', {class: 'sd-head'},
                    h('span', {class: 'sd-head__icon', 'aria-hidden': 'true'}, mi(opts.icon || 'tune')),
                    h('div', {class: 'sd-head__text'},
                        h('span', {class: 'sd-head__title', id: id, text: text}),
                        opts.plugin ? chip(opts.plugin) : (opts.subtitle ? h('span', {class: 'sd-head__sub', text: String(opts.subtitle)}) : null))));
                el.setAttribute('role', 'dialog');
                el.setAttribute('aria-modal', 'true');
                el.setAttribute('aria-labelledby', id);
            }
            const close = el.querySelector('.layui-layer-setwin .layui-layer-close');
            if (close) {
                close.setAttribute('role', 'button');
                close.setAttribute('tabindex', '0');
                close.setAttribute('aria-label', i18n('关闭'));
                listen(close, 'keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    close.click();
                });
            }
            //按钮不能挪位置：layer 按按钮在按钮栏里的序号判断是「确定」还是「取消」。「取消」靠左只用 CSS 的 order
            el.querySelectorAll('.layui-layer-btn a').forEach(button => {
                button.setAttribute('role', 'button');
                button.setAttribute('tabindex', '0');
                listen(button, 'keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    button.click();
                });
            });
            //Esc 只关最上面那一层；输入法选字、下拉框开着、提交中、别的弹层已处理过（defaultPrevented）都不关。
            //填过内容的先问一声（和手机底部面板同一句话），免得按错键把写了一半的更新内容丢掉
            listen(document, 'keydown', event => {
                if (event.key !== 'Escape' || !ctrl.alive || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
                if (!el.isConnected) {
                    dispose();
                    return;
                }
                if (ctrl.busy || ctrl.asking || swalOpen() || topLayer() !== el || el.querySelector('.layui-form-selected, xm-select.xm-select-show')) return;
                event.preventDefault();
                if (!ctrl.touched) {
                    ctrl.close();
                    return;
                }
                ctrl.asking = true;
                confirm({title: i18n('放弃未保存的修改？'), text: i18n('当前表单还有未保存的内容。'), confirmText: i18n('放弃修改'), cancelText: i18n('继续编辑'), icon: 'edit_off', danger: true})
                    .then(yes => {
                        ctrl.asking = false;
                        if (yes && ctrl.alive) ctrl.close();
                    });
            });
            //Tab 留在弹窗里（aria-modal）；焦点在浮出去的下拉框、日期面板里时不管
            listen(document, 'keydown', event => {
                if (event.key !== 'Tab' || !ctrl.alive || !el.isConnected || topLayer() !== el || swalOpen()) return;
                const active = document.activeElement;
                if (active && active.closest && active.closest('.layui-laydate, .layui-anim, xm-select, .select2-container--open')) return;
                const items = Array.from(el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
                    .filter(node => node.offsetParent !== null || node === active);
                if (!items.length) return;
                const first = items[0];
                const last = items[items.length - 1];
                const inside = el.contains(active);
                if (event.shiftKey && (!inside || active === first)) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && (!inside || active === last)) {
                    event.preventDefault();
                    first.focus();
                }
            });
        } else if (opts.plugin && content && !content.querySelector(':scope > .sd-context')) {
            //手机底部面板的标题栏很窄：插件放在内容最上面
            content.prepend(h('div', {class: 'sd-context'}, chip(opts.plugin)));
        }

        /* ---- 表单：分区、说明、行内错误 ---- */
        const itemOf = name => el.querySelector('.layui-form-item.block-' + cssEscape(name));
        const blockOf = name => {
            const item = itemOf(name);
            return item ? item.querySelector(':scope > .layui-input-block') : null;
        };
        const controlsOf = name => Array.from(el.querySelectorAll('[name="' + cssEscape(name) + '"]'));
        const valueOf = name => {
            const nodes = controlsOf(name);
            if (!nodes.length) return '';
            if (nodes[0].type === 'radio' || nodes[0].type === 'checkbox') {
                const checked = nodes.find(node => node.checked);
                return checked ? String(checked.value) : '';
            }
            return String(nodes[0].value ?? '');
        };
        const describe = (name, id, on) => {
            controlsOf(name).forEach(control => {
                const ids = new Set(String(control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
                on ? ids.add(id) : ids.delete(id);
                if (ids.size) control.setAttribute('aria-describedby', Array.from(ids).join(' '));
                else control.removeAttribute('aria-describedby');
            });
        };
        ctrl.section = (beforeName, text) => {
            const item = itemOf(beforeName);
            if (!item || !text) return null;
            const node = h('div', {class: 'sd-section'}, h('span', {class: 'sd-section__title', text: text}));
            item.before(node);
            return node;
        };
        ctrl.help = (name, text) => {
            const block = blockOf(name);
            if (!block || !text) return null;
            const id = 'sd-help-' + (++seq);
            const node = h('div', {class: 'sd-help', id: id, text: text});
            block.append(node);
            describe(name, id, true);
            return node;
        };
        ctrl.error = (name, message) => {
            const block = blockOf(name);
            if (!block) return;
            let node = block.querySelector(':scope > .sd-error');
            if (!node) {
                node = h('div', {class: 'sd-error', id: 'sd-error-' + (++seq), 'aria-live': 'polite'}, mi('error_outline'), h('span'));
                block.append(node);
            }
            node.lastElementChild.textContent = message;
            itemOf(name).classList.add('is-invalid');
            controlsOf(name).forEach(control => control.setAttribute('aria-invalid', 'true'));
            describe(name, node.id, true);
        };
        ctrl.clear = name => {
            const block = blockOf(name);
            const node = block ? block.querySelector(':scope > .sd-error') : null;
            if (node) {
                describe(name, node.id, false);
                node.remove();
            }
            const item = itemOf(name);
            if (item) item.classList.remove('is-invalid');
            controlsOf(name).forEach(control => control.removeAttribute('aria-invalid'));
        };
        ctrl.focus = name => {
            const item = itemOf(name);
            if (!item) return;
            //按顺序找：看得见的输入框，其次是上传按钮、链接、单选框
            const target = controlsOf(name).find(control => control.offsetParent !== null && !control.disabled)
                || ['.layui-input-block button:not([disabled])', '.layui-input-block a[href]', '.layui-input-block [tabindex]:not([tabindex="-1"])', '.layui-form-radio', '.image-render']
                    .map(selector => item.querySelector(selector)).find(Boolean);
            item.scrollIntoView({block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth'});
            if (target && typeof target.focus === 'function') {
                if (!target.matches('button, a[href], input, textarea, select, [tabindex]')) target.setAttribute('tabindex', '-1');
                target.focus({preventScroll: true});
            }
        };
        const checkRule = rule => {
            try {
                return String(rule.check(valueOf(rule.name), valueOf) || '');
            } catch (error) {
                return '';
            }
        };
        ctrl.check = () => {
            let first = '';
            ctrl.rules.forEach(rule => {
                const message = checkRule(rule);
                if (message) {
                    ctrl.error(rule.name, message);
                    if (!first) first = rule.name;
                } else {
                    ctrl.clear(rule.name);
                }
            });
            if (first) ctrl.focus(first);
            return !first;
        };
        //规则：[{name, check(value, valueOf) → 出错时返回提示文字}]；点主按钮时先过一遍，没过就不提交
        ctrl.validate = rules => {
            ctrl.rules = (Array.isArray(rules) ? rules : []).filter(rule => rule && rule.name && typeof rule.check === 'function');
            //上传图片这类栏位只用 .val() 写值、不发事件：盯着它那一块的变化，传好后错误自己消失
            if ('MutationObserver' in window) {
                ctrl.rules.forEach(rule => {
                    const block = blockOf(rule.name);
                    const hidden = controlsOf(rule.name).every(control => control.type === 'hidden' || control.offsetParent === null);
                    if (!block || !hidden) return;
                    const observer = new MutationObserver(() => {
                        if (!ctrl.alive || !block.querySelector(':scope > .sd-error')) return;
                        if (!checkRule(rule)) ctrl.clear(rule.name);
                    });
                    observer.observe(block, {childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'value']});
                    ctrl.observers.push(observer);
                });
            }
            return ctrl;
        };
        //改过的栏位即时重验：只清掉已经修好的错误，还没碰过的栏位不提前报错
        const recheck = event => {
            const name = event.target && event.target.getAttribute ? event.target.getAttribute('name') : '';
            if (!name) return;
            const rule = ctrl.rules.find(item => item.name === name);
            const block = blockOf(name);
            if (!rule || !block || !block.querySelector(':scope > .sd-error')) return;
            const message = checkRule(rule);
            message ? ctrl.error(name, message) : ctrl.clear(name);
        };
        listen(el, 'input', recheck);
        listen(el, 'change', recheck);
        const touch = event => {
            if (event.isTrusted && event.target && event.target.closest && event.target.closest('.layui-layer-content')) ctrl.touched = true;
        };
        listen(el, 'input', touch);
        listen(el, 'change', touch);
        //弹窗里的 form 没拦 submit：只有一个输入框时按回车会整页重新加载。改成和点主按钮一样（先校验再提交）
        listen(el, 'submit', event => {
            event.preventDefault();
            const primary = el.querySelector('.layui-layer-btn .layui-layer-btn0');
            if (primary && !ctrl.busy) primary.click();
        }, true);
        //提交中不能关窗：请求还在跑，关掉再开会拿到新的提交函数、同一个插件再送一次
        listen(el, 'click', event => {
            if (!ctrl.busy || !event.target.closest) return;
            const closer = event.target.closest('.layui-layer-setwin .layui-layer-close, .layui-layer-btn .layui-layer-btn1');
            if (!closer || !el.contains(closer)) return;
            event.preventDefault();
            event.stopPropagation();
        }, true);
        //主按钮：提交中不再响应；有规则时先校验。捕获阶段拦下，layer 自己的点击处理就不会执行
        listen(el, 'click', event => {
            const primary = event.target.closest ? event.target.closest('.layui-layer-btn .layui-layer-btn0') : null;
            if (!primary || !el.contains(primary)) return;
            if (ctrl.busy || (ctrl.rules.length && !ctrl.check())) {
                event.preventDefault();
                event.stopPropagation();
            }
        }, true);

        ctrl.setBusy = on => {
            ctrl.busy = Boolean(on);
            el.classList.toggle('is-busy', ctrl.busy);
            const primary = el.querySelector('.layui-layer-btn .layui-layer-btn0');
            if (primary) {
                primary.setAttribute('aria-disabled', String(ctrl.busy));
                if (ctrl.busy) primary.setAttribute('aria-busy', 'true');
                else primary.removeAttribute('aria-busy');
            }
        };
        ctrl.close = () => {
            if (typeof layer !== 'undefined' && layer && typeof layer.close === 'function') layer.close(index);
        };
        //次要按钮改名（例如只读的弹窗把「取消」改成「关闭」），保留按钮上的图标
        ctrl.secondary = text => {
            const button = el.querySelector('.layui-layer-btn .layui-layer-btn1');
            if (!button || !text) return;
            const icon = button.querySelector('i, .material-icons-outlined, .admin-mobile-btn-icon');
            button.replaceChildren(...(icon ? [icon, document.createTextNode(' ' + text)] : [document.createTextNode(text)]));
        };
        const dispose = () => {
            if (!ctrl.alive) return;
            ctrl.alive = false;
            ctrl.listeners.forEach(off => off());
            ctrl.listeners = [];
            ctrl.observers.forEach(observer => observer.disconnect());
            ctrl.observers = [];
            controllers.delete(ctrl);
            if (el.__storeDialog === ctrl) delete el.__storeDialog;
            //关窗后焦点还给打开它的按钮（列表重画过就按 id 找回同一个）；焦点已经去了别处（例如接着打开的下一个弹窗）就不抢
            const active = document.activeElement;
            const lost = !active || active === document.body || !active.isConnected || el.contains(active);
            const opener = ctrl.opener && (ctrl.opener.isConnected ? ctrl.opener : (ctrl.opener.id ? document.getElementById(ctrl.opener.id) : null));
            if (!mobile && lost && opener && typeof opener.focus === 'function') opener.focus({preventScroll: true});
        };
        ctrl.dispose = dispose;
        el.__storeDialog = ctrl;
        controllers.add(ctrl);
        watchRemoval();

        //只读的弹窗（focus:false）把焦点放在弹窗本身：遮罩后面的按钮不会被回车再按一次
        if (!mobile && opts.focus === false) {
            window.setTimeout(() => {
                if (!ctrl.alive || !el.isConnected || el.contains(document.activeElement)) return;
                if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
                el.focus({preventScroll: true});
            }, 60);
        }
        //电脑上打开后把焦点放进第一个可填的栏位（手机底部面板由后台自己处理）
        if (!mobile && opts.focus !== false) {
            window.setTimeout(() => {
                if (!ctrl.alive || !el.isConnected) return;
                const target = typeof opts.focus === 'string'
                    ? controlsOf(opts.focus).find(control => control.offsetParent !== null)
                    : Array.from(el.querySelectorAll('.layui-layer-content input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([disabled]), .layui-layer-content textarea:not([disabled])'))
                        .find(control => control.offsetParent !== null);
                if (target && !el.contains(document.activeElement)) {
                    target.focus({preventScroll: true});
                    if (typeof target.setSelectionRange === 'function' && (target.tagName === 'TEXTAREA' || /^(text|search|url|tel)$/.test(target.type || 'text'))) {
                        try {
                            target.setSelectionRange(target.value.length, target.value.length);
                        } catch (error) {
                            // 部分输入框不支持选区
                        }
                    }
                }
            }, 60);
        }
        return ctrl;
    };

    const busy = (index, on) => {
        const el = layerOf(index);
        if (el && el.__storeDialog) el.__storeDialog.setBusy(on);
    };

    /* ---------- 确认框：同一套样子；电脑居中、手机从底部弹出 ---------- */

    const confirms = new Set();
    const confirm = options => new Promise(resolve => {
        const opts = options || {};
        const title = String(opts.title || '');
        const text = String(opts.text || '');
        const okText = String(opts.confirmText || i18n('确认'));
        const cancelText = String(opts.cancelText || i18n('取消'));
        const danger = opts.danger === true;
        const tone = danger ? 'danger' : (TONES.includes(opts.tone) ? opts.tone : 'primary');
        if (typeof layer === 'undefined' || !layer || typeof layer.open !== 'function') {
            resolve(window.confirm([title, text].filter(Boolean).join('\n')));
            return;
        }
        ensureStyle();
        const mobile = mobileLayout();
        const reduce = reducedMotion();
        const opener = document.activeElement;
        const uid = 'sd-confirm-' + (++seq);
        const state = {settled: false, index: null, off: []};
        const finish = value => {
            if (state.settled) return;
            state.settled = true;
            resolve(value);
            if (state.index !== null) layer.close(state.index);
        };
        //文字一律转义；换行照原样显示（CSS pre-line）
        const html = `<div class="sd-confirm" role="alertdialog" aria-modal="true" aria-labelledby="${uid}-t" aria-describedby="${uid}-d">`
            + `<span class="sd-confirm__icon" aria-hidden="true"><span class="material-icons-outlined">${escapeHtml(opts.icon || (danger ? 'warning_amber' : 'help_outline'))}</span></span>`
            + `<div class="sd-confirm__main"><h3 class="sd-confirm__title" id="${uid}-t">${escapeHtml(title)}</h3>`
            + `<div class="sd-confirm__plugin"></div>`
            + `<p class="sd-confirm__text" id="${uid}-d">${escapeHtml(text)}</p></div>`
            + `<div class="sd-confirm__acts"><button type="button" class="sd-btn sd-btn--ghost" data-sd-act="cancel">${escapeHtml(cancelText)}</button>`
            + `<button type="button" class="sd-btn sd-btn--${tone}" data-sd-act="ok">${escapeHtml(okText)}</button></div></div>`;
        state.index = layer.open({
            type: 1,
            title: false,
            closeBtn: 0,
            shade: mobile ? 0.46 : 0.32,
            shadeClose: true,
            resize: false,
            move: false,
            area: mobile ? ['100%', 'auto'] : [Math.min(440, window.innerWidth - 32) + 'px', 'auto'],
            offset: mobile ? 'b' : 'auto',
            anim: reduce ? -1 : (mobile ? 2 : 0),
            isOutAnim: !reduce,
            skin: 'sd-confirm-layer sd-tone-' + tone + (mobile ? ' sd-sheet' : ''),
            content: html,
            success: (layero, layerIndex) => {
                const root = layero && layero[0] ? layero[0] : document.getElementById('layui-layer' + layerIndex);
                if (!root) return;
                const slot = root.querySelector('.sd-confirm__plugin');
                const tag = opts.plugin ? chip(opts.plugin) : null;
                if (slot && tag) slot.append(tag);
                else if (slot) slot.remove();
                //layer 按打开那一刻的内容量死了高度：插件标签是之后才放进去的，交还给内容并重新置中
                const box = root.querySelector('.layui-layer-content');
                if (box) box.style.height = 'auto';
                root.style.height = 'auto';
                if (!mobile) root.style.top = Math.max(16, Math.round((window.innerHeight - root.offsetHeight) / 2)) + 'px';
                const ok = root.querySelector('[data-sd-act="ok"]');
                const cancel = root.querySelector('[data-sd-act="cancel"]');
                ok.addEventListener('click', () => finish(true));
                cancel.addEventListener('click', () => finish(false));
                //捕获阶段处理 Esc 和 Tab：底下的弹窗（含手机底部面板）不会跟着关、焦点也不会被拉回去
                const onKey = event => {
                    if (state.settled || !root.isConnected) return;
                    if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        finish(false);
                    } else if (event.key === 'Tab') {
                        event.preventDefault();
                        event.stopPropagation();
                        const order = [cancel, ok];
                        const at = order.indexOf(document.activeElement);
                        order[(at + (event.shiftKey ? order.length - 1 : 1)) % order.length].focus();
                    }
                };
                document.addEventListener('keydown', onKey, true);
                state.off.push(() => document.removeEventListener('keydown', onKey, true));
                //手机上按返回键：底下的面板会被关掉，确认框也跟着取消，不留一个没有归属的框
                if (mobile) {
                    const onPop = () => finish(false);
                    window.addEventListener('popstate', onPop);
                    state.off.push(() => window.removeEventListener('popstate', onPop));
                }
                //危险操作把焦点放在「取消」上，回车不会误触
                window.setTimeout(() => {
                    if (!state.settled && root.isConnected) (danger ? cancel : ok).focus({preventScroll: true});
                }, 30);
            },
            end: () => {
                state.off.forEach(off => off());
                state.off = [];
                confirms.delete(state);
                if (!state.settled) {
                    state.settled = true;
                    resolve(false);
                }
                if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({preventScroll: true});
            }
        });
        confirms.add(state);
    });

    const dispose = () => {
        document.removeEventListener('pointerdown', noteTrigger, true);
        document.removeEventListener('focusin', noteTrigger, true);
        lastTrigger = null;
        Array.from(controllers).forEach(ctrl => ctrl.dispose());
        controllers.clear();
        if (reaper) {
            reaper.disconnect();
            reaper = null;
        }
        Array.from(confirms).forEach(state => {
            if (state.index !== null && typeof layer !== 'undefined' && layer) layer.close(state.index);
        });
        confirms.clear();
    };

    /* ---------- 样式（跟着本文件的 ?rev= 一起更新） ---------- */

    function ensureStyle() {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.setAttribute('data-rev', STYLE_REV);
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    }

    //和插件市场同一组设计变量（storefront.js 的 --sf-*）
    const CSS = `
.layui-layer.sd,.layui-layer.sd-confirm-layer{
 --sd-surface:var(--md-surface,#fff);--sd-text:var(--md-on-surface,rgba(0,0,0,.87));--sd-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --sd-faint:var(--md-on-surface-dis,rgba(0,0,0,.38));--sd-line:var(--md-divider,rgba(0,0,0,.12));--sd-hover:var(--md-hover-overlay,rgba(0,0,0,.04));
 --sd-primary:var(--md-primary,#1976d2);--sd-on-primary:var(--md-on-primary,#fff);--sd-ok:var(--md-success,#2e7d32);--sd-warn:var(--md-warning,#ed6c02);
 --sd-danger:var(--md-error,#d32f2f);--sd-soft:color-mix(in srgb,var(--sd-text) 5%,var(--sd-surface));--sd-exclusive:#9a6200;
 --sd-ease:cubic-bezier(.2,.8,.2,1);--sd-tone:var(--sd-primary)}
:root[data-theme="dark"] .layui-layer.sd,:root[data-theme="dark"] .layui-layer.sd-confirm-layer{--sd-soft:color-mix(in srgb,var(--sd-text) 7%,var(--sd-surface));--sd-exclusive:#f4c269}
html[data-admin-layout="mobile"] .layui-layer.sd,html[data-admin-layout="mobile"] .layui-layer.sd-confirm-layer{
 --sd-surface:var(--admin-mobile-surface,#fff);--sd-text:var(--admin-mobile-text,#111315);--sd-muted:var(--admin-mobile-muted,#626970);
 --sd-line:var(--admin-mobile-line,rgba(17,19,21,.06));--sd-soft:var(--admin-mobile-surface-2,#e9eef1);--sd-primary:var(--admin-mobile-primary-ink,#006b45);
 --sd-danger:var(--admin-mobile-danger-ink,#a92035);--sd-warn:var(--admin-mobile-warning-ink,#7a4300)}
.layui-layer.sd[data-sd-tone="success"],.layui-layer.sd-tone-success{--sd-tone:var(--sd-ok)}
.layui-layer.sd[data-sd-tone="warning"],.layui-layer.sd-tone-warning{--sd-tone:var(--sd-warn)}
.layui-layer.sd[data-sd-tone="danger"],.layui-layer.sd-tone-danger{--sd-tone:var(--sd-danger)}
.layui-layer.sd *,.layui-layer.sd-confirm-layer *{box-sizing:border-box}
.layui-layer.sd:focus,.layui-layer.sd-confirm-layer:focus{outline:none}

/* 电脑：外框、标题区、按钮栏（手机底部面板沿用后台自己的样子） */
:root[data-theme] .layui-layer.component-popup.sd:not(.sd--mobile){border:0;border-radius:22px;background:var(--sd-surface)!important;
 box-shadow:0 32px 80px -28px rgba(15,23,42,.5),0 0 0 1px color-mix(in srgb,var(--sd-text) 6%,transparent)!important}
:root[data-theme="dark"] .layui-layer.component-popup.sd:not(.sd--mobile){box-shadow:0 32px 80px -24px rgba(0,0,0,.8),0 0 0 1px var(--sd-line)!important}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-title{display:flex;align-items:center;height:auto!important;min-height:0;padding:20px 64px 18px 24px!important;
 overflow:visible;white-space:normal;line-height:1.3!important;font-size:inherit!important;color:var(--sd-text);background:var(--sd-surface)!important;
 border:0!important;border-bottom:1px solid var(--sd-line)!important;border-radius:22px 22px 0 0!important;box-shadow:none!important}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-setwin{top:24px!important;right:18px!important}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-setwin .layui-layer-close{border-radius:50%;outline-offset:2px}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-setwin .layui-layer-close:focus-visible{outline:2px solid var(--sd-primary)}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-content{min-height:0!important;max-height:calc(100vh - 220px)!important;overflow-y:auto!important;background:var(--sd-surface)}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-card-body{padding:22px 24px 10px!important;background:var(--sd-surface)}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-btn{display:flex!important;justify-content:flex-end;align-items:center;gap:10px;
 padding:14px 24px 18px!important;text-align:right;background:var(--sd-surface)!important;border-top:1px solid var(--sd-line)!important;border-radius:0 0 22px 22px!important;box-shadow:none!important}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-btn a{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:40px!important;line-height:1!important;
 margin:0!important;padding:0 20px!important;border-radius:999px!important;font-size:13.5px;font-weight:650;letter-spacing:.01em;transition:filter .15s ease,background-color .15s ease,color .15s ease,box-shadow .15s ease}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-btn .layui-layer-btn0{background:var(--sd-primary)!important;border:0!important;color:var(--sd-on-primary)!important;
 box-shadow:0 10px 20px -12px color-mix(in srgb,var(--sd-primary) 80%,transparent)!important}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-btn .layui-layer-btn0:hover{filter:brightness(1.06)}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-btn .layui-layer-btn1{order:-1;background:transparent!important;border:0!important;color:var(--sd-muted)!important;box-shadow:inset 0 0 0 1px var(--sd-line)!important}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-btn .layui-layer-btn1:hover{background:var(--sd-hover)!important;color:var(--sd-text)!important}
:root[data-theme] .layui-layer.sd:not(.sd--mobile) .layui-layer-btn a:focus-visible{outline:2px solid var(--sd-primary);outline-offset:2px}
.layui-layer.sd .layui-layer-btn a i{font-size:15px}
.layui-layer.sd.is-busy .layui-layer-btn .layui-layer-btn0{pointer-events:none;filter:saturate(.85);opacity:.82}
.layui-layer.sd.is-busy .layui-layer-btn .layui-layer-btn0>:is(i,.material-icons-outlined,.admin-mobile-btn-icon){display:none}
.layui-layer.sd.is-busy .layui-layer-btn .layui-layer-btn0::before{content:"";flex:none;width:14px;height:14px;margin-right:2px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:sd-spin .7s linear infinite}
@keyframes sd-spin{to{transform:rotate(360deg)}}
.sd-head{display:flex;align-items:center;gap:14px;min-width:0;width:100%}
.sd-head__icon{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:12px;color:var(--sd-tone);background:color-mix(in srgb,var(--sd-tone) 12%,transparent)}
.sd-head__icon .material-icons-outlined{font-size:22px}
.sd-head__text{display:grid;gap:5px;min-width:0}
.sd-head__title{overflow:hidden;color:var(--sd-text);font-size:16.5px;font-weight:760;letter-spacing:-.01em;line-height:1.3;white-space:nowrap;text-overflow:ellipsis}
.sd-head__sub{color:var(--sd-muted);font-size:12.5px;font-weight:500;line-height:1.4}

/* 插件小标签 */
.sd-plugin{display:inline-flex;align-items:center;gap:7px;min-width:0;max-width:100%;color:var(--sd-muted);font-size:12.5px;font-weight:600;line-height:1.3}
.sd-plugin__icon{position:relative;flex:none;display:grid;place-items:center;width:20px;height:20px;overflow:hidden;border-radius:6px;background:var(--sd-soft);color:var(--sd-faint);
 box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sd-text) 7%,transparent)}
.sd-plugin__icon img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.sd-plugin__icon .material-icons-outlined{font-size:14px}
.sd-plugin__name{min-width:0;overflow:hidden;color:var(--sd-text);white-space:nowrap;text-overflow:ellipsis;text-spacing-trim:trim-start}
.sd-plugin__ver{flex:none;color:var(--sd-faint);font-variant-numeric:tabular-nums}
.sd-context{padding:0 0 16px}
.sd-context .sd-plugin{font-size:13px}

/* 表单：分区标题、说明、错误 */
.layui-layer.sd .layui-form-item{margin-bottom:18px}
.layui-layer.sd .layui-form-item:last-child{margin-bottom:6px}
.sd-section{display:flex;align-items:center;gap:12px;margin:10px 0 16px;color:var(--sd-muted);font-size:12px;font-weight:720;letter-spacing:.06em}
.sd-section::after{content:"";flex:1;height:1px;background:var(--sd-line)}
.layui-card-body form>.sd-section:first-child{margin-top:0}
.sd-help{margin-top:6px;color:var(--sd-muted);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.sd-error{display:flex;align-items:flex-start;gap:5px;margin-top:6px;color:var(--sd-danger);font-size:12px;font-weight:650;line-height:1.55}
.sd-error .material-icons-outlined{flex:none;margin-top:1px;font-size:15px}
.sd-error~.sd-help,.sd-help:has(~.sd-error){display:none}
:root[data-theme] .layui-layer.sd .is-invalid :is(.layui-input,.layui-textarea){border-color:var(--sd-danger)!important;box-shadow:0 0 0 3px color-mix(in srgb,var(--sd-danger) 13%,transparent)!important}
:root[data-theme] .layui-layer.sd .is-invalid :is(.layui-form-label,.mui-sf__label){color:var(--sd-danger)!important}
:root[data-theme] .layui-layer.sd .is-invalid :is(.image-upload,.file-upload){box-shadow:0 0 0 2px color-mix(in srgb,var(--sd-danger) 60%,transparent)!important}

/* 提示块 */
.sd-callout{display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;margin:0 0 18px;padding:13px 16px 13px 14px;border-radius:14px;
 color:var(--sd-text);background:color-mix(in srgb,var(--sd-co) 8%,var(--sd-surface));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sd-co) 18%,transparent);--sd-co:var(--sd-primary)}
.sd-callout--danger{--sd-co:var(--sd-danger)}
.sd-callout--warning{--sd-co:var(--sd-warn)}
.sd-callout--success{--sd-co:var(--sd-ok)}
.sd-callout__icon{margin-top:1px;color:var(--sd-co);font-size:20px}
.sd-callout__main{display:grid;gap:4px;min-width:0;font-size:13px;line-height:1.7}
.sd-callout__title{color:var(--sd-text);font-size:13.5px;font-weight:720}
.sd-callout__body{min-width:0;color:var(--sd-muted);overflow-wrap:anywhere}
.sd-callout__body>p{margin:0}
.sd-callout__body>p+p{margin-top:4px}
.sd-callout__body code{padding:1px 6px;border-radius:5px;background:color-mix(in srgb,var(--sd-text) 7%,transparent);color:var(--sd-text);
 font:600 12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;display:inline-block;max-width:100%;overflow-wrap:anywhere;vertical-align:baseline}
.sd-checks{display:grid;gap:4px;margin:6px 0 0;padding:0;list-style:none}
.sd-checks li{display:grid;grid-template-columns:16px minmax(0,1fr);gap:6px;color:var(--sd-muted);font-size:12.5px;line-height:1.6}
.sd-checks .material-icons-outlined{margin-top:2px;font-size:15px;color:var(--sd-co)}

/* 确认框 */
:root[data-theme] .layui-layer.sd-confirm-layer{overflow:hidden;border:0;border-radius:22px!important;background:var(--sd-surface)!important;
 box-shadow:0 32px 80px -28px rgba(15,23,42,.5),0 0 0 1px color-mix(in srgb,var(--sd-text) 6%,transparent)!important}
:root[data-theme="dark"] .layui-layer.sd-confirm-layer{box-shadow:0 32px 80px -24px rgba(0,0,0,.8),0 0 0 1px var(--sd-line)!important}
.layui-layer.sd-confirm-layer .layui-layer-content{overflow:visible!important;background:transparent!important}
.sd-confirm{display:grid;grid-template-columns:44px minmax(0,1fr);gap:0 16px;padding:24px 24px 20px;color:var(--sd-text)}
.sd-confirm__icon{display:grid;place-items:center;width:44px;height:44px;border-radius:14px;color:var(--sd-tone);background:color-mix(in srgb,var(--sd-tone) 12%,transparent)}
.sd-confirm__icon .material-icons-outlined{font-size:24px}
.sd-confirm__main{display:grid;gap:8px;min-width:0}
.sd-confirm__title{margin:2px 0 0;color:var(--sd-text);font-size:16.5px;font-weight:760;letter-spacing:-.01em;line-height:1.35}
.sd-confirm__plugin:empty{display:none}
.sd-confirm__text{margin:0;color:var(--sd-muted);font-size:13.5px;line-height:1.7;white-space:pre-line;overflow-wrap:anywhere}
.sd-confirm__text:empty{display:none}
.sd-confirm__acts{grid-column:1/-1;display:flex;justify-content:flex-end;gap:10px;margin-top:22px}
.sd-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:40px;padding:0 20px;border:0;border-radius:999px;
 font:650 13.5px/1 var(--md-font,inherit);letter-spacing:.01em;white-space:nowrap;cursor:pointer;transition:filter .15s ease,background-color .15s ease,color .15s ease}
.sd-btn:focus-visible{outline:2px solid var(--sd-primary);outline-offset:2px}
.sd-btn--ghost{background:transparent;color:var(--sd-muted);box-shadow:inset 0 0 0 1px var(--sd-line)}
.sd-btn--ghost:hover{background:var(--sd-hover);color:var(--sd-text)}
.sd-btn--primary{background:var(--sd-primary);color:var(--sd-on-primary)}
.sd-btn--success{background:var(--sd-ok);color:#fff}
.sd-btn--warning{background:var(--sd-warn);color:#fff}
.sd-btn--danger{background:var(--sd-danger);color:#fff}
.sd-btn:is(.sd-btn--primary,.sd-btn--success,.sd-btn--warning,.sd-btn--danger):hover{filter:brightness(1.07)}
:root[data-theme="dark"] .sd-btn:is(.sd-btn--success,.sd-btn--warning,.sd-btn--danger){color:rgba(0,0,0,.87)}

/* 手机：确认框从底部弹出，按钮跟后台底部面板一样（主按钮在前、较宽） */
:root[data-theme] .layui-layer.sd-confirm-layer.sd-sheet{position:fixed!important;top:auto!important;right:0!important;bottom:0!important;left:0!important;width:100%!important;
 max-width:100vw;border-radius:28px 28px 0 0!important;padding-bottom:env(safe-area-inset-bottom);box-shadow:var(--admin-mobile-shadow,0 18px 52px -16px rgba(12,18,24,.28))!important}
.sd-sheet .sd-confirm{grid-template-columns:minmax(0,1fr);justify-items:center;gap:0;padding:28px calc(20px + env(safe-area-inset-right)) 12px calc(20px + env(safe-area-inset-left));text-align:center}
.sd-sheet .sd-confirm__icon{margin-bottom:14px}
.sd-sheet .sd-confirm__main{justify-items:center}
.sd-sheet .sd-confirm__title{font-size:18px}
.sd-sheet .sd-confirm__acts{display:grid;grid-template-columns:1.6fr 1fr;width:100%;margin-top:22px}
.sd-sheet .sd-confirm__acts [data-sd-act="ok"]{order:-1}
.sd-sheet .sd-btn{height:48px;border-radius:14px;font-size:14px;font-weight:750}
html[data-admin-layout="mobile"] .sd-sheet .sd-btn--primary{background:var(--admin-mobile-primary,#00d982);color:var(--admin-mobile-on-primary,#07140d)}
html[data-admin-layout="mobile"] .sd-sheet .sd-btn--danger{background:var(--admin-mobile-danger,#df3f50);color:#fff}
html[data-admin-layout="mobile"] .sd-sheet .sd-btn--warning{background:var(--admin-mobile-warning,#d98919);color:#241500}

@media (prefers-reduced-motion:reduce){
 .layui-layer.sd .layui-layer-btn a,.sd-btn{transition:none}
 .layui-layer.sd.is-busy .layui-layer-btn .layui-layer-btn0::before{animation-duration:1.6s}
}
`;

    window.StoreDialog = {
        version: STYLE_REV,
        decorate: decorate,
        busy: busy,
        confirm: confirm,
        chip: chip,
        callout: callout,
        dispose: dispose
    };
}();
