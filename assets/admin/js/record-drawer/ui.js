/**
 * 记录抽屉的界面组件（RecordDrawer.ui）。全部用 DOM 构造、文字一律走 textContent，
 * 只有明确传 html 的地方才插 HTML（仅限后台现成的格式化函数输出）。电脑版与手机 App 版共用同一份结构，长相由 record-drawer.css 决定。
 */
window.RecordDrawer = window.RecordDrawer || {};
(function (RD) {
    'use strict';
    if (RD.ui) return;

    const DASH = '—';

    function append(element, children) {
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            element.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return element;
    }

    function h(tag, attrs, ...children) {
        const element = document.createElement(tag);
        Object.entries(attrs || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') element.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : value;
            else if (key === 'on') Object.entries(value).forEach(([type, handler]) => element.addEventListener(type, handler));
            else if (key === 'html') element.innerHTML = value;
            else if (key === 'hidden' || key === 'disabled') element[key] = !!value;
            else if (value === true) element.setAttribute(key, '');
            else element.setAttribute(key, String(value));
        });
        return append(element, children);
    }

    function icon(name, extra = '') {
        if (!name) return null;
        const classes = /\bfa-/.test(name) ? name : `fa-duotone fa-regular fa-${name}`;
        return h('i', {class: `${classes} ${extra}`.trim(), 'aria-hidden': 'true'});
    }

    const blank = value => value === null || value === undefined || String(value).trim() === '';
    const text = value => blank(value) ? DASH : String(value);

    function currency() {
        try {
            //format、util、message 这些是脚本顶层 const，不挂在 window 上，只能用 typeof 判断
            return (typeof format !== 'undefined' && typeof format.currencySymbol === 'function') ? format.currencySymbol() : '¥';
        } catch (error) {
            return '¥';
        }
    }

    const groupDigits = digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

    //固定格式（千分位逗号、两位小数），不跟浏览器语系变成 1.234,56
    function formatMoney(value) {
        const number = Number(value);
        if (!Number.isFinite(number)) return DASH;
        const [int, dec] = Math.abs(number).toFixed(2).split('.');
        return (number < 0 ? '-' : '') + currency() + groupDigits(int) + '.' + dec;
    }

    //金额：等宽数字，货币符号与小数弱化
    function money(value, {tone = '', strong = false, sign = false} = {}) {
        const number = Number(value);
        if (!Number.isFinite(number)) return h('span', {class: 'md-rd-money md-rd-muted'}, DASH);
        const [int, dec] = Math.abs(number).toFixed(2).split('.');
        return h('span', {class: ['md-rd-money', tone && `is-${tone}`, strong && 'is-strong', number === 0 && 'is-zero']},
            number < 0 ? '−' : (sign && number > 0 ? '+' : ''),
            h('span', {class: 'md-rd-money__sym'}, currency()),
            groupDigits(int),
            h('span', {class: 'md-rd-money__dec'}, '.' + dec));
    }

    function number(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return DASH;
        const [int, dec] = String(Math.abs(n)).split('.');
        return (n < 0 ? '-' : '') + groupDigits(int) + (dec ? '.' + dec : '');
    }

    //库里的时间是服务器本地时间（东八区，与手机版卡片的相对时间一致），按 UTC+8 解析，避免管理员不在同一时区时相对时间算错
    function parseTime(value) {
        if (blank(value)) return null;
        const raw = String(value).trim();
        const local = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
        if (local) {
            const [year, month, day, hour, minute, second] = local.slice(1).map(part => Number(part || 0));
            return new Date(Date.UTC(year, month - 1, day, hour - 8, minute, second));
        }
        const parsed = Date.parse(raw.replace(' ', 'T'));
        return Number.isFinite(parsed) ? new Date(parsed) : null;
    }

    function relative(value) {
        const time = parseTime(value);
        if (!time) return DASH;
        const difference = Date.now() - time.getTime();
        const seconds = Math.floor(Math.abs(difference) / 1000);
        if (seconds < 60) return i18n('刚刚');
        const units = [[31536000, '年'], [2592000, '个月'], [86400, '天'], [3600, '小时'], [60, '分钟']];
        const [size, unit] = units.find(([span]) => seconds >= span);
        return Math.floor(seconds / size) + i18n(unit) + (difference < 0 ? i18n('后') : i18n('前'));
    }

    function time(value, {relative: rel = false, short = false} = {}) {
        if (blank(value)) return h('span', {class: 'md-rd-muted'}, DASH);
        const full = String(value);
        return h('time', {class: 'md-rd-time', title: full, datetime: full.replace(' ', 'T')}, rel ? relative(full) : (short ? full.slice(0, 16) : full));
    }

    function chip(label, tone = 'neutral', {iconName = '', title = ''} = {}) {
        if (blank(label)) return null;
        return h('span', {class: `md-rd-chip is-${tone}`, title: title || null}, icon(iconName), h('span', null, label));
    }

    function copyText(value, label) {
        const subject = label || i18n('内容');
        if (typeof util !== 'undefined' && typeof util.copyTextToClipboard === 'function') {
            util.copyTextToClipboard(String(value), () => message.success(subject + i18n('已复制')), () => message.error(subject + i18n('复制失败')));
        }
    }

    function copyButton(value, label) {
        if (blank(value)) return null;
        return h('button', {
            type: 'button', class: 'md-rd-copy', title: i18n('复制') + (label || ''), 'aria-label': i18n('复制') + (label || ''),
            on: {click: event => { event.stopPropagation(); copyText(value, label); }}
        }, icon('copy'));
    }

    function avatar({src = '', text: fallback = '', shape = 'circle', size = 'md', iconName = ''} = {}) {
        const box = h('span', {class: `md-rd-avatar is-${shape} is-${size}`});
        const letter = () => {
            box.replaceChildren(iconName && !fallback ? icon(iconName) : h('span', {class: 'md-rd-avatar__letter'}, (String(fallback || '?').trim().charAt(0) || '?').toUpperCase()));
            box.classList.add('is-letter');
        };
        if (blank(src)) {
            letter();
            return box;
        }
        const img = h('img', {src: src, alt: '', loading: 'lazy', decoding: 'async'});
        img.addEventListener('error', letter, {once: true});
        box.appendChild(img);
        return box;
    }

    function hero({media = null, title = '', titleExtra = null, chips = [], meta = []} = {}) {
        return h('div', {class: 'md-rd-hero'},
            media ? h('div', {class: 'md-rd-hero__media'}, media) : null,
            h('div', {class: 'md-rd-hero__main'},
                h('div', {class: 'md-rd-hero__name'}, h('span', {class: 'md-rd-hero__title'}, title), titleExtra),
                chips.filter(Boolean).length ? h('div', {class: 'md-rd-hero__chips'}, chips) : null,
                meta.filter(Boolean).length ? h('div', {class: 'md-rd-hero__meta'}, meta.filter(Boolean).map(item => h('span', null, icon(item.icon), item.node || text(item.text)))) : null
            ));
    }

    function runAction(action, event) {
        if (!action || action.disabled) return;
        if (action.href) {
            if (/^(mailto|tel):/i.test(action.href)) window.location.href = action.href;
            else if (action.external) window.open(action.href, '_blank', 'noopener');
            else if ($.pjax && !action.reload) $.pjax({url: action.href, container: '#pjax-container', fragment: '#pjax-container', timeout: 8000});
            else window.location.href = action.href;
            return;
        }
        if (typeof action.run === 'function') action.run(event);
    }

    function button(action, extraClass = '') {
        if (!action || action.hidden) return null;
        return h('button', {
            type: 'button',
            class: ['md-rd-btn', `is-${action.tone || 'neutral'}`, extraClass],
            disabled: action.disabled === true,
            title: action.title || null,
            on: {click: event => runAction(action, event)}
        }, icon(action.icon), h('span', {class: 'md-rd-btn__label'}, action.label));
    }

    let openMenuState = null;

    function closeMenu() {
        if (!openMenuState) return;
        const state = openMenuState;
        openMenuState = null;
        state.menu.remove();
        document.removeEventListener('pointerdown', state.outside, true);
        document.removeEventListener('keydown', state.keys, true);
        window.removeEventListener('resize', closeMenu);
        state.scroller && state.scroller.removeEventListener('scroll', closeMenu);
        state.anchor.setAttribute('aria-expanded', 'false');
        if (state.restoreFocus) state.anchor.focus({preventScroll: true});
    }

    /** 电脑版下拉选单：危险操作放最后并用分隔线隔开，键盘上下选择、Esc 关闭 */
    function menu(anchor, items) {
        if (openMenuState && openMenuState.anchor === anchor) {
            closeMenu();
            return;
        }
        closeMenu();
        const visible = items.filter(item => item && !item.hidden);
        const list = h('div', {class: 'md-rd-menu', role: 'menu'});
        visible.forEach(item => {
            if (item.divider) {
                list.appendChild(h('div', {class: 'md-rd-menu__divider', role: 'separator'}));
                return;
            }
            list.appendChild(h('button', {
                type: 'button', role: 'menuitem', class: ['md-rd-menu__item', item.tone === 'danger' && 'is-danger'], disabled: item.disabled === true,
                on: {click: event => { closeMenu(); runAction(item, event); }}
            }, icon(item.icon), h('span', null, item.label), item.hint ? h('small', null, item.hint) : null));
        });
        const root = anchor.closest('.md-rd') || document.body;
        root.appendChild(list);
        const rect = anchor.getBoundingClientRect();
        const width = list.offsetWidth;
        const height = list.offsetHeight;
        const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.right - width));
        const below = rect.bottom + 6 + height <= window.innerHeight - 8;
        list.style.left = `${left}px`;
        list.style.top = `${below ? rect.bottom + 6 : Math.max(8, rect.top - 6 - height)}px`;
        anchor.setAttribute('aria-expanded', 'true');
        const buttons = () => Array.from(list.querySelectorAll('.md-rd-menu__item:not([disabled])'));
        const state = {
            anchor: anchor,
            menu: list,
            restoreFocus: false,
            scroller: anchor.closest('.md-rd__body'),
            outside: event => {
                if (!list.contains(event.target) && !anchor.contains(event.target)) closeMenu();
            },
            keys: event => {
                const items = buttons();
                const index = items.indexOf(document.activeElement);
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    state.restoreFocus = true;
                    closeMenu();
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    event.stopPropagation();
                    const next = items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
                    next && next.focus();
                } else if (event.key === 'Tab') {
                    closeMenu();
                }
            }
        };
        openMenuState = state;
        document.addEventListener('pointerdown', state.outside, true);
        document.addEventListener('keydown', state.keys, true);
        window.addEventListener('resize', closeMenu);
        state.scroller && state.scroller.addEventListener('scroll', closeMenu, {passive: true});
        const first = buttons()[0];
        first && first.focus({preventScroll: true});
    }

    /** 手机版底部操作面板（沿用手机外壳的 AdminMobile.openActions） */
    function sheet(items, title = i18n('全部操作')) {
        const list = items.filter(item => item && !item.hidden && !item.divider);
        if (!(window.AdminMobile && typeof AdminMobile.openActions === 'function')) return false;
        AdminMobile.openActions({
            title: title,
            actions: list.map(item => ({
                label: item.label,
                icon: item.mdIcon || '',
                danger: item.tone === 'danger',
                disabled: item.disabled === true,
                description: item.hint || '',
                run: () => runAction(item)
            }))
        });
        return true;
    }

    /**
     * 操作列：主要操作是带文字的按钮，其余收进「更多」；手机版变成一排圆形按钮，「更多」打开底部操作面板
     * @param {Array} primary [{label, icon, mdIcon, tone, run, href, hidden, disabled}]
     * @param {Array} more 同上，另可放 {divider: true}
     */
    function actions(primary, more = [], {onMore = null} = {}) {
        const bar = h('div', {class: 'md-rd-actions'});
        primary.filter(action => action && !action.hidden).forEach(action => bar.appendChild(button(action)));
        const rest = more.filter(action => action && !action.hidden);
        if (rest.some(action => !action.divider)) {
            const trigger = h('button', {type: 'button', class: 'md-rd-btn is-neutral md-rd-btn--more', 'aria-haspopup': 'menu', 'aria-expanded': 'false'},
                icon('ellipsis'), h('span', {class: 'md-rd-btn__label'}, i18n('更多')));
            trigger.addEventListener('click', () => {
                if (typeof onMore === 'function') onMore(rest);
                else if (RD.isMobile && RD.isMobile()) sheet(rest);
                else menu(trigger, rest);
            });
            bar.appendChild(trigger);
        }
        return bar;
    }

    function alert({tone = 'warning', iconName = 'circle-exclamation', title = '', text: body = '', action = null} = {}) {
        return h('div', {class: `md-rd-alert is-${tone}`, role: tone === 'danger' ? 'alert' : 'status'},
            icon(iconName, 'md-rd-alert__icon'),
            h('div', {class: 'md-rd-alert__body'}, title ? h('strong', null, title) : null, body ? h('span', null, body) : null),
            action ? button(Object.assign({tone: 'neutral'}, action), 'md-rd-btn--sm') : null);
    }

    function stats(tiles) {
        return h('div', {class: 'md-rd-stats'}, tiles.filter(Boolean).map(tile => h('div', {class: ['md-rd-stat', tile.tone && `is-${tile.tone}`, (tile.run || tile.href) && 'is-link'], ...(tile.run || tile.href ? {role: 'button', tabindex: '0'} : {}),
            on: (tile.run || tile.href) ? {
                click: event => runAction(tile, event),
                keydown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); runAction(tile, event); } }
            } : null},
            h('span', {class: 'md-rd-stat__label'}, tile.label),
            h('strong', {class: 'md-rd-stat__value'}, tile.value instanceof Node ? tile.value : text(tile.value)),
            tile.sub ? h('span', {class: 'md-rd-stat__sub'}, tile.sub) : null)));
    }

    function copyInline(item, node, detail) {
        const original = detail.textContent;
        const settle = ok => {
            node.classList.toggle('is-copied', ok);
            detail.textContent = ok ? i18n('已复制') : i18n('复制失败');
            clearTimeout(node.__copyTimer);
            node.__copyTimer = setTimeout(() => {
                node.classList.remove('is-copied');
                detail.textContent = original;
            }, 1600);
        };
        if (typeof util !== 'undefined' && typeof util.copyTextToClipboard === 'function') {
            util.copyTextToClipboard(String(item.copy), () => settle(true), () => settle(false));
        }
    }

    /**
     * 快捷功能：只放抽屉其他地方没有的事（联系、追溯、复制、外部链接）。
     * 一格 = 图标 + 名称 + 一行即时信息（value，没有就显示说明 hint）；copy 当场复制并在格内显示「已复制」，
     * href 站内跳转（pjax），external 开新分页，mailto:/tel: 交给系统；右侧小箭头按类型提示点了会发生什么
     */
    function quick(items) {
        return h('div', {class: 'md-rd-quick'}, items.filter(item => item && !item.hidden).map(item => {
            const kind = item.copy !== undefined ? 'copy' : (item.external ? 'external' : (item.href ? 'nav' : 'run'));
            const affordance = {copy: 'copy', external: 'arrow-up-right-from-square', nav: 'arrow-right', run: 'chevron-right'}[kind];
            const hasValue = item.value !== undefined && item.value !== null && item.value !== '';
            const detailText = hasValue ? item.value : (item.hint || '');
            //没有内容的副行不占位（标题垂直居中）；复制项要留着显示「已复制」
            const detail = detailText !== '' || kind === 'copy'
                ? h('small', {class: ['md-rd-quick__detail', hasValue && item.valueTone && `is-${item.valueTone}`]}, detailText)
                : null;
            const node = h('button', {
                type: 'button',
                class: ['md-rd-quick__item', item.tone && `is-${item.tone}`, `is-${kind}`],
                disabled: item.disabled === true,
                title: item.title || (hasValue ? item.hint : '') || null
            }, h('span', {class: 'md-rd-quick__icon'}, icon(item.icon)),
                h('span', {class: 'md-rd-quick__text'}, h('strong', null, item.label), detail),
                icon(affordance, 'md-rd-quick__go'));
            node.addEventListener('click', event => {
                if (kind === 'copy') copyInline(item, node, detail);
                else runAction(item, event);
            });
            return node;
        }));
    }

    /** 清单底部「到管理页看全部」：普通链接（⌘／Ctrl 点击可开新分页），站内由 pjax 接手 */
    function footLink(label, href) {
        return h('a', {class: 'md-rd-footlink', href: href}, h('span', null, label), icon('arrow-right'));
    }

    function tabs(items, {value = null, onChange = null, label = ''} = {}) {
        const list = h('div', {class: 'md-rd-tabs', role: 'tablist', 'aria-label': label || null});
        const buttons = new Map();
        let current = value || (items[0] && items[0].value);
        items.filter(item => item && !item.hidden).forEach(item => {
            const count = h('span', {class: 'md-rd-tab__count', hidden: !(Number(item.count) > 0)}, Number(item.count) > 99 ? '99+' : String(item.count ?? ''));
            const tab = h('button', {type: 'button', role: 'tab', class: 'md-rd-tab', 'aria-selected': 'false', tabindex: '-1', 'data-tab': item.value},
                icon(item.icon), h('span', null, item.label), count);
            tab.addEventListener('click', () => api.set(item.value, true));
            buttons.set(item.value, {tab, count});
            list.appendChild(tab);
        });
        list.addEventListener('keydown', event => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
            const keys = Array.from(buttons.keys());
            const index = keys.indexOf(current);
            const next = keys[(index + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length];
            event.preventDefault();
            api.set(next, true);
            buttons.get(next).tab.focus();
        });
        const api = {
            el: list,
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
                const active = buttons.get(next).tab;
                //第一个、最后一个分页贴齐两端（连内距一起），淡出提示才会跟着消失
                const keys = Array.from(buttons.keys());
                if (next === keys[0]) list.scrollLeft = 0;
                else if (next === keys[keys.length - 1]) list.scrollLeft = list.scrollWidth;
                else if (typeof active.scrollIntoView === 'function') active.scrollIntoView({block: 'nearest', inline: 'nearest'});
                if (notify && typeof onChange === 'function') onChange(next);
                return true;
            },
            setCount(key, count) {
                const entry = buttons.get(key);
                if (!entry) return;
                entry.count.textContent = Number(count) > 99 ? '99+' : String(count ?? '');
                entry.count.hidden = !(Number(count) > 0);
            }
        };
        api.set(current);
        //分页多到一排放不下（例如插件加了分页）时，两端淡出，提示还能横向滑
        const syncEdges = () => {
            const max = list.scrollWidth - list.clientWidth;
            list.classList.toggle('is-scroll-start', max > 1 && list.scrollLeft > 1);
            list.classList.toggle('is-scroll-end', max > 1 && list.scrollLeft < max - 1);
        };
        list.addEventListener('scroll', syncEdges, {passive: true});
        requestAnimationFrame(() => requestAnimationFrame(syncEdges));
        return api;
    }

    function section({title = '', extra = null, body = null, className = ''} = {}) {
        return h('section', {class: ['md-rd-section', className]},
            title || extra ? h('div', {class: 'md-rd-section__head'}, title ? h('h3', {class: 'md-rd-section__title'}, title) : null, extra) : null,
            h('div', {class: 'md-rd-section__body'}, body));
    }

    /** 键值清单：[标签, 值(字符串或节点), {wide, copy: 要复制的文字, mono}] */
    function kv(pairs, {cols = 2} = {}) {
        return h('dl', {class: `md-rd-kv is-cols-${cols}`}, pairs.filter(Boolean).map(([label, value, extra = {}]) => {
            const node = value instanceof Node ? value : h('span', {class: blank(value) ? 'md-rd-muted' : null}, text(value));
            return h('div', {class: ['md-rd-kv__item', extra.wide && 'is-wide', extra.mono && 'is-mono']},
                h('dt', null, label),
                h('dd', null, node, extra.copy ? copyButton(extra.copy, label) : null));
        }));
    }

    function empty({iconName = 'inbox', title = i18n('暂无记录'), text: body = ''} = {}) {
        return h('div', {class: 'md-rd-empty'}, icon(iconName), h('strong', null, title), body ? h('span', null, body) : null);
    }

    function rowNode(item) {
        const interactive = typeof item.onClick === 'function' || !!item.href;
        const node = h(interactive ? 'button' : 'div', {
            ...(interactive ? {type: 'button'} : {}),
            class: ['md-rd-row', item.tone && `is-${item.tone}`, interactive && 'is-link'],
            title: item.title_attr || null,
            on: interactive ? {click: event => item.onClick ? item.onClick(event) : runAction({href: item.href, external: item.external}, event)} : null
        },
            item.leading ? h('span', {class: 'md-rd-row__lead'}, item.leading) : null,
            h('span', {class: 'md-rd-row__main'},
                h('span', {class: 'md-rd-row__title'}, item.title instanceof Node ? item.title : text(item.title), item.titleExtra || null),
                item.sub ? h('span', {class: 'md-rd-row__sub'}, item.sub) : null,
                Array.isArray(item.meta) && item.meta.filter(Boolean).length ? h('span', {class: 'md-rd-row__meta'}, item.meta.filter(Boolean).map(entry => h('span', null, entry))) : null),
            item.value !== undefined || item.valueSub ? h('span', {class: 'md-rd-row__trail'},
                item.value !== undefined ? h('span', {class: 'md-rd-row__value'}, item.value instanceof Node ? item.value : text(item.value)) : null,
                item.valueSub ? h('span', {class: 'md-rd-row__value-sub'}, item.valueSub) : null) : null,
            interactive ? icon('chevron-right', 'md-rd-row__chevron') : null);
        return node;
    }

    /**
     * 记录清单（订单、账单、充值……）：先放详情接口给的前 10 条；有更多时「加载更多」原地往下接
     * @param {Array} rows 原始数据
     * @param {Function} map 原始数据 → 行 {leading, title, sub, meta, value, valueSub, tone, onClick, href}
     * @param {object} options {total, empty, load(page) → Promise<{list, total}>, limit}
     */
    function rows(list, map, {total = null, empty: emptyOptions = {}, load = null, limit = 10} = {}) {
        const wrap = h('div', {class: 'md-rd-rows'});
        const items = h('div', {class: 'md-rd-rows__list'});
        wrap.appendChild(items);
        const data = Array.isArray(list) ? list : [];
        if (!data.length) {
            wrap.replaceChildren(empty(emptyOptions));
            return wrap;
        }
        data.forEach(row => items.appendChild(rowNode(map(row))));
        let loaded = data.length;
        let page = Math.max(1, Math.ceil(loaded / limit));
        const known = Number(total);
        if (typeof load === 'function' && Number.isFinite(known) && known > loaded) {
            const more = h('button', {type: 'button', class: 'md-rd-more'});
            const label = () => {
                more.replaceChildren(icon('arrow-down'), h('span', null, i18n('加载更多')), h('small', null, `${loaded} / ${known}`));
            };
            label();
            more.addEventListener('click', () => {
                if (more.disabled) return;
                more.disabled = true;
                more.classList.add('is-loading');
                Promise.resolve(load(page + 1, limit)).then(result => {
                    const next = (result && Array.isArray(result.list)) ? result.list : [];
                    next.forEach(row => items.appendChild(rowNode(map(row))));
                    loaded += next.length;
                    page += 1;
                    const remaining = Number(result && result.total) > loaded && next.length > 0;
                    more.disabled = false;
                    more.classList.remove('is-loading');
                    if (remaining) label(); else more.remove();
                }).catch(error => {
                    more.disabled = false;
                    more.classList.remove('is-loading');
                    message.error((error && (error.msg || error.message)) || i18n('加载失败'));
                });
            });
            wrap.appendChild(more);
        }
        return wrap;
    }

    function error(messageText, retry) {
        return h('div', {class: 'md-rd-empty is-error'}, icon('triangle-exclamation'), h('strong', null, i18n('没能载入')), h('span', null, messageText || ''),
            retry ? button({label: i18n('重试'), icon: 'rotate-right', tone: 'tonal', run: retry}) : null);
    }

    function skeleton() {
        const line = width => h('span', {class: 'md-rd-skel', style: `width:${width}`});
        return h('div', {class: 'md-rd-skeleton', 'aria-hidden': 'true'},
            h('div', {class: 'md-rd-skeleton__hero'}, h('span', {class: 'md-rd-skel md-rd-skel--avatar'}), h('div', null, line('42%'), line('64%'), line('30%'))),
            h('div', {class: 'md-rd-skeleton__row'}, line('96px'), line('96px'), line('96px'), line('80px')),
            h('div', {class: 'md-rd-skeleton__tiles'}, h('span', {class: 'md-rd-skel md-rd-skel--tile'}), h('span', {class: 'md-rd-skel md-rd-skel--tile'}), h('span', {class: 'md-rd-skel md-rd-skel--tile'}), h('span', {class: 'md-rd-skel md-rd-skel--tile'})),
            line('100%'), line('88%'), line('94%'), line('70%'));
    }

    /** 手机版页面底部的危险操作组（红字），电脑版这些在「更多」里 */
    function dangerZone(items) {
        const visible = items.filter(item => item && !item.hidden);
        if (!visible.length) return null;
        return h('div', {class: 'md-rd-danger'}, visible.map(item => h('button', {
            type: 'button', class: 'md-rd-danger__item', disabled: item.disabled === true,
            on: {click: event => runAction(item, event)}
        }, icon(item.icon), h('span', null, item.label))));
    }

    /** 二次确认（与 message.ask 同款的 SweetAlert，但用纯文字，不把会员名等内容当 HTML），返回 Promise<boolean> */
    function confirm(textValue, title, confirmText, {danger = true} = {}) {
        if (typeof Swal === 'undefined') return Promise.resolve(window.confirm(textValue));
        return Swal.fire({
            title: title || i18n('您确定吗？'),
            text: textValue,
            icon: 'warning',
            showCancelButton: true,
            cancelButtonText: i18n('取消'),
            confirmButtonText: confirmText || i18n('确定'),
            focusCancel: danger
        }).then(result => result.isConfirmed === true || result.value === true);
    }

    RD.ui = {
        h, icon, text, blank, money, formatMoney, number, parseTime, time, relative, chip, copyButton, copyText, avatar, hero,
        button, actions, menu, closeMenu, sheet, alert, stats, quick, footLink, tabs, section, kv, empty, rows, error, skeleton,
        dangerZone, confirm, runAction, DASH
    };
})(window.RecordDrawer);
