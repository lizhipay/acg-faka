!function () {
    'use strict';
    /* 开发者中心的页面布局，和插件市场同一套样子：页头（标题、AI 接入、创建插件）与概况、
       状态胶囊（带数量）、卡片／列表切换、卡片网格。卡片和表格共用同一份数据、筛选和分页，
       卡片上的按钮一律调表格现成的操作（table.runAction），提交流程和接口都不变。
       概况和胶囊上的数量来自同一个列表接口（一次取 200 条在本机计数），点赞、评论来自作者汇总。
       手机端用后台自己的卡片列表，这里只出概况。pjax 每次进开发者中心都会重新执行本文件。 */

    const previous = window.StoreDevFront;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // 旧实例收不干净也不能挡住新实例
        }
    }

    const STYLE_ID = 'store-dev-front-style';
    const STYLE_REV = 'devfront-1';
    const VIEW_KEY = 'acg_dev_view';
    const COUNT_LIMIT = 200;
    const COUNT_PAGES = 10;
    const TYPE_LABELS = {0: () => i18n('通用扩展'), 1: () => i18n('支付扩展'), 2: () => i18n('网站模版')};
    const STATUS = {
        0: {tone: 'draft', label: () => i18n('开发中')},
        1: {tone: 'live', label: () => i18n('已上架')},
        2: {tone: 'rejected', label: () => i18n('已驳回')},
        3: {tone: 'review', label: () => i18n('审核中')}
    };
    //状态胶囊：后两个是已上架插件的更新包审核，只在有数量（或正选着）时出现
    const CHIPS = [
        {key: 'all', status: '', review: '', label: () => i18n('全部')},
        {key: 'live', status: '1', review: '', label: () => i18n('已上架')},
        {key: 'draft', status: '0', review: '', label: () => i18n('开发中')},
        {key: 'review', status: '3', review: '', label: () => i18n('审核中')},
        {key: 'rejected', status: '2', review: '', label: () => i18n('已驳回')},
        {key: 'update-review', status: '1', review: '1', label: () => i18n('更新审核中'), optional: true},
        {key: 'update-rejected', status: '1', review: '3', label: () => i18n('更新被驳回'), optional: true}
    ];
    //卡片底部的次要操作，按表格里的按钮名称对应
    const TOOLS = [
        {title: '评论', icon: 'forum', label: () => i18n('评论'), social: true},
        {title: '定价', icon: 'sell', label: () => i18n('定价')},
        {title: '编辑简介', icon: 'edit_note', label: () => i18n('编辑简介')},
        {title: '授权与私有', icon: 'key', label: () => i18n('授权与私有')}
    ];

    /* ---------- 基础工具 ---------- */

    const hasComponent = name => typeof component !== 'undefined' && component && typeof component[name] === 'function';
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
    //商店给的名称、简介保留粗体和颜色（和插件市场同一个过滤器）；卡片整张可点，里面的链接、换行拆成文字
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
    //「演示地址」没填写的是 "#"；没带协议的按 https 补（和表格那一栏同一规则）
    const demoUrl = value => {
        const raw = String(value ?? '').trim();
        if (!raw || raw === '#') return '';
        return httpUrl(/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('/') ? raw : 'https://' + raw);
    };
    const count = value => Math.max(0, Math.trunc(Number(value) || 0));
    const number = value => {
        try {
            return new Intl.NumberFormat('en-US').format(count(value));
        } catch (error) {
            return String(count(value));
        }
    };
    const money = value => {
        const amount = Math.max(0, Number(value) || 0);
        const whole = Math.abs(amount - Math.round(amount)) < 0.005;
        try {
            return new Intl.NumberFormat('en-US', {minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2}).format(amount);
        } catch (error) {
            return whole ? String(Math.round(amount)) : amount.toFixed(2);
        }
    };
    //审核意见是 Markdown：卡片上只预览一两行纯文字，完整的在弹窗里看
    const plainReason = value => String(value ?? '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
        .replace(/\[([^\]]*)]\([^)]*\)/g, '$1')
        .replace(/`([^`]*)`/g, '$1')
        .replace(/<[^>]*>/g, ' ')
        .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
        .replace(/(\*\*|__|~~)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    //企业版专享：标价超过 9999、企业版能用（group 1/2）的插件，买家那边不显示价格（主人 12-16 定）
    const enterpriseOnly = row => Number(row && row.price) > 9999 && [1, 2].includes(Number(row && row.group));
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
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
    const pluginIcon = value => {
        const box = h('span', {class: 'dv-ico'});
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
    const request = (url, data) => new Promise((resolve, reject) => {
        if (typeof util === 'undefined' || !util || typeof util.post !== 'function') {
            reject({code: -1});
            return;
        }
        util.post({
            url: url,
            data: data || {},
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

    /* ---------- 挂到开发者中心 ---------- */

    const pages = new Set();

    const attach = options => {
        const opts = options || {};
        const table = opts.table;
        const tableNode = typeof opts.host === 'string' ? document.querySelector(opts.host) : opts.host;
        if (!table || !tableNode) return null;

        const card = tableNode.closest('.card');
        const page = {
            alive: true,
            mounted: false,
            view: readFlag(VIEW_KEY, 'cards') === 'table' ? 'table' : 'cards',
            counts: null,         // null 还没拿到；false 拿不到；对象是各状态的数量
            countsSeq: 0,
            socialState: null,
            loadingTimer: 0,
            listeners: [],
            observers: [],
            unwatch: null,
            gridDirty: true
        };
        const listen = (target, type, fn, extra) => {
            target.addEventListener(type, fn, extra);
            page.listeners.push(() => target.removeEventListener(type, fn, extra));
        };
        const socialApi = () => opts.social || null;
        //互动接口：确定可用才显示「评论」；还没确定时卡片照常能点开抽屉，抽屉自己会处理出错
        const socialReady = () => {
            const api = socialApi();
            return api && typeof api.available === 'function' && api.available() === true ? api : null;
        };
        const socialMaybe = () => {
            const api = socialApi();
            return api && typeof api.available === 'function' && api.available() !== false ? api : null;
        };
        const tableRows = () => {
            try {
                return typeof table.getData === 'function' ? (table.getData() || []) : [];
            } catch (error) {
                return [];
            }
        };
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
        const run = (action, row, event) => {
            if (action && typeof table.runAction === 'function') table.runAction(action.id, row, event || null);
        };
        const wrapper = () => tableNode.closest('.bootstrap-table');

        /* ---- 筛选：状态胶囊驱动搜索表单里（电脑上藏起来的）两个下拉框 ---- */

        const searchValue = name => {
            try {
                return table.search ? String(table.search.getValue(name) ?? '') : '';
            } catch (error) {
                return '';
            }
        };
        const activeChip = () => {
            const status = searchValue('status');
            const review = searchValue('audit_review_status');
            return CHIPS.find(chip => chip.status === status && chip.review === review) || null;
        };
        const applyChip = key => {
            const chip = CHIPS.find(item => item.key === key);
            if (!chip || !table.search || typeof table.search.setValue !== 'function') return false;
            table.search.setValue({status: chip.status, audit_review_status: chip.review}, false);
            table.search.submit();
            syncChips();
            return true;
        };
        const chipRow = h('div', {class: 'table-switch-state dv-chips', role: 'group', 'aria-label': i18n('上架状态')});
        const chipButtons = CHIPS.map(chip => {
            const num = h('span', {class: 'dv-chip__num'});
            const button = h('button', {type: 'button', 'data-dv-chip': chip.key, 'aria-pressed': 'false'}, h('span', {text: chip.label()}), num);
            button.addEventListener('click', () => applyChip(chip.key));
            chipRow.append(button);
            return {chip: chip, button: button, num: num};
        });
        const chipCount = (counts, key) => counts ? (key === 'all' ? counts.all : counts[key]) : null;
        const syncChips = () => {
            const active = activeChip();
            const counts = page.counts || null;
            chipButtons.forEach(({chip, button, num}) => {
                const on = Boolean(active) && active.key === chip.key;
                const value = chipCount(counts, chip.key);
                button.classList.toggle('active', on);
                button.setAttribute('aria-pressed', String(on));
                num.textContent = value === null || value === undefined ? '' : number(value);
                button.hidden = Boolean(chip.optional) && !on && !(value > 0);
            });
        };

        /* ---- 显示方式：卡片（默认）／列表（原来的表格），记在本机 ---- */

        const viewButtons = [['cards', 'grid_view', i18n('卡片')], ['table', 'view_list', i18n('列表')]].map(([view, icon, label]) => {
            const button = h('button', {type: 'button', class: 'dv-view__btn', 'data-view': view, 'aria-pressed': 'false'}, mi(icon), h('span', {text: label}));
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
        const viewSwitch = h('div', {class: 'dv-view', role: 'group', 'aria-label': i18n('显示方式')}, viewButtons);
        const applyView = () => {
            const host = wrapper();
            if (host) host.classList.toggle('dv-cards', page.view === 'cards');
            viewButtons.forEach(button => button.setAttribute('aria-pressed', String(button.getAttribute('data-view') === page.view)));
        };
        //搜索表单所在的那一块：胶囊放在表单下面，切换按钮浮在胶囊那一行的最右边（和插件市场一样）
        const placeToolbar = () => {
            const host = table.$toolbar && table.$toolbar[0] ? table.$toolbar[0] : null;
            if (!host) return;
            if (chipRow.parentElement !== host) host.append(chipRow);
            if (viewSwitch.nextElementSibling !== chipRow) host.insertBefore(viewSwitch, chipRow);
            const outer = wrapper();
            if (outer) outer.classList.add('dv-on');
        };

        /* ---- 页头：标题、AI 接入、创建插件、概况 ---- */

        const scrollToList = () => {
            const target = card || wrapper();
            if (target && !mobileLayout()) target.scrollIntoView({behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start'});
        };
        const headCount = h('span', {class: 'dv-head__count'});
        const aiState = h('span', {class: 'dv-ai__state'});
        const aiButton = h('button', {type: 'button', class: 'dv-ai', hidden: true},
            h('span', {class: 'dv-ai__dot', 'aria-hidden': 'true'}), h('span', {text: i18n('AI 接入')}), aiState);
        aiButton.addEventListener('click', () => {
            if (typeof opts.ai === 'function') {
                opts.ai();
                return;
            }
            const target = document.getElementById('mcp-card');
            if (!target) return;
            target.scrollIntoView({behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start'});
            if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
            target.focus({preventScroll: true});
        });
        const createButton = h('button', {type: 'button', class: 'dv-btn dv-btn--solid dv-btn--lg'}, mi('add'), h('span', {text: i18n('创建插件')}));
        createButton.addEventListener('click', () => {
            if (typeof opts.create === 'function') opts.create();
        });
        //状态数字和状态胶囊一一对应（点一下就切到那个胶囊、数字和列表对得上）；更新包的两种只在有数量时出现
        const STATS = [
            {key: 'live', label: () => i18n('已上架')},
            {key: 'draft', label: () => i18n('开发中')},
            {key: 'review', label: () => i18n('审核中')},
            {key: 'rejected', label: () => i18n('已驳回'), alert: true},
            {key: 'update-review', label: () => i18n('更新审核中'), optional: true},
            {key: 'update-rejected', label: () => i18n('更新被驳回'), alert: true, optional: true}
        ];
        const statNodes = STATS.map(def => {
            const num = h('span', {class: 'dv-stat__num', text: '–'});
            const node = h('button', {type: 'button', class: 'dv-stat', disabled: true, hidden: Boolean(def.optional)}, num, h('span', {class: 'dv-stat__label', text: def.label()}));
            node.addEventListener('click', () => {
                if (page.counts && applyChip(def.key)) scrollToList();
            });
            return {def: def, node: node, num: num};
        });
        const likesNum = h('span', {class: 'dv-stat__num'});
        const commentsNum = h('span', {class: 'dv-stat__num'});
        const unreadPill = h('span', {class: 'dv-stat__pill', hidden: true});
        const engage = h('div', {class: 'dv-stats__group dv-stats__group--engage', hidden: true},
            h('div', {class: 'dv-stat dv-stat--static'}, likesNum, h('span', {class: 'dv-stat__label', text: i18n('获赞')})),
            h('div', {class: 'dv-stat dv-stat--static'}, commentsNum, h('span', {class: 'dv-stat__label'}, i18n('评论'), unreadPill)));
        const stats = h('div', {class: 'dv-stats is-loading'}, h('div', {class: 'dv-stats__group'}, statNodes.map(item => item.node)), engage);
        const head = h('section', {class: 'dv-head', 'aria-labelledby': 'dv-head-title'},
            h('div', {class: 'dv-head__top'},
                h('div', {class: 'dv-head__intro'},
                    h('h2', {class: 'dv-head__title', id: 'dv-head-title'}, h('span', {text: i18n('我的插件')}), headCount),
                    h('p', {class: 'dv-head__sub', text: i18n('插件的上传、审核、定价、授权与评论')})),
                h('div', {class: 'dv-head__acts'}, aiButton, createButton)),
            stats);

        const paintCounts = () => {
            const counts = page.counts;
            stats.classList.toggle('is-loading', counts === null);
            statNodes.forEach(({def, node, num}) => {
                const value = counts ? count(counts[def.key]) : null;
                num.textContent = value === null ? '–' : number(value);
                node.disabled = !(value > 0);
                node.hidden = Boolean(def.optional) && !(value > 0);
                node.classList.toggle('is-alert', Boolean(def.alert) && value > 0);
            });
            headCount.textContent = counts ? number(counts.all) : '';
            syncChips();
        };
        //点赞、评论数来自作者汇总；商店不支持互动时这一组不出现
        const paintTotals = () => {
            const api = socialReady();
            const sum = api && typeof api.totals === 'function' ? api.totals() : null;
            engage.hidden = !sum;
            if (!sum) return;
            likesNum.textContent = number(sum.likes);
            commentsNum.textContent = number(sum.comments);
            unreadPill.hidden = !(sum.unread > 0);
            unreadPill.textContent = sum.unread > 0 ? fill(i18n('{count} 条未读'), {count: number(sum.unread)}) : '';
        };
        const tally = (rows, total) => {
            const counts = {all: Math.max(total, rows.length), live: 0, draft: 0, review: 0, rejected: 0, 'update-review': 0, 'update-rejected': 0};
            rows.forEach(row => {
                const status = Number(row && row.status);
                const review = Number(row && row.audit_review_status);
                if (status === 1) {
                    counts.live += 1;
                    if (review === 1) counts['update-review'] += 1;
                    if (review === 3) counts['update-rejected'] += 1;
                } else if (status === 0) {
                    counts.draft += 1;
                } else if (status === 3) {
                    counts.review += 1;
                } else if (status === 2) {
                    counts.rejected += 1;
                }
            });
            return counts;
        };
        //各状态的数量直接向商店要总数（developerCounts：每种筛选只取 1 条，几个请求在服务端同时发出）；
        //这个接口不可用时退回旧办法：不带筛选一页 200 条取完再在本机计数（最多 10 页）。都拿不到时数字留空，页面照常
        const COUNT_KEYS = ['all', 'live', 'draft', 'review', 'rejected', 'update-review', 'update-rejected'];
        const loadCounts = () => {
            const seq = ++page.countsSeq;
            request('/admin/api/app/developerCounts', {}).then(data => {
                if (!page.alive || seq !== page.countsSeq) return;
                if (!COUNT_KEYS.every(key => Number.isFinite(Number(data && data[key])))) {
                    countByPaging(seq);
                    return;
                }
                const counts = {};
                COUNT_KEYS.forEach(key => {
                    counts[key] = count(data[key]);
                });
                page.counts = counts;
                paintCounts();
            }, () => {
                if (page.alive && seq === page.countsSeq) countByPaging(seq);
            });
        };
        const countByPaging = seq => {
            const rows = [];
            const fetchPage = pageNumber => request('/admin/api/app/developerPlugins', {page: pageNumber, limit: COUNT_LIMIT}).then(data => {
                if (!page.alive || seq !== page.countsSeq) return null;
                const list = Array.isArray(data.list) ? data.list : [];
                rows.push(...list);
                const total = count(data.total);
                if (rows.length < total && list.length === COUNT_LIMIT && pageNumber < COUNT_PAGES) return fetchPage(pageNumber + 1);
                return total;
            });
            fetchPage(1).then(total => {
                if (total === null || !page.alive || seq !== page.countsSeq) return;
                page.counts = rows.length < total ? false : tally(rows, total);
                paintCounts();
            }, () => {
                if (!page.alive || seq !== page.countsSeq) return;
                page.counts = false;
                paintCounts();
            });
        };
        const setAi = info => {
            if (!info || typeof info !== 'object') {
                aiButton.hidden = true;
                return;
            }
            const state = !info.configured ? 'none' : (info.enabled ? 'on' : 'off');
            aiButton.hidden = false;
            aiButton.setAttribute('data-state', state);
            aiState.textContent = state === 'on' ? i18n('运行中') : (state === 'off' ? i18n('已停用') : i18n('未配置'));
        };

        /* ---- 卡片 ---- */

        const statusBadge = row => {
            const meta = STATUS[Number(row.status)];
            if (!meta) return null;
            return h('span', {class: 'dv-status dv-status--' + meta.tone}, h('span', {class: 'dv-status__dot', 'aria-hidden': 'true'}), meta.label());
        };
        //卡片上的按钮带固定 id：列表重画后，弹窗关掉时焦点还能回到同一个按钮
        const nameNode = row => {
            const node = socialMaybe()
                ? h('button', {type: 'button', class: 'dv-card__open', id: 'dv-name-' + count(row.id), html: inlineHtml(row.plugin_name || '')})
                : h('span', {class: 'dv-card__open', html: inlineHtml(row.plugin_name || '')});
            node.title = (node.textContent || '').trim();
            return node;
        };
        const openDrawer = (row, opener) => {
            const api = socialMaybe();
            if (api && typeof api.open === 'function') api.open(row, opener);
        };
        const tag = (tone, text, icon) => h('span', {class: 'dv-tag dv-tag--' + tone}, icon ? mi(icon) : null, text);
        const dealNode = row => {
            const price = Number(row.price) || 0;
            const group = Number(row.group);
            const node = h('div', {class: 'dv-card__deal'});
            if (price <= 0) {
                node.append(h('span', {class: 'dv-price dv-price--free', text: i18n('免费')}));
            } else {
                node.append(h('span', {class: 'dv-price', text: '¥' + money(price)}));
                //作者看得到自己的标价；买家那边只显示「企业版专享」
                if (enterpriseOnly(row)) {
                    node.append(tag('exclusive', i18n('企业版专享'), 'workspace_premium'));
                } else {
                    if (group === 1) node.append(tag('group', i18n('专业版免费')));
                    if (group === 1 || group === 2) node.append(tag('group', i18n('企业版免费')));
                }
            }
            const demo = demoUrl(row.web_site);
            if (demo) {
                const link = h('a', {class: 'dv-demo', href: demo, target: '_blank', rel: 'noopener noreferrer nofollow'}, mi('open_in_new'), h('span', {text: i18n('线上演示')}));
                link.addEventListener('click', event => event.stopPropagation());
                node.append(link);
            }
            return node;
        };
        //驳回（含更新包被驳回）给出意见摘要和「查看原因」入口；完整意见由 developer.js 的弹窗显示（.dev-reject-reason）
        const noticeNode = row => {
            const status = Number(row.status);
            const review = Number(row.audit_review_status);
            if (status === 2 || (status === 1 && review === 3)) {
                const more = h('button', {type: 'button', class: 'dv-notice__more dev-reject-reason', id: 'dv-why-' + count(row.id), 'data-id': count(row.id)}, h('span', {text: i18n('查看原因')}), mi('chevron_right'));
                return h('div', {class: 'dv-notice dv-notice--danger'},
                    mi('error_outline', 'dv-notice__icon'),
                    h('div', {class: 'dv-notice__body'},
                        h('strong', {text: status === 2 ? i18n('审核未通过') : i18n('更新审核未通过')}),
                        h('p', {class: 'dv-notice__text', text: plainReason(row.error_reason) || i18n('审核未填写具体原因')})),
                    more);
            }
            if (status === 1 && review === 1) {
                return h('div', {class: 'dv-notice dv-notice--wait'}, mi('hourglass_top', 'dv-notice__icon'),
                    h('div', {class: 'dv-notice__body'}, h('strong', {text: i18n('更新审核中')})));
            }
            return null;
        };
        //主按钮按状态只给一个：开发中传安装包、驳回后重新提交、已上架更新；审核中没有可做的事
        const primaryFor = (row, actions) => {
            const status = Number(row.status);
            if (status === 0 && actions['上传安装包']) return {label: i18n('上传安装包'), icon: 'cloud_upload', tone: 'solid', action: actions['上传安装包']};
            if (status === 2 && actions['上传安装包']) return {label: i18n('重新提交'), icon: 'restart_alt', tone: 'solid', action: actions['上传安装包']};
            if (status === 1 && actions['更新插件']) return {label: i18n('更新插件'), icon: 'upgrade', tone: 'tonal', action: actions['更新插件']};
            if (status === 3) return {label: i18n('等待审核'), icon: 'hourglass_top', tone: 'wait', action: null};
            return null;
        };
        const primaryNode = (primary, row) => {
            if (!primary) return null;
            if (!primary.action) return h('span', {class: 'dv-wait'}, mi(primary.icon), h('span', {text: primary.label}));
            const button = h('button', {type: 'button', class: 'dv-btn dv-btn--' + primary.tone, id: 'dv-cta-' + count(row.id)}, mi(primary.icon), h('span', {text: primary.label}));
            button.addEventListener('click', event => {
                event.stopPropagation();
                run(primary.action, row, event);
            });
            return button;
        };
        const unreadOf = row => {
            const api = socialReady();
            const info = api && typeof api.info === 'function' ? api.info(row.id) : null;
            return info ? count(info.unread) : 0;
        };
        const toolNodes = (row, actions) => TOOLS.map((tool, index) => {
            const action = actions[tool.title];
            if (!action || (tool.social && !socialReady())) return null;
            const label = tool.label();
            const button = h('button', {type: 'button', class: 'dv-tool', id: `dv-tool-${count(row.id)}-${index}`, title: label, 'aria-label': label, 'data-dv-tool': tool.title},
                mi(tool.icon), tool.social ? h('span', {class: 'dv-tool__dot', 'aria-hidden': 'true', hidden: true}) : null);
            button.addEventListener('click', event => {
                event.stopPropagation();
                run(action, row, event);
            });
            return button;
        }).filter(Boolean);
        //评论按钮上的未读圆点：作者汇总晚到或在抽屉里读过之后就地更新
        const paintDots = () => {
            grid.querySelectorAll('.dv-card[data-dv-id]').forEach(node => {
                const button = node.querySelector('[data-dv-tool="评论"]');
                if (!button) return;
                const unread = unreadOf({id: node.getAttribute('data-dv-id')});
                const label = unread > 0 ? `${i18n('评论')} · ${fill(i18n('{count} 条未读'), {count: number(unread)})}` : i18n('评论');
                const dot = button.querySelector('.dv-tool__dot');
                if (dot) dot.hidden = !(unread > 0);
                button.setAttribute('aria-label', label);
                button.title = label;
            });
        };
        const renderCard = row => {
            const actions = actionsFor(row);
            const name = nameNode(row);
            const type = TYPE_LABELS[Number(row.type)];
            const version = String(row.version ?? '').trim().replace(/^v/i, '');
            const meta = h('div', {class: 'dv-card__meta'});
            if (socialApi() && typeof socialApi().meta === 'function') meta.innerHTML = socialApi().meta(row, 'card');
            const node = h('article', {class: 'dv-card', 'data-dv-id': count(row.id), 'data-dv-status': STATUS[Number(row.status)] ? STATUS[Number(row.status)].tone : 'draft'},
                h('div', {class: 'dv-card__head'},
                    pluginIcon(row.icon),
                    h('div', {class: 'dv-card__id'},
                        h('div', {class: 'dv-card__titlebar'}, h('h3', {class: 'dv-card__name'}, name), statusBadge(row)),
                        h('div', {class: 'dv-card__sub'},
                            row.plugin_key ? h('span', {class: 'dv-card__key', text: String(row.plugin_key)}) : null,
                            type ? h('span', {text: type()}) : null,
                            version && version !== '-' ? h('span', {class: 'dv-card__ver', text: 'v' + version}) : null))),
                h('p', {class: 'dv-card__desc', html: inlineHtml(row.description || '')}),
                dealNode(row),
                meta,
                noticeNode(row),
                h('footer', {class: 'dv-card__foot'},
                    h('div', {class: 'dv-card__tools'}, toolNodes(row, actions)),
                    h('div', {class: 'dv-card__cta'}, primaryNode(primaryFor(row, actions), row))));
            if (socialMaybe()) {
                if (name.tagName === 'BUTTON') name.addEventListener('click', event => {
                    event.stopPropagation();
                    openDrawer(row, name);
                });
                node.addEventListener('click', event => {
                    if (event.target.closest('a, button, input, textarea, select')) return;
                    openDrawer(row, name);
                });
            } else {
                node.classList.add('is-static');
            }
            return node;
        };

        const grid = h('div', {class: 'dv-grid'});
        const placeGrid = () => {
            const host = wrapper();
            const container = host && host.querySelector(':scope > .fixed-table-container');
            if (container && grid.previousElementSibling !== container) container.insertAdjacentElement('afterend', grid);
        };
        //手机端用后台自己的卡片列表，这里的网格不显示，也就不用画
        const gridVisible = () => page.view === 'cards' && !mobileLayout();
        const renderSkeleton = () => {
            grid.replaceChildren(...Array.from({length: 6}, () => h('div', {class: 'dv-card dv-card--skeleton', 'aria-hidden': 'true'},
                h('div', {class: 'dv-card__head'}, h('i', {class: 'dv-skel dv-skel--icon'}),
                    h('div', {class: 'dv-card__id'}, h('i', {class: 'dv-skel dv-skel--title'}), h('i', {class: 'dv-skel dv-skel--short'}))),
                h('i', {class: 'dv-skel'}), h('i', {class: 'dv-skel dv-skel--mid'}),
                h('div', {class: 'dv-card__foot'}, h('i', {class: 'dv-skel dv-skel--tools'}), h('i', {class: 'dv-skel dv-skel--btn'})))));
            grid.setAttribute('aria-busy', 'true');
        };
        const renderState = (icon, title, action) => {
            grid.removeAttribute('aria-busy');
            grid.replaceChildren(h('div', {class: 'dv-state', role: 'status'}, mi(icon, 'dv-state__icon'), h('strong', {text: title}), action || null));
        };
        const renderEmpty = () => {
            const filtered = Boolean(searchValue('keyword') || searchValue('status') || searchValue('type') || searchValue('audit_review_status'));
            if (filtered || typeof opts.create !== 'function') {
                renderState('inventory_2', i18n('没有符合条件的应用'));
                return;
            }
            const create = h('button', {type: 'button', class: 'dv-btn dv-btn--solid'}, mi('add'), h('span', {text: i18n('创建插件')}));
            create.addEventListener('click', () => opts.create());
            renderState('extension', i18n('还没有插件'), create);
        };
        const renderError = () => {
            const retry = h('button', {type: 'button', class: 'dv-btn dv-btn--tonal'}, mi('refresh'), h('span', {text: i18n('重新加载')}));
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
            grid.classList.remove('is-refreshing');
            const status = typeof table.getLoadState === 'function' ? table.getLoadState().status : 'success';
            const rows = tableRows().filter(row => row && count(row.id));
            if (!rows.length) {
                if (status === 'error') renderError();
                else if (status === 'success') renderEmpty();
                else renderSkeleton();
                return;
            }
            //表格刷新（例如提交完更新包）后把焦点放回原来那张卡片
            const focused = grid.contains(document.activeElement) ? document.activeElement.closest('.dv-card') : null;
            const focusId = focused ? count(focused.getAttribute('data-dv-id')) : 0;
            grid.removeAttribute('aria-busy');
            grid.replaceChildren(...rows.map(renderCard));
            if (focusId) {
                const again = grid.querySelector(`.dv-card[data-dv-id="${focusId}"] .dv-card__open`);
                if (again && typeof again.focus === 'function') again.focus({preventScroll: true});
            }
            //点赞、评论、私有、未读由 social.js 填进每张卡片
            if (socialApi() && typeof socialApi().painted === 'function') socialApi().painted();
            paintDots();
        };

        //互动数据变了：可用性变化时重画卡片（「评论」按钮要出现或消失），其余只更新数字和圆点
        const onSocial = () => {
            if (!page.alive) return;
            const api = socialApi();
            const state = api && typeof api.available === 'function' ? api.available() : null;
            if (state !== page.socialState) {
                page.socialState = state;
                if (gridVisible() && grid.querySelector('.dv-card:not(.dv-card--skeleton)')) renderGrid();
            }
            paintTotals();
            paintDots();
        };

        const onLifecycle = event => {
            if (!page.alive || !page.mounted) return;
            const detail = event && (event.detail || (event.originalEvent && event.originalEvent.detail));
            const status = detail && detail.snapshot && detail.snapshot.status ? detail.snapshot.status.status : '';
            if (status === 'loading' && gridVisible()) {
                //慢于 150ms 才有反应，翻页快的时候不闪；已有卡片时只调淡，空的才出骨架
                window.clearTimeout(page.loadingTimer);
                page.loadingTimer = window.setTimeout(() => {
                    if (!page.alive || !gridVisible() || typeof table.getLoadState !== 'function' || table.getLoadState().status !== 'loading') return;
                    if (grid.querySelector('.dv-card:not(.dv-card--skeleton)')) {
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
                //表格是先画、后标成功：查无结果时画的那一刻还算「加载中」，这里补成空状态
                renderGrid();
            }
        };

        const handle = {
            //服务检查通过、表格开始渲染之后调用
            mount() {
                if (!page.alive || page.mounted) return;
                page.mounted = true;
                ensureStyle();
                if (card) {
                    card.classList.add('dv-host');
                    //pjax restores a cached copy of the page on Back, including the previous header
                    card.parentElement.querySelectorAll(':scope > .dv-head').forEach(node => {
                        if (node !== head) node.remove();
                    });
                    if (head.parentElement !== card.parentElement) card.insertAdjacentElement('beforebegin', head);
                }
                placeGrid();
                placeToolbar();
                applyView();
                if (gridVisible() && !tableRows().length) renderSkeleton();
                if (table.$table && typeof $ !== 'undefined') {
                    table.$table.on('admin:table:update.devFront admin:table:ready.devFront', onLifecycle);
                }
                if ('MutationObserver' in window) {
                    const layoutObserver = new MutationObserver(() => {
                        if (gridVisible() && page.gridDirty) renderGrid();
                    });
                    layoutObserver.observe(document.documentElement, {attributes: true, attributeFilter: ['data-admin-layout']});
                    page.observers.push(layoutObserver);
                }
                const api = socialApi();
                if (api && typeof api.subscribe === 'function') page.unwatch = api.subscribe(onSocial);
                page.socialState = api && typeof api.available === 'function' ? api.available() : null;
                paintCounts();
                paintTotals();
                loadCounts();
            },
            //表格每次画完（翻页、筛选、提交后刷新）
            painted() {
                if (!page.alive || !page.mounted) return;
                //这里跑在表格的 onPostBody 里，出错不能打断表格自己后面的收尾
                try {
                    placeGrid();
                    placeToolbar();
                    applyView();
                    renderGrid();
                    syncChips();
                } catch (error) {
                    if (typeof util !== 'undefined' && util && typeof util.debug === 'function') util.debug('StoreDevFront: ' + error, '#ff4f33');
                }
            },
            //提交了安装包、更新包等会改变状态的操作之后，重新计数
            refreshCounts() {
                if (page.alive && page.mounted) loadCounts();
            },
            ai: setAi,
            destroy() {
                if (!page.alive) return;
                page.alive = false;
                page.countsSeq += 1;
                window.clearTimeout(page.loadingTimer);
                page.listeners.forEach(off => off());
                page.listeners = [];
                page.observers.forEach(observer => observer.disconnect());
                page.observers = [];
                if (typeof page.unwatch === 'function') page.unwatch();
                page.unwatch = null;
                if (table.$table) table.$table.off('.devFront');
                grid.remove();
                chipRow.remove();
                viewSwitch.remove();
                head.remove();
                if (card) card.classList.remove('dv-host');
                const host = wrapper();
                if (host) host.classList.remove('dv-cards', 'dv-on');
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

    //设计变量和插件市场（storefront.js 的 --sf-*）同一组取值
    const CSS = `
.dv-head,.dv-grid,.dv-view,.dv-chips{
 --dv-surface:var(--md-surface,#fff);--dv-text:var(--md-on-surface,rgba(0,0,0,.87));--dv-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --dv-faint:var(--md-on-surface-dis,rgba(0,0,0,.38));--dv-line:var(--md-divider,rgba(0,0,0,.12));--dv-hover:var(--md-hover-overlay,rgba(0,0,0,.04));
 --dv-primary:var(--md-primary,#1976d2);--dv-on-primary:var(--md-on-primary,#fff);--dv-ok:var(--md-success,#2e7d32);--dv-warn:var(--md-warning,#ed6c02);
 --dv-danger:var(--md-error,#d32f2f);--dv-soft:color-mix(in srgb,var(--dv-text) 5%,var(--dv-surface));--dv-exclusive:#9a6200;
 --dv-warn-ink:color-mix(in srgb,var(--dv-warn) 80%,var(--dv-text));--dv-ease:cubic-bezier(.2,.8,.2,1);--dv-lift:0 14px 32px -22px rgba(15,23,42,.42)}
:root[data-theme="dark"] .dv-head,:root[data-theme="dark"] .dv-grid,:root[data-theme="dark"] .dv-view,:root[data-theme="dark"] .dv-chips{
 --dv-soft:color-mix(in srgb,var(--dv-text) 7%,var(--dv-surface));--dv-exclusive:#f4c269;--dv-warn-ink:var(--dv-warn);--dv-lift:0 16px 34px -22px rgba(0,0,0,.75)}
html[data-admin-layout="mobile"] .dv-head{
 --dv-surface:var(--admin-mobile-surface,#fff);--dv-text:var(--admin-mobile-text,#111315);--dv-muted:var(--admin-mobile-muted,#626970);
 --dv-line:var(--admin-mobile-line,rgba(17,19,21,.06));--dv-primary:var(--admin-mobile-primary-ink,#006b45);--dv-soft:var(--admin-mobile-surface-2,#e9eef1);
 --dv-danger:var(--admin-mobile-danger-ink,#a92035)}
.dv-head *,.dv-grid *,.dv-view *{box-sizing:border-box}
.dv-head [hidden],.dv-grid [hidden],.dv-chips [hidden]{display:none!important}
#mcp-card{scroll-margin-top:96px}
#mcp-card:focus{outline:none}

/* 页头 */
.dv-head{container:dvh/inline-size;margin:0 0 24px;padding:28px 32px 24px;border:1px solid var(--dv-line);border-radius:24px;color:var(--dv-text);
 background:radial-gradient(110% 160% at 100% 0%,color-mix(in srgb,var(--dv-primary) 8%,transparent) 0%,transparent 58%),var(--dv-surface)}
.dv-head__top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:18px 32px}
.dv-head__intro{flex:1 1 280px;min-width:0}
.dv-head__title{display:flex;align-items:center;gap:10px;margin:0;color:var(--dv-text);font-size:24px;font-weight:820;letter-spacing:-.02em;line-height:1.25}
.dv-head__count{display:inline-flex;align-items:center;height:24px;padding:0 9px;border-radius:999px;background:var(--dv-soft);color:var(--dv-muted);
 font-size:13px;font-weight:700;letter-spacing:0;font-variant-numeric:tabular-nums}
.dv-head__count:empty{display:none}
.dv-head__sub{margin:6px 0 0;color:var(--dv-muted);font-size:13.5px;line-height:1.6}
.dv-head__acts{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:10px}
.dv-ai{display:inline-flex;align-items:center;gap:8px;height:44px;padding:0 18px 0 16px;border:0;border-radius:999px;background:transparent;color:var(--dv-text);
 box-shadow:inset 0 0 0 1px var(--dv-line);font:650 13px/1 var(--md-font,inherit);white-space:nowrap;cursor:pointer;transition:background-color .15s ease}
.dv-ai:hover{background:var(--dv-hover)}
.dv-ai__dot{width:8px;height:8px;border-radius:50%;background:var(--dv-faint)}
.dv-ai[data-state="on"] .dv-ai__dot{background:var(--dv-ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--dv-ok) 18%,transparent)}
.dv-ai[data-state="none"] .dv-ai__dot{background:transparent;box-shadow:inset 0 0 0 1.5px var(--dv-faint)}
.dv-ai__state{color:var(--dv-muted);font-weight:600}
.dv-ai__state::before{content:"·";margin-right:8px;color:var(--dv-faint)}
.dv-stats{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:16px 24px;margin-top:22px;padding-top:20px;border-top:1px solid var(--dv-line)}
.dv-stats__group{display:flex;flex-wrap:wrap;align-items:stretch;gap:12px 0;min-width:0}
.dv-stat{display:grid;justify-items:start;align-content:start;gap:5px;min-width:0;margin:0 28px 0 0;padding:0 28px 0 0;border:0;border-right:1px solid var(--dv-line);
 background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dv-stats__group>.dv-stat:not(:has(~ .dv-stat:not([hidden]))){margin-right:0;padding-right:0;border-right:0}
.dv-stat:disabled,.dv-stat--static{cursor:default}
.dv-stat__num{color:var(--dv-text);font-size:26px;font-weight:820;letter-spacing:-.02em;line-height:1.1;font-variant-numeric:tabular-nums}
.dv-stat__label{display:inline-flex;align-items:center;gap:8px;color:var(--dv-muted);font-size:12.5px;font-weight:600;white-space:nowrap}
.dv-stat:not(:disabled):not(.dv-stat--static):hover .dv-stat__label{color:var(--dv-primary)}
.dv-stat:focus-visible{outline:2px solid var(--dv-primary);outline-offset:4px;border-radius:6px}
.dv-stat.is-alert .dv-stat__num{color:var(--dv-danger)}
.dv-stats.is-loading .dv-stat__num{color:var(--dv-faint)}
.dv-stat__pill{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;background:color-mix(in srgb,var(--dv-primary) 12%,transparent);
 color:var(--dv-primary);font-size:11.5px;font-weight:700;font-variant-numeric:tabular-nums}
@container dvh (max-width:760px){
 .dv-head__acts{justify-content:flex-start}
 .dv-stats{display:grid;grid-template-columns:minmax(0,1fr)}
 .dv-stats__group{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:16px}
 .dv-stat,.dv-stats__group>.dv-stat:not(:has(~ .dv-stat:not([hidden]))){margin:0;padding:0;border:0}
 .dv-stats__group--engage{padding-top:16px;border-top:1px solid var(--dv-line)}
}

/* 共用：按钮、图标、标签 */
.dv-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 16px 0 13px;border:0;border-radius:999px;
 font:700 13px/1 var(--md-font,inherit);white-space:nowrap;text-decoration:none;cursor:pointer;transition:filter .15s ease,background-color .15s ease,color .15s ease}
.dv-btn .material-icons-outlined{font-size:18px}
.dv-btn--lg{height:44px;padding:0 20px 0 16px;font-size:14px}
.dv-btn--lg .material-icons-outlined{font-size:20px}
.dv-btn--solid{background:var(--dv-primary);color:var(--dv-on-primary);box-shadow:0 10px 20px -12px color-mix(in srgb,var(--dv-primary) 80%,transparent)}
.dv-btn--solid:hover{filter:brightness(1.07);color:var(--dv-on-primary)}
.dv-btn--tonal{background:color-mix(in srgb,var(--dv-primary) 12%,transparent);color:var(--dv-primary)}
.dv-btn--tonal:hover{background:color-mix(in srgb,var(--dv-primary) 18%,transparent)}
.dv-btn:focus-visible,.dv-ai:focus-visible,.dv-tool:focus-visible,.dv-view__btn:focus-visible,.dv-notice__more:focus-visible,.dv-demo:focus-visible{outline:2px solid var(--dv-primary);outline-offset:2px}
.dv-ico{position:relative;flex:none;display:grid;place-items:center;width:44px;height:44px;overflow:hidden;border-radius:13px;color:var(--dv-faint)}
.dv-ico img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.dv-tag{display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 8px;border-radius:7px;background:var(--dv-soft);color:var(--dv-muted);
 font-size:11.5px;font-weight:650;line-height:1;white-space:nowrap}
.dv-tag .material-icons-outlined{font-size:14px}
.dv-tag--group{color:var(--dv-ok);background:color-mix(in srgb,var(--dv-ok) 10%,transparent)}
.dv-tag--exclusive{color:var(--dv-exclusive);background:color-mix(in srgb,var(--dv-exclusive) 13%,transparent)}

/* 状态胶囊：和插件市场的分类胶囊同一个样子，后面带数量 */
html[data-admin-layout][data-theme] .bootstrap-table .dv-chips button{gap:7px}
.dv-chip__num{color:var(--dv-faint);font-size:11.5px;font-weight:700;font-variant-numeric:tabular-nums}
.dv-chip__num:empty{display:none}
.dv-chips button.active .dv-chip__num{color:inherit;opacity:.8}
.dv-chips button[data-dv-chip="rejected"]:not(.active) .dv-chip__num,.dv-chips button[data-dv-chip="update-rejected"]:not(.active) .dv-chip__num{color:var(--dv-danger)}
html[data-admin-layout="desktop"] .bootstrap-table.dv-on .table-search :is(.e-status,.e-audit_review_status){display:none!important}
html[data-admin-layout="desktop"] .card.dv-host>.card-header{display:none!important}
html[data-admin-layout="mobile"] .dv-chips,html[data-admin-layout="mobile"] .dv-view{display:none!important}

/* 显示方式：浮在状态胶囊那一行的最右边 */
.dv-view{float:right;display:inline-flex;gap:2px;margin:5px 0 0 16px;padding:3px;border-radius:12px;background:color-mix(in srgb,var(--dv-text) 6%,var(--dv-surface))}
.dv-view__btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 13px;border:0;border-radius:9px;background:transparent;color:var(--dv-muted);
 font:650 12.5px/1 var(--md-font,inherit);cursor:pointer;transition:background-color .15s ease,color .15s ease,box-shadow .15s ease}
.dv-view__btn .material-icons-outlined{font-size:18px}
.dv-view__btn:hover{color:var(--dv-text)}
.dv-view__btn[aria-pressed="true"]{background:var(--dv-surface);color:var(--dv-text);box-shadow:0 1px 3px rgba(15,23,42,.12)}

/* 卡片网格：卡片视图时藏起表格本体，分页照用表格的 */
.dv-grid{display:none}
.bootstrap-table.dv-cards>.fixed-table-container{display:none}
.bootstrap-table.dv-cards>.dv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px;margin:4px 0 16px}
html[data-admin-layout="mobile"] .dv-grid{display:none!important}
.dv-card{position:relative;display:flex;flex-direction:column;gap:12px;min-width:0;padding:18px 18px 14px;border:1px solid var(--dv-line);border-radius:20px;
 background:var(--dv-surface);color:var(--dv-text);cursor:pointer}
.dv-card:not(.is-static):not(.dv-card--skeleton){transition:border-color .18s ease,box-shadow .18s ease,transform .18s var(--dv-ease)}
.dv-card:not(.is-static):not(.dv-card--skeleton):hover{transform:translateY(-2px);box-shadow:var(--dv-lift);border-color:color-mix(in srgb,var(--dv-primary) 26%,var(--dv-line))}
.dv-card:focus-within{border-color:color-mix(in srgb,var(--dv-primary) 40%,var(--dv-line))}
.dv-card.is-static{cursor:default}
.dv-card__head{display:flex;align-items:center;gap:12px;min-width:0}
.dv-card__id{display:grid;gap:4px;flex:1;min-width:0}
.dv-card__titlebar{display:flex;align-items:center;gap:10px;min-width:0}
.dv-card__name{flex:1;min-width:0;margin:0}
.dv-card__open{display:block;max-width:100%;overflow:hidden;padding:0;border:0;background:none;color:var(--dv-text);text-align:left;white-space:nowrap;text-overflow:ellipsis;
 font:750 15px/1.35 var(--md-font,inherit);text-spacing-trim:trim-start}
button.dv-card__open{cursor:pointer}
.dv-card__open:focus-visible{outline:2px solid var(--dv-primary);outline-offset:2px;border-radius:4px}
.dv-status{flex:none;display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px 0 8px;border-radius:999px;color:var(--dv-st);
 background:color-mix(in srgb,var(--dv-st) 11%,transparent);font-size:11.5px;font-weight:700;white-space:nowrap}
.dv-status__dot{flex:none;width:6px;height:6px;border-radius:50%;background:currentColor}
.dv-status--live{--dv-st:var(--dv-ok)}
.dv-status--draft{--dv-st:var(--dv-muted)}
.dv-status--review{--dv-st:var(--dv-warn-ink)}
.dv-status--rejected{--dv-st:var(--dv-danger)}
.dv-card__sub{display:flex;align-items:center;min-width:0;overflow:hidden;color:var(--dv-muted);font-size:12px;white-space:nowrap}
.dv-card__sub>*{flex:none}
.dv-card__sub>*+*::before{content:"·";margin:0 6px;color:var(--dv-faint)}
.dv-card__key{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;font:600 11.5px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.dv-card__ver{font-variant-numeric:tabular-nums}
.dv-card__desc{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;min-height:calc(2em * 1.6);margin:0;color:var(--dv-muted);
 font-size:13px;line-height:1.6;overflow-wrap:anywhere}
.dv-card__deal{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.dv-price{color:var(--dv-text);font-size:17px;font-weight:780;letter-spacing:-.01em;font-variant-numeric:tabular-nums;white-space:nowrap}
.dv-price--free{color:var(--dv-ok)}
.dv-demo{display:inline-flex;align-items:center;gap:4px;margin-left:auto;padding:2px 0;border-radius:6px;color:var(--dv-primary);font-size:12.5px;font-weight:650;text-decoration:none;white-space:nowrap}
.dv-demo .material-icons-outlined{font-size:15px}
.dv-demo:hover{text-decoration:underline;text-underline-offset:3px}
.dv-card__meta:not(:has(.ss-meta:not([hidden]))){display:none}
.dv-card__meta .ss-meta{margin:-4px 0 -2px -8px}
.dv-notice{display:grid;grid-template-columns:18px minmax(0,1fr) auto;align-items:start;gap:8px 10px;padding:10px 10px 10px 12px;border-radius:12px;
 background:color-mix(in srgb,var(--dv-nt) 8%,transparent);color:var(--dv-text);--dv-nt:var(--dv-primary)}
.dv-notice--danger{--dv-nt:var(--dv-danger)}
.dv-notice--wait{--dv-nt:var(--dv-warn-ink);align-items:center}
.dv-notice__icon{margin-top:1px;color:var(--dv-nt);font-size:18px}
.dv-notice__body{min-width:0;font-size:12.5px;line-height:1.5}
.dv-notice__body strong{font-weight:720}
.dv-notice__text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;margin:2px 0 0;color:var(--dv-muted);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.dv-notice__more{align-self:center;display:inline-flex;align-items:center;height:28px;padding:0 4px 0 10px;border:0;border-radius:999px;
 background:color-mix(in srgb,var(--dv-nt) 12%,transparent);color:var(--dv-nt);font:700 12px/1 var(--md-font,inherit);white-space:nowrap;cursor:pointer}
.dv-notice__more .material-icons-outlined{font-size:17px}
.dv-notice__more:hover{background:color-mix(in srgb,var(--dv-nt) 18%,transparent)}
.dv-card__foot{display:flex;align-items:center;gap:8px;min-height:48px;margin-top:auto;padding-top:12px;border-top:1px solid var(--dv-line)}
.dv-card__tools{display:flex;align-items:center;gap:2px;margin-left:-7px}
.dv-tool{position:relative;display:grid;place-items:center;width:34px;height:34px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--dv-muted);
 cursor:pointer;transition:background-color .15s ease,color .15s ease}
.dv-tool:hover{background:var(--dv-hover);color:var(--dv-text)}
.dv-tool .material-icons-outlined{font-size:19px}
.dv-tool__dot{position:absolute;top:6px;right:6px;width:8px;height:8px;border-radius:50%;background:var(--dv-danger);box-shadow:0 0 0 2px var(--dv-surface)}
.dv-card__cta{display:flex;align-items:center;margin-left:auto}
.dv-wait{display:inline-flex;align-items:center;gap:5px;height:36px;padding:0 2px;color:var(--dv-warn-ink);font-size:12.5px;font-weight:650;white-space:nowrap}
.dv-wait .material-icons-outlined{font-size:17px}
.dv-state{grid-column:1/-1;display:grid;justify-items:center;gap:10px;padding:56px 12px;color:var(--dv-muted);font-size:13px;text-align:center}
.dv-state strong{color:var(--dv-text);font-size:14px}
.dv-state__icon{color:var(--dv-faint);font-size:38px}
.dv-card--skeleton{cursor:default;pointer-events:none}
.dv-grid.is-refreshing .dv-card{opacity:.55;pointer-events:none;transition:opacity .2s ease}
.dv-skel{display:block;height:11px;border-radius:6px;background:linear-gradient(90deg,var(--dv-soft) 0%,color-mix(in srgb,var(--dv-text) 9%,var(--dv-surface)) 50%,var(--dv-soft) 100%);
 background-size:200% 100%;animation:dv-shimmer 1.3s linear infinite}
.dv-skel--icon{flex:none;width:44px;height:44px;border-radius:13px}
.dv-skel--title{width:62%;height:14px}
.dv-skel--short{width:38%}
.dv-skel--mid{width:70%}
.dv-skel--tools{width:120px;height:20px}
.dv-skel--btn{width:96px;height:36px;margin-left:auto;border-radius:999px}
@keyframes dv-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}
@media (max-width:640px){.bootstrap-table.dv-cards>.dv-grid{grid-template-columns:minmax(0,1fr)}}

/* 手机：页头只留概况（标题、创建插件用后台自己的） */
html[data-admin-layout="mobile"] .dv-head{display:block;margin:0 0 16px;padding:16px;border:0;border-radius:20px;background:var(--dv-surface);box-shadow:var(--admin-mobile-card-shadow,none)}
html[data-admin-layout="mobile"] .dv-head__top{display:none}
html[data-admin-layout="mobile"] .dv-stats{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;margin:0;padding:0;border:0}
html[data-admin-layout="mobile"] .dv-stats__group{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
html[data-admin-layout="mobile"] .dv-stats__group--engage{grid-template-columns:repeat(2,minmax(0,1fr));padding-top:14px;border-top:1px solid var(--dv-line)}
html[data-admin-layout="mobile"] .dv-stat,html[data-admin-layout="mobile"] .dv-stats__group>.dv-stat:not(:has(~ .dv-stat:not([hidden]))){margin:0;padding:0;border:0;gap:3px}
html[data-admin-layout="mobile"] .dv-stat__num{font-size:21px}
html[data-admin-layout="mobile"] .dv-stat__label{font-size:12px}
/* 手机卡片列表：商店列表默认藏起状态，开发者中心要一眼看出哪个审核中、被驳回 */
html[data-admin-layout="mobile"][data-theme][data-admin-mobile-recipe="admin-store-developer"] .admin-mobile-data-card .admin-mobile-card-status:not([hidden]){
 display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0 calc(clamp(60px,17vw,72px) + clamp(9px,2.6vw,12px))}

@media (prefers-reduced-motion:reduce){
 .dv-card:hover{transform:none!important}
 .dv-card,.dv-btn,.dv-tool,.dv-ai{transition:none!important}
 .dv-skel{animation:none}
}
`;

    const dispose = () => {
        Array.from(pages).forEach(page => {
            if (typeof page.destroy === 'function') page.destroy();
        });
        pages.clear();
    };

    window.StoreDevFront = {
        version: STYLE_REV,
        attach: attach,
        dispose: dispose
    };
}();
