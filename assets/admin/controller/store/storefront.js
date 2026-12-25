!function () {
    'use strict';
    /* 插件市场的商店橱窗：企业版价值卡、今日推荐（主推＋四宫格）、热销榜、新上架、最受好评，以及卡片视图。
       橱窗各排只放官方插件（后端已经筛过，这里再挡一次）。卡片和表格用同一份数据、同一套筛选和分页；
       所有按钮都调表格现成的操作（table.runAction），购买、安装、更新、卸载、解绑的流程和提示都不变。
       橱窗接口不可用时价值卡和各排都不出现，页面退回原来的样子。pjax 每次进商店页都会重新执行本文件。 */

    const previous = window.StoreFront;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // 旧实例收不干净也不能挡住新实例
        }
    }

    const STYLE_ID = 'store-front-style';
    const STYLE_REV = 'storefront-7';
    const VIEW_KEY = 'acg_store_view';
    const SHELF_MAX = 8;
    const SHELF_MIN = 3;
    const MOSAIC_MAX = 8;
    const TYPE_LABELS = {0: '通用扩展', 1: '支付扩展', 2: '网站模版'};

    /* ---------- 基础工具 ---------- */

    const hasComponent = name => typeof component !== 'undefined' && component && typeof component[name] === 'function';
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
    //商店给的名称、简介保留粗体和颜色（和插件市场其它地方同一个过滤器）；卡片整张可点，里面的链接、换行拆成文字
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
    //「线上演示」：没填写的是 "#"；没带协议的按 https 补（和表格「演示地址」一栏同一规则）
    const demoUrl = value => {
        const raw = String(value ?? '').trim();
        if (!raw || raw === '#') return '';
        return httpUrl(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw);
    };
    const count = value => Math.max(0, Math.trunc(Number(value) || 0));
    const money = value => {
        const number = Math.max(0, Number(value) || 0);
        const whole = Math.abs(number - Math.round(number)) < 0.005;
        try {
            return new Intl.NumberFormat('en-US', {minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2}).format(number);
        } catch (error) {
            return whole ? String(Math.round(number)) : number.toFixed(2);
        }
    };
    const rating1 = value => (Math.round((Number(value) || 0) * 10) / 10).toFixed(1);
    const owns = row => Boolean(row && row.has && row.has.has == true);
    const official = row => Number(row && row.user && row.user.official) === 1;
    //「企业版专享」：标价超过 9999、企业版能用（group 1/2）的插件不显示价格，没有使用权时只引导开通企业版（主人 12-16 定）
    const enterpriseOnly = row => Number(row && row.price) > 9999 && [1, 2].includes(Number(row && row.group));
    //商店时间是 UTC+8 的 "Y-m-d H:i:s"：上架到今天过了几天
    const daysSince = value => {
        const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(value || ''));
        if (!match || match[1] === '0000') return null;
        const stamp = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), (Number(match[4]) || 0) - 8, Number(match[5]) || 0, Number(match[6]) || 0);
        return Number.isFinite(stamp) ? Math.max(0, Math.floor((Date.now() - stamp) / 86400000)) : null;
    };
    //「约 2 折」：价格占单买合计的比例，保留一位小数
    const discountRate = (price, value) => {
        if (!(value > 0) || !(price > 0) || price >= value) return '';
        return String(Math.round(price / value * 100) / 10).replace(/\.0$/, '');
    };
    // What enterprise includes. Newer stores report the whole enterprise category (category_*);
    // older ones only the official paid plugins (included_*), which keep their original wording.
    const enterpriseFacts = ent => {
        if (!ent || typeof ent !== 'object') return null;
        const category = count(ent.category_count);
        const facts = {
            category: category > 0,
            price: Math.max(0, Number(ent.price) || 0),
            origin: Math.max(0, Number(ent.origin) || 0),
            discount: Math.max(0, Number(ent.discount) || 0),
            hasEnterprise: Boolean(ent.has_enterprise),
            mode: ent.mode === 'upgrade' ? 'upgrade' : 'new'
        };
        return Object.assign(facts, facts.category ? {
            total: category,
            value: Math.max(0, Number(ent.category_paid_value) || 0),
            official: count(ent.category_official_paid_count),
            thirdParty: count(ent.category_third_party_paid_count),
            free: count(ent.category_free_count)
        } : {
            total: count(ent.included_count),
            value: Math.max(0, Number(ent.included_value) || 0),
            official: count(ent.included_count),
            thirdParty: 0,
            free: 0
        });
    };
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
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    const pluginIcon = (value, cls) => {
        const box = h('span', {class: cls});
        const url = httpUrl(value);
        if (!url) {
            box.append(mi('extension'));
            return box;
        }
        const img = h('img', {src: url, alt: '', loading: 'lazy', decoding: 'async'});
        img.addEventListener('error', () => img.replaceWith(mi('extension')), {once: true});
        box.append(img);
        return box;
    };
    const request = url => new Promise((resolve, reject) => {
        if (typeof util === 'undefined' || !util || typeof util.post !== 'function') {
            reject({code: -1});
            return;
        }
        util.post({
            url: url,
            data: {},
            loader: false,
            done: res => resolve(res && res.data && typeof res.data === 'object' ? res.data : {}),
            error: res => reject({code: Number(res && res.code) || 0}),
            fail: () => reject({code: -1})
        });
    });
    const readFlag = (key, fallback) => {
        try {
            const value = window.localStorage.getItem(key);
            return value === null ? fallback : value;
        } catch (error) {
            return fallback;
        }
    };
    const saveFlag = (key, value) => {
        try {
            window.localStorage.setItem(key, value);
        } catch (error) {
            // 无痕模式存不了只是记不住
        }
    };

    /* ---------- 挂到插件市场 ---------- */

    const pages = new Set();

    const attach = options => {
        const opts = options || {};
        const table = opts.table;
        const tableNode = typeof opts.host === 'string' ? document.querySelector(opts.host) : opts.host;
        if (!table || !tableNode) return null;

        const card = tableNode.closest('.card');
        const toolbar = card ? card.querySelector('.store-toolbar') : null;
        const page = {
            alive: true,
            mounted: false,
            level: null,          // 本机授权：null 没有，0 专业版，1 企业版
            data: null,           // 橱窗接口的结果
            loading: null,        // the latest storefront request (a promise that always settles)
            picks: [],            // 今日推荐
            rows: new Map(),      // 各排里的条目：列表这一页没有时，抽屉和按钮用它
            freshIds: new Set(),
            view: readFlag(VIEW_KEY, 'cards') === 'table' ? 'table' : 'cards',
            loadingTimer: 0,
            listeners: [],
            observers: [],
            menu: null,
            gridDirty: true,
            frontStale: false
        };
        const listen = (target, type, fn, extra) => {
            target.addEventListener(type, fn, extra);
            page.listeners.push(() => target.removeEventListener(type, fn, extra));
        };
        //互动接口确认不可用（旧版商店）时卡片不再能点开抽屉；还没确定时照常打开，抽屉自己会处理出错
        const social = () => opts.social && typeof opts.social.available === 'function' && opts.social.available() !== false ? opts.social : null;
        const tableRows = () => {
            try {
                return typeof table.getData === 'function' ? (table.getData() || []) : [];
            } catch (error) {
                return [];
            }
        };

        /* ---- 按钮：一律走表格现成的操作 ---- */

        const actionsFor = row => {
            const map = {};
            if (!row || typeof table.getActions !== 'function') return map;
            table.getActions().forEach(action => {
                const key = action.definition && action.definition.title;
                if (!key || map[key]) return;
                try {
                    if (action.show(row)) map[key] = action;
                } catch (error) {
                    // 某个按钮的显示条件出错就当作没有这个按钮
                }
            });
            return map;
        };
        const run = (action, row) => {
            closeMenu(false);
            if (!action || typeof table.runAction !== 'function') return;
            //装完、更新完表格会刷新；各排里不在这一页的插件靠橱窗数据，表格下次画完时一起重取
            page.frontStale = true;
            table.runAction(action.id, row);
        };
        const priceOf = row => {
            const price = Number(row.price) || 0;
            if (price <= 0) return {text: i18n('免费'), tone: 'free'};
            if (owns(row)) {
                const group = Number(row.group);
                if (page.level === 1 && (group === 1 || group === 2)) return {text: i18n('企业版免费'), tone: 'owned'};
                if (page.level === 0 && group === 1) return {text: i18n('专业版免费'), tone: 'owned'};
                return {text: i18n('已拥有'), tone: 'owned'};
            }
            if (enterpriseOnly(row)) return {text: i18n('企业版专享'), tone: 'exclusive'};
            return {text: '¥' + money(price), tone: 'paid'};
        };
        //一张卡片（或抽屉购买区）的价格、主按钮、线上演示和「更多」菜单
        const commerce = row => {
            if (!row || !count(row.id)) return null;
            const actions = actionsFor(row);
            const price = priceOf(row);
            let primary = null;
            if (actions['更新']) {
                primary = {label: i18n('更新'), tone: 'update', action: actions['更新']};
            } else if (actions['安装']) {
                primary = {label: i18n('安装'), tone: 'install', action: actions['安装']};
            } else if (actions['开通企业版']) {
                primary = {label: i18n('开通企业版'), tone: 'buy', action: actions['开通企业版']};
            } else if (actions['购买']) {
                primary = {label: row.owned == true ? i18n('重新购买') : i18n('购买'), tone: 'buy', action: actions['购买']};
            } else if (Number(row.install) === 1) {
                primary = {label: i18n('已安装'), tone: 'installed', action: null};
            }
            if (primary) primary.run = primary.action ? () => run(primary.action, row) : null;
            const group = Number(row.group);
            const tags = [];
            if (price.tone === 'paid' && group === 1) tags.push(i18n('专业版免费'));
            if (price.tone === 'paid' && (group === 1 || group === 2)) tags.push(i18n('企业版免费'));
            return {
                price: price,
                primary: primary,
                demo: demoUrl(row.web_site),
                tags: tags,
                update: actions['更新'] ? String(row.version || '') : '',
                menu: ['解绑', '卸载'].filter(key => actions[key]).map(key => ({
                    label: actions[key].title || i18n(key),
                    danger: key === '卸载',
                    run: () => run(actions[key], row)
                }))
            };
        };
        //价格：已拥有（含专业版、企业版免费）前面加一个勾，企业版专享加一个徽记
        const priceNode = price => h('span', {class: 'sf-price sf-price--' + price.tone},
            price.tone === 'owned' ? mi('check_circle') : (price.tone === 'exclusive' ? mi('workspace_premium') : null), price.text);
        //列表这一页的行优先（装完、买完会刷新），其次是橱窗各排、今日推荐里的
        const rowFor = id => {
            const key = count(id);
            if (!key) return null;
            return tableRows().find(row => count(row && row.id) === key) || page.rows.get(key) || null;
        };
        const openDrawer = (row, opener) => {
            const api = social();
            if (api && typeof api.open === 'function') api.open(rowFor(row.id) || row, opener);
        };
        //统计（评分、评论数）：橱窗条目自带，或者互动模块已经拿到的
        const statsFor = row => {
            const shared = opts.social && typeof opts.social.info === 'function' ? opts.social.info(row && row.id) : null;
            return shared || (row && row.stats && typeof row.stats === 'object' ? row.stats : null);
        };

        /* ---- 「更多」菜单（解绑、卸载） ---- */

        const closeMenu = restoreFocus => {
            if (!page.menu) return;
            const {panel, trigger} = page.menu;
            page.menu = null;
            panel.remove();
            trigger.setAttribute('aria-expanded', 'false');
            if (restoreFocus && trigger.isConnected) trigger.focus({preventScroll: true});
        };
        const openMenu = (trigger, items) => {
            if (page.menu && page.menu.trigger === trigger) {
                closeMenu(true);
                return;
            }
            closeMenu(false);
            const panel = h('div', {class: 'sf-menu', role: 'menu'});
            items.forEach(item => {
                const button = h('button', {type: 'button', role: 'menuitem', tabindex: '-1', class: 'sf-menu__item' + (item.danger ? ' is-danger' : ''), text: item.label});
                button.addEventListener('click', event => {
                    event.stopPropagation();
                    item.run();
                });
                panel.append(button);
            });
            panel.addEventListener('keydown', event => {
                const buttons = Array.from(panel.querySelectorAll('button'));
                const index = buttons.indexOf(document.activeElement);
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
                    buttons[next].focus();
                } else if (event.key === 'Tab') {
                    closeMenu(false);
                }
            });
            trigger.parentElement.append(panel);
            trigger.setAttribute('aria-expanded', 'true');
            page.menu = {panel, trigger};
            const first = panel.querySelector('button');
            if (first) first.focus({preventScroll: true});
        };
        listen(document, 'click', event => {
            if (page.menu && !page.menu.panel.contains(event.target) && !page.menu.trigger.contains(event.target)) closeMenu(false);
        });
        listen(document, 'keydown', event => {
            if (event.key === 'Escape' && page.menu) closeMenu(true);
        });

        /* ---- 共用小件：名称、价格＋按钮、标签 ---- */

        const nameNode = (row, cls) => {
            const node = social()
                ? h('button', {type: 'button', class: cls, html: inlineHtml(row.plugin_name || '')})
                : h('span', {class: cls, html: inlineHtml(row.plugin_name || '')});
            node.title = (node.textContent || '').trim();
            return node;
        };
        //整张卡片都能点开抽屉；卡片里的按钮、链接各管各的
        const bindOpen = (node, row, name) => {
            if (!social()) {
                node.classList.add('is-static');
                return;
            }
            if (name.tagName === 'BUTTON') name.addEventListener('click', event => {
                event.stopPropagation();
                openDrawer(row, name);
            });
            node.addEventListener('click', event => {
                if (event.target.closest('a, button, .sf-menu')) return;
                openDrawer(row, name);
            });
        };
        const demoButton = (url, large) => {
            const link = h('a', {class: 'sf-btn sf-btn--ghost' + (large ? ' sf-btn--lg' : ''), href: url, target: '_blank', rel: 'noopener noreferrer nofollow'},
                mi('open_in_new'), h('span', {text: i18n('线上演示')}));
            link.addEventListener('click', event => event.stopPropagation());
            return link;
        };
        const primaryButton = (primary, size) => {
            const label = size === 'lg' && primary.tone === 'buy' && primary.label === i18n('购买') ? i18n('立即购买') : primary.label;
            const button = h('button', {
                type: 'button',
                class: 'sf-btn sf-btn--' + primary.tone + (size ? ' sf-btn--' + size : ''),
                'aria-disabled': primary.run ? null : 'true',
                text: label
            });
            button.addEventListener('click', event => {
                event.stopPropagation();
                if (primary.run) primary.run();
            });
            return button;
        };
        //价格＋主按钮：主推、四宫格、热销榜、新上架共用；列表画完后按最新状态就地更新
        const fillDeal = (wrap, offer, variant) => {
            const signature = [offer.price.tone, offer.price.text, offer.primary ? offer.primary.tone + offer.primary.label : '', offer.demo].join('|');
            if (wrap.getAttribute('data-sf-sig') === signature) return;
            wrap.setAttribute('data-sf-sig', signature);
            const acts = h('span', {class: 'sf-deal__acts'});
            if (variant === 'feature' && offer.demo) acts.append(demoButton(offer.demo, true));
            if (offer.primary) acts.append(primaryButton(offer.primary, variant === 'feature' ? 'lg' : 'sm'));
            wrap.replaceChildren(priceNode(offer.price), acts);
        };
        const dealNode = (row, variant) => {
            const wrap = h('div', {class: 'sf-deal sf-deal--' + variant, 'data-sf-deal': count(row.id), 'data-sf-variant': variant});
            const offer = commerce(row);
            if (offer) fillDeal(wrap, offer, variant);
            return wrap;
        };
        const refreshDeals = () => {
            front.querySelectorAll('[data-sf-deal]').forEach(wrap => {
                const row = rowFor(wrap.getAttribute('data-sf-deal'));
                const offer = row ? commerce(row) : null;
                if (offer) fillDeal(wrap, offer, wrap.getAttribute('data-sf-variant'));
            });
        };
        const freshTag = row => page.freshIds.has(count(row.id)) || row.fresh === true;

        /* ---- 卡片网格（和表格共用数据、筛选、分页） ---- */

        const byline = row => {
            const user = row.user || {};
            const by = h('div', {class: 'sf-card__by'});
            if (Number(user.official) === 1) by.append(h('span', {class: 'sf-tag sf-tag--official', text: i18n('官方')}));
            else if (user.username) {
                //第三方作者：名字是商店给的显示名称（昵称或随机字母代号），上传过头像才放小头像
                const people = window.StorePeople;
                const face = people && typeof people.authorAvatar === 'function' ? people.authorAvatar(user, 18, 'sf-card__face') : null;
                by.append(h('span', {class: 'sf-card__author'}, face, h('span', {class: 'sf-card__author-name', text: String(user.username)})));
            }
            const type = TYPE_LABELS[Number(row.type)];
            if (type) by.append(h('span', {class: 'sf-card__type', text: i18n(type)}));
            return by;
        };
        const tagsFor = (row, offer) => {
            const tags = offer.tags.map(text => h('span', {class: 'sf-tag sf-tag--group', text: text}));
            if (page.freshIds.has(count(row.id))) tags.push(h('span', {class: 'sf-tag sf-tag--fresh', text: i18n('新上架')}));
            if (row.owned == true && !owns(row)) tags.push(h('span', {class: 'sf-tag', text: i18n('已订阅')}));
            if (offer.update) tags.push(h('span', {class: 'sf-tag sf-tag--update', text: fill(i18n('有更新 {version}'), {version: 'v' + offer.update})}));
            else if (Number(row.install) === 1 && (!offer.primary || offer.primary.tone !== 'installed')) tags.push(h('span', {class: 'sf-tag', text: i18n('已安装')}));
            return tags;
        };
        const cardActions = offer => {
            const nodes = [];
            if (offer.demo) nodes.push(demoButton(offer.demo, false));
            if (offer.primary) nodes.push(primaryButton(offer.primary, ''));
            if (offer.menu.length) {
                const more = h('button', {type: 'button', class: 'sf-iconbtn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': i18n('更多操作'), title: i18n('更多操作')}, mi('more_horiz'));
                more.addEventListener('click', event => {
                    event.stopPropagation();
                    openMenu(more, offer.menu);
                });
                nodes.push(h('span', {class: 'sf-more'}, more));
            }
            return nodes;
        };
        const renderCard = row => {
            const offer = commerce(row);
            const name = nameNode(row, 'sf-card__open');
            const meta = h('div', {class: 'sf-card__meta'});
            if (opts.social && typeof opts.social.meta === 'function') meta.innerHTML = opts.social.meta(row, 'card');
            const tags = tagsFor(row, offer);
            const node = h('article', {class: 'sf-card', 'data-sf-id': count(row.id)},
                h('div', {class: 'sf-card__head'},
                    pluginIcon(row.icon, 'sf-ico sf-ico--44'),
                    h('div', {class: 'sf-card__id'}, h('h3', {class: 'sf-card__name'}, name), byline(row))),
                h('p', {class: 'sf-card__desc', html: inlineHtml(row.description || '')}),
                meta,
                tags.length ? h('div', {class: 'sf-card__tags'}, tags) : null,
                h('footer', {class: 'sf-card__foot'},
                    priceNode(offer.price),
                    h('span', {class: 'sf-card__acts'}, cardActions(offer))));
            bindOpen(node, row, name);
            return node;
        };

        const wrapper = () => tableNode.closest('.bootstrap-table');
        const grid = h('div', {class: 'sf-grid'});
        const placeGrid = () => {
            const host = wrapper();
            const container = host && host.querySelector(':scope > .fixed-table-container');
            if (container && grid.previousElementSibling !== container) container.insertAdjacentElement('afterend', grid);
        };
        //手机端用后台自己的卡片列表，这里的网格不显示，也就不用画
        const gridVisible = () => page.view === 'cards' && !mobileLayout();
        const applyView = () => {
            const host = wrapper();
            if (host) host.classList.toggle('sf-cards', page.view === 'cards');
            viewButtons.forEach(button => button.setAttribute('aria-pressed', String(button.getAttribute('data-view') === page.view)));
        };
        const renderSkeleton = () => {
            grid.replaceChildren(...Array.from({length: 6}, () => h('div', {class: 'sf-card sf-card--skeleton', 'aria-hidden': 'true'},
                h('div', {class: 'sf-card__head'}, h('i', {class: 'sf-skel sf-skel--icon'}),
                    h('div', {class: 'sf-card__id'}, h('i', {class: 'sf-skel sf-skel--title'}), h('i', {class: 'sf-skel sf-skel--short'}))),
                h('i', {class: 'sf-skel'}), h('i', {class: 'sf-skel sf-skel--mid'}),
                h('div', {class: 'sf-card__foot'}, h('i', {class: 'sf-skel sf-skel--price'}), h('i', {class: 'sf-skel sf-skel--btn'})))));
            grid.setAttribute('aria-busy', 'true');
        };
        const renderState = (icon, title, action) => {
            grid.removeAttribute('aria-busy');
            grid.replaceChildren(h('div', {class: 'sf-state', role: 'status'}, mi(icon, 'sf-state__icon'), h('strong', {text: title}), action || null));
        };
        const renderError = () => {
            const retry = h('button', {type: 'button', class: 'sf-btn sf-btn--install'}, mi('refresh'), h('span', {text: i18n('重新加载')}));
            retry.addEventListener('click', () => table.refresh(false));
            renderState('cloud_off', i18n('应用列表加载失败'), retry);
        };
        const renderGrid = () => {
            window.clearTimeout(page.loadingTimer);
            placeGrid();
            if (!gridVisible()) {
                page.gridDirty = true;
                return;
            }
            page.gridDirty = false;
            closeMenu(false);
            grid.classList.remove('is-refreshing');
            const status = typeof table.getLoadState === 'function' ? table.getLoadState().status : 'success';
            const rows = tableRows().filter(row => row && count(row.id));
            if (!rows.length) {
                if (status === 'error') renderError();
                else if (status === 'success') renderState('inventory_2', i18n('没有符合条件的应用'));
                else renderSkeleton();
                return;
            }
            //表格刷新（例如装完插件）后把焦点放回原来那张卡片
            const focused = grid.contains(document.activeElement) ? document.activeElement.closest('.sf-card') : null;
            const focusId = focused ? count(focused.getAttribute('data-sf-id')) : 0;
            grid.removeAttribute('aria-busy');
            grid.replaceChildren(...rows.map(renderCard));
            if (focusId) {
                const again = grid.querySelector(`.sf-card[data-sf-id="${focusId}"] .sf-card__open`);
                if (again && typeof again.focus === 'function') again.focus({preventScroll: true});
            }
            //点赞、评分、评论数由 social.js 填进每张卡片
            if (opts.social && typeof opts.social.painted === 'function') opts.social.painted();
        };

        //显示方式：卡片（默认）／列表（原来的表格），记在本机
        const viewButtons = [['cards', 'grid_view', i18n('卡片')], ['table', 'view_list', i18n('列表')]].map(([view, icon, label]) => {
            const button = h('button', {type: 'button', class: 'sf-view__btn', 'data-view': view, 'aria-pressed': 'false'}, mi(icon), h('span', {text: label}));
            button.addEventListener('click', () => {
                if (page.view === view) return;
                page.view = view;
                saveFlag(VIEW_KEY, view);
                applyView();
                if (view === 'cards') {
                    renderGrid();
                } else if (table.$table) {
                    try {
                        table.$table.bootstrapTable('resetView');
                    } catch (error) {
                        // 表格还没画出来时不用重排
                    }
                }
            });
            return button;
        });
        const viewSwitch = h('div', {class: 'sf-view', role: 'group', 'aria-label': i18n('显示方式')}, viewButtons);
        //浮在分类胶囊那一行的最右边；胶囊多到换行时自动绕开
        const placeViewSwitch = () => {
            const host = wrapper();
            const bar = host && host.querySelector(':scope > .fixed-table-toolbar');
            if (!bar) return;
            const chips = bar.querySelector('.table-switch-state');
            if (chips && chips.parentElement) {
                if (viewSwitch.nextElementSibling !== chips) chips.parentElement.insertBefore(viewSwitch, chips);
            } else if (viewSwitch.parentElement !== bar) {
                bar.append(viewSwitch);
            }
        };

        /* ---- 橱窗：放在列表卡片上面 ---- */

        const front = h('div', {class: 'sf-front', hidden: true});
        const heroSlot = h('div', {class: 'sf-front__hero'});
        const shelves = h('div', {class: 'sf-shelves'});
        const allTitle = h('h2', {class: 'sf-all', text: i18n('全部应用')});
        front.append(heroSlot, shelves, allTitle);
        // The phone draws the same shelves its own way from the same data, see js/mobile/market.js
        const phone = () => mobileLayout() && window.AdminMobile && AdminMobile.market ? AdminMobile.market : null;
        const phoneFront = h('div', {class: 'admin-mobile-market', 'data-admin-mobile-stats': true, hidden: true});
        const syncFront = () => {
            const hasHero = heroSlot.childElementCount > 0;
            const hasShelves = shelves.childElementCount > 0;
            heroSlot.hidden = !hasHero;
            shelves.hidden = !hasShelves;
            allTitle.hidden = !hasShelves && !hasHero;
            front.hidden = !hasHero && !hasShelves;
        };
        const scrollToAll = () => {
            const target = phone() ? phoneFront.lastElementChild : (allTitle.hidden ? wrapper() : allTitle);
            if (target) target.scrollIntoView({behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start'});
        };
        const showAll = kind => {
            if (typeof opts.showAll !== 'function' || !opts.showAll(kind)) return;
            //手机版进入某个分类后橱窗收起，列表就在搜索列下面
            if (phone() && drawPhone()) window.scrollTo({top: 0, behavior: reducedMotion() ? 'auto' : 'smooth'});
            else scrollToAll();
        };
        //后台手机版的卡片列表是按表格快照另画的：价值卡藏起旧的「开通企业版」按钮后，让它重画一次工具栏
        const nudgeMobile = () => {
            if (!mobileLayout() || !table.$table || !table.hasEmittedReady || table.isDestroyed
                || typeof table.getMobileSnapshot !== 'function' || typeof $ === 'undefined') return;
            try {
                const event = $.Event('admin:table:update');
                event.detail = {table: table, snapshot: table.getMobileSnapshot('storefront'), reason: 'storefront'};
                table.$table.trigger(event, [event.detail]);
            } catch (error) {
                // 工具栏没重画只是多一个按钮，不影响页面
            }
        };

        /* ---- 企业版价值卡 ---- */

        //拼图：今日推荐和各排里的官方插件图标，企业版能免费用的付费插件排前面
        const mosaicIcons = () => {
            const data = page.data || {};
            const pool = [].concat(page.picks, data.fresh || [], data.hot || [], data.top_rated || [])
                .filter(row => row && official(row) && httpUrl(row.icon));
            const included = row => Number(row.price) > 0 && [1, 2].includes(Number(row.group)) ? 1 : 0;
            const seen = new Set();
            return pool.sort((a, b) => included(b) - included(a)).filter(row => {
                const id = count(row.id);
                if (!id || seen.has(id)) return false;
                seen.add(id);
                return true;
            }).slice(0, MOSAIC_MAX);
        };
        const mosaic = total => {
            const icons = mosaicIcons();
            if (icons.length < 3) return null;
            const tiles = icons.map(row => {
                const tile = h('span', {class: 'sf-ent__tile'});
                const img = h('img', {src: httpUrl(row.icon), alt: '', loading: 'lazy', decoding: 'async'});
                img.addEventListener('error', () => tile.remove(), {once: true});
                tile.append(img);
                return tile;
            });
            const rest = total - icons.length;
            if (rest > 0) tiles.push(h('span', {class: 'sf-ent__tile sf-ent__tile--more', text: '+' + rest}));
            return h('div', {class: 'sf-ent__mosaic', 'aria-hidden': 'true'}, tiles);
        };
        //标题按逗号分成两段，窄屏换行时断在逗号后面，不会把「插件」拆成两行
        const clauses = text => String(text).split(/(?<=[，,])/).map(part => h('span', {class: 'sf-clause', text: part}));
        //价值卡的全部文案，电脑和手机共用
        const enterpriseWords = ent => {
            const facts = enterpriseFacts(ent);
            const total = facts.total;
            const price = facts.price;
            const value = facts.value;
            const rate = discountRate(price, value);
            return {
                title: facts.category
                    ? fill(i18n('{count} 款企业版应用，一次全部带走'), {count: total})
                    : fill(i18n('{count} 款官方付费插件，一次全部带走'), {count: total}),
                price: '¥' + money(price),
                was: value > price ? fill(i18n('单买合计 ¥{value}'), {value: money(value)}) : '',
                save: rate ? fill(i18n('立省 ¥{amount}・约 {rate} 折'), {amount: money(value - price), rate: rate}) : '',
                credit: Number(ent.discount) > 0 ? fill(i18n('已抵扣你现有授权 ¥{amount}'), {amount: money(ent.discount)}) : '',
                perks: [
                    facts.category ? fill(i18n('含官方 {official} 款、第三方 {third} 款付费应用'), {official: facts.official, third: facts.thirdParty}) : i18n('全部官方付费插件与主题免费用'),
                    i18n('之后新上架的官方插件也免费'),
                    i18n('一次付费永久有效，已买的插件自动抵扣')
                ],
                action: fill(ent.mode === 'upgrade' ? i18n('升级企业版 ¥{price}') : i18n('立即开通 ¥{price}'), {price: money(price)}),
                // The list behind this button is the whole enterprise category, so only the category count may be quoted on it
                browse: facts.category ? fill(i18n('看包含哪 {count} 款'), {count: total}) : i18n('查看企业版应用'),
                total: total
            };
        };
        const buyEnterprise = () => {
            if (typeof opts.enterprise === 'function') opts.enterprise();
        };
        const enterpriseCard = ent => {
            const words = enterpriseWords(ent);
            const priceLine = h('div', {class: 'sf-ent__price'});
            if (words.was) priceLine.append(h('s', {class: 'sf-ent__was', text: words.was}), mi('east', 'sf-ent__to'));
            priceLine.append(h('strong', {class: 'sf-ent__now', text: words.price}));
            if (words.save) priceLine.append(h('span', {class: 'sf-ent__save', text: words.save}));
            const cta = h('button', {type: 'button', class: 'sf-ent__cta'}, h('span', {text: words.action}), mi('arrow_forward'));
            cta.addEventListener('click', buyEnterprise);
            const browse = h('button', {type: 'button', class: 'sf-ent__ghost', text: words.browse});
            browse.addEventListener('click', () => showAll('enterprise'));
            return h('section', {class: 'sf-ent', 'aria-labelledby': 'sf-ent-title'},
                h('div', {class: 'sf-ent__main'},
                    h('span', {class: 'sf-ent__chip'}, mi('workspace_premium'), i18n('企业版')),
                    h('h2', {class: 'sf-ent__title', id: 'sf-ent-title'}, clauses(words.title)),
                    priceLine,
                    words.credit ? h('p', {class: 'sf-ent__credit', text: words.credit}) : null,
                    h('ul', {class: 'sf-ent__perks'}, words.perks.map(text => h('li', null, mi('check_circle'), h('span', {text: text})))),
                    h('div', {class: 'sf-ent__acts'}, cta, browse)),
                mosaic(words.total));
        };
        const memberText = facts => facts.category
            ? fill(i18n('你已是企业版：{count} 款企业版应用可直接安装'), {count: facts.total})
            : fill(i18n('你已是企业版：{count} 款官方插件可直接安装'), {count: facts.total});
        const enterpriseNote = facts => {
            const more = h('button', {type: 'button', class: 'sf-note__more'}, i18n('查看全部'), mi('chevron_right'));
            more.addEventListener('click', () => showAll('enterprise'));
            return h('div', {class: 'sf-note', role: 'note'}, mi('workspace_premium', 'sf-note__icon'),
                h('span', {class: 'sf-note__text', text: memberText(facts)}), more);
        };
        //价值卡、「你已是企业版」、都不显示，三选一
        const heroKind = () => {
            const ent = page.data && page.data.enterprise;
            const facts = enterpriseFacts(ent);
            if (!facts || facts.total <= 0) return '';
            if (page.level === 1) return 'member';
            return !ent.has_enterprise && Number(ent.price) > 0 ? 'offer' : '';
        };
        const renderHero = () => {
            const ent = page.data && page.data.enterprise;
            const kind = heroKind();
            const market = phone();
            const hero = market || !kind ? null : (kind === 'member' ? enterpriseNote(enterpriseFacts(ent)) : enterpriseCard(ent));
            heroSlot.replaceChildren(...(hero ? [hero] : []));
            //价值卡里已经有开通按钮，原来的「开通企业版」大按钮收起来；绑定、一键授权照旧留着，改成次要样式
            const on = kind === 'offer';
            if (toolbar && toolbar.classList.contains('sf-hero-on') !== on) {
                toolbar.classList.toggle('sf-hero-on', on);
                nudgeMobile();
            }
            if (market) drawPhone();
            else syncFront();
        };

        /* ---- 各排 ---- */

        const shelfObserver = 'ResizeObserver' in window ? new ResizeObserver(entries => entries.forEach(entry => {
            if (typeof entry.target.__sfSync === 'function') entry.target.__sfSync();
        })) : null;
        if (shelfObserver) page.observers.push(shelfObserver);
        const sectionHead = (id, title, tools) => h('header', {class: 'sf-sec__head'},
            h('h3', {class: 'sf-sec__title', id: 'sf-sec-' + id, text: title}),
            tools && tools.filter(Boolean).length ? h('div', {class: 'sf-sec__tools'}, tools) : null);
        const moreLink = kind => {
            if (typeof opts.showAll !== 'function') return null;
            const link = h('button', {type: 'button', class: 'sf-link'}, i18n('查看全部'), mi('chevron_right'));
            link.addEventListener('click', () => showAll(kind));
            return link;
        };
        //左右翻：到头时用 aria-disabled 而不是 disabled，按钮正有焦点时被停用，焦点会掉到页面最上面
        const scrollerNav = track => {
            const step = direction => track.scrollBy({left: direction * Math.max(240, track.clientWidth * 0.8), behavior: reducedMotion() ? 'auto' : 'smooth'});
            const prev = h('button', {type: 'button', class: 'sf-iconbtn sf-nav', 'aria-label': i18n('向左滚动')}, mi('chevron_left'));
            const next = h('button', {type: 'button', class: 'sf-iconbtn sf-nav', 'aria-label': i18n('向右滚动')}, mi('chevron_right'));
            prev.addEventListener('click', () => {
                if (prev.getAttribute('aria-disabled') !== 'true') step(-1);
            });
            next.addEventListener('click', () => {
                if (next.getAttribute('aria-disabled') !== 'true') step(1);
            });
            track.__sfSync = () => {
                const overflow = track.scrollWidth - track.clientWidth > 2;
                prev.hidden = next.hidden = !overflow;
                prev.setAttribute('aria-disabled', String(track.scrollLeft <= 2));
                next.setAttribute('aria-disabled', String(track.scrollLeft + track.clientWidth >= track.scrollWidth - 2));
            };
            track.addEventListener('scroll', track.__sfSync, {passive: true});
            if (shelfObserver) shelfObserver.observe(track);
            return [prev, next];
        };
        const metaText = row => {
            const stats = statsFor(row) || {};
            const parts = [];
            if (count(stats.rating_count) > 0) parts.push('★ ' + rating1(stats.rating));
            if (count(stats.comments) > 0) parts.push(fill(i18n('{count} 则评论'), {count: count(stats.comments)}));
            if (official(row)) parts.push(i18n('官方'));
            return parts.join('・');
        };
        //今日推荐：第一个做成大卡，其余四个排成田字格
        const featureCard = item => {
            const row = rowFor(item.id) || item;
            const offer = commerce(row);
            const name = nameNode(row, 'sf-feature__name');
            const tags = (offer ? offer.tags.filter(text => text === i18n('企业版免费')) : []).map(text => h('span', {class: 'sf-tag sf-tag--group', text: text}));
            if (freshTag(item)) tags.push(h('span', {class: 'sf-tag sf-tag--fresh', text: i18n('新上架')}));
            const node = h('article', {class: 'sf-feature', 'data-sf-id': count(row.id)},
                h('div', {class: 'sf-feature__head'},
                    pluginIcon(row.icon, 'sf-ico sf-ico--52'),
                    h('div', {class: 'sf-feature__id'},
                        h('h4', {class: 'sf-feature__title'}, name),
                        h('div', {class: 'sf-feature__meta', 'data-sf-meta': count(row.id), text: metaText(row)}))),
                h('p', {class: 'sf-feature__pitch', html: inlineHtml(row.description || '')}),
                tags.length ? h('div', {class: 'sf-tags'}, tags) : null,
                dealNode(row, 'feature'));
            bindOpen(node, row, name);
            return node;
        };
        const miniCard = item => {
            const row = rowFor(item.id) || item;
            const name = nameNode(row, 'sf-mini__name');
            const node = h('article', {class: 'sf-mini', 'data-sf-id': count(row.id)},
                h('div', {class: 'sf-mini__head'}, pluginIcon(row.icon, 'sf-ico sf-ico--34'), h('h4', {class: 'sf-mini__title'}, name)),
                h('p', {class: 'sf-mini__pitch', html: inlineHtml(row.description || '')}),
                dealNode(row, 'compact'));
            bindOpen(node, row, name);
            return node;
        };
        const renderPicks = items => {
            const list = (items || []).filter(official).slice(0, 5);
            if (list.length < SHELF_MIN) return null;
            const [lead, ...rest] = list;
            return h('section', {class: 'sf-sec sf-picks', 'aria-labelledby': 'sf-sec-picks'},
                sectionHead('picks', i18n('今日推荐')),
                h('div', {class: 'sf-picks__body'}, featureCard(lead), h('div', {class: 'sf-picks__grid'}, rest.map(miniCard))));
        };
        //热销榜：只按热度排名，从不显示销量（主人定）
        const rankItem = (item, rank) => {
            const row = rowFor(item.id) || item;
            const name = nameNode(row, 'sf-rank__name');
            const node = h('li', {class: 'sf-rank__item', 'data-sf-id': count(row.id)},
                h('span', {class: 'sf-rank__no' + (rank <= 3 ? ' is-top' + rank : ''), 'aria-hidden': 'true', text: String(rank)}),
                pluginIcon(row.icon, 'sf-ico sf-ico--36'),
                h('div', {class: 'sf-rank__id'}, name, h('p', {class: 'sf-rank__pitch', html: inlineHtml(row.description || '')})),
                dealNode(row, 'rank'));
            bindOpen(node, row, name);
            return node;
        };
        const renderHot = items => {
            const list = (items || []).filter(official).slice(0, SHELF_MAX);
            if (list.length < SHELF_MIN) return null;
            const ranks = h('ol', {class: 'sf-rank', 'aria-labelledby': 'sf-sec-hot'}, list.map((item, index) => rankItem(item, index + 1)));
            ranks.style.setProperty('--sf-rank-rows', String(Math.ceil(list.length / 2)));
            return h('section', {class: 'sf-sec sf-hot', 'aria-labelledby': 'sf-sec-hot'},
                sectionHead('hot', i18n('热销榜'), [moreLink('hot')]),
                ranks);
        };
        const newText = item => {
            const days = daysSince(item.shelf_date);
            if (phone()) return days === null ? '' : (days === 0 ? i18n('今天上架') : fill(i18n('{days} 天前上架'), {days: days}));
            return days === null ? 'NEW' : (days === 0 ? i18n('NEW・今天') : fill(i18n('NEW・{days} 天前'), {days: days}));
        };
        const newChip = item => h('span', {class: 'sf-chip sf-chip--new', text: newText(item)});
        const rateChip = item => {
            const stats = statsFor(item) || {};
            if (!(count(stats.rating_count) > 0)) return null;
            return h('span', {class: 'sf-chip sf-chip--rate'}, mi('star'), rating1(stats.rating),
                h('span', {class: 'sf-chip__sub', text: `(${count(stats.rating_count)})`}));
        };
        const tileCard = (item, chipFor) => {
            const row = rowFor(item.id) || item;
            const name = nameNode(row, 'sf-tile__name');
            const node = h('article', {class: 'sf-tile', role: 'listitem', 'data-sf-id': count(row.id)},
                chipFor ? chipFor(item) : null,
                h('div', {class: 'sf-tile__head'}, pluginIcon(row.icon, 'sf-ico sf-ico--40'), h('h4', {class: 'sf-tile__title'}, name)),
                h('p', {class: 'sf-tile__pitch', html: inlineHtml(row.description || '')}),
                dealNode(row, 'tile'));
            bindOpen(node, row, name);
            return node;
        };
        const renderRow = (id, title, items, kind, chipFor) => {
            const list = (items || []).filter(official).slice(0, SHELF_MAX);
            if (list.length < SHELF_MIN) return null;
            const track = h('div', {class: 'sf-row', role: 'list', 'aria-labelledby': 'sf-sec-' + id}, list.map(item => tileCard(item, chipFor)));
            return h('section', {class: 'sf-sec', 'aria-labelledby': 'sf-sec-' + id},
                sectionHead(id, title, [kind ? moreLink(kind) : null, ...scrollerNav(track)]),
                track);
        };
        const renderShelves = () => {
            if (shelfObserver) shelfObserver.disconnect();
            if (phone()) {
                shelves.replaceChildren();
                drawPhone();
                return;
            }
            const data = page.data || {};
            const sections = [
                renderPicks(page.picks),
                renderHot(data.hot),
                renderRow('fresh', i18n('新上架'), data.fresh, 'fresh', newChip),
                renderRow('top', i18n('最受好评'), data.top_rated, null, rateChip)
            ].filter(Boolean);
            shelves.replaceChildren(...sections);
            syncFront();
        };

        /* ---- 手机版橱窗 ---- */

        const rateText = item => {
            const stats = statsFor(item) || {};
            return count(stats.rating_count) > 0 ? `★ ${rating1(stats.rating)} (${count(stats.rating_count)})` : '';
        };
        const phoneItem = (item, note, fresh) => {
            const id = count(item.id);
            const current = () => rowFor(id) || item;
            const wanted = () => AdminMobile.market.capsule(current(), commerce(current()));
            const capsule = wanted();
            return {
                id: id,
                icon: httpUrl(item.icon),
                name: item.plugin_name || '',
                description: item.description || '',
                note: note || '',
                fresh: Boolean(fresh),
                capsule: capsule && {label: capsule.label, note: capsule.note, run: () => {
                    const now = wanted();
                    if (now) now.run();
                }},
                open: social() ? opener => openDrawer(current(), opener) : null
            };
        };
        const phoneShelf = (id, title, items, kind, describe) => {
            const list = (items || []).filter(official).slice(0, id === 'picks' ? 5 : SHELF_MAX);
            if (list.length < SHELF_MIN) return null;
            return {id: id, title: title, ranked: id === 'hot', items: list.map(describe), more: kind && typeof opts.showAll === 'function' ? () => showAll(kind) : null};
        };
        //找东西的时候（搜索、按作者、按分类）只看结果；排序会记在本机，不算
        const searching = () => {
            const read = name => table.search && table.search.item && table.search.item[name] ? String(table.search.getValue(name) ?? '').trim() : '';
            const state = typeof table.getState === 'function' ? table.getState() : null;
            return Boolean(read('keywords') || read('author_id') || (state && state.value !== ''));
        };
        //返回 true：橱窗现在收着
        const drawPhone = () => {
            const market = phone();
            if (!market) return false;
            const data = page.data || {};
            const ent = data.enterprise;
            const kind = heroKind();
            const words = kind === 'offer' ? enterpriseWords(ent) : null;
            const model = {
                plan: words && Object.assign(words, {
                    icons: mosaicIcons().map(row => httpUrl(row.icon)),
                    run: buyEnterprise,
                    show: () => showAll('enterprise')
                }),
                member: kind === 'member' ? {text: memberText(enterpriseFacts(ent)), show: () => showAll('enterprise')} : null,
                shelves: [
                    phoneShelf('picks', i18n('今日推荐'), page.picks, '', item => phoneItem(item, freshTag(item) ? i18n('新上架') : '', true)),
                    phoneShelf('hot', i18n('热销榜'), data.hot, 'hot', item => phoneItem(item)),
                    phoneShelf('fresh', i18n('新上架'), data.fresh, 'fresh', item => phoneItem(item, newText(item), true)),
                    phoneShelf('top', i18n('最受好评'), data.top_rated, '', item => phoneItem(item, rateText(item)))
                ].filter(Boolean)
            };
            const empty = !model.plan && !model.member && !model.shelves.length;
            model.title = empty ? '' : i18n('全部应用');
            market.front(phoneFront, model);
            front.hidden = true;
            return phoneFront.hidden = empty || searching();
        };

        //评分、评论数晚到时，只改主推卡那一行字
        const refreshMetas = () => {
            if (phone()) drawPhone();
            front.querySelectorAll('[data-sf-meta]').forEach(node => {
                const row = rowFor(node.getAttribute('data-sf-meta'));
                if (row) node.textContent = metaText(row);
            });
        };

        /* ---- 数据 ---- */

        const remember = rows => (Array.isArray(rows) ? rows : []).forEach(row => {
            const id = count(row && row.id);
            if (id) page.rows.set(id, row);
        });
        const loadStorefront = () => (page.loading = request('/admin/api/app/storefront').then(data => {
            if (!page.alive) return;
            ['fresh', 'hot', 'top_rated'].forEach(key => {
                data[key] = (Array.isArray(data[key]) ? data[key] : []).filter(official);
            });
            page.data = data;
            const lvl = data.enterprise ? data.enterprise.level : undefined;
            if (lvl === 0 || lvl === 1) page.level = lvl;
            page.freshIds = new Set(data.fresh.map(row => count(row && row.id)).filter(Boolean));
            ['fresh', 'hot', 'top_rated'].forEach(key => remember(data[key]));
            if (opts.social && typeof opts.social.prime === 'function') opts.social.prime([].concat(data.fresh, data.hot, data.top_rated));
            renderHero();
            renderShelves();
            //「新上架」标记、本机等级都可能变，已画好的卡片重画一次
            if (phone()) nudgeMobile();
            else if (grid.childElementCount && !grid.hasAttribute('aria-busy')) renderGrid();
        }, () => {
            // 橱窗不可用：不出现价值卡和各排，其余照旧
        }));
        const loadPicks = () => request('/admin/api/app/recommend').then(data => {
            if (!page.alive || data.hidden || !Array.isArray(data.list)) return;
            //今日推荐是还没买过的官方付费项，只给了基本字段；补上判断按钮需要的几项（列表或橱窗里有完整的一行时用那一行）
            page.picks = data.list.map(row => Object.assign({has: {has: false}, owned: false, install: 0}, row, {user: Object.assign({official: 1}, row.user)}));
            page.picks.forEach(row => {
                const id = count(row.id);
                if (id && !page.rows.has(id)) page.rows.set(id, row);
            });
            renderShelves();
            if (page.data) renderHero();
            if (opts.social && typeof opts.social.ensure === 'function') {
                //橱窗各排自带统计（prime 会记下），等它到了再只补还缺的，免得同一批编号向商店要两次
                Promise.resolve(page.loading).catch(() => {}).then(() => opts.social.ensure(page.picks.map(row => row.id))).then(() => {
                    if (page.alive) refreshMetas();
                });
            }
        }, () => {
            // 推荐拿不到就不显示这一排
        });

        const onLifecycle = event => {
            if (!page.alive || !page.mounted) return;
            const detail = event && (event.detail || (event.originalEvent && event.originalEvent.detail));
            const status = detail && detail.snapshot && detail.snapshot.status ? detail.snapshot.status.status : '';
            if (status === 'loading' && gridVisible()) {
                //慢于 150ms 才有反应，翻页快的时候不闪；已有卡片时只调淡（焦点、位置都不动），空的才出骨架
                window.clearTimeout(page.loadingTimer);
                page.loadingTimer = window.setTimeout(() => {
                    if (!page.alive || !gridVisible() || typeof table.getLoadState !== 'function' || table.getLoadState().status !== 'loading') return;
                    if (grid.querySelector('.sf-card:not(.sf-card--skeleton)')) {
                        grid.classList.add('is-refreshing');
                        grid.setAttribute('aria-busy', 'true');
                    } else {
                        renderSkeleton();
                    }
                }, 150);
            } else if (status === 'error' && gridVisible()) {
                window.clearTimeout(page.loadingTimer);
                renderError();
            } else if (status === 'success' && gridVisible() && grid.getAttribute('aria-busy') === 'true') {
                //表格是先画、后标成功：查无结果时画的那一刻还算「加载中」，这里补成「没有符合条件的应用」
                renderGrid();
            }
        };

        const handle = {
            commerce: commerce,
            rowFor: rowFor,
            // Enterprise quote and what it includes, for the purchase window; null until the storefront has loaded
            quote() {
                return page.data ? enterpriseFacts(page.data.enterprise) : null;
            },
            whenQuote() {
                return Promise.resolve(page.loading).then(() => handle.quote(), () => handle.quote());
            },
            // Icons of paid apps that enterprise covers (from the shelves already loaded)
            icons(limit) {
                const data = page.data || {};
                const seen = new Set();
                return [].concat(page.picks, data.fresh || [], data.hot || [], data.top_rated || [])
                    .filter(row => row && [1, 2].includes(Number(row.group)) && Number(row.price) > 0 && httpUrl(row.icon))
                    .filter(row => {
                        const id = count(row.id);
                        if (!id || seen.has(id)) return false;
                        seen.add(id);
                        return true;
                    })
                    .slice(0, Math.max(0, count(limit)))
                    .map(row => httpUrl(row.icon));
            },
            //商店登录确认、表格开始渲染之后调用：放好网格和切换按钮，开始取橱窗数据
            mount(context) {
                if (!page.alive || page.mounted) return;
                page.mounted = true;
                const lvl = context ? context.level : null;
                if (lvl !== null && lvl !== undefined && lvl !== '' && Number.isFinite(Number(lvl))) page.level = Number(lvl);
                ensureStyle();
                if (card && front.parentElement !== card.parentElement) card.before(phoneFront, front);
                if (window.AdminMobile && AdminMobile.market) page.release = AdminMobile.market.connect({offer: commerce, info: id => statsFor({id: id})});
                placeGrid();
                placeViewSwitch();
                applyView();
                if (gridVisible() && !tableRows().length) renderSkeleton();
                if (table.$table && typeof $ !== 'undefined') {
                    table.$table.on('admin:table:update.storeFront admin:table:ready.storeFront', onLifecycle);
                }
                if ('MutationObserver' in window) {
                    let drawnForPhone = phone();
                    const layoutObserver = new MutationObserver(() => {
                        //只在真的换了版式时重画：按下按钮的一瞬间被换掉，这一下就等于没点
                        if (phone() === drawnForPhone) return;
                        drawnForPhone = phone();
                        phoneFront.hidden = true;
                        renderHero();
                        renderShelves();
                        if (gridVisible() && page.gridDirty) renderGrid();
                    });
                    layoutObserver.observe(document.documentElement, {attributes: true, attributeFilter: ['data-admin-layout']});
                    page.observers.push(layoutObserver);
                }
                loadStorefront();
                loadPicks();
            },
            painted() {
                if (!page.alive || !page.mounted) return;
                //这里跑在表格的 onPostBody 里，出错不能打断表格自己后面的收尾
                try {
                    placeGrid();
                    placeViewSwitch();
                    applyView();
                    renderGrid();
                    if (phone()) drawPhone();
                    else refreshDeals();
                } catch (error) {
                    if (typeof util !== 'undefined' && util && typeof util.debug === 'function') util.debug('StoreFront: ' + error, '#ff4f33');
                }
                if (page.frontStale) {
                    page.frontStale = false;
                    loadStorefront();
                }
            },
            destroy() {
                if (!page.alive) return;
                page.alive = false;
                window.clearTimeout(page.loadingTimer);
                closeMenu(false);
                page.listeners.forEach(off => off());
                page.listeners = [];
                page.observers.forEach(observer => observer.disconnect());
                page.observers = [];
                if (table.$table) table.$table.off('.storeFront');
                if (page.release) page.release();
                grid.remove();
                viewSwitch.remove();
                front.remove();
                phoneFront.remove();
                if (toolbar) toolbar.classList.remove('sf-hero-on');
                const host = wrapper();
                if (host) host.classList.remove('sf-cards');
                pages.delete(page);
            }
        };
        page.destroy = handle.destroy;
        pages.add(page);
        return handle;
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

    const CSS = `
.sf-front,.sf-grid,.sf-view,.store-toolbar.sf-hero-on{
 --sf-surface:var(--md-surface,#fff);--sf-text:var(--md-on-surface,rgba(0,0,0,.87));--sf-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --sf-faint:var(--md-on-surface-dis,rgba(0,0,0,.38));--sf-line:var(--md-divider,rgba(0,0,0,.12));--sf-hover:var(--md-hover-overlay,rgba(0,0,0,.04));
 --sf-primary:var(--md-primary,#1976d2);--sf-on-primary:var(--md-on-primary,#fff);--sf-ok:var(--md-success,#2e7d32);--sf-warn:var(--md-warning,#ed6c02);
 --sf-danger:var(--md-error,#d32f2f);--sf-soft:color-mix(in srgb,var(--sf-text) 5%,var(--sf-surface));--sf-star:#f5a524;--sf-official:#6d4aff;--sf-exclusive:#9a6200;
 --sf-new:#0f8a55;--sf-gold:#e2a03b;--sf-silver:#9aa3b2;--sf-coral:#e0745f;
 --sf-ease:cubic-bezier(.2,.8,.2,1);--sf-lift:0 14px 32px -22px rgba(15,23,42,.42)}
:root[data-theme="dark"] .sf-front,:root[data-theme="dark"] .sf-grid,:root[data-theme="dark"] .sf-view{
 --sf-star:#ffc145;--sf-official:#b4a2ff;--sf-exclusive:#f4c269;--sf-new:#5fd89c;--sf-soft:color-mix(in srgb,var(--sf-text) 7%,var(--sf-surface));
 --sf-lift:0 16px 34px -22px rgba(0,0,0,.75)}
.sf-front *,.sf-grid *{box-sizing:border-box}
.sf-front{container:sf/inline-size;display:grid;gap:32px;margin:0 0 32px;min-width:0}
.sf-front[hidden],.sf-front [hidden]{display:none!important}

/* 共用：图标、名称、按钮、标签 */
.sf-ico{position:relative;flex:none;display:grid;place-items:center;overflow:hidden;color:var(--sf-faint)}
.sf-ico img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.sf-ico--52{width:52px;height:52px;border-radius:15px}
.sf-ico--44{width:44px;height:44px;border-radius:13px}
.sf-ico--40{width:40px;height:40px;border-radius:12px}
.sf-ico--36{width:36px;height:36px;border-radius:11px}
.sf-ico--34{width:34px;height:34px;border-radius:10px}
.sf-ico--52 .material-icons-outlined{font-size:26px}.sf-ico--34 .material-icons-outlined,.sf-ico--36 .material-icons-outlined{font-size:18px}
.sf-feature__name,.sf-mini__name,.sf-rank__name,.sf-tile__name,.sf-card__open{display:block;max-width:100%;overflow:hidden;padding:0;border:0;background:none;
 color:var(--sf-text);text-align:left;white-space:nowrap;text-overflow:ellipsis;text-spacing-trim:trim-start}
button.sf-feature__name,button.sf-mini__name,button.sf-rank__name,button.sf-tile__name,button.sf-card__open{cursor:pointer}
:is(.sf-feature__name,.sf-mini__name,.sf-rank__name,.sf-tile__name,.sf-card__open):focus-visible{outline:2px solid var(--sf-primary);outline-offset:2px;border-radius:4px}
.sf-tags{display:flex;flex-wrap:wrap;gap:8px}
.sf-tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:7px;background:var(--sf-soft);color:var(--sf-muted);
 font-size:11.5px;font-weight:650;line-height:1;white-space:nowrap}
.sf-tag--official{color:var(--sf-official);background:color-mix(in srgb,var(--sf-official) 12%,transparent)}
.sf-tag--group{color:var(--sf-ok);background:color-mix(in srgb,var(--sf-ok) 10%,transparent)}
.sf-tag--fresh{color:var(--sf-primary);background:color-mix(in srgb,var(--sf-primary) 11%,transparent)}
.sf-tag--update{color:color-mix(in srgb,var(--sf-warn) 82%,var(--sf-text));background:color-mix(in srgb,var(--sf-warn) 12%,transparent)}
.sf-price{display:inline-flex;align-items:center;gap:4px;font-size:17px;font-weight:780;letter-spacing:-.01em;color:var(--sf-text);font-variant-numeric:tabular-nums;white-space:nowrap}
.sf-price--free{color:var(--sf-ok)}
.sf-price--owned{color:var(--sf-muted);font-size:13px;font-weight:650;letter-spacing:0}
.sf-price--owned .material-icons-outlined{font-size:16px;color:var(--sf-ok)}
.sf-price--exclusive{height:26px;padding:0 9px 0 7px;border-radius:8px;font-size:12.5px;font-weight:760;letter-spacing:0;
 color:var(--sf-exclusive);background:color-mix(in srgb,var(--sf-exclusive) 13%,transparent)}
.sf-price--exclusive .material-icons-outlined{font-size:16px}
.sf-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 16px;border:0;border-radius:999px;
 font:700 13px/1 var(--md-font,inherit);white-space:nowrap;text-decoration:none;cursor:pointer;transition:filter .15s ease,background-color .15s ease,color .15s ease}
.sf-btn .material-icons-outlined{font-size:17px}
.sf-btn--lg{height:44px;padding:0 22px;font-size:14px}
.sf-btn--sm{height:30px;padding:0 13px;font-size:12.5px}
.sf-btn--buy{background:var(--sf-primary);color:var(--sf-on-primary)}
.sf-btn--buy:hover{filter:brightness(1.08);color:var(--sf-on-primary)}
.sf-btn--install{background:color-mix(in srgb,var(--sf-primary) 12%,transparent);color:var(--sf-primary)}
.sf-btn--install:hover{background:color-mix(in srgb,var(--sf-primary) 18%,transparent)}
.sf-btn--update{background:color-mix(in srgb,var(--sf-warn) 14%,transparent);color:color-mix(in srgb,var(--sf-warn) 80%,var(--sf-text))}
.sf-btn--update:hover{background:color-mix(in srgb,var(--sf-warn) 20%,transparent)}
.sf-btn--installed{background:var(--sf-soft);color:var(--sf-muted);cursor:default}
.sf-btn--ghost{padding:0 14px;background:transparent;color:var(--sf-muted);box-shadow:inset 0 0 0 1px var(--sf-line)}
.sf-btn--ghost:hover{color:var(--sf-text);background:var(--sf-hover)}
.sf-btn:focus-visible,.sf-iconbtn:focus-visible,.sf-view__btn:focus-visible,.sf-link:focus-visible,.sf-menu__item:focus-visible,.sf-note__more:focus-visible{outline:2px solid var(--sf-primary);outline-offset:2px}
.sf-iconbtn{display:grid;place-items:center;width:34px;height:34px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--sf-muted);cursor:pointer;
 transition:background-color .15s ease,color .15s ease}
.sf-iconbtn:hover:not([aria-disabled="true"]){background:var(--sf-hover);color:var(--sf-text)}
.sf-iconbtn[aria-disabled="true"]{opacity:.32;cursor:default}
.sf-deal{display:flex;align-items:center;gap:12px;min-width:0}
.sf-deal__acts{display:flex;align-items:center;gap:8px;margin-left:auto}
.sf-chip{display:inline-flex;align-items:center;gap:3px;align-self:flex-start;height:22px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.02em;white-space:nowrap}
.sf-chip--new{color:var(--sf-new);background:color-mix(in srgb,var(--sf-new) 13%,transparent)}
.sf-chip--rate{color:var(--sf-text);background:var(--sf-soft)}
.sf-chip--rate .material-icons-outlined{font-size:14px;color:var(--sf-star)}
.sf-chip__sub{font-weight:650;color:var(--sf-muted)}
.is-static{cursor:default!important}

/* 卡片悬停：轻轻抬起 */
:is(.sf-feature,.sf-mini,.sf-tile,.sf-card):not(.is-static):not(.sf-card--skeleton){transition:border-color .18s ease,box-shadow .18s ease,transform .18s var(--sf-ease)}
:is(.sf-feature,.sf-mini,.sf-tile,.sf-card):not(.is-static):not(.sf-card--skeleton):hover{transform:translateY(-2px);box-shadow:var(--sf-lift);
 border-color:color-mix(in srgb,var(--sf-primary) 26%,var(--sf-line))}

/* 企业版价值卡：深靛蓝，亮暗主题都一样 */
.sf-ent{position:relative;isolation:isolate;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:40px;overflow:hidden;
 padding:32px 40px 32px 32px;border-radius:24px;color:#f3f1ff;
 background:radial-gradient(85% 120% at 100% 0%,rgba(60,52,137,.95) 0%,rgba(60,52,137,0) 62%),
  radial-gradient(60% 90% at 0% 100%,rgba(116,98,232,.26) 0%,rgba(116,98,232,0) 60%),#26215c;
 box-shadow:0 28px 56px -36px rgba(38,33,92,.9),inset 0 0 0 1px rgba(255,255,255,.06)}
.sf-ent__main{display:grid;justify-items:start;gap:16px;min-width:0}
.sf-ent__chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px 0 10px;border-radius:999px;background:rgba(255,255,255,.1);
 box-shadow:inset 0 0 0 1px rgba(255,255,255,.18);color:#d8d3ff;font-size:12.5px;font-weight:750;letter-spacing:.04em}
.sf-ent__chip .material-icons-outlined{font-size:16px;color:#ffc14d}
.sf-ent__title{margin:0;color:#fff;font-size:27px;font-weight:820;line-height:1.25;letter-spacing:-.018em;text-wrap:balance}
.sf-clause{display:inline-block}
.sf-ent__price{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
.sf-ent__was{color:rgba(243,241,255,.62);font-size:14.5px;font-variant-numeric:tabular-nums;text-decoration-thickness:1.5px}
.sf-ent__to{font-size:20px;color:rgba(243,241,255,.45)}
.sf-ent__now{color:#fff;font-size:42px;font-weight:850;line-height:1;letter-spacing:-.025em;font-variant-numeric:tabular-nums}
.sf-ent__save{display:inline-flex;align-items:center;height:30px;padding:0 14px;border-radius:999px;background:#ffc14d;color:#3a2500;
 font-size:13.5px;font-weight:820;font-variant-numeric:tabular-nums;box-shadow:0 8px 18px -10px rgba(255,193,77,.65)}
.sf-ent__credit{margin:-6px 0 0;color:rgba(243,241,255,.74);font-size:12.5px;font-variant-numeric:tabular-nums}
.sf-ent__perks{display:grid;gap:8px;margin:0;padding:0;list-style:none}
.sf-ent__perks li{display:flex;align-items:center;gap:8px;color:rgba(243,241,255,.92);font-size:14px;line-height:1.5}
.sf-ent__perks .material-icons-outlined{flex:none;font-size:18px;color:#8fe3c0}
.sf-ent__acts{display:flex;flex-wrap:wrap;gap:12px;margin-top:8px}
.sf-ent__cta{display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 22px 0 26px;border:0;border-radius:999px;background:#fff;color:#26215c;
 font:820 15px/1 var(--md-font,inherit);font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;box-shadow:0 14px 30px -16px rgba(0,0,0,.7);
 transition:transform .16s var(--sf-ease),box-shadow .16s ease}
.sf-ent__cta .material-icons-outlined{font-size:19px;transition:transform .16s var(--sf-ease)}
.sf-ent__cta:hover{transform:translateY(-1px);box-shadow:0 18px 34px -16px rgba(0,0,0,.75)}
.sf-ent__cta:hover .material-icons-outlined{transform:translateX(2px)}
.sf-ent__ghost{height:48px;padding:0 22px;border:0;border-radius:999px;background:transparent;color:#f3f1ff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.32);
 font:700 14px/1 var(--md-font,inherit);white-space:nowrap;cursor:pointer;transition:background-color .15s ease}
.sf-ent__ghost:hover{background:rgba(255,255,255,.08)}
.sf-ent__cta:focus-visible,.sf-ent__ghost:focus-visible{outline:3px solid rgba(255,255,255,.72);outline-offset:3px}
.sf-ent__mosaic{display:grid;grid-template-columns:repeat(3,68px);gap:14px;padding:4px 0 18px}
.sf-ent__tile{display:grid;place-items:center;width:68px;height:68px;overflow:hidden;border-radius:20px;background:#fff;
 box-shadow:0 12px 26px -14px rgba(0,0,0,.7),inset 0 0 0 1px rgba(255,255,255,.4)}
.sf-ent__tile:nth-child(3n+2){transform:translateY(14px)}
.sf-ent__tile img{width:100%;height:100%;object-fit:cover}
.sf-ent__tile--more{background:rgba(255,255,255,.12);color:#fff;font-size:18px;font-weight:820;font-variant-numeric:tabular-nums;box-shadow:inset 0 0 0 1px rgba(255,255,255,.22)}
.sf-note{display:flex;align-items:center;gap:10px;padding:14px 16px 14px 18px;border-radius:16px;color:#f3f1ff;
 background:radial-gradient(80% 140% at 100% 0%,rgba(60,52,137,.9) 0%,rgba(60,52,137,0) 70%),#26215c}
.sf-note__icon{font-size:20px;color:#ffc14d}
.sf-note__text{flex:1;min-width:0;font-size:14px;font-weight:650}
.sf-note__more{display:inline-flex;align-items:center;height:32px;padding:0 6px 0 12px;border:0;border-radius:999px;background:rgba(255,255,255,.12);color:#fff;
 font:700 13px/1 var(--md-font,inherit);cursor:pointer}
.sf-note__more .material-icons-outlined{font-size:18px}

/* 有价值卡时，列表卡片头上的「绑定」「一键授权」改成次要按钮 */
html[data-admin-layout="desktop"][data-theme] .store-toolbar.sf-hero-on{padding:12px 24px!important}
html[data-admin-layout][data-theme] .store-toolbar.sf-hero-on .card-toolbar .update-pro.update-pro{display:none!important}
html[data-admin-layout="desktop"][data-theme] .store-toolbar.sf-hero-on .card-toolbar{gap:8px}
html[data-admin-layout="desktop"][data-theme] .store-toolbar.sf-hero-on :is(.bind-pro,.rebind-all).admin-mobile-store-enterprise-cta{
 flex:0 0 auto;width:auto;min-width:0;max-width:none;min-height:0;height:36px;grid-template-columns:18px auto;gap:8px;padding:0 14px!important;
 border-radius:999px!important;box-shadow:none!important}
html[data-admin-layout="desktop"][data-theme] .store-toolbar.sf-hero-on :is(.bind-pro,.rebind-all) .admin-mobile-store-enterprise-cta__description,
html[data-admin-layout="desktop"][data-theme] .store-toolbar.sf-hero-on :is(.bind-pro,.rebind-all) .admin-mobile-store-enterprise-cta__arrow{display:none}
html[data-admin-layout="desktop"][data-theme] .store-toolbar.sf-hero-on :is(.bind-pro,.rebind-all) .admin-mobile-store-enterprise-cta__title{font-size:13px;font-weight:650;white-space:nowrap}
html[data-admin-layout="desktop"][data-theme] .store-toolbar.sf-hero-on :is(.bind-pro,.rebind-all).admin-mobile-store-enterprise-cta>.material-icons-outlined:first-child{width:18px;height:18px;font-size:18px}

/* 各排共用 */
.sf-shelves{display:grid;gap:40px;min-width:0}
.sf-sec{min-width:0}
.sf-sec__head{display:flex;align-items:center;gap:12px;margin:0 0 16px}
.sf-sec__title{flex:1;min-width:0;margin:0;font-size:19px;font-weight:780;letter-spacing:-.012em;color:var(--sf-text)}
.sf-sec__tools{display:flex;align-items:center;gap:4px}
.sf-link{display:inline-flex;align-items:center;height:32px;padding:0 4px 0 10px;border:0;border-radius:9px;background:transparent;color:var(--sf-primary);
 font:650 13px/1 var(--md-font,inherit);cursor:pointer}
.sf-link .material-icons-outlined{font-size:18px}
.sf-link:hover{background:color-mix(in srgb,var(--sf-primary) 9%,transparent)}
.sf-all{margin:0 0 -16px;font-size:19px;font-weight:780;letter-spacing:-.012em;color:var(--sf-text);scroll-margin-top:88px}
.bootstrap-table.sf-cards{scroll-margin-top:88px}

/* 今日推荐：主推大卡＋田字格 */
.sf-picks__body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:16px;align-items:stretch}
.sf-feature{position:relative;display:flex;flex-direction:column;gap:16px;min-width:0;padding:24px;border:1px solid var(--sf-line);border-radius:22px;cursor:pointer;
 background:linear-gradient(160deg,color-mix(in srgb,var(--sf-primary) 8%,var(--sf-surface)) 0%,var(--sf-surface) 52%)}
.sf-feature__head{display:flex;align-items:center;gap:16px;min-width:0}
.sf-feature__id{display:grid;gap:4px;min-width:0;flex:1}
.sf-feature__title{margin:0;min-width:0}
.sf-feature__name{font:800 19px/1.3 var(--md-font,inherit);letter-spacing:-.01em}
.sf-feature__meta{font-size:12.5px;color:var(--sf-muted);font-variant-numeric:tabular-nums}
.sf-feature__meta:empty{display:none}
.sf-feature__pitch{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;margin:0;font-size:14px;line-height:1.7;color:var(--sf-muted);overflow-wrap:anywhere}
.sf-deal--feature{margin-top:auto;padding-top:16px;border-top:1px solid var(--sf-line)}
.sf-deal--feature .sf-price{font-size:28px;font-weight:820}
.sf-deal--feature .sf-price--owned{font-size:14px}
.sf-picks__grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:1fr;gap:16px}
.sf-mini{display:flex;flex-direction:column;gap:8px;min-width:0;padding:16px;border:1px solid var(--sf-line);border-radius:18px;background:var(--sf-surface);cursor:pointer}
.sf-mini__head{display:flex;align-items:center;gap:12px;min-width:0}
.sf-mini__title{flex:1;min-width:0;margin:0}
.sf-mini__name{font:720 14.5px/1.35 var(--md-font,inherit)}
.sf-mini__pitch{margin:0;overflow:hidden;font-size:12.5px;line-height:1.6;color:var(--sf-muted);white-space:nowrap;text-overflow:ellipsis}
.sf-deal--compact{margin-top:auto;padding-top:4px}
.sf-deal--compact .sf-price{font-size:16px}

/* 热销榜：两栏排名 */
.sf-rank{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(var(--sf-rank-rows,4),auto);grid-auto-flow:column;
 gap:4px 24px;margin:0;padding:12px;border:1px solid var(--sf-line);border-radius:22px;background:var(--sf-surface);list-style:none}
.sf-rank__item{display:grid;grid-template-columns:28px 36px minmax(0,1fr) auto;align-items:center;gap:12px;min-width:0;padding:12px;border-radius:14px;cursor:pointer;
 transition:background-color .15s ease}
.sf-rank__item:not(.is-static):hover{background:var(--sf-hover)}
.sf-rank__no{font:italic 850 22px/1 var(--md-font,inherit);text-align:center;color:var(--sf-faint);font-variant-numeric:tabular-nums}
.sf-rank__no.is-top1{color:var(--sf-gold)}.sf-rank__no.is-top2{color:var(--sf-silver)}.sf-rank__no.is-top3{color:var(--sf-coral)}
.sf-rank__id{min-width:0}
.sf-rank__name{font:720 14.5px/1.35 var(--md-font,inherit)}
.sf-rank__pitch{margin:2px 0 0;overflow:hidden;font-size:12.5px;line-height:1.5;color:var(--sf-muted);white-space:nowrap;text-overflow:ellipsis}
.sf-deal--rank{gap:10px}
.sf-deal--rank .sf-price{font-size:14px}
.sf-deal--rank .sf-price--owned,.sf-deal--rank .sf-price--exclusive{font-size:12px}

/* 新上架、最受好评：横排卡片 */
.sf-row{display:grid;grid-auto-flow:column;grid-auto-columns:calc((100% - 48px) / 4);gap:16px;overflow-x:auto;overscroll-behavior-x:contain;
 scroll-snap-type:x mandatory;scroll-padding:0 2px;padding:4px 2px 16px;margin:-4px -2px -12px;scrollbar-width:none}
.sf-row::-webkit-scrollbar{display:none}
.sf-tile{display:flex;flex-direction:column;gap:12px;min-width:0;padding:16px;border:1px solid var(--sf-line);border-radius:18px;background:var(--sf-surface);
 cursor:pointer;scroll-snap-align:start}
.sf-tile__head{display:flex;align-items:center;gap:12px;min-width:0}
.sf-tile__title{flex:1;min-width:0;margin:0}
.sf-tile__name{font:720 15px/1.35 var(--md-font,inherit)}
.sf-tile__pitch{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;min-height:calc(2em * 1.6);margin:0;font-size:13px;line-height:1.6;color:var(--sf-muted);overflow-wrap:anywhere}
.sf-deal--tile{margin-top:auto;padding-top:12px;border-top:1px solid var(--sf-line)}

/* 显示方式：浮在分类胶囊那一行的最右边（比胶囊高 6px，上下各让 3px 对齐） */
.sf-view{float:right;display:inline-flex;gap:2px;margin:5px 0 0 16px;padding:3px;border-radius:12px;background:color-mix(in srgb,var(--sf-text) 6%,var(--sf-surface))}
.sf-view__btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 13px;border:0;border-radius:9px;background:transparent;color:var(--sf-muted);
 font:650 12.5px/1 var(--md-font,inherit);cursor:pointer;transition:background-color .15s ease,color .15s ease,box-shadow .15s ease}
.sf-view__btn .material-icons-outlined{font-size:18px}
.sf-view__btn:hover{color:var(--sf-text)}
.sf-view__btn[aria-pressed="true"]{background:var(--sf-surface);color:var(--sf-text);box-shadow:0 1px 3px rgba(15,23,42,.12)}

/* 卡片网格：卡片视图时藏起表格本体，分页照用表格的 */
.sf-grid{display:none}
.bootstrap-table.sf-cards>.fixed-table-container{display:none}
.bootstrap-table.sf-cards>.sf-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px;margin:4px 0 16px}
.sf-card{position:relative;display:flex;flex-direction:column;gap:12px;min-width:0;padding:16px;border:1px solid var(--sf-line);border-radius:20px;
 background:var(--sf-surface);cursor:pointer}
.sf-card:focus-within{border-color:color-mix(in srgb,var(--sf-primary) 40%,var(--sf-line))}
.sf-card__head{display:flex;align-items:center;gap:12px;min-width:0}
.sf-card__id{display:grid;gap:4px;flex:1;min-width:0}
.sf-card__name{margin:0;min-width:0}
.sf-card__open{font:750 15px/1.35 var(--md-font,inherit)}
.sf-card__by{display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;color:var(--sf-muted)}
.sf-card__author{display:inline-flex;align-items:center;gap:6px;min-width:0}
.sf-card__author-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:isolate}
.sf-card__type{white-space:nowrap}
.sf-card__type:not(:first-child)::before{content:"·";margin-right:6px;color:var(--sf-faint)}
.sf-card__desc{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;min-height:calc(2em * 1.6);margin:0;
 font-size:13px;line-height:1.6;color:var(--sf-muted);overflow-wrap:anywhere}
.sf-card__meta:not(:has(.ss-meta:not([hidden]))){display:none}
.sf-card__meta .ss-meta{margin:0 0 0 -8px}
.sf-card__tags{display:flex;flex-wrap:wrap;gap:8px}
.sf-card__foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:auto;padding-top:12px;border-top:1px solid var(--sf-line)}
.sf-card__acts{display:flex;align-items:center;gap:8px;margin-left:auto;min-width:0}
.sf-more{position:relative;display:inline-flex}
.sf-menu{position:absolute;right:0;bottom:calc(100% + 6px);z-index:30;display:grid;min-width:148px;padding:6px;border:1px solid var(--sf-line);border-radius:14px;
 background:var(--sf-surface);box-shadow:0 20px 44px -20px rgba(15,23,42,.5);animation:sf-pop .14s var(--sf-ease)}
.sf-menu__item{display:flex;align-items:center;height:36px;padding:0 12px;border:0;border-radius:9px;background:transparent;color:var(--sf-text);
 font:600 13px/1 var(--md-font,inherit);text-align:left;cursor:pointer;white-space:nowrap}
.sf-menu__item:hover,.sf-menu__item:focus-visible{background:var(--sf-hover)}
.sf-menu__item.is-danger{color:var(--sf-danger)}
@keyframes sf-pop{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.sf-state{grid-column:1/-1;display:grid;justify-items:center;gap:10px;padding:56px 12px;color:var(--sf-muted);font-size:13px;text-align:center}
.sf-state strong{font-size:14px;color:var(--sf-text)}
.sf-state__icon{font-size:38px;color:var(--sf-faint)}
.sf-card--skeleton{cursor:default;pointer-events:none}
.sf-grid.is-refreshing .sf-card{opacity:.55;pointer-events:none;transition:opacity .2s ease}
.sf-skel{display:block;height:11px;border-radius:6px;background:linear-gradient(90deg,var(--sf-soft) 0%,color-mix(in srgb,var(--sf-text) 9%,var(--sf-surface)) 50%,var(--sf-soft) 100%);
 background-size:200% 100%;animation:sf-shimmer 1.3s linear infinite}
.sf-skel--icon{width:44px;height:44px;border-radius:13px}
.sf-skel--title{width:62%;height:14px}
.sf-skel--short{width:38%}
.sf-skel--mid{width:70%}
.sf-skel--price{width:56px;height:16px}
.sf-skel--btn{width:72px;height:34px;margin-left:auto;border-radius:999px}
@keyframes sf-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}

/* 窄一点的版面（按橱窗本身的宽度判断，侧栏展开、收起都对） */
@container sf (max-width:1100px){
 .sf-row{grid-auto-columns:calc((100% - 32px) / 3)}
}
@container sf (max-width:900px){
 .sf-ent{grid-template-columns:minmax(0,1fr);padding:28px}
 .sf-ent__mosaic{display:none}
}
@container sf (max-width:780px){
 .sf-picks__body{grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:min(80%,300px);overflow-x:auto;overscroll-behavior-x:contain;
  scroll-snap-type:x mandatory;padding:4px 2px 16px;margin:-4px -2px -12px;scrollbar-width:none}
 .sf-picks__body::-webkit-scrollbar{display:none}
 .sf-picks__grid{display:contents}
 .sf-feature,.sf-mini{scroll-snap-align:start}
 .sf-mini__pitch{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;white-space:normal;overflow-wrap:anywhere}
 .sf-feature{padding:20px}
 .sf-rank{grid-template-columns:minmax(0,1fr);grid-template-rows:none;grid-auto-flow:row}
 .sf-row{grid-auto-columns:min(72%,260px)}
}
@container sf (max-width:480px){
 .sf-ent{padding:22px 20px;border-radius:22px}
 .sf-ent__title{font-size:21px}
 .sf-ent__now{font-size:34px}
 .sf-ent__acts{display:grid;width:100%}
 .sf-ent__cta,.sf-ent__ghost{justify-content:center;width:100%}
 .sf-rank__item{grid-template-columns:24px 36px minmax(0,1fr) auto;gap:10px;padding:10px 8px}
 .sf-deal--rank .sf-price{display:none}
}
@media (max-width:991.98px){.sf-ent__mosaic{display:none}}
@media (max-width:640px){.bootstrap-table.sf-cards>.sf-grid{grid-template-columns:minmax(0,1fr)}}
@media (prefers-reduced-motion:reduce){
 :is(.sf-feature,.sf-mini,.sf-tile,.sf-card):hover{transform:none!important}
 .sf-feature,.sf-mini,.sf-tile,.sf-card,.sf-ent__cta,.sf-ent__cta .material-icons-outlined{transition:none!important}
 .sf-ent__cta:hover{transform:none}
 .sf-skel,.sf-menu{animation:none}
}
`;

    const dispose = () => {
        Array.from(pages).forEach(page => {
            if (typeof page.destroy === 'function') page.destroy();
        });
        pages.clear();
    };

    window.StoreFront = {
        version: STYLE_REV,
        attach: attach,
        dispose: dispose
    };
}();
