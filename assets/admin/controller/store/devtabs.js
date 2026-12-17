!function () {
    'use strict';
    /* Developer center sub-navigation: three tabs (plugins / earnings / MCP) over the static panels in Developer.html.
       Remembers the last tab, follows the URL hash (#plugins, #earnings, #mcp) and hides tabs whose content is unavailable.
       pjax re-runs this file on every visit; developer.js calls destroy() when leaving. */

    const previous = window.StoreDevTabs;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // a stale instance must not block the new one
        }
    }

    const STYLE_ID = 'store-dev-tabs-style';
    const STORE_KEY = 'acg_dev_tab';
    const TABS = [
        {key: 'plugins', icon: 'extension', label: () => i18n('我的插件')},
        {key: 'earnings', icon: 'account_balance_wallet', label: () => i18n('收益与提现')},
        {key: 'mcp', icon: 'smart_toy', label: () => 'MCP'}
    ];
    const ALIASES = {plugins: 'plugins', earnings: 'earnings', withdraw: 'earnings', mcp: 'mcp', 'mcp-card': 'mcp'};
    const KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];

    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    const mi = name => h('span', {class: 'material-icons-outlined', 'aria-hidden': 'true', text: name});
    const resolve = value => Object.prototype.hasOwnProperty.call(ALIASES, String(value || '')) ? ALIASES[value] : '';
    const fromHash = () => {
        try {
            return resolve(decodeURIComponent(window.location.hash.replace(/^#/, '')));
        } catch (error) {
            return '';
        }
    };
    const readSaved = () => {
        try {
            return resolve(window.localStorage.getItem(STORE_KEY));
        } catch (error) {
            return '';
        }
    };
    const save = key => {
        try {
            window.localStorage.setItem(STORE_KEY, key);
        } catch (error) {
            // private mode: the tab is just not remembered
        }
    };
    //replaceState keeps pjax's history entry; only the hash changes
    const writeHash = key => {
        try {
            const url = new URL(window.location.href);
            if (url.hash === '#' + key) return;
            url.hash = key;
            window.history.replaceState(window.history.state, '', url.href);
        } catch (error) {
            // an unchangeable URL only loses the deep link
        }
    };

    const pages = new Set();

    const attach = options => {
        const opts = options || {};
        const root = typeof opts.root === 'string' ? document.querySelector(opts.root) : opts.root;
        if (!root) return null;
        ensureStyle();
        //pjax restores a cached copy of the page on Back, including the previous tab row
        root.querySelectorAll(':scope > .dvt-bar').forEach(node => node.remove());

        const page = {alive: true, current: '', listeners: [], observer: null};
        const available = {plugins: true, earnings: true, mcp: true};
        const panels = {};
        const buttons = {};
        const marks = {};
        const listen = (target, type, fn) => {
            target.addEventListener(type, fn);
            page.listeners.push(() => target.removeEventListener(type, fn));
        };

        const list = h('div', {class: 'dvt', role: 'tablist', 'aria-label': i18n('开发者中心'), 'data-admin-mobile-local-tabs': ''});
        const thumb = h('span', {class: 'dvt-thumb', 'aria-hidden': 'true'});
        list.append(thumb);
        TABS.forEach(tab => {
            const panel = root.querySelector(`[data-dvt-panel="${tab.key}"]`);
            if (!panel) {
                available[tab.key] = false;
                return;
            }
            panels[tab.key] = panel;
            const dot = h('span', {class: 'dvt-dot', 'aria-hidden': 'true', hidden: true});
            const note = h('span', {class: 'dvt-sr'});
            const button = h('button', {
                type: 'button', role: 'tab', class: 'dvt-tab', id: 'dev-tab-' + tab.key, 'data-dvt': tab.key,
                'aria-controls': panel.id, 'aria-selected': 'false', tabindex: '-1'
            }, mi(tab.icon), h('span', {class: 'dvt-tab__label', text: tab.label()}), dot, note);
            button.addEventListener('click', () => select(tab.key, {user: true}));
            panel.setAttribute('role', 'tabpanel');
            panel.setAttribute('aria-labelledby', button.id);
            panel.classList.add('dvt-panel');
            buttons[tab.key] = button;
            marks[tab.key] = {dot: dot, note: note, label: tab.label()};
            list.append(button);
        });
        const bar = h('div', {class: 'dvt-bar'}, list);
        root.prepend(bar);

        const visibleKeys = () => TABS.map(tab => tab.key).filter(key => buttons[key] && available[key]);

        //the sliding highlight follows the selected tab; without a measurement the tab paints its own background
        const placeThumb = animate => {
            const button = buttons[page.current];
            if (!button || button.hidden || !button.offsetWidth) {
                list.classList.remove('has-thumb');
                return;
            }
            list.classList.toggle('is-animated', Boolean(animate) && list.classList.contains('has-thumb'));
            thumb.style.width = button.offsetWidth + 'px';
            thumb.style.transform = `translateX(${button.offsetLeft}px)`;
            list.classList.add('has-thumb');
            reveal(animate);
        };
        const syncBar = () => {
            bar.hidden = visibleKeys().length < 2;
        };
        //narrow screens with long labels scroll the row sideways: keep the selected tab in view
        function reveal(smooth) {
            const button = buttons[page.current];
            if (!button || bar.scrollWidth <= bar.clientWidth + 1) return;
            const left = Math.max(0, Math.min(button.offsetLeft + button.offsetWidth / 2 - bar.clientWidth / 2, bar.scrollWidth - bar.clientWidth));
            bar.scrollTo({left: left, behavior: smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto'});
        }
        //after switching from a long list, start the new panel at the tab row instead of somewhere below it
        const keepInView = () => {
            const top = bar.getBoundingClientRect().top;
            const margin = parseFloat(window.getComputedStyle(bar).scrollMarginTop) || 0;
            if (top < margin) bar.scrollIntoView({block: 'start', behavior: 'auto'});
        };

        const select = (value, how) => {
            const key = resolve(value);
            const flags = how || {};
            if (!page.alive || !key || !buttons[key] || !available[key]) return false;
            const changed = key !== page.current;
            page.current = key;
            TABS.forEach(tab => {
                const button = buttons[tab.key];
                if (!button) return;
                const on = tab.key === key;
                button.setAttribute('aria-selected', String(on));
                button.tabIndex = on ? 0 : -1;
                panels[tab.key].hidden = !on;
            });
            placeThumb(changed && flags.user);
            if (flags.user) {
                save(key);
                writeHash(key);
                if (changed) keepInView();
            }
            if (flags.focus) buttons[key].focus({preventScroll: true});
            return true;
        };
        const fallback = () => {
            const key = visibleKeys()[0];
            if (key) select(key, {focus: list.contains(document.activeElement)});
        };

        list.addEventListener('keydown', event => {
            if (!KEYS.includes(event.key)) return;
            const keys = visibleKeys();
            const at = keys.indexOf(event.target && event.target.getAttribute ? event.target.getAttribute('data-dvt') : '');
            if (at < 0) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 0
                : event.key === 'End' ? keys.length - 1
                    : (at + (event.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length;
            select(keys[next], {user: true, focus: true});
        });
        listen(window, 'hashchange', () => {
            const key = fromHash();
            if (key && key !== page.current) select(key, {user: true});
        });
        if ('ResizeObserver' in window) {
            page.observer = new ResizeObserver(() => placeThumb(false));
            page.observer.observe(list);
            Object.values(buttons).forEach(button => page.observer.observe(button));
        }

        //a deep link counts as a visit; otherwise reopen the last tab
        const linked = fromHash();
        if (linked && select(linked, {})) save(linked);
        else if (!select(readSaved(), {})) select('plugins', {});
        syncBar();

        const handle = {
            select: (key, how) => select(key, how),
            current: () => page.current,
            //unavailable tabs disappear; if it was the open one, the first remaining tab opens (not remembered)
            available(key, on) {
                if (!page.alive || !buttons[key] || key === 'plugins') return;
                const value = Boolean(on);
                if (available[key] === value) return;
                available[key] = value;
                buttons[key].hidden = !value;
                syncBar();
                if (!value && page.current === key) fallback();
                else placeThumb(false);
            },
            //a small dot after the label: on / off / none / wait, with text for screen readers and the tooltip
            status(key, tone, text) {
                const mark = marks[key];
                if (!page.alive || !mark) return;
                mark.dot.hidden = !tone;
                mark.dot.setAttribute('data-tone', tone || '');
                mark.note.textContent = tone && text ? text : '';
                if (tone && text) buttons[key].title = `${mark.label} · ${text}`;
                else buttons[key].removeAttribute('title');
            },
            destroy() {
                if (!page.alive) return;
                page.alive = false;
                page.listeners.forEach(off => off());
                page.listeners = [];
                if (page.observer) page.observer.disconnect();
                page.observer = null;
                bar.remove();
                Object.values(panels).forEach(panel => {
                    panel.hidden = false;
                    panel.removeAttribute('role');
                    panel.removeAttribute('aria-labelledby');
                    panel.classList.remove('dvt-panel');
                });
                pages.delete(page);
            }
        };
        page.destroy = handle.destroy;
        pages.add(page);
        return handle;
    };

    const dispose = () => {
        Array.from(pages).forEach(page => page.destroy());
        pages.clear();
    };

    function ensureStyle() {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    }

    //same tokens as the developer center header (devfront.js --dv-*)
    const CSS = `
.dvt-bar{--dvt-surface:var(--md-surface,#fff);--dvt-text:var(--md-on-surface,rgba(0,0,0,.87));--dvt-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --dvt-faint:var(--md-on-surface-dis,rgba(0,0,0,.38));--dvt-line:var(--md-divider,rgba(0,0,0,.12));--dvt-hover:var(--md-hover-overlay,rgba(0,0,0,.04));
 --dvt-primary:var(--md-primary,#1976d2);--dvt-ok:var(--md-success,#2e7d32);--dvt-warn:var(--md-warning,#ed6c02);
 --dvt-tint:color-mix(in srgb,var(--dvt-primary) 11%,transparent);--dvt-ink:color-mix(in srgb,var(--dvt-primary) 84%,var(--dvt-text));
 --dvt-lift:0 1px 2px rgba(15,23,42,.05),0 6px 16px -12px rgba(15,23,42,.28);--dvt-ease:cubic-bezier(.2,.8,.2,1);
 display:flex;margin:0 0 20px;scroll-margin-top:84px}
:root[data-theme="dark"] .dvt-bar{--dvt-tint:color-mix(in srgb,var(--dvt-primary) 15%,transparent);--dvt-ink:var(--dvt-primary);--dvt-lift:0 1px 2px rgba(0,0,0,.4)}
html:has(#dev-center){scrollbar-gutter:stable}
.dvt-bar[hidden],.dvt-tab[hidden],.dvt-dot[hidden]{display:none!important}
.dvt-bar *{box-sizing:border-box}
.dvt{position:relative;display:inline-flex;align-items:center;gap:2px;padding:4px;border-radius:999px;background:var(--dvt-surface);
 box-shadow:inset 0 0 0 1px var(--dvt-line),var(--dvt-lift)}
.dvt-thumb{position:absolute;top:4px;bottom:4px;left:0;width:0;border-radius:999px;background:var(--dvt-tint);opacity:0;pointer-events:none}
.dvt.has-thumb .dvt-thumb{opacity:1}
.dvt.is-animated .dvt-thumb{transition:transform .34s var(--dvt-ease),width .34s var(--dvt-ease)}
.dvt-tab{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;gap:7px;height:36px;padding:0 17px 0 14px;border:0;border-radius:999px;
 background:transparent;color:var(--dvt-muted);font:650 13px/1 var(--md-font,inherit);letter-spacing:.01em;white-space:nowrap;cursor:pointer;
 -webkit-tap-highlight-color:transparent;transition:color .2s ease,background-color .2s ease}
.dvt-tab .material-icons-outlined{font-size:18px;transition:transform .34s var(--dvt-ease)}
.dvt-tab:hover{color:var(--dvt-text)}
.dvt-tab[aria-selected="false"]:hover{background:var(--dvt-hover)}
.dvt-tab[aria-selected="true"]{color:var(--dvt-ink)}
.dvt:not(.has-thumb) .dvt-tab[aria-selected="true"]{background:var(--dvt-tint)}
.dvt-tab:focus-visible{outline:2px solid var(--dvt-primary);outline-offset:2px}
.dvt-tab:active .material-icons-outlined{transform:scale(.92)}
.dvt-dot{flex:none;width:7px;height:7px;margin-left:1px;border-radius:50%;background:var(--dvt-faint)}
.dvt-dot[data-tone="on"]{background:var(--dvt-ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--dvt-ok) 18%,transparent)}
.dvt-dot[data-tone="none"]{background:transparent;box-shadow:inset 0 0 0 1.5px var(--dvt-faint)}
.dvt-dot[data-tone="wait"]{background:var(--dvt-warn);box-shadow:0 0 0 3px color-mix(in srgb,var(--dvt-warn) 18%,transparent)}
.dvt-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}
.dvt-panel{animation:dvt-fade .24s ease}
@keyframes dvt-fade{from{opacity:0}to{opacity:1}}
html[data-admin-layout="mobile"] .dvt-bar{--dvt-surface:var(--admin-mobile-surface,#fff);--dvt-text:var(--admin-mobile-text,#111315);--dvt-muted:var(--admin-mobile-muted,#626970);
 --dvt-line:var(--admin-mobile-line,rgba(17,19,21,.06));--dvt-primary:var(--admin-mobile-primary-ink,#006b45);--dvt-ink:var(--admin-mobile-primary-ink,#006b45);
 --dvt-tint:var(--admin-mobile-primary-soft,rgba(0,217,130,.13));--dvt-warn:var(--admin-mobile-warning,#d98919);--dvt-lift:var(--admin-mobile-card-shadow,none);
 margin:0 0 14px;overflow-x:auto;scrollbar-width:none;overscroll-behavior-x:contain;
 scroll-margin-top:calc(var(--admin-mobile-appbar-height,110px) + var(--admin-mobile-tabs-height,0px) + env(safe-area-inset-top) + 12px)}
html[data-admin-layout="mobile"] .dvt-bar::-webkit-scrollbar{display:none}
html[data-admin-layout="mobile"] .dvt{flex:1 0 auto;min-width:100%;box-shadow:var(--dvt-lift)}
html[data-admin-layout="mobile"] .dvt-tab{flex:1 0 auto;height:40px;padding:0 14px;font-size:13.5px}
@media (prefers-reduced-motion:reduce){
 .dvt.is-animated .dvt-thumb,.dvt-tab,.dvt-tab .material-icons-outlined{transition:none}
 .dvt-tab:active .material-icons-outlined{transform:none}
 .dvt-panel{animation:none}
}
`;

    window.StoreDevTabs = {attach: attach, dispose: dispose};
}();
