/**
 * Members and products on the phone. Each record is a page pushed into the mobile shell (AdminMobile.openSheet), which brings the
 * history entry, the back gesture and the glass bar. drawer.js loads this file the first time it is needed; mobile/detail.css styles it.
 */
window.RecordDrawer = window.RecordDrawer || {};
(function (RD, api) {
    'use strict';
    if (RD.phone || !api) return;

    const KIND = 'drawer';
    const {element, row, group} = api.ui;
    const base = Object.assign({}, RD.ui);
    // The drawers and the plugins in them name Font Awesome icons; the phone draws its own line icons
    const GLYPHS = {
        'arrow-down-left': 'down', 'arrow-up-right': 'up', 'arrow-up-right-from-square': 'external', 'ban': 'block', 'box-open': 'box',
        'boxes-stacked': 'layers', 'bullhorn': 'share', 'chart-column': 'chart', 'circle-check': 'check-circle', 'circle-exclamation': 'warning',
        'circle-info': 'info', 'circle-pause': 'down', 'clock': 'clock', 'coins': 'coins', 'comment': 'bubble', 'desktop': 'display',
        'down-to-bracket': 'down', 'envelope': 'mail', 'envelope-open': 'mail', 'eye-slash': 'eye-off', 'file-invoice': 'doc', 'fingerprint': 'key',
        'folder': 'folder', 'headset': 'bubbles', 'id-card': 'card', 'inbox': 'tray', 'laptop-mobile': 'display', 'layer-group': 'layers',
        'lock-open': 'unlock', 'mobile-screen': 'phone', 'money-bill-transfer': 'cash', 'network-wired': 'server', 'phone': 'call',
        'puzzle-piece': 'puzzle', 'ranking-star': 'medal', 'receipt': 'receipt', 'right-from-bracket': 'logout', 'rotate-left': 'undo',
        'share-nodes': 'share', 'shield-check': 'shield', 'shield-exclamation': 'warning', 'sitemap': 'tree', 'stopwatch': 'clock',
        'store': 'store', 'store-slash': 'store', 'thumbs-down': 'star', 'thumbs-up': 'star', 'ticket': 'coupon', 'triangle-exclamation': 'warning',
        'up-from-bracket': 'up'
    };
    let view = null;

    api.addIcons({coins: 'M9.2 14.4a5.6 5.6 0 1 0 0-11.2 5.6 5.6 0 0 0 0 11.2zM14.9 9.7a5.6 5.6 0 1 1-5.5 7.4M9.2 6.6v4.4'});

    function glyph(name, label) {
        const known = String(name || '').split(/\s+/).map(part => part.replace(/^fa-/, '')).find(part => GLYPHS[part]);
        return known ? GLYPHS[known] : (api.iconName(name, label) || 'puzzle');
    }

    const actionIcon = action => action.icon ? glyph(action.icon, action.label) : glyph(action.mdIcon, action.label);
    const plain = value => value instanceof Node ? value.textContent.trim() : (base.blank(value) ? '' : String(value));
    const toneClass = tone => tone === 'warning' || tone === 'danger' ? ' admin-mobile-tone--' + tone : '';
    const shown = items => (items || []).filter(item => item && !item.hidden);

    function joined(items) {
        return items.flat(Infinity).filter(Boolean).flatMap((item, index) => index ? [' · ', item] : [item]);
    }

    /* Following links and running actions */

    function follow(href, external) {
        if (/^(mailto|tel):/i.test(href)) window.location.href = href;
        else if (external) window.open(href, '_blank', 'noopener');
        else if (view) view.leave(href);
        else api.listDetail.leave(href);
    }

    function runAction(action, event) {
        if (!action || action.disabled) return;
        if (action.href) follow(action.href, action.external === true);
        else if (typeof action.run === 'function') action.run(event);
    }

    /** A link or a small button a drawer put into a value: on the phone the whole line answers to it */
    function press(node) {
        if (node.matches('a[href]')) follow(node.getAttribute('href'), node.target === '_blank');
        else node.click();
    }

    /* Components: the same names and arguments as RecordDrawer.ui, drawn with the parts of the mobile shell */

    const icon = (name, extra = '') => name ? api.iconNode(glyph(name), extra) : null;
    const money = (value, {tone = ''} = {}) => element('span', 'admin-mobile-num' + toneClass(tone), base.formatMoney(value));
    const chip = (label, tone = '') => base.blank(label) ? null : element('span', toneClass(tone).trim(), label);
    const copyButton = () => null;
    const relative = value => base.parseTime(value) ? api.formatRelativeTime(value) : base.text('');

    function avatar({src = '', text = '', shape = 'circle', size = 'md', iconName = ''} = {}) {
        const large = size === 'xl';
        return api.listText.mediaNode(
            {source: src, name: text, circle: shape === 'circle', icon: glyph(iconName || 'image')},
            large ? 72 : 40,
            large ? 'admin-mobile-record__media' : 'admin-mobile-card-media'
        );
    }

    function hero({media = null, title = '', amount = '', chips = [], meta = []} = {}) {
        const notes = meta.filter(item => item && !item.minor).map(item => item.node || base.text(item.text));
        return element('header', 'admin-mobile-record__hero', [
            media,
            api.listDetail.title(title),
            amount ? api.listDetail.amount(amount) : null,
            element('p', 'admin-mobile-record__state', joined(chips.filter(Boolean).slice(0, 3))),
            notes.length ? element('p', 'admin-mobile-record__note', joined(notes)) : null
        ]);
    }

    function button(action) {
        if (!action || action.hidden) return null;
        const node = element('button', 'admin-mobile-record__link' + (action.tone === 'danger' ? ' is-danger' : ''), action.label);
        node.type = 'button';
        node.disabled = action.disabled === true;
        node.addEventListener('click', event => runAction(action, event));
        return node;
    }

    /** What does not fit into the tiles is in the menu of the page */
    function actions(primary) {
        return api.listDetail.tiles(shown(primary).map(action => ({
            label: action.label, icon: actionIcon(action), danger: action.tone === 'danger', disabled: action.disabled === true,
            run: event => runAction(action, event)
        })));
    }

    function alert({tone = 'warning', iconName = 'circle-exclamation', title = '', text = '', action = null} = {}) {
        const able = action && !action.hidden && !action.disabled;
        return row({
            lead: api.iconNode(glyph(iconName), 'admin-mobile-row__icon' + toneClass(tone)),
            label: title,
            detail: text,
            wrap: true,
            control: able ? element('span', 'admin-mobile-record__link', action.label) : null,
            run: able ? event => runAction(action, event) : null
        });
    }

    const alerts = list => element('div', 'admin-mobile-group', list);

    function stats(tiles) {
        return element('div', 'admin-mobile-group admin-mobile-record__figures', shown(tiles).map(tile => {
            const able = !!(tile.run || tile.href);
            const value = tile.value instanceof Node ? tile.value : base.text(tile.value);
            const length = String(value instanceof Node ? value.textContent : value).length;
            const node = element(able ? 'button' : 'div', '', [
                element('span', '', tile.label),
                element('strong', 'admin-mobile-num' + toneClass(tile.tone) + (length > 16 ? ' is-longest' : length > 12 ? ' is-long' : ''), value),
                tile.sub ? element('small', 'admin-mobile-num', tile.sub) : null
            ]);
            if (able) {
                node.type = 'button';
                node.addEventListener('click', event => runAction(tile, event));
            }
            return node;
        }));
    }

    function quick(items) {
        return element('div', 'admin-mobile-group admin-mobile-record__quick', shown(items).map(item => {
            const copies = item.copy !== undefined;
            return row({
                label: item.label,
                value: base.blank(item.value) && !(item.value instanceof Node) ? item.hint : item.value,
                control: copies || item.external ? api.iconNode(copies ? 'copy' : 'external', 'admin-mobile-record__copy') : null,
                next: !copies && !item.external && !item.disabled,
                disabled: item.disabled === true,
                run: event => copies ? api.listText.copy(String(item.copy)) : runAction(item, event)
            });
        }));
    }

    const footLink = (label, href) => element('div', 'admin-mobile-group', row({label: label, link: true, next: true, run: () => follow(href)}));

    function tabs(items, {value = null, onChange = null, label = ''} = {}) {
        const strip = element('div', 'admin-mobile-record__tabs');
        const buttons = new Map();
        const list = shown(items);
        let current = value || (list[0] && list[0].value);
        const count = number => Number(number) > 0 ? (Number(number) > 99 ? '99+' : String(number)) : '';
        strip.setAttribute('role', 'tablist');
        if (label) strip.setAttribute('aria-label', label);
        list.forEach(item => {
            const number = element('small', 'admin-mobile-num', count(item.count));
            const tab = element('button', 'admin-mobile-chip', [item.label, number]);
            tab.type = 'button';
            tab.setAttribute('role', 'tab');
            tab.addEventListener('click', () => handle.set(item.value, true));
            buttons.set(item.value, {tab, number});
            strip.appendChild(tab);
        });
        strip.addEventListener('keydown', event => {
            const step = {ArrowRight: 1, ArrowLeft: -1}[event.key];
            if (!step) return;
            const keys = Array.from(buttons.keys());
            const next = keys[(keys.indexOf(current) + step + keys.length) % keys.length];
            event.preventDefault();
            handle.set(next, true);
            buttons.get(next).tab.focus({preventScroll: true});
        });
        const handle = {
            el: strip,
            get value() {
                return current;
            },
            set(next, notify = false) {
                if (!buttons.has(next)) return false;
                current = next;
                buttons.forEach(({tab}, key) => {
                    const active = key === next;
                    tab.classList.toggle('is-active', active);
                    tab.setAttribute('aria-selected', active ? 'true' : 'false');
                    tab.tabIndex = active ? 0 : -1;
                });
                const {tab} = buttons.get(next);
                strip.scrollTo({left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2, behavior: notify && !api.motion.reduced() ? 'smooth' : 'auto'});
                if (notify && typeof onChange === 'function') onChange(next);
                return true;
            },
            setCount(key, number) {
                const entry = buttons.get(key);
                if (entry) entry.number.textContent = count(number);
            }
        };
        handle.set(current);
        return handle;
    }

    /** Cards stay as they are; anything else a drawer or a plugin hands in gets a card of its own */
    function section({title = '', extra = null, body = null, className = ''} = {}) {
        const node = element('section', 'admin-mobile-section' + (className ? ' ' + className : ''));
        let card = null;
        if (title || extra) node.appendChild(element('h3', 'admin-mobile-group__title', [element('span', '', title), extra]));
        [body].flat(Infinity).filter(Boolean).forEach(item => {
            if (item instanceof Element && item.matches('.admin-mobile-group, .admin-mobile-section')) {
                card = null;
                node.appendChild(item);
                return;
            }
            if (!card) node.appendChild(card = element('div', 'admin-mobile-group admin-mobile-record__custom'));
            card.append(item instanceof Node ? item : String(item));
        });
        return node;
    }

    function kv(pairs) {
        const lines = pairs.filter(Boolean).map(([label, value, extra = {}]) => {
            const words = plain(value);
            if (!words || words === base.DASH) return null;
            const part = value instanceof Element ? value : null;
            const link = part && (part.matches('a[href], button') ? part : part.querySelector('a[href], .md-rd-link'));
            return api.listDetail.field({
                label: label,
                value: link ? words : (part || words),
                copy: extra.copy || (part && part.getAttribute('data-copy')) || '',
                stacked: extra.wide === true || undefined,
                run: link ? () => press(link) : null,
                external: !!link && link.target === '_blank'
            });
        }).filter(Boolean);
        return lines.length ? element('div', 'admin-mobile-group', lines) : empty();
    }

    function empty({title = i18n('暂无记录'), text = ''} = {}) {
        return element('div', 'admin-mobile-group admin-mobile-record__none', [title, text ? element('small', '', text) : null]);
    }

    /**
     * One line of a list. A drawer says what fits a phone with `brief` (short facts), `state` (status word), `when` (time), `unread`
     * and `words` (a longer text underneath). A line that only knows the desktop's fields is still complete.
     */
    function entry(item) {
        const run = typeof item.onClick === 'function' ? item.onClick : (item.href ? () => follow(item.href, item.external === true) : null);
        const own = ['brief', 'state', 'when', 'words'].some(key => item[key] !== undefined);
        const aside = item.value instanceof Element && item.value.classList.contains('md-rd-muted') ? item.value.textContent : '';
        const value = aside || item.value === undefined || item.value === null ? null : item.value;
        const brief = joined(own ? [item.brief] : [item.sub]);
        const note = joined(own ? [item.state] : [item.titleExtra, item.valueSub, aside]);
        const words = joined(own ? [item.words] : [item.meta]);
        const line = (content, className = '') => element('span', 'admin-mobile-card-line' + className, content);
        const heading = element(run ? 'button' : 'div', 'admin-mobile-card-heading', [
            line([element('strong', '', plain(item.title) || base.DASH), value === null ? null : element('b', 'admin-mobile-card-value admin-mobile-num', value)]),
            brief.length || note.length || item.when ? line([
                element('small', '', brief),
                element('span', 'admin-mobile-card-note', [
                    note.length ? element('span', 'admin-mobile-card-status', note) : null,
                    item.when ? element('time', 'admin-mobile-num', api.listText.brief(item.when)) : null,
                    Number(item.unread) > 0 ? element('span', 'admin-mobile-count', Number(item.unread) > 99 ? '99+' : item.unread) : null
                ])
            ]) : null,
            words.length ? line(element('small', '', words), ' is-words') : null
        ]);
        if (run) {
            heading.type = 'button';
            heading.addEventListener('click', run);
        }
        // Icons in tinted squares belong to the desktop; pictures stay
        const lead = item.leading instanceof Element && item.leading.matches('.md-rd-row__icon') ? null : item.leading;
        return element('article', 'admin-mobile-data-card' + (item.tone === 'muted' ? ' is-quiet' : ''), element('header', '', [lead, heading]));
    }

    function rows(list, map, {total = null, empty: nothing = {}, load = null, limit = 10} = {}) {
        const data = Array.isArray(list) ? list : [];
        if (!data.length) return empty(nothing);
        const card = element('div', 'admin-mobile-group', data.map(record => entry(map(record))));
        const known = Number(total);
        let loaded = data.length;
        let page = Math.max(1, Math.ceil(loaded / limit));
        if (typeof load !== 'function' || !(known > loaded)) return card;
        const more = row({label: '', center: true, link: true, run: () => {
            more.disabled = true;
            more.textContent = i18n('正在加载');
            Promise.resolve(load(page + 1, limit)).then(result => {
                const next = result && Array.isArray(result.list) ? result.list : [];
                next.forEach(record => card.insertBefore(entry(map(record)), more));
                loaded += next.length;
                page += 1;
                if (next.length && Number(result.total) > loaded) ready();
                else more.remove();
            }).catch(problem => {
                ready();
                message.error((problem && (problem.msg || problem.message)) || i18n('加载失败'));
            });
        }});
        const ready = () => {
            more.disabled = false;
            more.replaceChildren(i18n('加载更多'), element('small', 'admin-mobile-num', `${loaded} / ${known}`));
        };
        ready();
        card.appendChild(more);
        return card;
    }

    function error(words, retry) {
        return api.ui.empty({
            icon: 'warning', title: i18n('没能载入'), detail: words || '',
            action: retry ? {label: i18n('重试'), run: retry} : null
        });
    }

    const bones = count => element('div', 'admin-mobile-group admin-mobile-list-skeleton', Array.from({length: count}, () => element('span', '', [element('i'), element('b'), element('em')])));
    const skeleton = () => bones(4);

    /** The whole page while its record is on the way */
    function pageSkeleton() {
        const node = element('div', 'admin-mobile-record__bones', [
            element('i', 'is-picture'), element('i', 'is-title'), element('i', 'is-amount'), element('i', 'is-state'),
            element('div', '', [element('i'), element('i'), element('i'), element('i')]),
            bones(5)
        ]);
        node.setAttribute('aria-hidden', 'true');
        return node;
    }

    function sheet(items, title = i18n('更多操作')) {
        return api.openActions({id: 'record-actions', title: title, actions: menuOf(items)});
    }

    function dangerZone(items) {
        const list = shown(items);
        return list.length ? group({className: 'admin-mobile-record__danger', rows: list.map(item => row({
            label: item.label, danger: item.tone === 'danger', link: item.tone !== 'danger', center: true, disabled: item.disabled === true,
            run: event => runAction(item, event)
        }))}) : null;
    }

    /** Desktop menu items with dividers become groups of the page's menu */
    function menuOf(items) {
        let divided = false;
        return shown(items).reduce((list, item) => {
            if (item.divider) {
                divided = list.length > 0;
                return list;
            }
            list.push({
                label: item.label, icon: actionIcon(item), danger: item.tone === 'danger', disabled: item.disabled === true,
                description: item.hint || (item.disabled ? item.title : '') || '', group: divided, run: () => runAction(item)
            });
            divided = false;
            return list;
        }, []);
    }

    const parts = {
        icon, money, chip, copyButton, relative, avatar, hero, button, actions, sheet, alert, alerts, stats, quick, footLink, tabs, section, kv, empty,
        rows, error, skeleton, dangerZone, runAction
    };
    Object.keys(parts).forEach(name => {
        RD.ui[name] = (...args) => (RD.isMobile() ? parts[name] : base[name])(...args);
    });

    /* The pages */

    RD.phone = function (opts) {
        const pages = [];
        const linked = RD.viewFromUrl();
        let first = '';
        let onLink = false;
        let leaving = false;
        let asked = false;
        const top = () => pages[pages.length - 1] || null;
        const token = () => (window.history.state || {}).adminMobileOverlay;
        const marks = () => pages.map(page => ({id: page.id, memory: page.memory, top: page.scroller.scrollTop}));

        function context(page, data) {
            return {
                id: page.id, data: data, mobile: true, memory: page.memory, body: page.body, root: page.sheet.element,
                setTitle: value => { page.sheet.element.querySelector('.admin-mobile-overlay__head strong').textContent = plain(value); },
                setSubtitle: () => {},
                setTools: () => {},
                setMenu: actions => {
                    page.menu = actions || [];
                    page.trail.hidden = !menuOf(page.menu).length;
                },
                /** Brings the content after a sticky row of tabs right below it */
                reveal: node => {
                    const inset = (parseFloat(window.getComputedStyle(page.scroller).paddingTop) || 0) + node.offsetHeight;
                    const offset = node.nextElementSibling.getBoundingClientRect().top - page.scroller.getBoundingClientRect().top + page.scroller.scrollTop - inset;
                    page.scroller.scrollTo({top: Math.max(0, offset), behavior: api.motion.reduced() ? 'auto' : 'smooth'});
                },
                refresh: handle.refresh,
                close: handle.close,
                open: handle.open
            };
        }

        function fill(page, quiet, offset) {
            const turn = ++page.turn;
            page.stale = false;
            if (!quiet) page.body.replaceChildren(pageSkeleton());
            Promise.resolve().then(() => opts.load(page.id)).then(data => {
                if (turn !== page.turn) return;
                const place = offset === undefined ? page.scroller.scrollTop : offset;
                page.data = data;
                page.body.replaceChildren();
                opts.render(context(page, data), data);
                page.scroller.scrollTop = place;
            }).catch(problem => {
                if (turn !== page.turn) return;
                const words = (problem && (problem.msg || problem.message)) || '';
                if (quiet) message.error(words || i18n('刷新失败，请稍后再试'));
                else page.body.replaceChildren(error(words, () => fill(page)));
            });
        }

        function push(id, left) {
            const page = {
                id: String(id), turn: 0, data: null, menu: [], stale: false, memory: (left && left.memory) || {},
                body: element('div', `admin-mobile-record admin-mobile-record--${opts.key}`)
            };
            page.sheet = api.openSheet({
                id: `record-${opts.key}-${page.id}`,
                title: opts.title,
                content: page.body,
                className: 'admin-mobile-overlay--record' + (left ? ' is-still' : ''),
                page: true,
                hero: true,
                actions: [{icon: 'more', label: i18n('更多操作'), menu: () => menuOf(page.menu)}],
                onClose: () => {
                    page.turn++;
                    pages.splice(pages.indexOf(page), 1);
                    if (top() && top().stale) fill(top(), true);
                }
            });
            if (!page.sheet) return;
            page.scroller = page.sheet.element.querySelector('.admin-mobile-overlay__body');
            page.trail = page.sheet.element.querySelector('.admin-mobile-overlay__trail');
            page.trail.hidden = true;
            if (!pages.length) first = token();
            pages.push(page);
            leaving = false;
            view = handle;
            api.listDetail.keep(KIND, marks());
            fill(page, false, left && left.top);
        }

        /** The list itself, for a record that was opened by a link and never showed it */
        function showList() {
            document.documentElement.classList.remove('admin-mobile-record-only');
            if (!onLink) return;
            onLink = false;
            const url = new URL(window.location.href);
            url.searchParams.delete('view');
            window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
            api.refresh('view');
        }

        // A record opened by a link on another page leads back to that page, not to a list nobody asked for
        function onPopstate() {
            if (!onLink || leaving || token() === first) return;
            window.setTimeout(() => {
                const xhr = window.jQuery.pjax && window.jQuery.pjax.xhr;
                if (leaving || (xhr && xhr.readyState > 0 && xhr.readyState < 4)) return;
                if (!api.trail.canGoBack()) {
                    showList();
                    return;
                }
                window.history.back();
                window.setTimeout(showList, 1500);
            }, 0);
        }

        function onClick(event) {
            const page = top();
            if (!page || !(event.target instanceof Element) || !page.sheet.element.contains(event.target)) return;
            // The step back starts at once, so the page this record was linked from is there while the record slides away
            if (onLink && pages.length === 1 && event.target.closest('[data-admin-mobile-overlay-close]')) {
                event.preventDefault();
                event.stopImmediatePropagation();
                window.history.back();
                return;
            }
            // Before the shell's own handler, which only closes the page: a link out of a record is worth coming back from
            const link = event.target.closest('a[href]');
            if (!link || link.target === '_blank' || link.hasAttribute('download') || link.origin !== window.location.origin) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            follow(link.getAttribute('href'));
        }

        const handle = {
            get isOpen() {
                return pages.length > 0;
            },
            get current() {
                return top() ? top().id : null;
            },
            get data() {
                return top() ? top().data : null;
            },
            open(id) {
                if (!top() || top().id !== String(id)) push(id);
            },
            /** Once: the records that were open when the reader left this page or reloaded it, else the one the address asks for */
            openFromUrl() {
                if (asked) return;
                asked = true;
                const left = api.listDetail.recall(KIND) || (linked ? [{id: linked}] : []);
                if (!left.length) return;
                onLink = !!linked;
                document.documentElement.classList.toggle('admin-mobile-record-only', onLink && api.trail.canGoBack());
                left.forEach(page => push(page.id, page));
            },
            refresh() {
                pages.forEach(page => { page.stale = true; });
                if (top()) fill(top(), true);
            },
            close() {
                if (!top()) return;
                leaving = true;
                api.dismissAllThen(showList);
            },
            /** The drawer of the wide layout goes on with the record on top */
            handOver() {
                const id = handle.current;
                leaving = true;
                onLink = false;
                document.documentElement.classList.remove('admin-mobile-record-only');
                return id;
            },
            leave(href) {
                const target = new URL(href, window.location.href);
                const id = target.searchParams.get('view');
                if (id && target.pathname === window.location.pathname) {
                    handle.open(id);
                    return;
                }
                leaving = true;
                api.listDetail.leave(href, KIND, marks());
            },
            destroy() {
                window.removeEventListener('popstate', onPopstate);
                window.removeEventListener('click', onClick, true);
                document.documentElement.classList.remove('admin-mobile-record-only');
                pages.forEach(page => { page.turn++; });
                onLink = false;
                if (view === handle) view = null;
            }
        };

        window.addEventListener('popstate', onPopstate);
        window.addEventListener('click', onClick, true);
        return handle;
    };
})(window.RecordDrawer, window.AdminMobile);
