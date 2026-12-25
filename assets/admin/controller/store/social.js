!function () {
    'use strict';
    /* 插件互动：点赞、评分、评论与作者通知。插件市场与开发者中心共用一个右侧抽屉（手机上是全屏底部面板）。
       数据经 /admin/api/app/social* 转发到商店；商店不支持或连不上时（code 503）整块安静隐藏，不打扰原有页面。
       用户写的内容一律 textContent 渲染；只有商店给的插件名称、简介走后台共用的 sanitizeInlineHtml。
       pjax 每次进商店页都会重新执行本文件：先收掉上一个实例，再挂新的。 */

    const previous = window.StoreSocial;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // 旧实例收不干净也不能挡住新实例
        }
    }

    const STYLE_ID = 'store-social-style';
    const STYLE_REV = 'social-11';
    const API = '/admin/api/app/social';
    const UNAVAILABLE = 503;
    const MAX_LENGTH = 500;
    const NS = '.storeSocial';
    //和顶栏的商店账号小红点共用：同一页用窗口事件，其它分页用广播频道
    const UNREAD_EVENT = 'acg:store-unread';
    const UNREAD_CHANNEL = 'acg-store-notices';
    const LAYOUT_EVENTS = ['admin:mobile:mount', 'admin:mobile:unmount'];
    const ID_MAX = 2147483647;
    //文案一律直接写成 i18n 字面量调用：词条提取脚本只认这种写法
    const kindLabel = kind => [i18n('一般讨论'), i18n('问题反馈'), i18n('功能建议')][kind] || i18n('一般讨论');
    const NOTICE_GROUPS = [
        {type: 3, title: () => i18n('回复我的'), verb: () => i18n('回复了你')},
        {type: 1, title: () => i18n('新评论'), verb: () => i18n('发表了评论')},
        {type: 2, title: () => i18n('新回复'), verb: () => i18n('回复了评论')}
    ];
    const SVG = {
        heart: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>',
        heartLine: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/></svg>',
        star: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 17.27l5.18 3.12a.75.75 0 0 0 1.12-.81l-1.37-5.9 4.58-3.97a.75.75 0 0 0-.43-1.31l-6.03-.51-2.36-5.57a.75.75 0 0 0-1.38 0L8.95 7.9l-6.03.51a.75.75 0 0 0-.43 1.31l4.58 3.97-1.37 5.9a.75.75 0 0 0 1.12.81L12 17.27z"/></svg>',
        bubble: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 3.5h11a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5.6l-4.38 3.3a.75.75 0 0 1-1.2-.6V17.5h-.82a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3zm0 1.8a1.2 1.2 0 0 0-1.2 1.2v8a1.2 1.2 0 0 0 1.2 1.2h2.6v2.3l3.06-2.3h5.34a1.2 1.2 0 0 0 1.2-1.2v-8a1.2 1.2 0 0 0-1.2-1.2h-11z"/></svg>',
        send: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3.4 20.4l17.45-7.48a1 1 0 0 0 0-1.84L3.4 3.6a.99.99 0 0 0-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"/></svg>'
    };

    /* ---------- 基础工具 ---------- */

    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
    const hasComponent = name => typeof component !== 'undefined' && component && typeof component[name] === 'function';
    const inlineHtml = value => hasComponent('sanitizeInlineHtml') ? component.sanitizeInlineHtml(value) : escapeHtml(value);
    const plainText = value => (hasComponent('plainInlineText')
        ? component.plainInlineText(value)
        : String(value ?? '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
    const httpUrl = value => {
        if (!value) return '';
        try {
            const url = new URL(String(value), window.location.origin);
            return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };
    const count = value => Math.max(0, Math.trunc(Number(value) || 0));
    //用户写的文字只当纯文字显示；顺带去掉强制改变文字方向的控制符，免得把一句话倒过来冒充别的内容
    const userText = value => String(value ?? '').replace(/[\u202A-\u202E\u2066-\u2069]/g, '');
    const matches = query => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
    const reducedMotion = () => matches('(prefers-reduced-motion: reduce)');
    const mobileLayout = () => document.documentElement.getAttribute('data-admin-layout') === 'mobile';
    //手机版：每个视图是推进来的一整页，版面由 js/mobile/market.js 和 css/mobile/store.css 决定，本文件的样式停用
    const phone = () => (window.AdminMobile && AdminMobile.isEnabled() && AdminMobile.market ? AdminMobile.market : null);
    const notify = (type, text) => {
        if (text && typeof message !== 'undefined' && message && typeof message[type] === 'function') message[type](text);
    };
    //图片（media.js）和表情（emoji.js）在本文件之前载入；没载到（旧缓存）时评论照常只有文字
    const media = () => (window.StoreMedia && typeof window.StoreMedia.gallery === 'function' ? window.StoreMedia : null);
    const emojiKit = () => (window.StoreEmoji && typeof window.StoreEmoji.create === 'function' ? window.StoreEmoji : null);

    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else if (key === 'html') node.innerHTML = value; // 只收静态图标或已过滤的商店富文本
            else if (key === 'on') Object.entries(value).forEach(([type, fn]) => node.addEventListener(type, fn));
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    const svg = (name, cls) => (name === 'send' && phone()
        ? AdminMobile.iconNode('up', cls)
        : h('span', {class: 'ss-svg' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', html: SVG[name]}));
    const mi = (name, cls) => (phone()
        ? AdminMobile.iconNode(name, cls)
        : h('span', {class: 'material-icons-outlined' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', text: name}));

    const locale = () => {
        const lang = String((typeof getVar === 'function' && getVar('LANG')) || document.documentElement.lang || 'zh-cn').toLowerCase();
        if (lang.startsWith('zh')) return /tw|hk|hant/.test(lang) ? 'zh-TW' : 'zh-CN';
        return lang.split(/[-_]/)[0] || 'zh-CN';
    };
    const formatCount = value => {
        const number = count(value);
        if (number < 10000) return String(number);
        try {
            return new Intl.NumberFormat(locale(), {notation: 'compact', maximumFractionDigits: 1}).format(number);
        } catch (error) {
            return String(number);
        }
    };
    const formatRating = value => (Math.round((Number(value) || 0) * 10) / 10).toFixed(1);
    //「企业版专享」：标价超过 9999、企业版能用（group 1/2）的插件任何地方都不显示价格（主人 12-16 定，和 home.js 同一条件）
    const enterpriseOnly = plugin => Number(plugin && plugin.price) > 9999 && [1, 2].includes(Number(plugin && plugin.group));
    const formatPrice = value => {
        const number = Number(value) || 0;
        return '¥' + (Number.isInteger(number) ? String(number) : number.toFixed(2));
    };
    //商店时间是 UTC+8 的 "Y-m-d H:i:s"，按这个时区解析，浏览器在别的时区也不会差几个小时
    const storeStamp = value => {
        const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(value || ''));
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], (+m[4] || 0) - 8, +m[5] || 0, +m[6] || 0) : NaN;
    };
    const pad = n => String(n).padStart(2, '0');
    const calendarDate = (stamp, withYear) => {
        const date = new Date(stamp);
        return (withYear ? date.getFullYear() + '-' : '') + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
    };
    const fullTime = stamp => {
        const date = new Date(stamp);
        return `${calendarDate(stamp, true)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    };
    const relativeTime = value => {
        const stamp = storeStamp(value);
        if (!Number.isFinite(stamp)) return '';
        const seconds = (Date.now() - stamp) / 1000;
        if (seconds < 60) return i18n('刚刚');
        if (seconds < 7 * 86400 && typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) {
            try {
                const format = new Intl.RelativeTimeFormat(locale(), {numeric: 'auto'});
                if (seconds < 3600) return format.format(-Math.floor(seconds / 60), 'minute');
                if (seconds < 86400) return format.format(-Math.floor(seconds / 3600), 'hour');
                return format.format(-Math.floor(seconds / 86400), 'day');
            } catch (error) {
                // 不支持就落到日期
            }
        }
        return calendarDate(stamp, new Date(stamp).getFullYear() !== new Date().getFullYear());
    };
    const timeNode = (value, cls) => {
        const stamp = storeStamp(value);
        const node = h('time', {class: cls, text: relativeTime(value)});
        if (Number.isFinite(stamp)) {
            node.dateTime = new Date(stamp).toISOString();
            node.title = fullTime(stamp);
        }
        return node;
    };

    //和服务端同一套整理：统一换行、去控制字符、连续空行最多一行；长度按字符算（与 mb_strlen 一致）
    const normalizeContent = text => String(text || '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    const textLength = text => Array.from(text).length;
    const toBase64 = text => {
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return window.btoa(binary);
    };
    const initial = name => {
        const first = Array.from(String(name || '').trim())[0] || '?';
        return /[a-z]/.test(first) ? first.toUpperCase() : first;
    };

    /* ---------- 接口 ---------- */

    const request = (action, data) => new Promise((resolve, reject) => {
        if (typeof util === 'undefined' || !util || typeof util.post !== 'function') {
            reject({code: -1, msg: ''});
            return;
        }
        util.post({
            url: API + action,
            data: data || {},
            loader: false,
            done: res => resolve(res && res.data && typeof res.data === 'object' ? res.data : {}),
            error: res => reject({code: Number(res && res.code) || 0, msg: String((res && res.msg) || '')}),
            fail: xhr => {
                const failure = typeof util.httpFailure === 'function' ? util.httpFailure(xhr) : null;
                reject({code: -1, msg: failure ? String(failure.msg || '') : '', network: true});
            }
        });
    });
    const reasonOf = (error, fallback) => (error && error.msg) || fallback || i18n('网络异常，请稍后重试');

    /* ---------- 共享状态：统计缓存、可用性、未读数 ---------- */

    const state = {
        available: null,         // null 未知；true 商店支持；false 不可用
        stats: new Map(),        // 插件市场：id → {likes, liked, comments, rating, rating_count}
        summary: new Map(),      // 开发者中心：id → {likes, comments, open, rating, rating_count, unread}
        unread: null,
        unreadAt: 0,
        drafts: new Map(),       // id → {text, kind}，关掉抽屉再打开不丢
        pages: new Set(),
        bells: new Set()
    };

    const setAvailable = value => {
        if (state.available === value) return;
        state.available = value;
        state.pages.forEach(page => page.onAvailability(value));
        state.bells.forEach(bell => bell.sync());
    };
    //商店给的未读数要告诉顶栏和其它分页；收到别处的数字只更新自己，不再转发，免得来回传
    const unreadLink = {channel: null, last: null, sending: false};
    const shareUnread = value => {
        if (unreadLink.last === value) return;
        unreadLink.last = value;
        unreadLink.sending = true;
        try {
            window.dispatchEvent(new CustomEvent(UNREAD_EVENT, {detail: {unread: value}}));
        } catch (error) {
            // 老浏览器没有 CustomEvent 构造函数：顶栏下一次轮询会自己对上
        } finally {
            unreadLink.sending = false;
        }
        try {
            if (unreadLink.channel) unreadLink.channel.postMessage({type: 'unread', unread: value});
        } catch (error) {
            // 频道已关闭
        }
    };
    const setUnread = (value, share) => {
        const next = count(value);
        const grew = state.unread !== null && next > state.unread;
        state.unread = next;
        state.unreadAt = Date.now();
        state.bells.forEach(bell => bell.sync(grew));
        if (share) shareUnread(next);
    };
    const receiveUnread = value => {
        if (value === undefined || value === null || value === '') return;
        const next = count(value);
        unreadLink.last = next;
        if (state.unread === next) return;
        setUnread(next, false);
        //别的分页或顶栏全部读完了：开着的通知列表也跟着去掉未读圆点
        if (next === 0) shell.views.forEach(view => typeof view.allRead === 'function' && view.allRead());
    };
    const onUnreadEvent = event => {
        if (unreadLink.sending) return;
        const detail = event && event.detail;
        if (detail && typeof detail === 'object') receiveUnread(detail.unread);
    };
    const onUnreadMessage = event => {
        const data = event && event.data;
        if (data && typeof data === 'object' && data.type === 'unread') receiveUnread(data.unread);
    };
    const refreshUnread = force => {
        if (!force && Date.now() - state.unreadAt < 20000) return Promise.resolve();
        state.unreadAt = Date.now();
        return request('Notices', {page: 1, limit: 1}).then(data => {
            setAvailable(true);
            setUnread(data.unread, true);
        }, () => {
            //只在还不知道商店支不支持时判定为不可用；已经在用的页面偶尔刷新失败，不把整块收起来
            if (state.available === null) setAvailable(false);
        });
    };
    //抽屉里的操作改了数字，列表上的那一行跟着变
    const patchStats = (id, patch) => {
        const key = count(id);
        if (!key) return;
        const current = state.stats.get(key) || {likes: 0, liked: false, comments: 0, rating: 0, rating_count: 0};
        state.stats.set(key, Object.assign({}, current, patch));
        const summary = state.summary.get(key);
        if (summary) {
            const sync = {};
            ['likes', 'comments', 'rating', 'rating_count', 'open'].forEach(field => {
                if (Object.prototype.hasOwnProperty.call(patch, field)) sync[field] = patch[field];
            });
            state.summary.set(key, Object.assign({}, summary, sync));
        }
        document.querySelectorAll(`.ss-meta[data-ss-meta="${key}"]`).forEach(node => paintMeta(node));
        state.pages.forEach(page => page.changed());
    };

    /* ---------- 列表上的统计行 ---------- */

    const metaData = (id, scope) => scope === 'developer' ? state.summary.get(id) : state.stats.get(id);
    const metaSignature = (id, scope) => {
        const data = metaData(id, scope);
        if (!data) return '';
        return scope === 'developer'
            ? [data.comments, data.open, data.rating, data.rating_count, data.likes, data.unread, data.private ? 1 : 0, data.grants].join('|')
            : [data.likes, data.liked ? 1 : 0, data.comments, data.rating, data.rating_count, data.private ? 1 : 0].join('|');
    };
    const metaLabel = (id, scope) => {
        const data = metaData(id, scope);
        const parts = data.private ? [i18n('私有')] : [];
        parts.push(`${i18n('点赞')} ${count(data.likes)}`);
        if (data.rating_count > 0) parts.push(`${i18n('评分')} ${formatRating(data.rating)} (${count(data.rating_count)})`);
        parts.push(`${i18n('评论')} ${count(data.comments)}`);
        if (scope === 'developer') {
            if (data.open > 0) parts.push(fill(i18n('待处理 {count}'), {count: count(data.open)}));
            if (data.unread > 0) parts.push(fill(i18n('{count} 条未读'), {count: count(data.unread)}));
            if (data.grants > 0) parts.push(fill(i18n('已授权 {count} 人'), {count: count(data.grants)}));
        }
        return parts.join(' · ');
    };
    const metaChildren = (id, scope) => {
        const data = metaData(id, scope);
        const dot = () => h('span', {class: 'ss-meta__dot', 'aria-hidden': 'true', text: '·'});
        const like = h('span', {class: 'ss-meta__item' + (data.liked ? ' is-liked' : '')}, svg(data.liked ? 'heart' : 'heartLine'), formatCount(data.likes));
        const rating = data.rating_count > 0
            ? h('span', {class: 'ss-meta__item ss-meta__item--star'}, svg('star'), formatRating(data.rating),
                h('span', {class: 'ss-meta__sub', text: `(${formatCount(data.rating_count)})`}))
            : null;
        const comments = h('span', {class: 'ss-meta__item'}, svg('bubble'), formatCount(data.comments));
        //私有插件只发给手动授权或买过的人：放在最前面，一眼看得出
        const privacy = data.private ? h('span', {class: 'ss-meta__pill ss-meta__pill--private'}, mi('lock', 'ss-meta__lock'), i18n('私有')) : null;
        const parts = scope === 'developer'
            ? [
                privacy,
                comments,
                data.open > 0 ? h('span', {class: 'ss-meta__pill ss-meta__pill--open', text: fill(i18n('待处理 {count}'), {count: formatCount(data.open)})}) : null,
                rating,
                like,
                data.grants > 0 ? h('span', {class: 'ss-meta__pill ss-meta__pill--grants', text: fill(i18n('已授权 {count} 人'), {count: formatCount(data.grants)})}) : null,
                data.unread > 0 ? h('span', {class: 'ss-meta__pill ss-meta__pill--unread', text: fill(i18n('{count} 条未读'), {count: formatCount(data.unread)})}) : null
            ]
            : [privacy, like, rating, comments];
        return parts.filter(Boolean).flatMap((part, index) => index ? [dot(), part] : [part]);
    };
    const paintMeta = node => {
        const id = count(node.getAttribute('data-ss-meta'));
        const scope = node.getAttribute('data-ss-scope') === 'developer' ? 'developer' : 'market';
        const signature = state.available === false ? '' : metaSignature(id, scope);
        if (!signature) {
            if (!node.hidden) node.hidden = true;
            return;
        }
        if (node.getAttribute('data-ss-sig') === signature && !node.hidden) return;
        node.setAttribute('data-ss-sig', signature);
        node.replaceChildren(...metaChildren(id, scope));
        const label = metaLabel(id, scope);
        node.title = label;
        node.setAttribute('aria-label', label);
        node.hidden = false;
    };
    const metaPlaceholder = (id, scope, extra) => `<button type="button" class="ss-meta${extra ? ' ' + extra : ''}" data-ss-meta="${count(id)}" data-ss-scope="${scope}" aria-haspopup="dialog" hidden></button>`;

    /* ---------- 通知铃铛 ---------- */

    const createBell = (target, variant) => {
        const appbar = variant === 'appbar';
        const badge = h('span', {class: appbar ? 'admin-mobile-pill__badge is-alert' : 'ss-bell__badge', hidden: true});
        const button = h('button', {
            type: 'button',
            class: appbar ? 'ss-appbell' : 'ss-bell',
            'aria-haspopup': 'dialog',
            hidden: true
        }, appbar ? AdminMobile.iconNode('bell') : mi('notifications_none', 'ss-bell__icon'), appbar ? null : h('span', {class: 'ss-bell__label', text: i18n('通知')}), badge);
        button.addEventListener('click', () => openNotices(button));
        const bell = {
            node: button,
            sync(ring) {
                const unread = count(state.unread);
                button.hidden = state.available !== true;
                badge.hidden = unread <= 0;
                badge.textContent = unread > 99 ? '99+' : String(unread);
                if (!appbar) button.querySelector('.ss-bell__icon').textContent = unread > 0 ? 'notifications' : 'notifications_none';
                const label = unread > 0 ? `${i18n('通知')} · ${fill(i18n('{count} 条未读'), {count: unread})}` : i18n('通知');
                button.setAttribute('aria-label', label);
                button.title = label;
                if (ring && !reducedMotion()) {
                    button.classList.remove('is-ring');
                    void button.offsetWidth;
                    button.classList.add('is-ring');
                }
            },
            destroy() {
                state.bells.delete(bell);
                (button.closest('.ss-bellslot') || button).remove();
            }
        };
        target(button);
        state.bells.add(bell);
        bell.sync();
        return bell;
    };

    /* ---------- 抽屉外壳：视图栈、焦点、关闭 ---------- */

    const shell = {root: null, panel: null, title: null, tools: null, back: null, stage: null, live: null, views: [], opener: null, closing: 0, drag: null};

    const shellMode = () => mobileLayout() || matches('(max-width: 640px)') ? 'sheet' : 'drawer';
    const topView = () => shell.views[shell.views.length - 1] || null;
    const announce = text => {
        if (!shell.live) return;
        shell.live.textContent = '';
        window.setTimeout(() => {
            if (shell.live) shell.live.textContent = text;
        }, 30);
    };
    const focusables = root => Array.from(root.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(node => !node.hidden && node.getClientRects().length > 0);

    const onShellKeydown = event => {
        if (!shell.root || shell.closing) return;
        //看大图时键盘归看图层管（Esc 先关看图，不关抽屉）
        if (media() && media().lightboxOpen()) return;
        if (event.key === 'Escape') {
            const view = topView();
            if (view && typeof view.escape === 'function' && view.escape(event)) {
                event.preventDefault();
                return;
            }
            event.preventDefault();
            closeShell();
            return;
        }
        if (event.key !== 'Tab') return;
        const list = focusables(shell.panel);
        if (!list.length) {
            event.preventDefault();
            shell.panel.focus({preventScroll: true});
            return;
        }
        const first = list[0];
        const last = list[list.length - 1];
        const active = document.activeElement;
        //刚打开时焦点在面板本身，Shift+Tab 也要绕回最后一个控件
        if (event.shiftKey && (active === first || active === shell.panel || !shell.panel.contains(active))) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && (active === last || !shell.panel.contains(active))) {
            event.preventDefault();
            first.focus();
        }
    };
    //焦点跑到抽屉外（点了遮罩、程序聚焦）就拉回来；layui 弹层、SweetAlert 这类叠在上面的不管
    const onShellFocusIn = event => {
        if (!shell.root || shell.closing || shell.panel.contains(event.target)) return;
        if (event.target.closest && event.target.closest('.layui-layer, .swal2-container, #toast-container, .sm-lb')) return;
        shell.panel.focus({preventScroll: true});
    };
    //滚轮、触摸滑动只给抽屉里能滚的区域，别让后面的页面跟着动
    const blockScroll = event => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target || !target.closest('.ss-scroll, .ss-compose__input, .ss-notes__body, .se-scroll')) event.preventDefault();
    };
    //文件拖进抽屉但没放在输入框上：别让浏览器把图片当网页打开、把后台页面换掉
    const guardDrop = event => {
        const files = event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files');
        if (!files) return;
        event.preventDefault();
        const target = event.target instanceof Element ? event.target : null;
        if (event.type === 'dragover' && !(target && target.closest('.ss-composer.can-drop'))) event.dataTransfer.dropEffect = 'none';
    };
    const onShellResize = () => {
        if (shell.root) shell.root.setAttribute('data-mode', shellMode());
    };

    const buildShell = () => {
        ensureStyle();
        const titleId = 'ss-title-' + Math.random().toString(36).slice(2, 8);
        shell.back = h('button', {type: 'button', class: 'ss-iconbtn ss-back', 'aria-label': i18n('返回'), hidden: true}, mi('arrow_back'));
        shell.title = h('h2', {class: 'ss-head__title', id: titleId});
        shell.tools = h('div', {class: 'ss-head__tools'});
        const close = h('button', {type: 'button', class: 'ss-iconbtn ss-close', 'aria-label': i18n('关闭'), title: i18n('关闭')}, mi('close'));
        const head = h('header', {class: 'ss-head'}, shell.back, shell.title, shell.tools, close);
        shell.stage = h('div', {class: 'ss-stage'});
        shell.live = h('div', {class: 'ss-sr', 'aria-live': 'polite', role: 'status'});
        shell.panel = h('section', {class: 'ss-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1'},
            h('div', {class: 'ss-grab', 'aria-hidden': 'true'}), head, shell.stage, shell.live);
        const scrim = h('div', {class: 'ss-scrim'});
        shell.root = h('div', {class: 'ss', 'data-mode': shellMode()}, scrim, shell.panel);

        scrim.addEventListener('click', () => closeShell());
        close.addEventListener('click', () => closeShell());
        shell.back.addEventListener('click', () => popView());
        shell.root.addEventListener('wheel', blockScroll, {passive: false});
        shell.root.addEventListener('touchmove', blockScroll, {passive: false});
        shell.root.addEventListener('dragover', guardDrop);
        shell.root.addEventListener('drop', guardDrop);
        bindSheetDrag(head);
        document.addEventListener('keydown', onShellKeydown, true);
        document.addEventListener('focusin', onShellFocusIn);
        window.addEventListener('resize', onShellResize);
        document.body.appendChild(shell.root);
        //后台标签页里 rAF 不跑，补一个定时器，免得抽屉停在看不见却挡着点击的状态
        const reveal = () => shell.root && !shell.closing && shell.root.classList.add('is-open');
        window.requestAnimationFrame(() => window.requestAnimationFrame(reveal));
        window.setTimeout(reveal, 60);
    };

    //手机面板：按住顶栏往下拖可以关掉
    const bindSheetDrag = handle => {
        handle.addEventListener('pointerdown', event => {
            if (!shell.root || shell.root.getAttribute('data-mode') !== 'sheet' || event.button !== 0) return;
            if (event.target.closest('button, a, input, textarea')) return;
            shell.drag = {y: event.clientY, t: performance.now(), dy: 0, id: event.pointerId};
            shell.panel.classList.add('is-dragging');
            try {
                handle.setPointerCapture(event.pointerId);
            } catch (error) {
                // 部分浏览器在指针已释放时会抛错，忽略
            }
        });
        handle.addEventListener('pointermove', event => {
            if (!shell.drag || event.pointerId !== shell.drag.id) return;
            shell.drag.dy = Math.max(0, event.clientY - shell.drag.y);
            shell.panel.style.transform = `translateY(${shell.drag.dy}px)`;
        });
        const release = event => {
            if (!shell.drag || event.pointerId !== shell.drag.id) return;
            const {dy, t} = shell.drag;
            shell.drag = null;
            shell.panel.classList.remove('is-dragging');
            shell.panel.style.transform = '';
            const velocity = dy / Math.max(1, performance.now() - t);
            if (dy > 120 || (dy > 40 && velocity > 0.6)) closeShell();
        };
        handle.addEventListener('pointerup', release);
        handle.addEventListener('pointercancel', release);
    };

    const syncHead = () => {
        const view = topView();
        if (!view || view.sheet) return;
        shell.back.hidden = shell.views.length < 2;
        shell.title.textContent = view.heading();
        shell.title.classList.toggle('is-quiet', Boolean(view.quietTitle));
        shell.title.classList.remove('is-shown');
        shell.tools.replaceChildren(...(typeof view.tools === 'function' ? view.tools() : []));
        if (typeof view.onScroll === 'function') view.onScroll();
    };

    let pages = 0;
    //手机：返回、焦点、滚动和历史记录都归 js/mobile/overlay.js 管，这里只接上视图栈
    const pushPage = view => {
        const current = topView();
        if (current && typeof current.pause === 'function') current.pause();
        shell.views.push(view);
        view.enter(AdminMobile.openSheet({
            id: 'store-view-' + (++pages),
            title: view.heading(),
            page: true,
            hero: view.quietTitle,
            className: 'admin-mobile-overlay--store' + (view.options && view.options.place ? ' is-still' : ''),
            content: view.scroller,
            footer: view.composer || null,
            onClose: () => leavePage(view)
        }));
        shell.live = h('div', {class: 'visually-hidden', 'aria-live': 'polite', role: 'status'});
        view.node.append(shell.live);
        shell.root = shell.panel = view.node;
        view.mount();
    };
    const leavePage = view => {
        if (media()) media().closeLightbox();
        shell.views = shell.views.filter(item => item !== view);
        view.destroy();
        const current = topView();
        shell.root = shell.panel = current ? current.node : null;
        shell.live = current ? current.node.querySelector(':scope > [aria-live]') : null;
        if (current && typeof current.resume === 'function') current.resume();
        if (!current && state.available && state.pages.size) refreshUnread(true);
    };
    //购买、安装、更新都会弹自己的窗口：抽屉先收起来，免得叠在一起；手机上窗口就盖在这一页上面，办完还回到这里
    const stepAside = () => {
        if (!phone()) closeShell(true);
    };

    const pushView = (view, opener) => {
        if (phone()) {
            pushPage(view);
            return;
        }
        if (shell.closing) teardownShell();
        if (!shell.root) {
            shell.opener = opener || document.activeElement;
            buildShell();
        }
        const current = topView();
        if (current) {
            current.node.hidden = true;
            if (typeof current.pause === 'function') current.pause();
        }
        shell.views.push(view);
        view.node.classList.add('is-entering');
        shell.stage.appendChild(view.node);
        window.setTimeout(() => view.node.classList.remove('is-entering'), 30);
        syncHead();
        view.mount();
        shell.panel.focus({preventScroll: true});
    };

    const popView = () => {
        if (shell.views.length < 2) return;
        const view = shell.views.pop();
        view.destroy();
        view.node.remove();
        const current = topView();
        current.node.hidden = false;
        syncHead();
        if (typeof current.resume === 'function') current.resume();
        //视图自己放回焦点（例如回到刚点开的那条通知）就不再抢
        if (!current.node.contains(document.activeElement)) {
            shell.back.hidden ? shell.panel.focus({preventScroll: true}) : shell.back.focus({preventScroll: true});
        }
    };

    const closeShell = immediate => {
        if (!shell.root || shell.closing) return;
        if (topView() && topView().sheet) {
            shell.views.slice().reverse().forEach(view => view.sheet.commit());
            return;
        }
        shell.root.classList.remove('is-open');
        const opener = shell.opener;
        shell.opener = null;
        if (immediate) {
            teardownShell();
        } else {
            shell.closing = window.setTimeout(teardownShell, reducedMotion() ? 160 : 280);
        }
        if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({preventScroll: true});
        //看过评论、标过已读，铃铛上的数字跟着刷新
        if (!immediate && state.available) refreshUnread(true);
    };

    const teardownShell = () => {
        if (media()) media().closeLightbox();
        window.clearTimeout(shell.closing);
        shell.closing = 0;
        shell.views.forEach(view => view.destroy());
        shell.views = [];
        document.removeEventListener('keydown', onShellKeydown, true);
        document.removeEventListener('focusin', onShellFocusIn);
        window.removeEventListener('resize', onShellResize);
        if (shell.root) shell.root.remove();
        Object.assign(shell, {root: null, panel: null, title: null, tools: null, back: null, stage: null, live: null, drag: null});
    };

    const openShell = (view, opener) => {
        if (shell.root && !shell.closing && !phone()) {
            //已经开着：换成新的视图栈
            shell.views.forEach(item => {
                item.destroy();
                item.node.remove();
            });
            shell.views = [];
        }
        pushView(view, opener);
    };

    /* ---------- 公共片段 ---------- */

    //头像：有图显示图（people.js 负责加载失败退回首字），没有就是色相底＋首字；官方一律用认证标志
    const AVATAR_CLASS = {36: 'ss-av', 26: 'ss-av ss-av--sm', 18: 'ss-av ss-av--xs'};
    const avatar = (user, size) => {
        const px = AVATAR_CLASS[size] ? size : 36;
        const people = window.StorePeople;
        if (people && typeof people.avatar === 'function') {
            return people.avatar(user || {}, {size: px, className: AVATAR_CLASS[px]});
        }
        const official = Number(user && user.role) === 2 && (!user.name || user.name === '官方');
        const node = h('span', {class: AVATAR_CLASS[px] + ' ss-av--plain' + (official ? ' ss-av--official' : ''), 'aria-hidden': 'true'});
        if (official) node.append(mi('verified'));
        else node.textContent = initial(user && user.name);
        node.style.setProperty('--h', String(count(user && user.hue) % 360));
        return node;
    };
    //插件作者（列表行里的 user）：只有真的上传了头像才放，官方不放
    const authorAvatar = (author, size) => {
        const people = window.StorePeople;
        if (!author || author.official || !people || typeof people.authorAvatar !== 'function') return null;
        return people.authorAvatar({username: author.name, avatar: author.avatar, official: 0}, size, 'ss-face');
    };
    const starRow = (value, cls) => {
        const score = Math.max(0, Math.min(5, Number(value) || 0));
        const base = h('span', {class: 'ss-stars__base'});
        const top = h('span', {class: 'ss-stars__fill'});
        for (let i = 0; i < 5; i++) {
            base.append(svg('star'));
            top.append(svg('star'));
        }
        top.style.width = (score / 5 * 100) + '%';
        return h('span', {class: 'ss-stars' + (cls ? ' ' + cls : ''), role: 'img', 'aria-label': fill(i18n('{count} 星'), {count: formatRating(score)})}, base, top);
    };
    const stateBlock = (iconName, title, detail, action) => h('div', {class: 'ss-state'},
        mi(iconName, 'ss-state__icon'),
        h('strong', {text: title}),
        detail ? h('span', {text: detail}) : null,
        action || null);
    const retryButton = onClick => h('button', {type: 'button', class: 'ss-btn ss-btn--tonal', on: {click: onClick}}, mi('refresh'), i18n('重试'));
    //插件图标：透明底的图标下面不能垫占位图形，加载失败才换成占位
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
    const skeletonList = rows => h('div', {class: 'ss-skeleton', 'aria-hidden': 'true'},
        Array.from({length: rows}, (item, index) => h('div', {class: 'ss-skel'},
            h('i', {class: 'ss-skel__av'}),
            h('div', {class: 'ss-skel__lines'},
                h('i', {class: 'ss-skel__line ss-skel__line--short'}),
                h('i', {class: 'ss-skel__line'}),
                index % 2 ? null : h('i', {class: 'ss-skel__line ss-skel__line--mid'})))));

    /* ---------- 插件视图：信息、点赞评分、评论 ---------- */

    class PluginView {
        constructor(pluginId, options) {
            this.id = count(pluginId);
            this.options = options || {};
            this.seed = this.options.seed || null;
            this.focusId = count(this.options.focus);
            this.pendingReveal = null;
            this.quietTitle = true;
            this.alive = true;
            this.detail = null;
            this.detailError = null;
            this.list = {sort: 'new', kind: '', page: 0, hasMore: true, loading: false, total: 0, token: 0, error: null, removed: 0};
            this.afterLoad = null;
            this.threads = new Map();
            this.reply = null;
            this.composeKind = 0;
            this.busy = {like: false, rate: false, send: false};
            this.timers = new Set();
            this.tray = null;            // 输入框的附图（media.js），整个视图共用一份，重画输入框不丢
            this.picker = null;          // 表情面板，跟着输入框重建
            this.waiting = false;        // 按了发送、图片还在上传：传完自动发
            this.dragDepth = 0;
            this.node = this.build();
        }

        heading() {
            return plainText((this.detail && this.detail.plugin.plugin_name) || (this.seed && this.seed.plugin_name) || '') || i18n('评论');
        }

        later(fn, delay) {
            const timer = window.setTimeout(() => {
                this.timers.delete(timer);
                if (this.alive) fn();
            }, delay);
            this.timers.add(timer);
        }

        build() {
            this.hero = h('section', {class: 'ss-hero'});
            this.engage = h('section', {class: 'ss-engage'});
            this.countBadge = h('span', {class: 'ss-thread__count'});
            this.sortButtons = ['new', 'hot'].map(sort => h('button', {
                type: 'button', role: 'tab', class: 'ss-seg__btn', 'data-sort': sort,
                'aria-selected': sort === this.list.sort ? 'true' : 'false',
                text: sort === 'new' ? i18n('最新') : i18n('最热')
            }));
            const seg = h('div', {class: 'ss-seg', role: 'tablist', 'aria-label': i18n('排序')}, this.sortButtons);
            seg.addEventListener('click', event => {
                const button = event.target.closest('[data-sort]');
                if (button && button.getAttribute('data-sort') !== this.list.sort) {
                    this.list.sort = button.getAttribute('data-sort');
                    this.sortButtons.forEach(node => node.setAttribute('aria-selected', String(node === button)));
                    this.reload();
                }
            });
            this.kindButtons = [['', i18n('全部')], ['1', kindLabel(1)], ['2', kindLabel(2)], ['0', kindLabel(0)]].map(([kind, label]) => h('button', {
                type: 'button', class: 'ss-chip', 'data-kind': kind, 'aria-pressed': kind === this.list.kind ? 'true' : 'false', text: label
            }));
            const kinds = h('div', {class: 'ss-kinds', role: 'group', 'aria-label': i18n('评论类型')}, this.kindButtons);
            kinds.addEventListener('click', event => {
                const button = event.target.closest('[data-kind]');
                if (button && button.getAttribute('data-kind') !== this.list.kind) {
                    this.list.kind = button.getAttribute('data-kind');
                    this.kindButtons.forEach(node => node.setAttribute('aria-pressed', String(node === button)));
                    this.reload();
                }
            });
            this.threadBar = h('div', {class: 'ss-thread__bar'},
                h('h3', {class: 'ss-thread__title'}, i18n('评论'), this.countBadge),
                seg);
            this.listNode = h('ol', {class: 'ss-list', 'aria-live': 'off'});
            this.listNode.addEventListener('click', event => this.onListClick(event));
            this.footNode = h('div', {class: 'ss-foot'});
            this.thread = h('section', {class: 'ss-thread'}, this.threadBar, kinds, this.listNode, this.footNode);
            this.scroller = h('div', {class: 'ss-scroll'}, this.hero, this.engage, this.thread);
            this.composer = h('div', {class: 'ss-composer'});
            this.paintHero();
            this.paintEngage();
            this.paintComposer();
            this.bindAttach();
            const view = h('div', {class: 'ss-view ss-view--plugin'}, this.scroller, this.composer);
            //截图在抽屉里任何地方粘贴都收：焦点不一定在输入框里
            view.addEventListener('paste', event => this.onPaste(event));
            return view;
        }

        mount() {
            this.loadDetail();
            this.loadPage(1);
            this.scroller.addEventListener('scroll', () => this.onScroll(), {passive: true});
            if ('IntersectionObserver' in window) {
                this.observer = new IntersectionObserver(entries => {
                    if (entries.some(entry => entry.isIntersecting)) this.loadMore();
                }, {root: this.scroller, rootMargin: '0px 0px 240px 0px'});
                this.observer.observe(this.footNode);
            }
        }

        destroy() {
            this.alive = false;
            this.saveDraft();
            //移除时输入框可能还会触发一次 blur：别让它用已清空的附图覆盖刚存好的草稿
            this.input = null;
            if (this.picker) this.picker.destroy();
            if (this.tray) this.tray.destroy();
            if (this.observer) this.observer.disconnect();
            this.timers.forEach(timer => window.clearTimeout(timer));
            this.timers.clear();
        }

        resume() {
            this.onScroll();
        }

        escape() {
            if (this.picker && this.picker.isOpen()) {
                this.picker.close('escape');
                return true;
            }
            if (this.waiting) {
                this.setWaiting(false);
                announce(i18n('已取消发送'));
                return true;
            }
            const confirm = this.node.querySelector('.ss-confirm:not([hidden])');
            if (confirm) {
                this.closeConfirm(confirm);
                return true;
            }
            if (this.reply && this.input && document.activeElement === this.input) {
                this.setReply(null);
                return true;
            }
            return false;
        }

        toThread(behavior) {
            this.scroller.scrollTo({top: Math.max(0, this.thread.offsetTop - 4), behavior: behavior});
        }

        onScroll() {
            if (topView() !== this || !shell.panel) return;
            const top = this.scroller.scrollTop;
            shell.panel.classList.toggle('is-scrolled', top > 4);
            const name = this.hero.querySelector('.ss-hero__name');
            shell.title.classList.toggle('is-shown', name ? top > name.offsetTop + name.offsetHeight - 8 : top > 80);
            this.threadBar.classList.toggle('is-stuck', this.thread.offsetTop - top <= 0);
            this.checkNearEnd();
        }

        //接口回来后列表还不够一屏时，交叉观察器不会再触发，这里手动补一页
        checkNearEnd() {
            const list = this.list;
            if (list.loading || !list.hasMore || list.error || list.page < 1 || !this.alive) return;
            const gap = this.footNode.getBoundingClientRect().top - this.scroller.getBoundingClientRect().bottom;
            if (gap < 240) this.loadMore();
        }

        /* ---- 顶部：插件信息 ---- */

        info() {
            if (this.detail) return this.detail.plugin;
            const seed = this.seed || {};
            return {
                id: this.id,
                plugin_name: seed.plugin_name || '',
                icon: seed.icon || '',
                description: seed.description || '',
                version: seed.version || '',
                price: seed.price,
                group: seed.group,
                update_date: seed.update_date || '',
                author: seed.user ? {name: seed.user.username || '', official: Number(seed.user.official) === 1, avatar: seed.user.avatar || null} : null
            };
        }

        paintHero() {
            const info = this.info();
            const iconBox = pluginIcon(info.icon, 'ss-hero__icon');
            const name = h('h3', {class: 'ss-hero__name', html: inlineHtml(info.plugin_name || '')});
            const by = h('div', {class: 'ss-hero__by'});
            if (info.author && info.author.name) {
                by.append(h('span', {class: 'ss-hero__author'},
                    authorAvatar(info.author, 18),
                    h('span', {class: 'ss-hero__author-name', text: userText(info.author.name)})));
                if (info.author.official) by.append(h('span', {class: 'ss-badge ss-badge--official', text: i18n('官方')}));
            } else if (!this.detail && !this.detailError) {
                by.append(h('i', {class: 'ss-skel__line ss-skel__line--short', 'aria-hidden': 'true'}));
            }
            if (this.isPrivate()) by.append(h('span', {class: 'ss-badge ss-badge--private'}, mi('lock'), i18n('私有')));
            const buy = this.buyBox();
            const facts = h('div', {class: 'ss-hero__facts'});
            if (!buy && enterpriseOnly(info)) {
                facts.append(h('span', {class: 'ss-price ss-price--exclusive'}, mi('workspace_premium'), i18n('企业版专享')));
            } else if (!buy && info.price !== undefined && info.price !== null && info.price !== '') {
                const paid = Number(info.price) > 0;
                facts.append(h('span', {class: 'ss-price' + (paid ? '' : ' ss-price--free'), text: paid ? formatPrice(info.price) : i18n('免费')}));
                if (paid && Number(info.group) === 1) facts.append(h('span', {class: 'ss-price ss-price--group', text: i18n('专业版免费')}));
                if (paid && [1, 2].includes(Number(info.group))) facts.append(h('span', {class: 'ss-price ss-price--group', text: i18n('企业版免费')}));
            }
            //版本、更新日期作为一整段换行，换到下一行时开头不会挂着一个分隔点
            const bits = [];
            if (info.version) bits.push('v' + info.version);
            const updated = /^(\d{4}-\d{2}-\d{2})/.exec(String(info.update_date || ''));
            if (updated) bits.push(`${i18n('更新于')} ${updated[1]}`);
            if (bits.length) facts.append(h('span', {class: 'ss-hero__meta', text: bits.join(' · ')}));
            //简介紧跟在名称下面、完整显示（主人定：决定买不买时不能截断，也不能收进「展开」）
            const children = [h('div', {class: 'ss-hero__top'}, iconBox, h('div', {class: 'ss-hero__id'}, name, by))];
            if (info.description) children.push(h('p', {class: 'ss-hero__desc', html: inlineHtml(info.description)}));
            //购买区紧跟在简介下面：价格、主按钮（购买／安装／更新／已安装，和列表同一套判断）、线上演示
            if (buy) children.push(buy);
            if (facts.childElementCount) children.push(facts);
            const notes = this.detail ? String(info.update_content || '').trim() : '';
            if (notes) {
                const details = h('details', {class: 'ss-notes'},
                    h('summary', {class: 'ss-notes__summary'}, mi('expand_more', 'ss-notes__chevron'), i18n('更新内容'), info.version ? h('span', {class: 'ss-notes__ver', text: 'v' + info.version}) : null),
                    h('div', {class: 'ss-notes__body', text: notes}));
                children.push(details);
            }
            if (this.detailError) {
                children.push(h('div', {class: 'ss-inline-error', role: 'alert'},
                    mi('error_outline'), h('span', {text: this.detailError}), retryButton(() => this.loadDetail())));
            }
            this.hero.replaceChildren(...children);
            if (shell.title && topView() === this) shell.title.textContent = this.heading();
        }

        //私有插件：详情、列表统计或作者汇总任一处说是就是
        isPrivate() {
            if (this.detail && this.detail.plugin && this.detail.plugin.private) return true;
            return Boolean((state.stats.get(this.id) || {}).private || (state.summary.get(this.id) || {}).private);
        }

        //当前这一行的完整数据（含本机授权、安装状态）：列表这一页、商店橱窗里有的才拿得到
        currentRow() {
            const row = this.options.row ? this.options.row() : null;
            return row && count(row.id) === this.id ? row : null;
        }

        buyBox() {
            const offerFor = this.options.offer;
            const row = offerFor ? this.currentRow() : null;
            const deal = row ? offerFor(row) : null;
            if (!deal || !deal.price) return null;
            const priceBlock = h('div', {class: 'ss-buy__price'},
                h('strong', {class: 'ss-buy__amount ss-buy__amount--' + deal.price.tone},
                    deal.price.tone === 'owned' ? mi('check_circle') : (deal.price.tone === 'exclusive' ? mi('workspace_premium') : null), deal.price.text),
                (deal.tags || []).length ? h('span', {class: 'ss-buy__tags'}, deal.tags.map(text => h('span', {class: 'ss-price ss-price--group', text: text}))) : null);
            const acts = h('div', {class: 'ss-buy__acts'});
            if (deal.demo) {
                acts.append(h('a', {class: 'ss-btn ss-btn--outline', href: deal.demo, target: '_blank', rel: 'noopener noreferrer nofollow'},
                    mi('open_in_new'), i18n('线上演示')));
            }
            if (deal.primary) {
                const primary = h('button', {
                    type: 'button',
                    class: 'ss-btn ss-buy__cta ss-buy__cta--' + deal.primary.tone,
                    'aria-disabled': deal.primary.run ? null : 'true'
                }, deal.primary.label);
                primary.addEventListener('click', () => {
                    if (!deal.primary.run) return;
                    stepAside();
                    deal.primary.run();
                });
                acts.append(primary);
            }
            return h('div', {class: 'ss-buy'}, priceBlock, acts.childElementCount ? acts : null);
        }

        /* ---- 点赞与评分 ---- */

        paintEngage() {
            const detail = this.detail;
            this.engage.hidden = !detail && Boolean(this.detailError);
            if (!detail) {
                this.likeButton = this.commentsPill = this.rateBox = this.mineBox = this.mineStars = null;
                this.engage.replaceChildren(h('div', {class: 'ss-engage__skel', 'aria-hidden': 'true'},
                    h('i', {class: 'ss-skel__pill'}), h('i', {class: 'ss-skel__pill'}), h('i', {class: 'ss-skel__block'})));
                return;
            }
            const {stats, me} = detail;
            this.likeButton = h('button', {type: 'button', class: 'ss-like', 'aria-pressed': me.liked ? 'true' : 'false'},
                h('span', {class: 'ss-like__heart'}, svg('heartLine', 'ss-like__off'), svg('heart', 'ss-like__on')),
                h('span', {class: 'ss-like__num'}));
            this.likeButton.addEventListener('click', () => this.toggleLike());
            const gotoComments = h('button', {type: 'button', class: 'ss-pill', title: i18n('评论')}, svg('bubble'), h('span', {class: 'ss-pill__num'}));
            gotoComments.addEventListener('click', () => this.toThread(reducedMotion() ? 'auto' : 'smooth'));
            this.commentsPill = gotoComments;
            const acts = h('div', {class: 'ss-engage__acts'}, this.likeButton, gotoComments);

            this.rateBox = h('div', {class: 'ss-engage__rate'});
            const children = [acts, this.rateBox];
            this.mineStars = null;
            this.mineBox = me.can_rate ? h('div', {class: 'ss-mine'}) : null;
            if (this.mineBox) children.push(this.mineBox);
            this.engage.replaceChildren(...children);
            this.paintLike();
            this.paintCounts();
            this.paintRating();
            this.paintMine();
        }

        paintLike(pop) {
            if (!this.likeButton || !this.detail) return;
            const {stats, me} = this.detail;
            this.likeButton.setAttribute('aria-pressed', me.liked ? 'true' : 'false');
            this.likeButton.setAttribute('aria-label', `${me.liked ? i18n('取消点赞') : i18n('点赞')} · ${count(stats.likes)}`);
            this.likeButton.title = me.liked ? i18n('取消点赞') : i18n('点赞');
            this.likeButton.querySelector('.ss-like__num').textContent = stats.likes > 0 ? formatCount(stats.likes) : i18n('点赞');
            if (pop && !reducedMotion()) {
                this.likeButton.classList.remove('is-pop');
                void this.likeButton.offsetWidth;
                this.likeButton.classList.add('is-pop');
                this.later(() => this.likeButton && this.likeButton.classList.remove('is-pop'), 700);
            }
        }

        paintCounts() {
            if (!this.detail) return;
            const comments = count(this.detail.stats.comments);
            if (this.commentsPill) {
                this.commentsPill.querySelector('.ss-pill__num').textContent = comments > 0 ? formatCount(comments) : i18n('评论');
                this.commentsPill.setAttribute('aria-label', `${i18n('评论')} · ${comments}`);
            }
            this.countBadge.textContent = comments > 0 ? formatCount(comments) : '';
        }

        paintRating() {
            if (!this.rateBox || !this.detail) return;
            const stats = this.detail.stats;
            const total = count(stats.rating_count);
            const dist = Array.isArray(stats.dist) ? stats.dist : [0, 0, 0, 0, 0];
            const most = Math.max(1, ...dist.map(count));
            const summary = total > 0
                ? h('div', {class: 'ss-rate__summary'},
                    h('b', {class: 'ss-rate__score', text: formatRating(stats.rating)}),
                    starRow(stats.rating, 'ss-stars--sm'),
                    h('span', {class: 'ss-rate__count', text: fill(i18n('{count} 个评分'), {count: formatCount(total)})}))
                : h('div', {class: 'ss-rate__summary is-empty'},
                    h('b', {class: 'ss-rate__score', text: '—'}),
                    starRow(0, 'ss-stars--sm'),
                    h('span', {class: 'ss-rate__count', text: i18n('暂无评分')}));
            const bars = h('div', {class: 'ss-bars', 'aria-hidden': 'true'});
            for (let score = 5; score >= 1; score--) {
                const value = count(dist[score - 1]);
                const bar = h('i', {class: 'ss-bar__fill'});
                bars.append(h('div', {class: 'ss-bar'}, h('span', {class: 'ss-bar__label', text: String(score)}), h('span', {class: 'ss-bar__track'}, bar)));
                const width = total > 0 ? (value / most * 100) : 0;
                bar.style.width = '0%';
                this.later(() => {
                    bar.style.width = width + '%';
                }, 40);
            }
            this.rateBox.replaceChildren(summary, bars);
        }

        paintMine(preview) {
            if (!this.mineBox || !this.detail) return;
            const current = count(this.detail.me.rating);
            const shown = preview || current;
            if (!this.mineStars) {
                this.mineStars = [];
                const group = h('div', {class: 'ss-mine__stars', role: 'radiogroup', 'aria-label': i18n('我的评分')});
                for (let score = 1; score <= 5; score++) {
                    const star = h('button', {type: 'button', role: 'radio', class: 'ss-mine__star', 'data-score': score, 'aria-label': fill(i18n('{count} 星'), {count: score})}, svg('star'));
                    star.addEventListener('click', () => this.rate(score));
                    star.addEventListener('pointerenter', () => this.paintMine(score));
                    star.addEventListener('focus', () => this.paintMine(score));
                    group.append(star);
                    this.mineStars.push(star);
                }
                group.addEventListener('pointerleave', () => this.paintMine());
                group.addEventListener('focusout', event => {
                    if (!group.contains(event.relatedTarget)) this.paintMine();
                });
                group.addEventListener('keydown', event => {
                    const keys = {ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1};
                    if (!keys[event.key]) return;
                    event.preventDefault();
                    const next = Math.max(1, Math.min(5, (count(this.detail.me.rating) || 0) + keys[event.key]));
                    this.mineStars[next - 1].focus();
                    this.rate(next);
                });
                this.mineClear = h('button', {type: 'button', class: 'ss-link', text: i18n('撤回评分')});
                this.mineClear.addEventListener('click', () => this.rate(0));
                this.mineBox.replaceChildren(h('span', {class: 'ss-mine__label', text: i18n('我的评分')}), group, this.mineClear);
            }
            this.mineStars.forEach((star, index) => {
                const score = index + 1;
                star.classList.toggle('is-on', score <= shown);
                star.setAttribute('aria-checked', score === current ? 'true' : 'false');
                star.tabIndex = score === (current || 1) ? 0 : -1;
            });
            this.mineClear.hidden = current <= 0;
        }

        async toggleLike() {
            if (!this.detail || this.busy.like) return;
            const {stats, me} = this.detail;
            const before = {liked: me.liked, likes: stats.likes};
            me.liked = !me.liked;
            stats.likes = Math.max(0, count(stats.likes) + (me.liked ? 1 : -1));
            this.paintLike(me.liked);
            patchStats(this.id, {liked: me.liked, likes: stats.likes});
            this.busy.like = true;
            //抽屉关了也要把结果写回列表：成功用商店的数字，失败退回原值
            try {
                const result = await request('Like', {plugin_id: this.id});
                me.liked = Boolean(result.liked);
                stats.likes = count(result.likes);
            } catch (error) {
                me.liked = before.liked;
                stats.likes = before.likes;
                if (this.alive) notify('error', reasonOf(error));
            } finally {
                this.busy.like = false;
                patchStats(this.id, {liked: me.liked, likes: stats.likes});
                if (this.alive) this.paintLike(false);
            }
        }

        async rate(score) {
            if (!this.detail || this.busy.rate) return;
            const me = this.detail.me;
            const before = count(me.rating);
            if (score === before) return;
            me.rating = score;
            this.paintMine();
            this.busy.rate = true;
            try {
                const result = await request('Rate', {plugin_id: this.id, score: score});
                me.rating = count(result.rating);
                const fresh = result.stats && typeof result.stats === 'object' ? result.stats : null;
                if (fresh) {
                    //只合并评分相关的字段，其余数字以抽屉里现有的为准
                    const stats = this.detail.stats;
                    if (fresh.rating !== undefined) stats.rating = Number(fresh.rating) || 0;
                    if (fresh.rating_count !== undefined) stats.rating_count = count(fresh.rating_count);
                    if (Array.isArray(fresh.dist)) stats.dist = fresh.dist.slice(0, 5).map(count);
                    patchStats(this.id, {rating: stats.rating, rating_count: stats.rating_count});
                }
                if (!this.alive) return;
                this.paintRating();
                announce(score ? fill(i18n('{count} 星'), {count: score}) : i18n('撤回评分'));
            } catch (error) {
                me.rating = before;
                if (this.alive) notify('error', reasonOf(error));
            } finally {
                this.busy.rate = false;
                if (this.alive) this.paintMine();
            }
        }

        async loadDetail() {
            this.detailError = null;
            if (this.hero.querySelector('.ss-inline-error')) this.paintHero();
            try {
                //从链接打开时已经先取过一次详情（确认插件存在），直接用那一份
                const preload = this.options.preload;
                this.options.preload = null;
                const data = preload && typeof preload === 'object' ? preload : await request('Detail', {plugin_id: this.id});
                if (!this.alive) return;
                const plugin = data.plugin || {};
                const stats = Object.assign({likes: 0, comments: 0, threads: 0, open: 0, rating: 0, rating_count: 0, dist: [0, 0, 0, 0, 0]}, data.stats || {});
                const me = Object.assign({liked: false, rating: 0, can_comment: false, can_rate: false, is_author: false, is_official: false, reason: ''}, data.me || {});
                const seeded = this.info();
                const merged = Object.assign({}, seeded, plugin, {id: this.id});
                //详情没带作者头像时沿用列表那一行的（同一个名字才用）
                if (merged.author && seeded.author && !merged.author.avatar && seeded.author.avatar && merged.author.name === seeded.author.name) {
                    merged.author = Object.assign({}, merged.author, {avatar: seeded.author.avatar});
                }
                this.detail = {plugin: merged, stats, me};
                patchStats(this.id, {likes: stats.likes, liked: me.liked, comments: stats.comments, rating: stats.rating, rating_count: stats.rating_count, open: stats.open});
                setAvailable(true);
            } catch (error) {
                if (!this.alive) return;
                this.detailError = error.code === UNAVAILABLE ? i18n('应用商店暂时无法连接') : reasonOf(error, i18n('加载失败，请重试'));
            }
            this.paintHero();
            this.paintEngage();
            this.paintComposer();
            this.onScroll();
            //从通知点进来：等顶部信息排好版再滚到那条评论，免得滚完又被撑开
            if (this.pendingReveal) {
                const target = this.pendingReveal;
                this.pendingReveal = null;
                this.later(() => this.reveal(target[0], target[1]), 60);
            }
        }

        /* ---- 评论列表 ---- */

        reload(afterLoad) {
            this.list.page = 0;
            this.list.hasMore = true;
            this.list.error = null;
            this.list.removed = 0;
            this.afterLoad = typeof afterLoad === 'function' ? afterLoad : null;
            this.focusId = 0;
            this.threads.clear();
            this.loadPage(1);
        }

        //本地删掉主评论后，后面的评论在商店那边整体往前挪了：先把当前页再取一次（已显示的会去重），才不会漏掉挪上来的那一条
        loadMore() {
            const list = this.list;
            if (list.loading || !list.hasMore || list.error || list.page < 1) return;
            const page = list.removed > 0 ? list.page : list.page + 1;
            list.removed = 0;
            this.loadPage(page);
        }

        async loadPage(page) {
            const list = this.list;
            const token = ++list.token;
            list.loading = true;
            list.error = null;
            if (page === 1) {
                this.listNode.setAttribute('aria-busy', 'true');
                this.listNode.replaceChildren();
                this.footNode.replaceChildren(skeletonList(3));
            } else {
                this.footNode.replaceChildren(h('div', {class: 'ss-foot__spin', role: 'status'}, h('span', {class: 'ss-spinner', 'aria-hidden': 'true'}), i18n('正在加载')));
            }
            const query = {plugin_id: this.id, page: page, limit: 20, sort: list.sort};
            if (list.kind !== '') query.kind = list.kind;
            //定位到某条评论时，每一页都带同一个 focus：商店据此把置顶和这条从后面的页里剔掉，翻页才不会漏条或重复
            if (this.focusId) query.focus = this.focusId;
            try {
                const data = await request('Comments', query);
                if (!this.alive || token !== list.token) return;
                const rows = Array.isArray(data.list) ? data.list : [];
                list.page = page;
                list.total = count(data.total);
                //商店说还有、却给了空页时按到底处理，免得一直翻
                list.hasMore = Boolean(data.has_more) && rows.length > 0;
                rows.forEach(row => {
                    if (!row || this.threads.has(row.id)) return;
                    const thread = this.adoptThread(row);
                    this.listNode.append(thread.node);
                });
                setAvailable(true);
                if (page === 1 && this.focusId) {
                    const target = [this.focusId, count(data.focus_thread) || count(this.options.thread)];
                    if (this.detail || this.detailError) this.later(() => this.reveal(target[0], target[1]), 60);
                    else this.pendingReveal = target;
                }
            } catch (error) {
                if (!this.alive || token !== list.token) return;
                list.error = error.code === UNAVAILABLE ? i18n('应用商店暂时无法连接') : reasonOf(error, i18n('加载失败，请重试'));
            } finally {
                if (this.alive && token === list.token) {
                    list.loading = false;
                    this.listNode.removeAttribute('aria-busy');
                    this.paintFoot();
                    if (page === 1 && this.afterLoad) {
                        const after = this.afterLoad;
                        this.afterLoad = null;
                        after();
                    }
                    this.later(() => this.checkNearEnd(), 80);
                }
            }
        }

        paintFoot() {
            const list = this.list;
            if (list.error) {
                this.footNode.replaceChildren(list.page === 0
                    ? stateBlock('cloud_off', i18n('评论加载失败'), list.error, retryButton(() => this.loadPage(1)))
                    : h('div', {class: 'ss-foot__retry'}, h('span', {text: list.error}), retryButton(() => this.loadPage(list.page + 1))));
                return;
            }
            if (!this.threads.size) {
                this.footNode.replaceChildren(stateBlock('forum', list.kind === '' ? i18n('暂无评论') : i18n('该分类暂无评论')));
                return;
            }
            if (list.hasMore) {
                const more = h('button', {type: 'button', class: 'ss-btn ss-btn--ghost ss-foot__more', text: i18n('加载更多')});
                more.addEventListener('click', () => this.loadMore());
                this.footNode.replaceChildren(more);
                return;
            }
            this.footNode.replaceChildren(h('div', {class: 'ss-foot__end', text: i18n('没有更多了')}));
        }

        adoptThread(row) {
            const thread = {
                data: row,
                replies: (Array.isArray(row.replies_preview) ? row.replies_preview : []).slice(),
                expanded: false,
                page: 0,
                hasMore: false,
                loading: false,
                node: null
            };
            thread.node = this.renderThread(thread);
            this.threads.set(row.id, thread);
            return thread;
        }

        renderThread(thread) {
            const data = thread.data;
            const node = h('li', {class: 'ss-c' + (data.state === 'hidden' ? ' is-hidden' : '') + (data.pinned ? ' is-pinned' : ''), 'data-thread': data.id, 'data-comment': data.id});
            const tags = [];
            if (data.pinned) tags.push(h('span', {class: 'ss-tag ss-tag--pin'}, mi('push_pin'), i18n('已置顶')));
            if (data.kind === 1 || data.kind === 2) tags.push(h('span', {class: 'ss-tag ss-tag--kind' + data.kind, text: kindLabel(data.kind)}));
            if (data.resolved) tags.push(h('span', {class: 'ss-tag ss-tag--done'}, mi('task_alt'), i18n('已处理')));
            if (data.state === 'hidden') tags.push(h('span', {class: 'ss-tag ss-tag--hidden'}, mi('visibility_off'), i18n('未通过审核，仅你可见')));
            //只有图片的评论没有正文，不留一行空白
            const text = userText(data.content);
            const main = h('div', {class: 'ss-c__main'},
                this.renderHead(data),
                tags.length ? h('div', {class: 'ss-c__tags'}, tags) : null,
                text.trim() || !this.hasImages(data) ? h('div', {class: 'ss-c__body', text: text}) : null,
                this.renderGallery(data, false),
                this.renderFoot(data, true),
                this.renderConfirm(data, true));
            thread.repliesNode = h('ol', {class: 'ss-replies'});
            thread.toggleNode = h('div', {class: 'ss-c__more'});
            main.append(thread.repliesNode, thread.toggleNode);
            node.append(avatar(data.user, 36), main);
            this.paintReplies(thread);
            return node;
        }

        renderHead(data) {
            const user = data.user || {};
            const head = h('div', {class: 'ss-c__head'});
            //官方：后台以官方身份发言（名字就是「官方」）用认证标志；官方账号照样显示自己的昵称，名字后面挂「官方」标记，取代「作者」
            const official = user.role === 2;
            const system = official && (!user.name || user.name === '官方');
            const name = h('span', {class: 'ss-c__name' + (system ? ' is-official' : ''), text: userText(user.name) || '—'});
            head.append(name);
            if (system) head.append(mi('verified', 'ss-c__verified'));
            else if (official) head.append(h('span', {class: 'ss-badge ss-badge--official'}, mi('verified', 'ss-badge__icon'), i18n('官方')));
            if (user.role === 1) head.append(h('span', {class: 'ss-badge ss-badge--author', text: i18n('作者')}));
            if (user.enterprise === true && user.role !== 2) {
                head.append(h('span', {class: 'ss-badge ss-badge--ent', title: i18n('企业版用户')}, mi('workspace_premium', 'ss-badge__crown'), i18n('企业版')));
            }
            if (user.is_me) head.append(h('span', {class: 'ss-badge ss-badge--me', text: i18n('我')}));
            if (user.rating > 0) head.append(starRow(user.rating, 'ss-stars--xs'));
            return head;
        }

        //时间和操作放在正文下面同一行，回复多的时候也不会一条占好几行
        renderFoot(data, isThread) {
            const can = data.can || {};
            const visible = data.state !== 'hidden';
            const buttons = [];
            if (can.reply && visible) buttons.push(h('button', {type: 'button', class: 'ss-act', 'data-act': 'reply', 'data-id': data.id}, i18n('回复')));
            if (isThread && can.pin && visible) buttons.push(h('button', {type: 'button', class: 'ss-act', 'data-act': 'pin', 'data-id': data.id}, data.pinned ? i18n('取消置顶') : i18n('置顶')));
            if (isThread && can.resolve && visible && (data.kind === 1 || data.kind === 2)) {
                buttons.push(h('button', {type: 'button', class: 'ss-act', 'data-act': 'resolve', 'data-id': data.id}, data.resolved ? i18n('改为未处理') : i18n('标为已处理')));
            }
            if (can.delete) buttons.push(h('button', {type: 'button', class: 'ss-act ss-act--danger', 'data-act': 'delete', 'data-id': data.id}, i18n('删除')));
            return h('div', {class: 'ss-c__foot'},
                timeNode(data.create_date, 'ss-c__time'),
                buttons.length ? h('div', {class: 'ss-c__actions'}, buttons) : null);
        }

        renderConfirm(data, isThread) {
            if (!(data.can && data.can.delete)) return null;
            const text = !isThread ? i18n('删除这条回复？') : (count(data.reply_count) > 0 ? i18n('删除这条评论？回复也会一并隐藏') : i18n('删除这条评论？'));
            return h('div', {class: 'ss-confirm', hidden: true, 'data-for': data.id},
                h('span', {class: 'ss-confirm__text', text: text}),
                h('button', {type: 'button', class: 'ss-btn ss-btn--ghost', 'data-act': 'cancel-delete', 'data-id': data.id, text: i18n('取消')}),
                h('button', {type: 'button', class: 'ss-btn ss-btn--danger', 'data-act': 'confirm-delete', 'data-id': data.id, text: i18n('删除')}));
        }

        renderReply(reply, thread) {
            const node = h('li', {class: 'ss-c ss-c--reply' + (reply.state === 'hidden' ? ' is-hidden' : ''), 'data-comment': reply.id, 'data-parent': thread.data.id});
            const body = h('div', {class: 'ss-c__body'});
            const target = reply.reply_to;
            if (target && target.name && target.name !== (thread.data.user && thread.data.user.name)) {
                body.append(h('span', {class: 'ss-replyto'}, i18n('回复'), ' ', h('b', {text: '@' + userText(target.name)}), '：'));
            }
            const text = userText(reply.content);
            body.append(document.createTextNode(text));
            const tags = reply.state === 'hidden' ? h('div', {class: 'ss-c__tags'}, h('span', {class: 'ss-tag ss-tag--hidden'}, mi('visibility_off'), i18n('未通过审核，仅你可见'))) : null;
            const keepBody = body.childNodes.length > 1 || text.trim() || !this.hasImages(reply);
            node.append(avatar(reply.user, 26), h('div', {class: 'ss-c__main'}, this.renderHead(reply), tags, keepBody ? body : null,
                this.renderGallery(reply, true), this.renderFoot(reply, false), this.renderConfirm(reply, false)));
            return node;
        }

        hasImages(item) {
            return Boolean(media() && item && Array.isArray(item.images) && item.images.length);
        }

        //评论里的图片：一张按原比例，两到四张排成两列方格；点开看大图。能不能移除以商店给的 removable 为准
        renderGallery(item, isReply) {
            if (!this.hasImages(item)) return null;
            return media().gallery(item.images, {
                compact: isReply,
                onRemove: image => this.removeImage(item, image, isReply),
                fallback: () => {
                    const node = this.listNode.querySelector(`.ss-c[data-comment="${count(item.id)}"]`);
                    return (node && node.querySelector(':scope > .ss-c__main > .ss-c__foot button')) || shell.panel;
                }
            });
        }

        async removeImage(item, image, isReply) {
            const id = count(image && image.id);
            if (!id) return;
            await request('ImageRemove', {id: id});
            item.images = (Array.isArray(item.images) ? item.images : []).filter(entry => count(entry && entry.id) !== id);
            if (!this.alive) return;
            const node = this.listNode.querySelector(`.ss-c[data-comment="${count(item.id)}"]`);
            const main = node && node.querySelector(':scope > .ss-c__main');
            const old = main && main.querySelector(':scope > .sm-gal');
            if (old) {
                const fresh = this.renderGallery(item, isReply);
                if (fresh) old.replaceWith(fresh);
                else old.remove();
            }
            announce(i18n('图片已移除'));
        }

        paintReplies(thread) {
            const ids = new Set();
            const replies = thread.replies.filter(reply => reply && !ids.has(reply.id) && ids.add(reply.id));
            thread.replies = replies;
            thread.repliesNode.replaceChildren(...replies.map(reply => this.renderReply(reply, thread)));
            thread.repliesNode.hidden = replies.length === 0;
            const visible = replies.filter(reply => reply.state !== 'hidden').length;
            const remaining = Math.max(0, count(thread.data.reply_count) - visible);
            const toggle = thread.toggleNode;
            toggle.replaceChildren();
            if (thread.loading) {
                toggle.append(h('span', {class: 'ss-expand is-loading', role: 'status'}, h('span', {class: 'ss-spinner', 'aria-hidden': 'true'}), i18n('正在加载')));
            } else if (thread.expanded && thread.hasMore) {
                toggle.append(h('button', {type: 'button', class: 'ss-expand', 'data-act': 'more-replies', 'data-id': thread.data.id}, i18n('展开更多回复'), mi('expand_more')));
            } else if (!thread.expanded && remaining > 0) {
                toggle.append(h('button', {type: 'button', class: 'ss-expand', 'data-act': 'more-replies', 'data-id': thread.data.id}, fill(i18n('展开 {count} 条回复'), {count: formatCount(remaining)}), mi('expand_more')));
            } else if (thread.expanded && replies.length > 2) {
                toggle.append(h('button', {type: 'button', class: 'ss-expand', 'data-act': 'collapse', 'data-id': thread.data.id}, i18n('收起'), mi('expand_less')));
            }
            toggle.hidden = !toggle.firstChild;
        }

        //展开、收起会换掉按钮本身，焦点原本在按钮上的话要放回新的按钮，键盘用户才不会被弹回抽屉顶部
        refocusToggle(thread, hadFocus) {
            if (!hadFocus) return;
            const target = thread.toggleNode.querySelector('button')
                || thread.node.querySelector(':scope > .ss-c__main > .ss-c__foot button');
            if (target) target.focus({preventScroll: true});
        }

        async loadReplies(thread) {
            if (thread.loading) return;
            const hadFocus = thread.toggleNode.contains(document.activeElement);
            thread.loading = true;
            this.paintReplies(thread);
            if (hadFocus) thread.toggleNode.setAttribute('tabindex', '-1');
            if (hadFocus) thread.toggleNode.focus({preventScroll: true});
            const page = thread.expanded ? thread.page + 1 : 1;
            try {
                const data = await request('Replies', {comment_id: thread.data.id, page: page, limit: 10});
                if (!this.alive) return;
                const rows = Array.isArray(data.list) ? data.list : [];
                //第一页换掉预览；自己刚发的回复和只有自己看得到的回复留着，重复的交给 paintReplies 去重
                thread.replies = page === 1
                    ? rows.concat(thread.replies.filter(reply => reply.state === 'hidden' || reply._mine))
                    : thread.replies.concat(rows);
                thread.page = page;
                thread.expanded = true;
                thread.hasMore = Boolean(data.has_more) && rows.length > 0;
                if (data.total !== undefined) thread.data.reply_count = count(data.total);
            } catch (error) {
                if (this.alive) notify('error', reasonOf(error, i18n('加载失败，请重试')));
            } finally {
                thread.loading = false;
                thread.toggleNode.removeAttribute('tabindex');
                if (this.alive) {
                    this.paintReplies(thread);
                    this.refocusToggle(thread, hadFocus);
                }
            }
        }

        collapseReplies(thread) {
            const hadFocus = thread.toggleNode.contains(document.activeElement);
            thread.expanded = false;
            thread.page = 0;
            thread.hasMore = false;
            thread.replies = (Array.isArray(thread.data.replies_preview) ? thread.data.replies_preview : []).concat(thread.replies.filter(reply => reply._mine));
            this.paintReplies(thread);
            this.refocusToggle(thread, hadFocus);
            thread.node.scrollIntoView({block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth'});
        }

        findComment(id) {
            const thread = this.threads.get(id);
            if (thread) return {thread, item: thread.data, isThread: true};
            for (const candidate of this.threads.values()) {
                const reply = candidate.replies.find(item => item.id === id);
                if (reply) return {thread: candidate, item: reply, isThread: false};
            }
            return null;
        }

        onListClick(event) {
            const button = event.target.closest('[data-act]');
            if (!button || !this.listNode.contains(button)) return;
            const id = count(button.getAttribute('data-id'));
            const found = this.findComment(id);
            if (!found) return;
            const act = button.getAttribute('data-act');
            if (act === 'reply' && !this.input) {
                //不能发言时（没有使用权、被暂停发言）点回复：让底部的原因闪一下，说明为什么回复不了
                const lock = this.composer.querySelector('.ss-locked');
                if (lock) {
                    lock.classList.remove('is-nudge');
                    void lock.offsetWidth;
                    lock.classList.add('is-nudge');
                }
                return;
            }
            if (act === 'reply') this.setReply({id: id, name: userText(found.item.user && found.item.user.name), user: found.item.user || null, thread: found.thread.data.id});
            else if (act === 'pin') this.pin(found.thread, button);
            else if (act === 'resolve') this.resolve(found.thread, button);
            else if (act === 'delete') this.openConfirm(button.closest('.ss-c__main'), id);
            else if (act === 'cancel-delete') this.closeConfirm(button.closest('.ss-confirm'));
            else if (act === 'confirm-delete') this.remove(found, button);
            else if (act === 'more-replies') this.loadReplies(found.thread);
            else if (act === 'collapse') this.collapseReplies(found.thread);
        }

        openConfirm(main, id) {
            if (!main) return;
            const confirm = main.querySelector(`:scope > .ss-confirm[data-for="${id}"]`);
            if (!confirm) return;
            this.node.querySelectorAll('.ss-confirm:not([hidden])').forEach(node => this.closeConfirm(node));
            confirm.hidden = false;
            const actions = main.querySelector(':scope > .ss-c__foot > .ss-c__actions');
            if (actions) actions.hidden = true;
            const danger = confirm.querySelector('.ss-btn--danger');
            if (danger) danger.focus({preventScroll: true});
        }

        closeConfirm(confirm) {
            if (!confirm) return;
            confirm.hidden = true;
            const main = confirm.parentElement;
            const actions = main && main.querySelector(':scope > .ss-c__foot > .ss-c__actions');
            if (actions) actions.hidden = false;
            const trigger = actions && actions.querySelector('[data-act="delete"]');
            if (trigger) trigger.focus({preventScroll: true});
        }

        async remove(found, button) {
            button.disabled = true;
            try {
                await request('Delete', {comment_id: found.item.id});
                if (!this.alive) return;
                const stats = this.detail ? this.detail.stats : null;
                //删掉的那条连同按钮一起消失：焦点先挪到相邻的一条，键盘用户接着往下操作
                const landing = (found.isThread ? found.thread.node : button.closest('.ss-c'));
                const neighbour = landing && (landing.nextElementSibling || landing.previousElementSibling);
                const focusNext = () => {
                    const target = (neighbour && neighbour.isConnected && neighbour.querySelector('.ss-c__foot button'))
                        || (found.isThread ? null : found.thread.node.querySelector(':scope > .ss-c__main > .ss-c__foot button'));
                    if (target) target.focus({preventScroll: true});
                    else if (shell.panel) shell.panel.focus({preventScroll: true});
                };
                if (found.isThread) {
                    const visible = found.item.state !== 'hidden';
                    if (stats && visible) {
                        stats.comments = Math.max(0, count(stats.comments) - 1 - count(found.item.reply_count));
                        stats.threads = Math.max(0, count(stats.threads) - 1);
                        if ((found.item.kind === 1 || found.item.kind === 2) && !found.item.resolved) stats.open = Math.max(0, count(stats.open) - 1);
                        this.list.removed = count(this.list.removed) + 1;
                    }
                    this.threads.delete(found.item.id);
                    this.collapseOut(found.thread.node, () => {
                        this.paintFoot();
                        focusNext();
                    });
                } else {
                    if (stats && found.item.state !== 'hidden') stats.comments = Math.max(0, count(stats.comments) - 1);
                    if (found.item.state !== 'hidden') found.thread.data.reply_count = Math.max(0, count(found.thread.data.reply_count) - 1);
                    found.thread.replies = found.thread.replies.filter(reply => reply.id !== found.item.id);
                    found.thread.data.replies_preview = (found.thread.data.replies_preview || []).filter(reply => reply.id !== found.item.id);
                    const node = found.thread.repliesNode.querySelector(`[data-comment="${found.item.id}"]`);
                    this.collapseOut(node, () => {
                        this.paintReplies(found.thread);
                        focusNext();
                    });
                }
                if (this.reply && (this.reply.id === found.item.id || (found.isThread && this.reply.thread === found.item.id))) this.setReply(null);
                if (stats) {
                    this.paintCounts();
                    patchStats(this.id, {comments: stats.comments, open: stats.open});
                }
                announce(i18n('已删除'));
            } catch (error) {
                button.disabled = false;
                if (this.alive) notify('error', reasonOf(error));
            }
        }

        collapseOut(node, done) {
            if (!node) {
                done();
                return;
            }
            if (reducedMotion()) {
                node.remove();
                done();
                return;
            }
            node.style.height = node.offsetHeight + 'px';
            node.classList.add('is-leaving');
            void node.offsetHeight;
            node.style.height = '0px';
            this.later(() => {
                node.remove();
                done();
            }, 240);
        }

        async pin(thread, button) {
            const value = thread.data.pinned ? 0 : 1;
            button.disabled = true;
            try {
                await request('Pin', {comment_id: thread.data.id, value: value});
                if (!this.alive) return;
                notify('success', value ? i18n('已置顶') : i18n('已取消置顶'));
                //置顶会改变排序，重新拉第一页最准确；拉回来后焦点放回同一条的置顶按钮
                const id = thread.data.id;
                this.reload(() => {
                    const node = this.listNode.querySelector(`:scope > .ss-c[data-thread="${id}"] [data-act="pin"]`)
                        || this.listNode.querySelector('.ss-c__foot button');
                    if (node) node.focus({preventScroll: true});
                });
                this.toThread('auto');
            } catch (error) {
                button.disabled = false;
                if (this.alive) notify('error', reasonOf(error));
            }
        }

        async resolve(thread, button) {
            const value = thread.data.resolved ? 0 : 1;
            button.disabled = true;
            try {
                await request('Resolve', {comment_id: thread.data.id, value: value});
                if (!this.alive) return;
                thread.data.resolved = Boolean(value);
                if (this.detail && thread.data.state !== 'hidden') {
                    this.detail.stats.open = Math.max(0, count(this.detail.stats.open) + (value ? -1 : 1));
                    patchStats(this.id, {open: this.detail.stats.open});
                }
                const fresh = this.renderThread(thread);
                thread.node.replaceWith(fresh);
                thread.node = fresh;
                const next = fresh.querySelector('[data-act="resolve"]');
                if (next) next.focus({preventScroll: true});
                announce(value ? i18n('标为已处理') : i18n('改为未处理'));
            } catch (error) {
                button.disabled = false;
                if (this.alive) notify('error', reasonOf(error));
            }
        }

        //定位到某条评论：是回复但不在预览里时，把那一串的回复展开到找到为止（最多翻几页），找不到就停在整串上
        async reveal(focusId, threadId) {
            let found = this.findComment(focusId);
            const thread = !found && threadId ? this.threads.get(threadId) : null;
            if (thread && count(thread.data.reply_count) > 0) {
                for (let round = 0; round < 6 && !found && this.alive; round++) {
                    if (round > 0 && !(thread.expanded && thread.hasMore)) break;
                    await this.loadReplies(thread);
                    found = this.findComment(focusId);
                }
            }
            if (!this.alive) return;
            if (!found && threadId) found = this.findComment(threadId);
            if (!found) return;
            const node = found.isThread ? found.thread.node : found.thread.repliesNode.querySelector(`[data-comment="${found.item.id}"]`);
            if (!node) return;
            const top = node.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top + this.scroller.scrollTop;
            this.scroller.scrollTo({top: Math.max(0, top - this.scroller.clientHeight / 3), behavior: reducedMotion() ? 'auto' : 'smooth'});
            node.classList.remove('is-focus', 'is-focus-out');
            void node.offsetWidth;
            node.classList.add('is-focus');
            this.later(() => {
                node.classList.add('is-focus-out');
                node.classList.remove('is-focus');
                this.later(() => node.classList.remove('is-focus-out'), 900);
            }, 2200);
        }

        /* ---- 输入框 ---- */

        //草稿：文字、类型和已经传好的图片（关掉抽屉再打开还在；没传完的不留）
        saveDraft() {
            if (!this.input) return;
            const text = this.input.value;
            const images = this.tray ? this.tray.snapshot() : [];
            if (text.trim() || images.length) state.drafts.set(this.id, {text: text, kind: this.composeKind, images: images});
            else state.drafts.delete(this.id);
        }

        ensureTray(draft) {
            const kit = media();
            if (this.tray || !kit) return this.tray;
            this.tray = new kit.Tray({
                onChange: info => this.onTrayChange(info),
                announce: text => announce(text),
                preview: (items, index, opener) => kit.lightbox({items: items, index: index, opener: opener}),
                //传好了却不发的图，顺手告诉商店删掉（不等它一天后自己过期）
                discard: id => request('ImageRemove', {id: id}).catch(() => {}),
                focusOut: () => this.input && this.input.focus({preventScroll: true})
            });
            if (draft && Array.isArray(draft.images) && draft.images.length) this.tray.restore(draft.images);
            return this.tray;
        }

        canAttach() {
            return Boolean(this.input && this.tray && this.alive);
        }

        //拖图片进输入框：整块输入区都是放置区，拖到上面时高亮
        bindAttach() {
            const zone = this.composer;
            const leave = () => {
                this.dragDepth = 0;
                zone.classList.remove('is-drop');
            };
            const files = event => media() && media().hasFiles(event);
            zone.addEventListener('dragenter', event => {
                if (!this.canAttach() || !files(event)) return;
                event.preventDefault();
                this.dragDepth++;
                zone.classList.add('is-drop');
            });
            zone.addEventListener('dragover', event => {
                if (!this.canAttach() || !files(event)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
            });
            zone.addEventListener('dragleave', () => {
                if (this.dragDepth > 0 && --this.dragDepth === 0) zone.classList.remove('is-drop');
            });
            zone.addEventListener('drop', event => {
                if (!files(event)) return;
                event.preventDefault();
                leave();
                if (this.canAttach()) this.tray.add(event.dataTransfer.files, 'drop');
            });
            window.addEventListener('dragend', leave);
        }

        onPaste(event) {
            if (!this.canAttach()) return;
            const list = media().clipboardFiles(event.clipboardData);
            if (!list.length) return;
            event.preventDefault();
            this.tray.add(list, 'paste');
        }

        onTrayChange() {
            if (!this.alive) return;
            this.paintCounter();
            if (this.imageButton) {
                const room = this.tray ? this.tray.remaining() : 0;
                this.imageButton.setAttribute('aria-disabled', room <= 0 ? 'true' : 'false');
                this.imageButton.setAttribute('aria-label', room <= 0 ? fill(i18n('每条评论最多 {count} 张图片'), {count: media().MAX_IMAGES}) : i18n('添加图片'));
            }
            //等着发送的：图都传完了就发；有失败的就停下来说明
            if (this.waiting && this.tray) {
                const info = this.tray.state();
                if (info.pending > 0) return;
                this.setWaiting(false);
                if (info.failed > 0) notify('warning', i18n('有图片没有传上去，重试或移除后再发送'));
                else this.send();
            }
        }

        setWaiting(value) {
            this.waiting = Boolean(value);
            if (this.sendButton) this.sendButton.classList.toggle('is-waiting', this.waiting);
            if (this.hintNode) {
                this.hintNode.classList.toggle('is-wait', this.waiting);
                this.hintNode.textContent = this.waiting ? i18n('图片传完后自动发送') : (this.hintText || '');
            }
            if (this.waiting) announce(i18n('图片传完后自动发送'));
            this.paintCounter();
        }

        //表情插在光标处；超过字数就不插，提示一下
        insertText(value) {
            const input = this.input;
            if (!input) return false;
            const start = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
            const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : start;
            const next = input.value.slice(0, start) + value + input.value.slice(end);
            if (textLength(normalizeContent(next)) > MAX_LENGTH) {
                notify('warning', i18n('评论最多 500 个字'));
                return false;
            }
            if (typeof input.setRangeText === 'function') input.setRangeText(value, start, end, 'end');
            else input.value = next;
            this.autosize();
            this.paintCounter();
            this.saveDraft();
            return true;
        }

        syncEmojiButton() {
            const button = this.emojiButton;
            if (!button) return;
            const open = Boolean(this.picker && this.picker.isOpen());
            //手机上表情面板占的是键盘的位置：打开后按钮变成「键盘」，点一下回到打字
            const sheet = shellMode() === 'sheet';
            button.replaceChildren(mi(open && sheet ? 'keyboard' : 'sentiment_satisfied_alt'));
            const label = open && sheet ? i18n('切换到键盘') : i18n('表情');
            button.setAttribute('aria-label', label);
            button.title = label;
        }

        toggleEmoji(fromKeyboard) {
            if (!this.picker || !this.input) return;
            const sheet = shellMode() === 'sheet';
            if (this.picker.isOpen()) {
                this.picker.close('toggle');
                if (sheet) this.input.focus({preventScroll: true});
            } else {
                if (sheet) this.input.blur();
                this.picker.open(fromKeyboard);
            }
            this.syncEmojiButton();
        }

        paintComposer() {
            this.saveDraft();
            if (this.picker) {
                this.picker.destroy();
                this.picker = null;
            }
            this.emojiButton = this.imageButton = this.hintNode = null;
            this.composer.classList.remove('can-drop', 'is-drop');
            this.input = null;
            this.composer.hidden = !this.detail && Boolean(this.detailError);
            if (!this.detail) {
                this.composer.replaceChildren(h('div', {class: 'ss-compose__box is-disabled', 'aria-hidden': 'true'},
                    h('span', {class: 'ss-compose__ghost', text: i18n('正在加载')})));
                return;
            }
            const me = this.detail.me;
            if (!me.can_comment) {
                const plugin = this.detail.plugin;
                const owned = this.options.row ? this.options.row() : null;
                //「购买」只给缺使用权的人：被暂停发言、作者、官方、本机已授权的都不显示
                //和列表、购买窗口用同一行数据判断（商店详情与列表理应一致，以列表这一行为准）
                const exclusive = enterpriseOnly(owned || plugin);
                //手机上购买钮就在这一页的顶部，这里不再放第二颗
                const buy = !phone() && this.options.purchase && !me.muted_until && Number(plugin.price) > 0 && !me.is_author && !me.is_official
                    && !(owned && owned.has && owned.has.has)
                    ? h('button', {type: 'button', class: 'ss-btn ss-btn--primary'},
                        mi(exclusive ? 'workspace_premium' : 'shopping_cart'), exclusive ? i18n('开通企业版') : i18n('购买'))
                    : null;
                if (buy) {
                    buy.addEventListener('click', () => {
                        const row = this.options.row ? this.options.row() : null;
                        const purchase = this.options.purchase;
                        stepAside();
                        purchase(row || {
                            id: this.id,
                            plugin_name: plugin.plugin_name,
                            icon: plugin.icon,
                            description: plugin.description,
                            price: plugin.price,
                            group: plugin.group,
                            type: plugin.type,
                            version: plugin.version
                        });
                    });
                }
                this.composer.replaceChildren(h('div', {class: 'ss-locked' + (me.muted_until ? ' is-muted' : '')},
                    mi(me.muted_until ? 'schedule' : 'lock', 'ss-locked__icon'),
                    h('p', {class: 'ss-locked__text', text: me.reason || i18n('暂时无法评论')}),
                    buy));
                return;
            }

            const draft = state.drafts.get(this.id);
            if (draft && !this.reply) this.composeKind = draft.kind || 0;
            const tray = this.ensureTray(draft);
            this.kindChips = [0, 1, 2].map(kind => h('button', {
                type: 'button', role: 'radio', class: 'ss-chip ss-chip--sm', 'data-kind': kind,
                'aria-checked': kind === this.composeKind ? 'true' : 'false', text: kindLabel(kind)
            }));
            this.kindRow = h('div', {class: 'ss-compose__kinds', role: 'radiogroup', 'aria-label': i18n('评论类型')}, this.kindChips);
            this.kindRow.addEventListener('click', event => {
                const chip = event.target.closest('[data-kind]');
                if (!chip) return;
                this.composeKind = count(chip.getAttribute('data-kind'));
                this.kindChips.forEach(node => node.setAttribute('aria-checked', String(node === chip)));
                this.saveDraft();
            });
            this.replyRow = h('div', {class: 'ss-compose__ctx', hidden: true});
            //手机键盘按不出 Shift+Enter：手机上回车就是换行，靠右边的按钮发送
            const touch = mobileLayout() || matches('(pointer: coarse)');
            this.input = h('textarea', {
                class: 'ss-compose__input', rows: '1', enterkeyhint: touch ? 'enter' : 'send', 'aria-label': i18n('写评论'),
                placeholder: i18n('写评论')
            });
            this.input.value = draft ? draft.text : '';
            this.sendButton = h('button', {type: 'submit', class: 'ss-send', 'aria-label': i18n('发送'), title: i18n('发送'), disabled: true}, svg('send'));
            this.counter = h('span', {class: 'ss-count', 'aria-live': 'polite'});
            this.hintText = touch ? '' : i18n('Enter 发送，Shift+Enter 换行');
            this.hintNode = h('span', {class: 'ss-hint', text: this.hintText});
            //工具列：加图片、表情；按住不放焦点（电脑上光标留在输入框里，接着打字）
            const keepCaret = event => {
                if (shellMode() !== 'sheet') event.preventDefault();
            };
            if (tray) {
                this.imageButton = h('button', {type: 'button', class: 'ss-tool', 'aria-label': i18n('添加图片'), title: i18n('添加图片，也可以直接粘贴或拖进来')}, mi('add_photo_alternate'));
                this.imageButton.addEventListener('mousedown', keepCaret);
                this.imageButton.addEventListener('click', () => tray.pick());
            }
            const kit = emojiKit();
            if (kit) {
                this.emojiButton = h('button', {type: 'button', class: 'ss-tool', 'aria-haspopup': 'dialog', 'aria-expanded': 'false'});
                this.emojiButton.addEventListener('mousedown', keepCaret);
                this.emojiButton.addEventListener('click', event => this.toggleEmoji(event.detail === 0));
            }
            const dropHint = tray ? h('span', {class: 'ss-drop', 'aria-hidden': 'true'}, mi('add_photo_alternate'), i18n('松开即可添加图片')) : null;
            const form = h('form', {class: 'ss-compose', novalidate: true},
                this.replyRow,
                this.kindRow,
                h('div', {class: 'ss-compose__box'}, tray ? tray.node : null, this.input, this.sendButton, dropHint),
                h('div', {class: 'ss-compose__bar'}, this.imageButton, this.emojiButton, this.hintNode, this.counter),
                tray ? tray.input : null);
            form.addEventListener('submit', event => {
                event.preventDefault();
                this.send();
            });
            this.input.addEventListener('input', () => {
                this.autosize();
                this.paintCounter();
            });
            this.input.addEventListener('keydown', event => {
                if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
                if (event.shiftKey || event.altKey || (touch && !event.metaKey && !event.ctrlKey)) return;
                event.preventDefault();
                this.send();
            });
            this.input.addEventListener('blur', () => this.saveDraft());
            this.composer.replaceChildren(form);
            this.composer.classList.toggle('can-drop', Boolean(tray));
            if (kit) {
                this.picker = kit.create({
                    host: this.composer,
                    anchor: this.emojiButton,
                    sheet: () => shellMode() === 'sheet',
                    onPick: value => this.insertText(value),
                    onClose: (reason, hadFocus) => {
                        this.syncEmojiButton();
                        if (reason === 'escape' && hadFocus && this.emojiButton) this.emojiButton.focus({preventScroll: true});
                    }
                });
                this.syncEmojiButton();
            }
            this.setReply(this.reply, true);
            this.setWaiting(this.waiting);
            this.onTrayChange();
            this.later(() => this.autosize(), 0);
        }

        autosize() {
            if (!this.input) return;
            this.input.style.height = 'auto';
            this.input.style.height = Math.min(this.input.scrollHeight, 168) + 'px';
        }

        //有字或至少一张图（传好的、正在传的）就能发
        paintCounter() {
            if (!this.input) return;
            const length = textLength(normalizeContent(this.input.value));
            const images = this.tray ? this.tray.state() : null;
            this.counter.textContent = `${length}/${MAX_LENGTH}`;
            this.counter.classList.toggle('is-near', length > MAX_LENGTH - 50 && length <= MAX_LENGTH);
            this.counter.classList.toggle('is-over', length > MAX_LENGTH);
            const ready = length <= MAX_LENGTH && (length >= 1 || Boolean(images && images.usable > 0));
            this.sendButton.disabled = this.busy.send || this.waiting || !ready;
        }

        setReply(target, silent) {
            this.reply = target && target.id ? target : null;
            if (!this.input) return;
            this.replyRow.hidden = !this.reply;
            this.kindRow.hidden = Boolean(this.reply);
            if (this.reply) {
                const cancel = h('button', {type: 'button', class: 'ss-iconbtn ss-iconbtn--sm', 'aria-label': i18n('取消回复'), title: i18n('取消回复')}, mi('close'));
                cancel.addEventListener('click', () => {
                    this.setReply(null);
                    this.input.focus();
                });
                this.replyRow.replaceChildren(mi('reply', 'ss-compose__ctxicon'),
                    h('span', {class: 'ss-compose__ctxtext'},
                        h('span', {class: 'ss-compose__ctxverb', text: i18n('回复')}),
                        this.reply.user ? avatar(this.reply.user, 18) : null,
                        h('b', {text: '@' + (this.reply.name || '')})),
                    cancel);
                //占位文字只有一行：名字太长（昵称最多 16 个字）就截短，全名在上面那一行
                const chars = Array.from(this.reply.name || '');
                this.input.placeholder = fill(i18n('回复 @{name}'), {name: chars.length > 10 ? chars.slice(0, 9).join('') + '…' : chars.join('')});
                if (!silent) this.input.focus();
            } else {
                this.replyRow.replaceChildren();
                this.input.placeholder = i18n('写评论');
            }
        }

        async send() {
            if (!this.input || this.busy.send || !this.detail) return;
            const text = normalizeContent(this.input.value);
            const length = textLength(text);
            const images = this.tray ? this.tray.state() : {usable: 0, pending: 0, failed: 0, done: 0};
            if (length > MAX_LENGTH) {
                notify('warning', i18n('评论最多 500 个字'));
                return;
            }
            if (length < 1 && images.usable < 1) return;
            //图片还在传：等传完自动发（Esc 取消）
            if (images.pending > 0) {
                this.setWaiting(true);
                return;
            }
            if (images.failed > 0) {
                notify('warning', i18n('有图片没有传上去，重试或移除后再发送'));
                return;
            }
            const ids = this.tray ? this.tray.ids() : [];
            const payload = {plugin_id: this.id, content_b64: toBase64(text)};
            //旧接口不认 images：没有图片时请求和以前一模一样
            if (ids.length) payload.images = ids.join(',');
            const reply = this.reply;
            if (reply) payload.reply_to = reply.id;
            else payload.kind = this.composeKind;
            this.busy.send = true;
            this.sendButton.disabled = true;
            this.sendButton.classList.add('is-busy');
            try {
                const data = await request('Comment', payload);
                //发出去了就清掉草稿、更新列表上的数字；抽屉这时可能已经关了，界面部分才看 alive
                state.drafts.delete(this.id);
                const comment = data.comment && data.comment.id ? data.comment : null;
                const stats = this.detail.stats;
                if (!comment || comment.state !== 'hidden') {
                    stats.comments = count(stats.comments) + 1;
                    if (!reply) {
                        stats.threads = count(stats.threads) + 1;
                        if (comment && (comment.kind === 1 || comment.kind === 2)) stats.open = count(stats.open) + 1;
                    }
                    patchStats(this.id, {comments: stats.comments, open: stats.open});
                }
                if (!this.alive) return;
                this.input.value = '';
                if (this.tray) this.tray.reset();
                if (this.picker && this.picker.isOpen()) this.picker.close('sent');
                this.setReply(null, true);
                this.autosize();
                this.paintCounts();
                this.insert(comment, reply);
                announce(i18n('已发布'));
            } catch (error) {
                if (!this.alive) return;
                notify('error', reasonOf(error, i18n('发送失败')));
                //商店说图片过期了：缩略图变成「点按重新上传」，文字留着
                if (ids.length && /图片.*失效|失效.*图片/.test(String(error && error.msg))) this.tray.invalidate();
                //被商店拒绝（重复、洗版、太频繁、没过审核被暂停发言）时文字留着；顺便刷新一次权限，暂停发言就切到对应状态
                if (!error.network && error.code !== UNAVAILABLE) this.refreshMe();
            } finally {
                this.busy.send = false;
                if (this.sendButton) this.sendButton.classList.remove('is-busy');
                if (this.alive) this.paintCounter();
            }
        }

        //只重画输入框：权限没变就不动，免得打断正在修改的文字
        async refreshMe() {
            try {
                const data = await request('Detail', {plugin_id: this.id});
                if (!this.alive || !this.detail || !data.me) return;
                const before = this.detail.me;
                const me = Object.assign({}, before, data.me);
                this.detail.me = me;
                if (Boolean(me.can_comment) !== Boolean(before.can_comment) || (me.muted_until || '') !== (before.muted_until || '') || me.reason !== before.reason) {
                    this.paintComposer();
                }
            } catch (error) {
                // 刷新失败就维持现状
            }
        }

        insert(comment, reply) {
            if (!comment) {
                this.reload();
                return;
            }
            if (!reply) {
                //正在看别的分类时不插进列表，给一句提示，免得以为没发出去
                if (this.list.kind !== '' && String(comment.kind) !== this.list.kind) {
                    notify('success', i18n('已发布'));
                    return;
                }
                const thread = this.adoptThread(comment);
                const pins = this.listNode.querySelectorAll(':scope > .ss-c.is-pinned');
                const anchor = pins.length ? pins[pins.length - 1].nextSibling : this.listNode.firstChild;
                this.listNode.insertBefore(thread.node, anchor);
                this.paintFoot();
                this.flash(thread.node);
                return;
            }
            const thread = this.threads.get(count(comment.parent_id)) || this.threads.get(reply.thread);
            if (!thread) return;
            comment._mine = true;
            if (comment.state !== 'hidden') thread.data.reply_count = count(thread.data.reply_count) + 1;
            thread.replies.push(comment);
            this.paintReplies(thread);
            this.flash(thread.repliesNode.querySelector(`[data-comment="${comment.id}"]`));
        }

        flash(node) {
            if (!node) return;
            node.classList.add('is-new');
            const top = node.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
            if (top < 0 || top > this.scroller.clientHeight - 40) {
                this.scroller.scrollTo({top: Math.max(0, this.scroller.scrollTop + top - this.scroller.clientHeight / 3), behavior: reducedMotion() ? 'auto' : 'smooth'});
            }
            this.later(() => node.classList.remove('is-new'), 2400);
        }
    }

    /* ---------- 通知视图 ---------- */

    class NoticesView {
        constructor(context) {
            this.context = context || null;
            this.alive = true;
            this.items = new Map();
            this.page = 0;
            this.hasMore = true;
            this.loading = false;
            this.error = null;
            this.token = 0;
            this.quietTitle = false;
            this.groupsNode = h('div', {class: 'ss-ngroups'});
            this.groupsNode.addEventListener('click', event => {
                const button = event.target.closest('[data-notice]');
                if (button) this.openItem(count(button.getAttribute('data-notice')), button);
            });
            this.footNode = h('div', {class: 'ss-foot'});
            this.scroller = h('div', {class: 'ss-scroll ss-scroll--notices'}, this.groupsNode, this.footNode);
            this.markAll = h('button', {type: 'button', class: 'ss-link ss-link--head', text: i18n('全部标为已读')});
            this.markAll.addEventListener('click', () => this.readAll());
            this.node = h('div', {class: 'ss-view ss-view--notices'}, this.scroller);
        }

        heading() {
            return i18n('通知');
        }

        tools() {
            this.markAll.disabled = !Array.from(this.items.values()).some(item => !item.is_read) && !(state.unread > 0);
            return [this.markAll];
        }

        mount() {
            this.load(1);
            this.scroller.addEventListener('scroll', () => {
                shell.panel && shell.panel.classList.toggle('is-scrolled', this.scroller.scrollTop > 4);
            }, {passive: true});
            if ('IntersectionObserver' in window) {
                this.observer = new IntersectionObserver(entries => {
                    if (entries.some(entry => entry.isIntersecting) && this.hasMore && !this.loading && !this.error && this.page > 0) this.load(this.page + 1);
                }, {root: this.scroller, rootMargin: '0px 0px 200px 0px'});
                this.observer.observe(this.footNode);
            }
        }

        //从插件页返回：重画后焦点回到刚才点开的那条通知
        resume() {
            this.paint(this.lastOpened ? {notice: this.lastOpened} : null);
            syncHead();
        }

        destroy() {
            this.alive = false;
            if (this.observer) this.observer.disconnect();
        }

        //整块重画会换掉当前聚焦的按钮：记下焦点在哪条通知、或在底部按钮上，画完放回对应的新元素
        focusSnapshot() {
            const active = document.activeElement;
            if (!active || !this.node.contains(active)) return null;
            const notice = active.closest('[data-notice]');
            if (notice) return {notice: notice.getAttribute('data-notice')};
            return this.footNode.contains(active) ? {foot: true, before: new Set(this.items.keys())} : null;
        }

        restoreFocus(snapshot) {
            if (!snapshot) return;
            let target = null;
            if (snapshot.notice) target = this.groupsNode.querySelector(`[data-notice="${snapshot.notice}"]`);
            if (snapshot.foot) {
                const fresh = Array.from(this.items.keys()).find(id => !snapshot.before.has(id));
                target = (fresh && this.groupsNode.querySelector(`[data-notice="${fresh}"]`)) || this.footNode.querySelector('button');
            }
            if (target) target.focus({preventScroll: true});
            else if (shell.panel) shell.panel.focus({preventScroll: true});
        }

        async load(page) {
            const token = ++this.token;
            const snapshot = this.focusSnapshot();
            this.loading = true;
            this.error = null;
            this.footNode.replaceChildren(page === 1 ? skeletonList(4) : h('div', {class: 'ss-foot__spin', role: 'status', tabindex: '-1'}, h('span', {class: 'ss-spinner', 'aria-hidden': 'true'}), i18n('正在加载')));
            if (snapshot && snapshot.foot) this.footNode.firstChild.focus({preventScroll: true});
            try {
                const data = await request('Notices', {page: page, limit: 20});
                if (!this.alive || token !== this.token) return;
                const rows = Array.isArray(data.list) ? data.list : [];
                if (page === 1) this.items.clear();
                rows.forEach(item => {
                    if (item && item.id) this.items.set(item.id, item);
                });
                this.page = page;
                this.hasMore = Boolean(data.has_more) && rows.length > 0;
                setAvailable(true);
                setUnread(data.unread, true);
            } catch (error) {
                if (!this.alive || token !== this.token) return;
                this.error = error.code === UNAVAILABLE ? i18n('应用商店暂时无法连接') : reasonOf(error, i18n('加载失败，请重试'));
            } finally {
                if (this.alive && token === this.token) {
                    this.loading = false;
                    this.paint(snapshot);
                    if (topView() === this) syncHead();
                }
            }
        }

        paint(snapshot) {
            const keep = snapshot === undefined ? this.focusSnapshot() : snapshot;
            const groups = NOTICE_GROUPS.map(group => {
                const items = Array.from(this.items.values()).filter(item => item.type === group.type).sort((a, b) => b.id - a.id);
                if (!items.length) return null;
                const unread = items.filter(item => !item.is_read).length;
                return h('section', {class: 'ss-ngroup'},
                    h('h3', {class: 'ss-ngroup__title'}, group.title(), unread ? h('span', {class: 'ss-ngroup__count', text: String(unread)}) : null),
                    h('ul', {class: 'ss-nlist'}, items.map(item => h('li', null, this.renderItem(item, group)))));
            }).filter(Boolean);
            this.groupsNode.replaceChildren(...groups);
            if (this.error) {
                this.footNode.replaceChildren(this.page === 0
                    ? stateBlock('cloud_off', i18n('通知加载失败'), this.error, retryButton(() => this.load(1)))
                    : h('div', {class: 'ss-foot__retry'}, h('span', {text: this.error}), retryButton(() => this.load(this.page + 1))));
            } else if (!groups.length) {
                this.footNode.replaceChildren(stateBlock('notifications_none', i18n('暂无通知')));
            } else if (this.hasMore) {
                const more = h('button', {type: 'button', class: 'ss-btn ss-btn--ghost ss-foot__more', text: i18n('加载更多')});
                more.addEventListener('click', () => this.load(this.page + 1));
                this.footNode.replaceChildren(more);
            } else {
                this.footNode.replaceChildren(h('div', {class: 'ss-foot__end', text: i18n('没有更多了')}));
            }
            this.restoreFocus(keep);
        }

        renderItem(item, group) {
            const plugin = item.plugin || {};
            const actor = item.actor || {};
            return h('button', {type: 'button', class: 'ss-n' + (item.is_read ? '' : ' is-unread'), 'data-notice': item.id},
                avatar(actor, 36),
                h('span', {class: 'ss-n__main'},
                    h('span', {class: 'ss-n__line'},
                        h('b', {class: 'ss-n__actor' + (actor.role === 2 ? ' is-official' : ''), text: userText(actor.name) || '—'}),
                        actor.role === 1 ? h('span', {class: 'ss-badge ss-badge--author', text: i18n('作者')}) : null,
                        h('span', {class: 'ss-n__verb', text: group.verb()})),
                    item.summary ? h('span', {class: 'ss-n__summary', text: userText(item.summary)}) : null,
                    h('span', {class: 'ss-n__meta'}, pluginIcon(plugin.icon, 'ss-n__picon'), h('span', {class: 'ss-n__plugin', text: plainText(plugin.name || '')}), h('span', {'aria-hidden': 'true', text: '·'}), timeNode(item.create_date, 'ss-n__time'))),
                h('span', {class: 'ss-n__dot', 'aria-hidden': 'true'}));
        }

        openItem(id, button) {
            const item = this.items.get(id);
            if (!item) return;
            this.lastOpened = String(id);
            if (!item.is_read) {
                item.is_read = true;
                setUnread(Math.max(0, count(state.unread) - 1));
                request('NoticeRead', {ids: String(id)}).then(data => setUnread(data.unread, true), () => {
                    // 标已读失败不影响查看，下次打开通知还会是未读
                });
                if (button) button.classList.remove('is-unread');
            }
            const plugin = item.plugin || {};
            if (!count(plugin.id)) return;
            const context = this.context || {};
            pushView(pluginView(plugin.id, {
                focus: item.comment_id,
                thread: item.thread_id,
                seed: (context.rowFor && context.rowFor(plugin.id)) || {id: plugin.id, plugin_name: plugin.name, icon: plugin.icon},
                purchase: context.purchase || null,
                offer: context.offer || null,
                menu: context.menu || null,
                row: context.rowFor ? () => context.rowFor(plugin.id) : null
            }));
        }

        //顶栏或别的分页把通知全部读完了：这里的未读圆点也去掉
        allRead() {
            if (!this.alive || !Array.from(this.items.values()).some(item => !item.is_read)) return;
            this.items.forEach(item => {
                item.is_read = true;
            });
            this.paint();
            if (topView() === this) syncHead();
        }

        async readAll() {
            const hadFocus = document.activeElement === this.markAll;
            this.markAll.disabled = true;
            try {
                const data = await request('NoticeRead', {all: 1});
                if (!this.alive) return;
                this.items.forEach(item => {
                    item.is_read = true;
                });
                setUnread(data.unread, true);
                this.paint(null);
                announce(i18n('全部标为已读'));
            } catch (error) {
                if (this.alive) notify('error', reasonOf(error));
            } finally {
                if (this.alive && topView() === this) {
                    syncHead();
                    //按钮已经停用，焦点交给第一条通知
                    if (hadFocus && document.activeElement !== this.markAll) {
                        const first = this.groupsNode.querySelector('[data-notice]');
                        (first || shell.panel).focus({preventScroll: true});
                    }
                }
            }
        }
    }

    /* ---------- 手机：同一份数据和操作，换成一整页 ---------- */

    //打开后才转成电脑版型的话，收掉之前还会再画一次：这几个类不看当下的版型，一律用手机的画法
    const enterPage = (view, sheet) => {
        view.sheet = sheet;
        view.node = sheet.element;
        view.scroller = sheet.element.querySelector('.admin-mobile-overlay__body');
    };

    class PhonePluginView extends PluginView {
        enter(sheet) {
            enterPage(this, sheet);
            this.node.addEventListener('paste', event => this.onPaste(event));
            const wake = () => this.later(() => this.syncActive(), this.composer.contains(document.activeElement) ? 0 : 240);
            ['focusin', 'focusout', 'input', 'click'].forEach(type => this.composer.addEventListener(type, wake));
            AdminMobile.market.fitFoot(this.node);
            this.syncFoot();
            this.paintBar();
        }

        onScroll() {
            this.checkNearEnd();
        }

        toThread(behavior) {
            this.thread.scrollIntoView({block: 'start', behavior: behavior});
        }

        offerModel() {
            const row = this.options.offer ? this.currentRow() : null;
            const deal = row ? this.options.offer(row) : null;
            return {row: row, deal: deal, capsule: deal ? AdminMobile.market.capsule(row, deal) : null};
        }

        async loadDetail() {
            await super.loadDetail();
            const place = this.options.place;
            if (!this.alive || !place) return;
            this.scroller.scrollTop = place.top;
            this.options.place = null;
        }

        paintBar() {
            if (!this.sheet) return;
            const {row, deal, capsule} = this.offerModel();
            AdminMobile.market.bar(this.node, {
                icon: this.info().icon,
                title: this.heading(),
                offer: capsule,
                menu: this.options.menu ? this.options.menu(row || this.seed || {id: this.id}) : (deal ? deal.menu : [])
            });
        }

        facts() {
            const info = this.info();
            const row = this.offerModel().row;
            const stats = this.detail ? this.detail.stats : null;
            const updated = /^(\d{4}-\d{2}-\d{2})/.exec(String(info.update_date || ''));
            const rated = Boolean(stats && count(stats.rating_count) > 0);
            const type = row && typeof _Dict !== 'undefined' ? plainText(_Dict.result('_store_plugin_type', row.type)) : '';
            return [
                stats ? {
                    label: rated ? fill(i18n('{count} 个评分'), {count: formatCount(stats.rating_count)}) : i18n('评分'),
                    value: rated ? formatRating(stats.rating) : '—',
                    caption: rated ? starRow(stats.rating) : i18n('暂无评分'),
                    run: () => this.engage.scrollIntoView({block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth'})
                } : null,
                stats ? {label: i18n('评论'), value: formatCount(stats.comments), caption: svg('bubble'), run: () => this.toThread(reducedMotion() ? 'auto' : 'smooth')} : null,
                info.version ? {label: i18n('版本'), value: String(info.version), caption: updated ? updated[1] : ''} : null,
                type ? {label: i18n('类型'), value: mi('extension'), caption: type} : null
            ].filter(Boolean);
        }

        //评分、评论数变了，顶部那排数字跟着变
        syncFacts() {
            const strip = this.hero.querySelector('.admin-mobile-app__facts');
            if (strip) strip.replaceWith(AdminMobile.market.facts(this.facts()));
        }

        paintCounts() {
            super.paintCounts();
            this.syncFacts();
        }

        paintRating() {
            super.paintRating();
            this.syncFacts();
        }

        paintHero() {
            const info = this.info();
            const {row, deal, capsule} = this.offerModel();
            const price = Number(info.price);
            const group = Number(info.group);
            AdminMobile.market.product(this.hero, {
                icon: info.icon,
                name: h('h2', {html: inlineHtml(info.plugin_name || '')}),
                maker: info.author && info.author.name ? {
                    face: authorAvatar(info.author, 22),
                    name: userText(info.author.name),
                    official: Boolean(info.author.official)
                } : null,
                locked: this.isPrivate(),
                offer: capsule,
                price: capsule ? null : (deal ? {text: deal.price.text, note: ''} : (info.price === undefined || info.price === null || info.price === '' ? null : {
                    text: enterpriseOnly(info) ? i18n('企业版专享') : (price > 0 ? formatPrice(price) : i18n('免费')),
                    note: price > 0 && !enterpriseOnly(info) ? [group === 1 ? i18n('专业版免费') : '', group === 1 || group === 2 ? i18n('企业版免费') : ''].filter(Boolean).join(' · ') : ''
                })),
                like: this.detail ? this.likeButton : null,
                facts: this.facts(),
                description: info.description ? h('p', {html: inlineHtml(info.description)}) : null,
                demo: deal && deal.demo ? deal.demo : '',
                notes: this.detail && String(info.update_content || '').trim() ? {text: String(info.update_content).trim(), version: info.version ? 'v' + info.version : ''} : null,
                rights: row && row.has && row.has.has === true && price > 0 ? String(row.has.expire || '') : '',
                error: this.detailError ? {text: this.detailError, run: () => this.loadDetail()} : null
            });
            this.paintBar();
        }

        paintEngage() {
            super.paintEngage();
            if (!this.detail) return;
            this.engage.replaceChildren(h('h3', {class: 'admin-mobile-group__title', text: i18n('评分')}),
                h('div', {class: 'admin-mobile-group'}, this.rateBox, this.mineBox));
            this.paintHero();
        }

        //一行只留「回复」，其余收进更多菜单
        renderFoot(data, isThread) {
            const can = data.can || {};
            const visible = data.state !== 'hidden';
            const more = (isThread && visible && (can.pin || (can.resolve && (data.kind === 1 || data.kind === 2)))) || can.delete;
            return h('div', {class: 'ss-c__foot'},
                timeNode(data.create_date, 'ss-c__time'),
                can.reply && visible ? h('button', {type: 'button', class: 'ss-act', 'data-act': 'reply', 'data-id': data.id}, i18n('回复')) : null,
                more ? h('button', {type: 'button', class: 'ss-act ss-act--more', 'data-act': 'more', 'data-id': data.id, 'aria-haspopup': 'menu', 'aria-label': i18n('更多操作')}, mi('more_horiz')) : null);
        }

        renderConfirm() {
            return null;
        }

        onListClick(event) {
            const button = event.target.closest('[data-act="more"]');
            if (!button || !this.listNode.contains(button)) {
                super.onListClick(event);
                return;
            }
            const found = this.findComment(count(button.getAttribute('data-id')));
            if (found) this.openMore(found, button);
        }

        openMore(found, button) {
            const data = found.item;
            const can = data.can || {};
            const visible = found.isThread && data.state !== 'hidden';
            AdminMobile.openActions({
                id: 'store-comment',
                anchor: button,
                actions: [
                    visible && can.pin ? {icon: 'pin', label: data.pinned ? i18n('取消置顶') : i18n('置顶'), run: () => this.pin(found.thread, button)} : null,
                    visible && can.resolve && (data.kind === 1 || data.kind === 2)
                        ? {icon: 'check-circle', label: data.resolved ? i18n('改为未处理') : i18n('标为已处理'), run: () => this.resolve(found.thread, button)} : null,
                    can.delete ? {icon: 'trash', label: i18n('删除'), danger: true, run: () => {
                        const text = !found.isThread ? i18n('删除这条回复？') : (count(data.reply_count) > 0 ? i18n('删除这条评论？回复也会一并隐藏') : i18n('删除这条评论？'));
                        message.ask(text, () => this.remove(found, button), i18n('删除'), i18n('删除'));
                    }} : null
                ].filter(Boolean)
            });
        }

        paintComposer() {
            super.paintComposer();
            this.composer.querySelectorAll('.ss-compose__box, .ss-tool:first-child').forEach(node => node.classList.add('admin-mobile-glass'));
            this.syncFoot();
            this.syncActive();
        }

        syncFoot() {
            if (this.sheet) this.composer.parentNode.hidden = this.composer.hidden;
        }

        //类型只在写的时候出现：平时底部就一行输入框
        syncActive() {
            const images = this.tray ? this.tray.state() : null;
            this.composer.classList.toggle('is-active', Boolean(this.input && (this.composer.contains(document.activeElement) || this.input.value || this.reply
                || (images && images.usable > 0) || (this.picker && this.picker.isOpen()))));
        }

        //买完、装完、解绑之后，这一页的按钮和能不能评论都跟着变
        rowChanged() {
            const row = this.currentRow();
            const next = row ? JSON.stringify([row.has, row.owned, row.install, row.version, row.local_version]) : '';
            if (!next || next === this.rowState) return;
            const known = this.rowState !== undefined;
            this.rowState = next;
            this.paintHero();
            if (known) this.refreshMe();
        }
    }

    class PhoneNoticesView extends NoticesView {
        enter(sheet) {
            enterPage(this, sheet);
        }

        tools() {
            return [];
        }

        paint(snapshot) {
            super.paint(snapshot);
            const title = this.groupsNode.querySelector('.ss-ngroup__title');
            super.tools();
            if (title && !this.markAll.disabled) title.append(this.markAll);
        }
    }

    const pluginView = (id, options) => new (phone() ? PhonePluginView : PluginView)(id, options);

    /* ---------- 打开入口 ---------- */

    let activePage = null;

    const open = (rowOrId, options) => {
        const opts = options || {};
        const row = rowOrId && typeof rowOrId === 'object' ? rowOrId : null;
        const id = count(row ? row.id : rowOrId);
        if (!id) return;
        const page = opts.page || activePage;
        //列表刷新后要拿新的那一行（装完、买完状态会变），这一页没有时才用打开时给的
        const lookup = () => (page && page.rowFor ? page.rowFor(id) : null) || row;
        openShell(pluginView(id, {
            seed: lookup(),
            focus: opts.focus,
            thread: opts.thread,
            preload: opts.preload || null,
            purchase: opts.purchase || (page && page.purchase) || null,
            offer: (page && page.offer) || null,
            menu: (page && page.menu) || null,
            row: lookup,
            place: opts.place || null
        }), opts.opener || document.activeElement);
    };

    const openNotices = opener => {
        const page = activePage;
        openShell(new (phone() ? PhoneNoticesView : NoticesView)(page ? {purchase: page.purchase, rowFor: page.rowFor, offer: page.offer, menu: page.menu} : null), opener || document.activeElement);
    };

    /* ---------- 页面链接：#notices 打开通知；#comment=插件:主评论:评论 打开那条评论（顶栏通知点进来） ---------- */

    const parseLink = hash => {
        let raw = String(hash || '').replace(/^#/, '');
        try {
            raw = decodeURIComponent(raw);
        } catch (error) {
            return null;
        }
        if (raw === 'notices') return {kind: 'notices'};
        if (!/^comment=/.test(raw)) return null;
        const match = /^comment=(\d{1,10}):(\d{1,10}):(\d{1,10})$/.exec(raw);
        const ids = match ? match.slice(1).map(Number) : [];
        if (!match || !ids[0] || !ids[2] || ids.some(id => id > ID_MAX)) return {kind: 'invalid'};
        return {kind: 'comment', plugin: ids[0], thread: ids[1], comment: ids[2]};
    };
    //处理完就把链接从地址栏拿掉，重新整理不会再打开一次；保留 pjax 的历史状态
    const clearHash = () => {
        try {
            window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        } catch (error) {
            // 拿不掉也只是重新整理时再打开一次
        }
    };

    const linkRouter = page => {
        const router = {pending: false, token: 0};
        const bellNode = () => {
            const bell = page.bells.find(item => item.node && !item.node.hidden && item.node.getClientRects().length > 0);
            return bell ? bell.node : null;
        };
        //这条评论对应的未读通知一并标为已读（顶栏点进来的，铃铛和顶栏小红点都跟着变）
        const markRead = async link => {
            try {
                const data = await request('Notices', {page: 1, limit: 50, unread: 1});
                const ids = (Array.isArray(data.list) ? data.list : [])
                    .filter(item => item && !item.is_read && count(item.comment_id) === link.comment
                        && (!count(item.plugin && item.plugin.id) || count(item.plugin.id) === link.plugin))
                    .map(item => count(item.id))
                    .filter(Boolean);
                if (!ids.length) {
                    setUnread(data.unread, true);
                    return;
                }
                const result = await request('NoticeRead', {ids: ids.join(',')});
                setUnread(result.unread, true);
            } catch (error) {
                // 标不了已读不影响查看
            }
        };
        //先确认插件存在、看得到，再打开抽屉；编号不对或没权限就安静地什么都不做
        const openComment = async link => {
            const token = ++router.token;
            let data = null;
            try {
                data = await request('Detail', {plugin_id: link.plugin});
            } catch (error) {
                return;
            }
            if (!page.alive || token !== router.token || !data || !data.plugin || count(data.plugin.id) !== link.plugin) return;
            open(page.rowFor(link.plugin) || link.plugin, {page: page, focus: link.comment, thread: link.thread, preload: data, opener: bellNode()});
            markRead(link);
        };
        router.check = () => {
            if (!page.alive) return;
            const link = parseLink(window.location.hash);
            if (!link) return;
            if (link.kind === 'invalid') {
                clearHash();
                return;
            }
            //商店还没确认能用：等列表统计或一次通知请求回来再开
            if (state.available !== true) {
                if (!router.pending) {
                    router.pending = true;
                    if (state.available === null) refreshUnread(true);
                }
                return;
            }
            router.pending = false;
            clearHash();
            if (link.kind === 'notices') openNotices(bellNode());
            else openComment(link);
        };
        //铃铛要等可用性广播完才出现，晚一拍再处理，关抽屉时焦点才回得到铃铛上
        router.available = value => {
            if (value === true && router.pending) window.setTimeout(() => router.check(), 0);
        };
        const onHash = () => router.check();
        window.addEventListener('hashchange', onHash);
        router.destroy = () => {
            router.token++;
            window.removeEventListener('hashchange', onHash);
        };
        return router;
    };

    /* ---------- 挂到页面：表格统计行、铃铛、点名称开抽屉 ---------- */

    const attach = options => {
        const opts = options || {};
        const scope = opts.scope === 'developer' ? 'developer' : 'market';
        const table = opts.table || null;
        const tableNode = typeof opts.host === 'string' ? document.querySelector(opts.host) : opts.host;
        if (!tableNode) return null;
        ensureStyle();
        const cardBody = tableNode.closest('.card-body') || tableNode.parentElement;
        let router = null;
        const page = {
            scope: scope,
            purchase: typeof opts.purchase === 'function' ? opts.purchase : null,
            //抽屉里的购买区：由页面给出价格和主按钮（插件市场才有）
            offer: typeof opts.offer === 'function' ? row => {
                try {
                    return opts.offer(row);
                } catch (error) {
                    return null;
                }
            } : null,
            //手机详情页右上角的「更多」：页面给出这个插件还能做的事
            menu: typeof opts.menu === 'function' ? opts.menu : null,
            alive: true,
            observer: null,
            bells: [],
            frame: 0,
            lastIds: '',
            lastAt: 0,
            //正在向商店要统计的编号 → 那次请求（表格这一页与今日推荐同时要时，同一个编号只要一次）
            statsPending: new Map(),
            //表格第一页的统计还没开始取时，今日推荐要的编号先放这里，跟着那一次一起要
            statsStarted: false,
            statsExtra: new Set(),
            statsWaiters: [],
            summaryAt: 0,
            rows() {
                try {
                    return table && typeof table.getData === 'function' ? (table.getData() || []) : [];
                } catch (error) {
                    return [];
                }
            },
            //先找列表这一页，再找页面另外拿到的（例如商店橱窗的横排）
            rowFor(id) {
                const found = page.rows().find(row => count(row && row.id) === count(id));
                if (found) return found;
                const extra = typeof opts.rowFor === 'function' ? opts.rowFor(count(id)) : null;
                return extra && count(extra.id) === count(id) ? extra : null;
            },
            onAvailability(value) {
                if (value === false) nudgeMobile();
                paint();
                page.changed();
                if (router) router.available(value);
            },
            //页面订阅的「统计变了」：作者汇总到了、抽屉里点赞或评论、可用性确定
            watchers: new Set(),
            changed() {
                if (!page.alive) return;
                page.watchers.forEach(fn => {
                    try {
                        fn();
                    } catch (error) {
                        // 订阅方出错不影响别的订阅方
                    }
                });
            }
        };
        //表格外层是 bootstrap-table 渲染时才生成的，每次画完都对一次，不怕可用性先于表格确定
        const syncReady = () => {
            const wrapper = tableNode.closest('.bootstrap-table');
            if (wrapper) wrapper.classList.toggle('ss-ready', state.available === true);
        };

        const paintDesktop = () => {
            cardBody.querySelectorAll('.ss-meta[data-ss-meta]').forEach(node => paintMeta(node));
        };
        //手机列表把统计写在每一行的副文里（js/mobile/market.js）：统计变了才请它重画
        const paintMobile = () => {
            if (!mobileLayout()) return;
            const signature = JSON.stringify(page.rows().map(row => metaData(count(row && row.id), scope)));
            if (signature === page.mobileSignature) return;
            page.mobileSignature = signature;
            nudgeMobile();
        };
        const paint = () => {
            if (!page.alive) return;
            syncReady();
            paintDesktop();
            paintMobile();
        };
        const schedule = () => {
            if (page.frame || !page.alive) return;
            page.frame = window.setTimeout(() => {
                page.frame = 0;
                paintMobile();
            }, 30);
        };
        //状态变了要让手机卡片重画一次，「评论」操作才会按新的状态出现或消失
        const nudgeMobile = () => {
            //表格还没画出来（或已销毁）时不能发：手机端会替空表格画出一个空的卡片列表
            if (!mobileLayout() || !table || !table.$table || !table.hasEmittedReady || table.isDestroyed
                || typeof table.getMobileSnapshot !== 'function' || typeof $ === 'undefined') return;
            try {
                const event = $.Event('admin:table:update');
                event.detail = {table: table, snapshot: table.getMobileSnapshot('social'), reason: 'social'};
                table.$table.trigger(event, [event.detail]);
            } catch (error) {
                // 手机卡片没重画只是少一个入口，不影响页面
            }
        };

        const onClick = event => {
            if (state.available !== true) return;
            const meta = event.target.closest('.ss-meta[data-ss-meta]');
            if (meta && cardBody.contains(meta)) {
                event.preventDefault();
                event.stopPropagation();
                const id = count(meta.getAttribute('data-ss-meta'));
                open(page.rowFor(id) || id, {page: page, opener: meta});
                return;
            }
            //点表格里的插件名称也能打开；名称里自带的链接照常跳转
            const identity = event.target.closest('.md-plugin');
            if (!identity || !tableNode.contains(identity) || event.target.closest('a[href]')) return;
            const cell = identity.closest('td');
            const holder = cell && cell.querySelector('.ss-meta[data-ss-meta]');
            const id = holder ? count(holder.getAttribute('data-ss-meta')) : 0;
            if (id) open(page.rowFor(id) || id, {page: page, opener: holder.hidden ? identity : holder});
        };
        cardBody.addEventListener('click', onClick);

        if ('MutationObserver' in window) {
            page.observer = new MutationObserver(schedule);
            page.observer.observe(cardBody, {childList: true, subtree: true});
        }

        //铃铛：电脑版放在页面标题右侧，手机版放进顶栏
        const header = document.querySelector('#kt_toolbar_container');
        if (header) {
            header.classList.add('ss-has-bell');
            page.bells.push(createBell(button => {
                const slot = h('div', {class: 'ss-bellslot'}, button);
                header.append(slot);
            }, 'header'));
        }
        const appbar = document.querySelector('#admin-mobile-shell .admin-mobile-appbar__top');
        if (appbar && window.AdminMobile?.iconNode) page.bells.push(createBell(button => appbar.append(button), 'appbar'));

        //商店一次最多收 100 个编号，每页 200 条时分两批取
        const fetchStats = rows => {
            const ids = Array.from(new Set(rows.map(row => count(row && row.id)).concat(Array.from(page.statsExtra)).filter(Boolean)));
            page.statsExtra.clear();
            page.statsStarted = true;
            //等着并单的今日推荐：这一次的请求登记好之后放行，它们会等这些请求回来，再只补还缺的
            Promise.resolve().then(() => page.statsWaiters.splice(0).forEach(release => release()));
            if (!ids.length) return;
            const key = ids.join(',');
            if (key === page.lastIds && Date.now() - page.lastAt < 3000) return;
            page.lastIds = key;
            page.lastAt = Date.now();
            for (let start = 0; start < ids.length; start += 100) {
                const batch = ids.slice(start, start + 100);
                trackStats(batch, request('Stats', {ids: batch.join(',')}).then(data => {
                    if (!page.alive) return;
                    const stats = data.stats && typeof data.stats === 'object' ? data.stats : {};
                    batch.forEach(id => {
                        const row = stats[id] || stats[String(id)];
                        state.stats.set(id, {
                            likes: count(row && row.likes),
                            liked: Boolean(row && row.liked),
                            comments: count(row && row.comments),
                            rating: Number(row && row.rating) || 0,
                            rating_count: count(row && row.rating_count),
                            private: Boolean(row && row.private)
                        });
                    });
                    setAvailable(true);
                    setUnread(data.unread, true);
                    paint();
                }, () => {
                    page.lastIds = '';
                    if (page.alive && state.available !== true) setAvailable(false);
                }));
            }
        };
        //记下这几个编号正在取；请求结束（成功失败都算）就清掉
        const trackStats = (ids, pending) => {
            ids.forEach(id => page.statsPending.set(id, pending));
            pending.then(() => ids.forEach(id => {
                if (page.statsPending.get(id) === pending) page.statsPending.delete(id);
            }));
            return pending;
        };
        const fetchSummary = rows => {
            if (Date.now() - page.summaryAt < 15000 && rows.every(row => state.summary.has(count(row && row.id)))) {
                paint();
                return;
            }
            page.summaryAt = Date.now();
            request('AuthorSummary').then(data => {
                if (!page.alive) return;
                (Array.isArray(data.list) ? data.list : []).forEach(item => {
                    const id = count(item && item.plugin_id);
                    if (id) {
                        state.summary.set(id, {
                            likes: count(item.likes), comments: count(item.comments), open: count(item.open),
                            rating: Number(item.rating) || 0, rating_count: count(item.rating_count), unread: count(item.unread),
                            private: Boolean(item.private), grants: count(item.grants)
                        });
                    }
                });
                //商店只回有记录的插件时，其余按 0 显示
                rows.forEach(row => {
                    const id = count(row && row.id);
                    if (id && !state.summary.has(id)) state.summary.set(id, {likes: 0, comments: 0, open: 0, rating: 0, rating_count: 0, unread: 0, private: false, grants: 0});
                });
                setAvailable(true);
                paint();
                page.changed();
            }, () => {
                page.summaryAt = 0;
                if (page.alive && state.available !== true) setAvailable(false);
            });
        };

        const onVisible = () => {
            if (document.visibilityState === 'visible' && state.available === true) refreshUnread(false);
        };
        document.addEventListener('visibilitychange', onVisible);

        state.pages.add(page);
        activePage = page;
        if (scope === 'developer') refreshUnread(true);
        else if (state.available !== null) state.bells.forEach(bell => bell.sync());

        const handle = {
            meta: (item, variant) => metaPlaceholder(item && item.id, scope, variant === 'card' ? 'ss-meta--tile' : ''),
            available: () => state.available,
            //别的接口顺带给的统计（商店橱窗每个条目都带 stats）：本地还没有的才记下，不覆盖更新的数据
            prime(rows) {
                if (!page.alive || !Array.isArray(rows)) return;
                let added = false;
                rows.forEach(row => {
                    const id = count(row && row.id);
                    const stats = row && row.stats;
                    if (!id || !stats || typeof stats !== 'object' || state.stats.has(id)) return;
                    state.stats.set(id, {
                        likes: count(stats.likes),
                        liked: Boolean(stats.liked),
                        comments: count(stats.comments),
                        rating: Number(stats.rating) || 0,
                        rating_count: count(stats.rating_count),
                        private: Boolean(stats.private || row.private)
                    });
                    added = true;
                });
                if (state.available !== true) setAvailable(true);
                else if (added) paint();
            },
            loaded(response) {
                const rows = Array.isArray(response && response.data && response.data.list) ? response.data.list : [];
                if (!page.alive || Number(response && response.code) !== 200 || !rows.length) return;
                if (scope === 'developer') fetchSummary(rows);
                else fetchStats(rows);
            },
            painted: () => {
                paint();
                shell.views.forEach(view => typeof view.rowChanged === 'function' && view.rowChanged());
            },
            //place：手机版返回商店时把离开前的应用页原样打开，{top: 滚动位置}
            open: (rowOrId, opener, place) => open(rowOrId, {page: page, opener: opener, place: place}),
            //别处要显示统计时（例如今日推荐的主推卡）先确保拿到这些编号的数据；已有的不重取
            ensure(ids) {
                const list = Array.from(new Set((Array.isArray(ids) ? ids : []).map(count).filter(id => id && !state.stats.has(id))));
                if (!page.alive || scope !== 'market' || !list.length) return Promise.resolve();
                //表格第一页的统计还没开始取：把这几个编号并进那一次请求（最多等 3 秒，表格出错或太慢就自己取）
                const ride = page.statsStarted ? Promise.resolve() : new Promise(resolve => {
                    list.forEach(id => page.statsExtra.add(id));
                    page.statsWaiters.push(resolve);
                    window.setTimeout(resolve, 3000);
                });
                //这几个编号正在取的话先等它回来，再只要还缺的那几个
                return ride.then(() => Promise.all(Array.from(new Set(list.map(id => page.statsPending.get(id)).filter(Boolean))))).then(() => {
                    const want = list.filter(id => !state.stats.has(id) && !page.statsPending.has(id)).slice(0, 100);
                    if (!page.alive || !want.length) return;
                    return trackStats(want, request('Stats', {ids: want.join(',')}).then(data => {
                        if (!page.alive) return;
                        const stats = data.stats && typeof data.stats === 'object' ? data.stats : {};
                        want.forEach(id => {
                            const row = stats[id] || stats[String(id)];
                            state.stats.set(id, {
                                likes: count(row && row.likes),
                                liked: Boolean(row && row.liked),
                                comments: count(row && row.comments),
                                rating: Number(row && row.rating) || 0,
                                rating_count: count(row && row.rating_count),
                                private: Boolean(row && row.private)
                            });
                        });
                        setAvailable(true);
                        paint();
                    }, () => {
                        // 拿不到统计只是少一行评分
                    }));
                });
            },
            //这个插件目前知道的统计（开发者中心是作者汇总，含 private、grants）；还没拿到时为 null
            info(id) {
                const data = metaData(count(id), scope);
                return data ? Object.assign({}, data) : null;
            },
            //页面自己改了状态（例如切换私有、加减授权）后就地更新，不等下一次拉取
            update(id, patch) {
                const key = count(id);
                if (!key || !patch || typeof patch !== 'object') return;
                if (scope === 'developer') {
                    const current = state.summary.get(key);
                    if (!current) return;
                    state.summary.set(key, Object.assign({}, current, patch));
                    document.querySelectorAll(`.ss-meta[data-ss-meta="${key}"]`).forEach(node => paintMeta(node));
                    page.changed();
                } else {
                    patchStats(key, patch);
                }
            },
            //统计有变化时通知页面（开发者中心的概况、卡片上的未读圆点）；返回取消订阅的函数
            subscribe(fn) {
                if (typeof fn !== 'function' || !page.alive) return () => {};
                page.watchers.add(fn);
                return () => page.watchers.delete(fn);
            },
            //开发者中心：作者全部插件的点赞、评论、待处理、未读合计；作者汇总还没到时为 null
            totals() {
                if (scope !== 'developer' || !state.summary.size) return null;
                const sum = {likes: 0, comments: 0, open: 0, unread: 0, grants: 0};
                state.summary.forEach(data => {
                    Object.keys(sum).forEach(field => {
                        sum[field] += count(data && data[field]);
                    });
                });
                return sum;
            },
            destroy() {
                if (!page.alive) return;
                page.alive = false;
                page.watchers.clear();
                window.clearTimeout(page.frame);
                cardBody.removeEventListener('click', onClick);
                document.removeEventListener('visibilitychange', onVisible);
                if (router) router.destroy();
                if (page.observer) page.observer.disconnect();
                page.bells.forEach(bell => bell.destroy());
                if (header) header.classList.remove('ss-has-bell');

                state.pages.delete(page);
                if (activePage === page) {
                    activePage = null;
                    closeShell(true);
                }
            }
        };
        page.destroy = handle.destroy;
        page.onAvailability(state.available);
        //只有插件市场接链接：开发者中心的 # 是分页用的
        if (scope === 'market') {
            router = linkRouter(page);
            router.check();
        }
        return handle;
    };

    /* ---------- 样式（跟着本文件的 ?rev= 一起更新，不依赖 _material.css 的版本） ---------- */

    function ensureStyle() {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.setAttribute('data-rev', STYLE_REV);
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
        syncStyle();
    }
    function syncStyle() {
        const style = document.getElementById(STYLE_ID);
        if (style) style.media = phone() ? 'not all' : 'all';
    }

    const CSS = `
.ss,.ss-meta,.ss-bell,.ss-bellslot{
 --ss-surface:var(--md-surface,#fff);--ss-text:var(--md-on-surface,rgba(0,0,0,.87));--ss-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --ss-faint:var(--md-on-surface-dis,rgba(0,0,0,.38));--ss-line:var(--md-divider,rgba(0,0,0,.12));--ss-hover:var(--md-hover-overlay,rgba(0,0,0,.04));
 --ss-primary:var(--md-primary,#1976d2);--ss-on-primary:var(--md-on-primary,#fff);--ss-danger:var(--md-error,#d32f2f);
 --ss-warn:var(--md-warning,#ed6c02);--ss-ok:var(--md-success,#2e7d32);--ss-official:#6d4aff;--ss-exclusive:#9a6200;
 --ss-soft:color-mix(in srgb,var(--ss-text) 5%,var(--ss-surface));--ss-like:#f0284a;--ss-star:#f5a524;
 --ss-ease:cubic-bezier(.2,.8,.2,1);--ss-spring:cubic-bezier(.34,1.56,.64,1)}
:root[data-theme="dark"] .ss,:root[data-theme="dark"] .ss-meta,:root[data-theme="dark"] .ss-bell,:root[data-theme="dark"] .ss-bellslot{
 --ss-like:#ff5a78;--ss-star:#ffc145;--ss-official:#b4a2ff;--ss-exclusive:#f4c269;--ss-soft:color-mix(in srgb,var(--ss-text) 7%,var(--ss-surface))}
.ss-svg{display:inline-flex;flex:none}.ss-svg svg{width:100%;height:100%;fill:currentColor;display:block}
.ss-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}

/* 列表上的统计行 */
.ss-meta{display:flex;align-items:center;flex-wrap:wrap;gap:3px 6px;width:max-content;max-width:100%;margin:6px 0 0 6px;padding:3px 8px;border:0;border-radius:8px;
 background:transparent;color:var(--ss-muted);font:500 12px/18px var(--md-font,inherit);font-variant-numeric:tabular-nums;text-align:left;cursor:pointer;
 transition:background-color .15s ease,color .15s ease}
.ss-meta[hidden]{display:none}
.ss-meta:hover{background:var(--ss-hover);color:var(--ss-text)}
.ss-meta:focus-visible{outline:2px solid var(--ss-primary);outline-offset:1px}
.ss-meta__item{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.ss-meta__item .ss-svg{width:13px;height:13px;opacity:.72}
.ss-meta__item.is-liked{color:var(--ss-like)}.ss-meta__item.is-liked .ss-svg{opacity:1}
.ss-meta__item--star .ss-svg{color:var(--ss-star);opacity:1}
.ss-meta__sub{color:var(--ss-faint)}
.ss-meta__dot{color:var(--ss-faint)}
.ss-meta__pill{display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:9px;font-size:11px;font-weight:650;white-space:nowrap}
.ss-meta__pill--open{color:var(--ss-warn);background:color-mix(in srgb,var(--ss-warn) 12%,transparent)}
.ss-meta__pill--unread{color:var(--ss-primary);background:color-mix(in srgb,var(--ss-primary) 12%,transparent)}
.ss-meta__pill--private{gap:3px;padding:0 7px 0 5px;color:var(--ss-text);background:color-mix(in srgb,var(--ss-text) 9%,transparent)}
.ss-meta__lock{font-size:12px}
.ss-meta__pill--grants{color:var(--ss-ok);background:color-mix(in srgb,var(--ss-ok) 11%,transparent)}

.ss-meta--tile{margin:0 0 0 -8px}
.bootstrap-table.ss-ready .md-plugin{cursor:pointer;transition:box-shadow .15s ease,transform .15s ease}
.bootstrap-table.ss-ready .md-plugin:hover{transform:translateY(-1px)}
.bootstrap-table:not(.ss-ready) .ss-op{display:none!important}

/* 通知铃铛 */
.ss-has-bell{position:relative}
.ss-bellslot{position:absolute;top:-6px;right:30px}
.ss-bell{position:relative;display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 14px 0 11px;border:1px solid var(--ss-line);border-radius:12px;
 background:var(--ss-surface);color:var(--ss-muted);font:600 13px/1 var(--md-font,inherit);cursor:pointer;box-shadow:0 1px 2px rgba(16,24,40,.04);
 transition:background-color .15s ease,color .15s ease,border-color .15s ease}
.ss-bell[hidden]{display:none}
.ss-bell:hover{color:var(--ss-text);background:color-mix(in srgb,var(--ss-text) 4%,var(--ss-surface))}
.ss-bell:focus-visible{outline:2px solid var(--ss-primary);outline-offset:2px}
.ss-bell .material-icons-outlined{font-size:20px}
.ss-bell__badge{min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--ss-like);color:#fff;font-size:11px;font-weight:700;line-height:18px;
 text-align:center;font-variant-numeric:tabular-nums}
.ss-bell__badge[hidden]{display:none}
.ss-bell.is-ring .ss-bell__icon{animation:ss-ring .9s var(--ss-ease)}
@keyframes ss-ring{0%,100%{transform:rotate(0)}15%{transform:rotate(14deg)}30%{transform:rotate(-12deg)}45%{transform:rotate(8deg)}60%{transform:rotate(-5deg)}75%{transform:rotate(2deg)}}

/* 外壳 */
.ss{position:fixed;inset:0;z-index:12500;color:var(--ss-text);font-family:var(--md-font,inherit);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;text-align:left}
.ss *,.ss *::before,.ss *::after{box-sizing:border-box}
.ss-scrim{position:absolute;inset:0;background:rgba(13,17,26,.34);opacity:0;transition:opacity .22s ease}
:root[data-theme="dark"] .ss-scrim{background:rgba(0,0,0,.56)}
.ss.is-open .ss-scrim{opacity:1}
.ss-panel{position:absolute;top:12px;right:12px;bottom:12px;width:min(480px,calc(100vw - 24px));display:flex;flex-direction:column;overflow:hidden;
 background:var(--ss-surface);border:1px solid color-mix(in srgb,var(--ss-text) 9%,transparent);border-radius:22px;outline:0;
 box-shadow:0 2px 6px rgba(15,23,42,.06),0 28px 70px -24px rgba(15,23,42,.42);transform:translateX(calc(100% + 24px));
 transition:transform .26s var(--ss-ease)}
:root[data-theme="dark"] .ss-panel{box-shadow:0 28px 70px -20px rgba(0,0,0,.8)}
.ss.is-open .ss-panel{transform:none}
.ss[data-mode="sheet"] .ss-panel{top:calc(var(--admin-mobile-offset-top,0px) + max(env(safe-area-inset-top),10px));right:0;bottom:auto;left:0;width:auto;
 height:calc(var(--admin-mobile-vh,100dvh) - max(env(safe-area-inset-top),10px));border-radius:22px 22px 0 0;border-bottom:0;transform:translateY(105%)}
.ss[data-mode="sheet"].is-open .ss-panel{transform:none}
.ss-panel.is-dragging{transition:none}
.ss-grab{display:none}
.ss[data-mode="sheet"] .ss-grab{display:block;flex:none;width:38px;height:5px;margin:8px auto 0;border-radius:3px;background:color-mix(in srgb,var(--ss-text) 18%,transparent)}
.ss-head{flex:none;display:flex;align-items:center;gap:4px;min-height:58px;padding:9px 10px 9px 20px;border-bottom:1px solid transparent;transition:border-color .2s ease;touch-action:none}
.ss[data-mode="sheet"] .ss-head{min-height:52px;padding:4px 8px 6px 16px}
.ss-panel.is-scrolled .ss-head{border-bottom-color:var(--ss-line)}
.ss-back:not([hidden])+.ss-head__title{margin-left:2px}
.ss-back:not([hidden]){margin-left:-12px}
.ss-head__title{flex:1;min-width:0;margin:0;font-size:15.5px;font-weight:700;line-height:1.3;letter-spacing:-.005em;color:var(--ss-text);overflow:hidden;
 text-overflow:ellipsis;white-space:nowrap;transition:opacity .18s ease,transform .18s ease}
.ss-head__title.is-quiet:not(.is-shown){opacity:0;transform:translateY(4px)}
.ss-head__tools{display:flex;align-items:center;gap:4px}
.ss-iconbtn{flex:none;display:grid;place-items:center;width:40px;height:40px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--ss-muted);cursor:pointer;
 transition:background-color .15s ease,color .15s ease}
.ss-iconbtn[hidden]{display:none}
.ss-iconbtn:hover{background:var(--ss-hover);color:var(--ss-text)}
.ss-iconbtn:focus-visible,.ss-btn:focus-visible,.ss-act:focus-visible,.ss-chip:focus-visible,.ss-seg__btn:focus-visible,.ss-like:focus-visible,.ss-pill:focus-visible,
.ss-mine__star:focus-visible,.ss-expand:focus-visible,.ss-link:focus-visible,.ss-n:focus-visible,.ss-send:focus-visible,.ss-notes__summary:focus-visible{outline:2px solid var(--ss-primary);outline-offset:2px}
.ss-iconbtn .material-icons-outlined{font-size:22px}
.ss-iconbtn--sm{width:28px;height:28px}.ss-iconbtn--sm .material-icons-outlined{font-size:17px}
.ss-stage{position:relative;flex:1;min-height:0;display:flex}
.ss-view{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;transition:opacity .2s ease,transform .22s var(--ss-ease)}
.ss-view[hidden]{display:none}
.ss-view.is-entering{opacity:0;transform:translateX(18px)}
.ss-scroll{position:relative;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:2px 20px 28px;scrollbar-width:thin}
.ss-engage[hidden],.ss-composer[hidden]{display:none}
.ss[data-mode="sheet"] .ss-scroll{padding:0 16px 24px}

/* 顶部信息 */
.ss-hero{padding:0 0 18px}
.ss-hero__top{display:flex;align-items:center;gap:14px}
.ss-hero__icon{position:relative;flex:none;display:grid;place-items:center;width:58px;height:58px;overflow:hidden;border-radius:15px;background:var(--ss-soft);color:var(--ss-faint);
 box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ss-text) 6%,transparent)}
.ss-hero__icon img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.ss-hero__id{min-width:0;flex:1}
.ss-hero__name{margin:0;font-size:17px;font-weight:700;line-height:1.35;letter-spacing:-.01em;color:var(--ss-text);overflow-wrap:anywhere;text-spacing-trim:trim-start}
.ss-hero__by{display:flex;align-items:center;gap:6px;margin-top:4px;min-height:20px;font-size:12.5px;color:var(--ss-muted)}
.ss-hero__author{display:inline-flex;align-items:center;gap:6px;min-width:0}
.ss-hero__author-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:isolate}
.ss-hero__facts{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:14px;font-size:12px;color:var(--ss-muted);font-variant-numeric:tabular-nums}
.ss-hero__meta{margin-left:4px;white-space:nowrap}
.ss-hero__meta:first-child{margin-left:0}
.ss-price{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:7px;font-size:12px;font-weight:700;color:var(--ss-danger);
 background:color-mix(in srgb,var(--ss-danger) 9%,transparent)}
.ss-price--free{color:var(--ss-ok);background:color-mix(in srgb,var(--ss-ok) 11%,transparent)}
.ss-price--group{font-weight:600;color:var(--ss-ok);background:color-mix(in srgb,var(--ss-ok) 9%,transparent)}
.ss-price--exclusive{gap:4px;color:var(--ss-exclusive);background:color-mix(in srgb,var(--ss-exclusive) 12%,transparent)}
.ss-price--exclusive .material-icons-outlined{font-size:15px}
.ss-hero__desc{max-width:68ch;margin:14px 0 0;font-size:14px;line-height:1.8;color:var(--ss-text);white-space:pre-line;overflow-wrap:anywhere;word-break:break-word}
.ss-buy{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;margin-top:16px;padding:14px 14px 14px 16px;border:1px solid var(--ss-line);border-radius:16px;background:var(--ss-soft)}
.ss-buy__price{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;flex:1 1 auto;min-width:0}
.ss-buy__amount{font-size:21px;font-weight:780;line-height:1.2;letter-spacing:-.01em;color:var(--ss-text);font-variant-numeric:tabular-nums;white-space:nowrap}
.ss-buy__amount--free{color:var(--ss-ok)}
.ss-buy__amount--owned{display:inline-flex;align-items:center;gap:6px;font-size:15px;font-weight:700;color:var(--ss-muted)}
.ss-buy__amount--owned .material-icons-outlined{font-size:19px;color:var(--ss-ok)}
.ss-buy__amount--exclusive{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px 0 9px;border-radius:9px;font-size:14.5px;font-weight:760;
 color:var(--ss-exclusive);background:color-mix(in srgb,var(--ss-exclusive) 13%,transparent)}
.ss-buy__amount--exclusive .material-icons-outlined{font-size:18px}
.ss-buy__tags{display:inline-flex;flex-wrap:wrap;gap:6px}
.ss-buy__acts{display:flex;align-items:center;gap:8px;margin-left:auto}
.ss-buy .ss-btn{height:38px;padding:0 18px;font-size:13.5px}
.ss-btn--outline{background:var(--ss-surface);color:var(--ss-text);box-shadow:inset 0 0 0 1px var(--ss-line);text-decoration:none}
.ss-btn--outline:hover{background:var(--ss-hover);color:var(--ss-text)}
.ss-buy__cta--buy{background:var(--ss-primary);color:var(--ss-on-primary)}
.ss-buy__cta--install{background:color-mix(in srgb,var(--ss-primary) 13%,var(--ss-surface));color:var(--ss-primary)}
.ss-buy__cta--update{background:color-mix(in srgb,var(--ss-warn) 16%,var(--ss-surface));color:color-mix(in srgb,var(--ss-warn) 78%,var(--ss-text))}
.ss-buy__cta--installed{background:var(--ss-surface);color:var(--ss-muted);box-shadow:inset 0 0 0 1px var(--ss-line);cursor:default}
.ss-buy__cta:not(.ss-buy__cta--installed):hover{filter:brightness(1.06)}
.ss-buy .ss-btn:focus-visible{outline:2px solid var(--ss-primary);outline-offset:2px}
.ss[data-mode="sheet"] .ss-buy__acts{flex:1 1 100%;margin-left:0}
.ss[data-mode="sheet"] .ss-buy__acts .ss-btn{flex:1 1 0;height:44px}
.ss-notes{margin-top:12px;border-radius:12px;background:var(--ss-soft)}
.ss-notes__summary{display:flex;align-items:center;gap:6px;padding:9px 12px;border-radius:12px;font-size:12.5px;font-weight:650;color:var(--ss-text);cursor:pointer;list-style:none;user-select:none}
.ss-notes__summary::-webkit-details-marker{display:none}
.ss-notes__chevron{font-size:18px;color:var(--ss-muted);transform:rotate(-90deg);transition:transform .18s ease}
.ss-notes[open] .ss-notes__chevron{transform:none}
.ss-notes__ver{margin-left:auto;font-weight:500;color:var(--ss-faint);font-variant-numeric:tabular-nums}
.ss-notes__body{padding:0 14px 12px 36px;font-size:12.5px;line-height:1.7;color:var(--ss-muted);white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto}
.ss-inline-error{display:flex;align-items:center;gap:8px;margin-top:12px;padding:10px 12px;border-radius:12px;font-size:12.5px;color:var(--ss-danger);
 background:color-mix(in srgb,var(--ss-danger) 8%,transparent)}
.ss-inline-error span:not(.material-icons-outlined){flex:1}
.ss-inline-error .material-icons-outlined{font-size:18px}

/* 点赞与评分 */
.ss-engage{display:grid;grid-template-columns:auto minmax(0,1fr);margin:0 0 6px;border:1px solid var(--ss-line);border-radius:18px;overflow:hidden}
.ss-engage__acts{display:flex;flex-direction:column;justify-content:center;gap:8px;padding:14px;border-right:1px solid var(--ss-line)}
.ss-engage__rate{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:16px;min-width:0;padding:14px 16px}
.ss-engage__skel{grid-column:1/-1;display:grid;grid-template-columns:96px 1fr;grid-template-rows:auto auto;gap:8px 16px;padding:16px}
.ss-engage__skel .ss-skel__block{grid-column:2;grid-row:1/3;height:78px;border-radius:12px}
.ss-like,.ss-pill{position:relative;display:inline-flex;align-items:center;gap:8px;height:38px;min-width:96px;padding:0 14px 0 11px;border:1px solid var(--ss-line);
 border-radius:999px;background:var(--ss-surface);color:var(--ss-text);font:650 13.5px/1 var(--md-font,inherit);font-variant-numeric:tabular-nums;cursor:pointer;
 transition:background-color .15s ease,border-color .15s ease,color .15s ease,transform .12s ease}
.ss-like:hover,.ss-pill:hover{background:var(--ss-hover)}
.ss-like:active,.ss-pill:active{transform:scale(.96)}
.ss-pill .ss-svg{width:19px;height:19px;color:var(--ss-muted)}
.ss-like__heart{position:relative;display:grid;place-items:center;width:20px;height:20px;color:var(--ss-muted)}
.ss-like__heart .ss-svg{grid-area:1/1;width:20px;height:20px}
.ss-like__on{opacity:0;transform:scale(.4);transition:opacity .15s ease,transform .2s var(--ss-spring)}
.ss-like[aria-pressed="true"]{color:var(--ss-like);border-color:color-mix(in srgb,var(--ss-like) 32%,transparent);background:color-mix(in srgb,var(--ss-like) 7%,var(--ss-surface))}
.ss-like[aria-pressed="true"] .ss-like__heart{color:var(--ss-like)}
.ss-like[aria-pressed="true"] .ss-like__on{opacity:1;transform:none}
.ss-like[aria-pressed="true"] .ss-like__off{opacity:0}
.ss-like__heart::before,.ss-like__heart::after{content:"";position:absolute;left:50%;top:50%;pointer-events:none;opacity:0}
.ss-like__heart::before{width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:2px solid var(--ss-like)}
.ss-like__heart::after{width:4px;height:4px;margin:-2px 0 0 -2px;border-radius:50%;
 box-shadow:0 -15px 0 var(--ss-like),13px -8px 0 var(--ss-star),13px 8px 0 var(--ss-like),0 15px 0 var(--ss-star),-13px 8px 0 var(--ss-like),-13px -8px 0 var(--ss-star)}
.ss-like.is-pop .ss-like__on{animation:ss-pop .5s var(--ss-spring)}
.ss-like.is-pop .ss-like__heart::before{animation:ss-ring-burst .5s var(--ss-ease)}
.ss-like.is-pop .ss-like__heart::after{animation:ss-spark .6s var(--ss-ease)}
@keyframes ss-pop{0%{transform:scale(.3)}50%{transform:scale(1.32)}100%{transform:scale(1)}}
@keyframes ss-ring-burst{0%{opacity:.9;transform:scale(.2)}100%{opacity:0;transform:scale(1.25)}}
@keyframes ss-spark{0%{opacity:0;transform:scale(.4)}25%{opacity:1}100%{opacity:0;transform:scale(1.35)}}
.ss-rate__summary{display:grid;justify-items:start;gap:5px}
.ss-rate__score{font-size:34px;font-weight:760;line-height:1;letter-spacing:-.03em;color:var(--ss-text);font-variant-numeric:tabular-nums}
.ss-rate__summary.is-empty .ss-rate__score{color:var(--ss-faint)}
.ss-rate__count{font-size:11.5px;color:var(--ss-muted);white-space:nowrap}
.ss-stars{position:relative;display:inline-flex;flex:none;line-height:0;vertical-align:middle}
.ss-stars__base,.ss-stars__fill{display:inline-flex;gap:1px}
.ss-stars__base{color:color-mix(in srgb,var(--ss-text) 15%,transparent)}
.ss-stars__fill{position:absolute;top:0;left:0;bottom:0;overflow:hidden;color:var(--ss-star);white-space:nowrap}
.ss-stars .ss-svg{width:13px;height:13px}
.ss-stars--xs .ss-svg{width:11px;height:11px}
.ss-bars{display:grid;gap:4px;min-width:0}
.ss-bar{display:grid;grid-template-columns:10px minmax(0,1fr);align-items:center;gap:8px;font-size:10.5px;line-height:1;color:var(--ss-faint);font-variant-numeric:tabular-nums}
.ss-bar__track{height:6px;overflow:hidden;border-radius:3px;background:var(--ss-soft)}
.ss-bar__fill{display:block;height:100%;border-radius:inherit;background:var(--ss-star);transition:width .6s var(--ss-ease)}
.ss-mine{grid-column:1/-1;display:flex;align-items:center;gap:10px;padding:8px 10px 8px 16px;border-top:1px solid var(--ss-line);font-size:12.5px;color:var(--ss-muted)}
.ss-mine__label{white-space:nowrap}
.ss-mine__stars{display:inline-flex;gap:0}
.ss-mine__star{display:grid;place-items:center;width:34px;height:34px;padding:0;border:0;border-radius:10px;background:transparent;
 color:color-mix(in srgb,var(--ss-text) 17%,transparent);cursor:pointer;transition:color .12s ease,transform .15s var(--ss-spring)}
.ss-mine__star .ss-svg{width:23px;height:23px}
.ss-mine__star.is-on{color:var(--ss-star)}
.ss-mine__star:hover{transform:scale(1.14)}
.ss-mine__star:active{transform:scale(.92)}
.ss-link{margin-left:auto;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:var(--ss-muted);font:600 12px/1.4 var(--md-font,inherit);cursor:pointer}
.ss-link:hover:not(:disabled){color:var(--ss-text);background:var(--ss-hover)}
.ss-link[hidden]{display:none}
.ss-link:disabled{opacity:.45;cursor:default}
.ss-link--head{margin:0 2px 0 0;padding:6px 10px;color:var(--ss-primary)}

/* 评论区 */
.ss-thread{position:relative}
.ss-thread__bar{position:sticky;top:-2px;z-index:3;display:flex;align-items:center;gap:12px;margin:0 -20px;padding:16px 20px 10px;background:var(--ss-surface);
 border-bottom:1px solid transparent;transition:border-color .2s ease}
.ss[data-mode="sheet"] .ss-thread__bar{margin:0 -16px;padding:14px 16px 10px}
.ss-thread__bar.is-stuck{border-bottom-color:var(--ss-line)}
.ss-thread__title{display:flex;align-items:baseline;gap:7px;margin:0;font-size:15.5px;font-weight:720;color:var(--ss-text)}
.ss-thread__count{font-size:13px;font-weight:600;color:var(--ss-faint);font-variant-numeric:tabular-nums}
.ss-seg{display:inline-flex;margin-left:auto;padding:3px;border-radius:11px;background:var(--ss-soft)}
.ss-seg__btn{height:28px;padding:0 13px;border:0;border-radius:8px;background:transparent;color:var(--ss-muted);font:650 12.5px/1 var(--md-font,inherit);cursor:pointer;
 transition:background-color .15s ease,color .15s ease,box-shadow .15s ease}
.ss-seg__btn[aria-selected="true"]{background:var(--ss-surface);color:var(--ss-text);box-shadow:0 1px 2px rgba(15,23,42,.08),0 0 0 1px color-mix(in srgb,var(--ss-text) 5%,transparent)}
.ss-kinds{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 6px}
.ss-chip{display:inline-flex;align-items:center;height:30px;padding:0 13px;border:1px solid var(--ss-line);border-radius:999px;background:transparent;color:var(--ss-muted);
 font:600 12.5px/1 var(--md-font,inherit);cursor:pointer;transition:background-color .15s ease,border-color .15s ease,color .15s ease}
.ss-chip:hover{background:var(--ss-hover);color:var(--ss-text)}
.ss-chip[aria-pressed="true"],.ss-chip[aria-checked="true"]{border-color:color-mix(in srgb,var(--ss-primary) 34%,transparent);color:var(--ss-primary);
 background:color-mix(in srgb,var(--ss-primary) 10%,transparent)}
.ss-chip--sm{height:26px;padding:0 11px;font-size:12px}
.ss-list{margin:0;padding:0;list-style:none}
.ss-c{display:grid;grid-template-columns:36px minmax(0,1fr);gap:12px;margin:0 -12px;padding:12px;border-radius:16px;transition:background-color .3s ease}
.ss-c--reply{grid-template-columns:26px minmax(0,1fr);gap:10px;margin:0 -10px;padding:8px 10px;border-radius:12px}
.ss-c.is-new{animation:ss-glow 2.4s var(--ss-ease)}
.ss-c.is-focus{background:color-mix(in srgb,var(--ss-primary) 8%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ss-primary) 22%,transparent);
 transition:background-color .3s ease,box-shadow .3s ease}
.ss-c.is-focus-out{transition:background-color .9s ease,box-shadow .9s ease}
@keyframes ss-glow{0%,35%{background:color-mix(in srgb,var(--ss-primary) 11%,transparent)}100%{background:transparent}}
.ss-c.is-leaving{overflow:hidden;opacity:0;padding-top:0;padding-bottom:0;transition:height .22s var(--ss-ease),opacity .18s ease,padding .22s var(--ss-ease)}
.ss-av{--pf-size:36px}
.ss-av--sm{--pf-size:26px}
.ss-av--xs{--pf-size:18px}
.ss-av--plain{display:grid;place-items:center;flex:none;width:var(--pf-size);height:var(--pf-size);border-radius:50%;font-size:calc(var(--pf-size) * .4);font-weight:700;
 line-height:1;user-select:none;background:hsl(var(--h,210) 72% 93%);color:hsl(var(--h,210) 46% 34%)}
:root[data-theme="dark"] .ss-av--plain{background:hsl(var(--h,210) 28% 25%);color:hsl(var(--h,210) 75% 82%)}
.ss-av--plain.ss-av--official{background:color-mix(in srgb,var(--ss-official) 14%,transparent);color:var(--ss-official)}
.ss-av--plain.ss-av--official .material-icons-outlined{font-size:calc(var(--pf-size) * .56)}
.ss-c.is-hidden>.ss-av{opacity:.5}
.ss-c__main{min-width:0}
.ss-c__head{display:flex;align-items:center;flex-wrap:wrap;gap:2px 6px;min-height:20px;font-size:13px;line-height:20px}
.ss-c__name{max-width:100%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650;color:var(--ss-text);unicode-bidi:isolate}
.ss-c__name.is-official{color:var(--ss-official)}
.ss-c__verified{font-size:15px;color:var(--ss-official);margin-left:-3px}
.ss-c--reply .ss-c__head{font-size:12.5px}
.ss-c__foot{display:flex;align-items:center;flex-wrap:wrap;gap:0 2px;min-height:26px;margin-top:3px}
.ss-c__time{margin-right:6px;font-size:12px;color:var(--ss-faint);font-variant-numeric:tabular-nums;white-space:nowrap}
.ss-badge{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:6px;font-size:10.5px;font-weight:700;line-height:1;white-space:nowrap}
.ss-badge--author{color:var(--ss-primary);background:color-mix(in srgb,var(--ss-primary) 12%,transparent)}
.ss-badge--official{gap:2px;padding:0 6px 0 4px;color:var(--ss-official);background:color-mix(in srgb,var(--ss-official) 12%,transparent)}
.ss-badge--official .ss-badge__icon{font-size:12px;line-height:1}
.ss-badge--me{color:var(--ss-muted);background:var(--ss-soft)}
.ss-badge--ent{position:relative;gap:2px;padding:0 7px 0 4px;overflow:hidden;color:#fff;letter-spacing:.02em;background:linear-gradient(135deg,#2f2380 0%,#4c35c4 52%,#7b55f0 100%);box-shadow:inset 0 0 0 1px rgba(255,255,255,.16),0 1px 2px rgba(47,35,128,.28)}
.ss-badge--ent::after{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.28) 48%,transparent 66%);transform:translateX(-120%);pointer-events:none}
.ss-c__head:hover .ss-badge--ent::after{transform:translateX(120%);transition:transform .9s cubic-bezier(.2,.7,.2,1)}
.ss-badge--ent .ss-badge__crown{font-size:12px;line-height:1;color:#f7d77c;filter:drop-shadow(0 0 2px rgba(247,215,124,.35))}
@media (prefers-reduced-motion:reduce){.ss-c__head:hover .ss-badge--ent::after{transition:none;transform:translateX(-120%)}}
.ss-badge--private{gap:2px;padding:0 6px 0 4px;color:var(--ss-text);background:color-mix(in srgb,var(--ss-text) 9%,transparent)}
.ss-badge--private .material-icons-outlined{font-size:12px}
.ss-c__tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}
.ss-tag{display:inline-flex;align-items:center;gap:3px;height:20px;padding:0 7px;border-radius:6px;font-size:11px;font-weight:650;line-height:1;white-space:nowrap}
.ss-tag .material-icons-outlined{font-size:13px}
.ss-tag--pin{color:var(--ss-primary);background:color-mix(in srgb,var(--ss-primary) 10%,transparent)}
.ss-tag--kind1{color:var(--ss-danger);background:color-mix(in srgb,var(--ss-danger) 10%,transparent)}
.ss-tag--kind2{color:#b45309;background:rgba(245,158,11,.14)}
:root[data-theme="dark"] .ss-tag--kind2{color:#fbbf24;background:rgba(251,191,36,.14)}
.ss-tag--done{color:var(--ss-ok);background:color-mix(in srgb,var(--ss-ok) 11%,transparent)}
.ss-tag--hidden{color:var(--ss-warn);background:color-mix(in srgb,var(--ss-warn) 11%,transparent);white-space:normal;height:auto;min-height:20px;padding:3px 7px}
.ss-c__body{margin-top:4px;font-size:14px;line-height:1.65;color:var(--ss-text);white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;unicode-bidi:plaintext}
.ss-c--reply .ss-c__body{margin-top:2px;font-size:13.5px}
.ss-c.is-hidden>.ss-c__main>.ss-c__body{color:var(--ss-muted)}
.ss-replyto{color:var(--ss-muted)}.ss-replyto b{font-weight:600;color:var(--ss-text);unicode-bidi:isolate}
.ss-c__actions{display:flex;flex-wrap:wrap;gap:0}
.ss-c__actions[hidden]{display:none}
.ss-act{display:inline-flex;align-items:center;height:26px;padding:0 7px;border:0;border-radius:7px;background:transparent;color:var(--ss-muted);
 font:600 12px/1 var(--md-font,inherit);cursor:pointer;transition:background-color .15s ease,color .15s ease}
.ss-act:hover:not(:disabled){background:var(--ss-hover);color:var(--ss-text)}
.ss-act--danger:hover:not(:disabled){color:var(--ss-danger);background:color-mix(in srgb,var(--ss-danger) 8%,transparent)}
.ss-act:disabled{opacity:.5;cursor:default}
.ss-confirm{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:8px;padding:8px 8px 8px 12px;border-radius:12px;font-size:12.5px;
 color:var(--ss-text);background:color-mix(in srgb,var(--ss-danger) 7%,transparent)}
.ss-confirm[hidden]{display:none}
.ss-confirm__text{flex:1;min-width:8em}
.ss-replies{display:grid;gap:2px;margin:8px 0 0;padding:0;list-style:none}
.ss-replies[hidden]{display:none}
.ss-c__more[hidden]{display:none}
.ss-expand{display:inline-flex;align-items:center;gap:6px;height:30px;margin-top:4px;padding:0 6px 0 0;border:0;background:transparent;color:var(--ss-muted);
 font:650 12.5px/1 var(--md-font,inherit);cursor:pointer}
.ss-expand::before{content:"";width:22px;height:1px;background:var(--ss-line)}
.ss-expand:hover{color:var(--ss-text)}
.ss-expand .material-icons-outlined{font-size:18px}
.ss-expand.is-loading{cursor:default}
.ss-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 14px;border:0;border-radius:999px;
 font:650 12.5px/1 var(--md-font,inherit);white-space:nowrap;cursor:pointer;transition:background-color .15s ease,color .15s ease,filter .15s ease,opacity .15s ease}
.ss-btn .material-icons-outlined{font-size:17px}
.ss-btn--ghost{background:transparent;color:var(--ss-muted)}.ss-btn--ghost:hover{background:var(--ss-hover);color:var(--ss-text)}
.ss-btn--tonal{background:color-mix(in srgb,var(--ss-primary) 11%,transparent);color:var(--ss-primary)}.ss-btn--tonal:hover{filter:brightness(1.04)}
.ss-btn--danger{background:var(--ss-danger);color:#fff}.ss-btn--danger:hover{filter:brightness(1.06)}
.ss-btn--primary{background:var(--ss-primary);color:var(--ss-on-primary)}.ss-btn--primary:hover{filter:brightness(1.06)}
.ss-btn:disabled{opacity:.5;cursor:default;filter:none}
.ss-foot{min-height:8px;padding:6px 0 0}
.ss-foot__more{display:flex;margin:8px auto 0}
.ss-foot__end{padding:18px 0 6px;text-align:center;font-size:12px;color:var(--ss-faint)}
.ss-foot__spin,.ss-foot__retry{display:flex;align-items:center;justify-content:center;gap:10px;padding:16px 0;font-size:12.5px;color:var(--ss-muted)}
.ss-spinner{width:16px;height:16px;border-radius:50%;border:2px solid color-mix(in srgb,var(--ss-text) 14%,transparent);border-top-color:var(--ss-primary);animation:ss-spin .8s linear infinite}
@keyframes ss-spin{to{transform:rotate(360deg)}}
.ss-state{display:grid;justify-items:center;gap:6px;padding:40px 12px 28px;text-align:center;font-size:13px;color:var(--ss-muted)}
.ss-state strong{font-size:14px;font-weight:650;color:var(--ss-text)}
.ss-state span:not(.material-icons-outlined){max-width:30em;font-size:12.5px;line-height:1.6}
.ss-state .ss-btn{margin-top:8px}
.ss-state__icon{font-size:34px;color:var(--ss-faint);margin-bottom:2px}
.ss-skeleton{display:grid;gap:4px}
.ss-skel{display:grid;grid-template-columns:36px minmax(0,1fr);gap:12px;padding:12px 0}
.ss-skel__lines{display:grid;gap:8px;padding-top:2px}
.ss-skel__av,.ss-skel__line,.ss-skel__pill,.ss-skel__block{display:block;background:linear-gradient(90deg,var(--ss-soft) 0%,color-mix(in srgb,var(--ss-text) 9%,var(--ss-surface)) 50%,var(--ss-soft) 100%);
 background-size:200% 100%;animation:ss-shimmer 1.3s linear infinite}
.ss-skel__av{width:36px;height:36px;border-radius:50%}
.ss-skel__line{height:10px;border-radius:5px}
.ss-skel__line--short{width:34%}.ss-skel__line--mid{width:62%}
.ss-hero__by .ss-skel__line--short{width:96px}
.ss-skel__pill{height:38px;border-radius:999px}
@keyframes ss-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}

/* 输入框 */
.ss-composer{position:relative;flex:none;padding:10px 16px max(10px,env(safe-area-inset-bottom));border-top:1px solid var(--ss-line);background:var(--ss-surface)}
.ss-compose__ctx{display:flex;align-items:center;gap:6px;margin:0 0 8px;padding:0 2px 0 4px;font-size:12.5px;color:var(--ss-muted)}
.ss-compose__ctx[hidden],.ss-compose__kinds[hidden]{display:none}
.ss-compose__ctxicon{font-size:16px}
.ss-compose__ctxtext{flex:1;display:flex;align-items:center;gap:6px;min-width:0;white-space:nowrap}
.ss-compose__ctxverb{flex:none}
.ss-compose__ctxtext b{min-width:0;overflow:hidden;text-overflow:ellipsis;font-weight:650;color:var(--ss-text);unicode-bidi:isolate}
.ss-compose__kinds{display:flex;gap:6px;margin:0 0 8px}
.ss-compose__box{position:relative;display:flex;flex-wrap:wrap;align-items:flex-end;gap:0 8px;min-height:48px;padding:6px 6px 6px 16px;border:1px solid transparent;border-radius:24px;background:var(--ss-soft);
 transition:border-color .15s ease,background-color .15s ease,box-shadow .15s ease}
.ss-compose__box:focus-within{border-color:color-mix(in srgb,var(--ss-primary) 45%,transparent);background:var(--ss-surface);
 box-shadow:0 0 0 3px color-mix(in srgb,var(--ss-primary) 13%,transparent)}
.ss-compose__box.is-disabled{align-items:center}
.ss-compose__ghost{font-size:13px;color:var(--ss-faint)}
.ss-compose__input{flex:1 1 160px;min-width:0;height:34px;max-height:168px;margin:0;padding:6px 0;border:0;outline:0;resize:none;background:transparent;color:var(--ss-text);
 font:400 14px/22px var(--md-font,inherit);overflow-y:auto;overscroll-behavior:contain;box-shadow:none}
.ss-compose__input::placeholder{color:var(--ss-faint)}
.ss-send{flex:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:var(--ss-primary);color:var(--ss-on-primary);cursor:pointer;
 transition:transform .15s var(--ss-spring),opacity .15s ease,filter .15s ease}
.ss-send .ss-svg{width:18px;height:18px;margin-left:2px}
.ss-send:hover:not(:disabled){filter:brightness(1.07)}
.ss-send:active:not(:disabled){transform:scale(.92)}
.ss-send:disabled{opacity:.32;cursor:default}
.ss-send.is-busy .ss-svg{animation:ss-fly .9s var(--ss-ease) infinite}
@keyframes ss-fly{0%{transform:translateX(0);opacity:1}50%{transform:translateX(6px);opacity:0}51%{transform:translateX(-6px);opacity:0}100%{transform:translateX(0);opacity:1}}
.ss-send.is-waiting{opacity:1;cursor:progress}
.ss-send.is-waiting .ss-svg{opacity:0}
.ss-send.is-waiting::after{content:"";position:absolute;width:18px;height:18px;border-radius:50%;border:2px solid color-mix(in srgb,var(--ss-on-primary) 35%,transparent);
 border-top-color:var(--ss-on-primary);animation:ss-spin .8s linear infinite}
.ss-send{position:relative}
.ss-compose__bar{display:flex;align-items:center;gap:2px;min-height:36px;margin-top:4px;padding:0 6px 0 2px;font-size:11.5px;color:var(--ss-faint)}
.ss-tool{position:relative;flex:none;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--ss-muted);cursor:pointer;
 transition:background-color .15s ease,color .15s ease}
.ss-tool::before{content:"";position:absolute;inset:-2px;border-radius:50%}
.ss-tool .material-icons-outlined{font-size:21px}
.ss-tool:hover{background:var(--ss-hover);color:var(--ss-text)}
.ss-tool[aria-expanded="true"]{color:var(--ss-primary);background:color-mix(in srgb,var(--ss-primary) 10%,transparent)}
.ss-tool[aria-disabled="true"]{opacity:.4;cursor:default;background:transparent}
.ss-tool:focus-visible{outline:2px solid var(--ss-primary);outline-offset:1px}
.ss[data-mode="sheet"] .ss-tool{width:40px;height:40px}
.ss[data-mode="sheet"] .ss-tool::before{inset:0}
.ss-hint{flex:1;min-width:0;margin-left:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:color .15s ease}
.ss-hint.is-wait{color:var(--ss-primary);font-weight:600}
.ss-count{flex:none;margin-left:auto;font-variant-numeric:tabular-nums;transition:color .15s ease}
.ss-drop{position:absolute;inset:-1px;z-index:2;display:none;align-items:center;justify-content:center;gap:8px;border-radius:inherit;font-size:13px;font-weight:650;
 color:var(--ss-primary);background:color-mix(in srgb,var(--ss-primary) 9%,var(--ss-surface));box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ss-primary) 55%,transparent);pointer-events:none}
.ss-drop .material-icons-outlined{font-size:20px}
.ss-composer.is-drop .ss-drop{display:flex}
.ss-composer.is-drop .ss-compose__box{min-height:72px}
.ss-count.is-near{color:var(--ss-warn)}.ss-count.is-over{color:var(--ss-danger);font-weight:700}
.ss-locked{display:flex;align-items:center;gap:10px;min-height:48px;padding:6px 6px 6px 14px;border-radius:16px;background:var(--ss-soft);font-size:13px;color:var(--ss-muted)}
.ss-locked__icon{font-size:19px;color:var(--ss-faint)}
.ss-locked__text{flex:1;min-width:0;margin:0;line-height:1.5}
.ss-locked.is-muted{background:color-mix(in srgb,var(--ss-warn) 9%,var(--ss-surface));color:var(--ss-text)}
.ss-locked.is-muted .ss-locked__icon{color:var(--ss-warn)}
.ss-locked.is-nudge{animation:ss-nudge .45s var(--ss-ease)}
@keyframes ss-nudge{0%,100%{transform:none}20%{transform:translateX(-4px)}45%{transform:translateX(4px)}70%{transform:translateX(-2px)}}

/* 通知 */
.ss-scroll--notices{padding-top:4px}
.ss-ngroup+.ss-ngroup{margin-top:14px}
.ss-ngroup__title{display:flex;align-items:center;gap:8px;margin:6px 0 4px;font-size:12px;font-weight:700;letter-spacing:.02em;color:var(--ss-muted)}
.ss-ngroup__count{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;border-radius:9px;font-size:10.5px;color:#fff;background:var(--ss-like)}
.ss-nlist{display:grid;gap:2px;margin:0;padding:0;list-style:none}
.ss-n{display:grid;grid-template-columns:36px minmax(0,1fr) 8px;gap:12px;width:calc(100% + 24px);margin:0 -12px;padding:10px 12px;border:0;border-radius:16px;
 background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color .15s ease}
.ss-n:hover{background:var(--ss-hover)}
.ss-n__main{display:grid;gap:3px;min-width:0}
.ss-n__line{display:flex;align-items:center;gap:6px;min-width:0;font-size:13px;line-height:20px;color:var(--ss-muted)}
.ss-n__actor{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650;color:var(--ss-text);unicode-bidi:isolate}
.ss-n__line>.ss-badge{flex:none}
.ss-n__actor.is-official{color:var(--ss-official)}
.ss-n__verb{flex:none;white-space:nowrap}
.ss-n__summary{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font-size:13.5px;line-height:1.55;color:var(--ss-text);
 white-space:pre-line;overflow-wrap:anywhere;unicode-bidi:plaintext}
.ss-n__meta{display:flex;align-items:center;gap:6px;min-width:0;font-size:11.5px;color:var(--ss-faint)}
.ss-n__picon{position:relative;flex:none;display:grid;place-items:center;width:16px;height:16px;overflow:hidden;border-radius:4px;background:var(--ss-soft)}
.ss-n__picon .material-icons-outlined{font-size:12px}
.ss-n__picon img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.ss-n__plugin{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ss-muted)}
.ss-n__time{white-space:nowrap;font-variant-numeric:tabular-nums}
.ss-n__dot{align-self:center;width:8px;height:8px;border-radius:50%;background:transparent}
.ss-n.is-unread .ss-n__dot{background:var(--ss-like)}
.ss-n:not(.is-unread) .ss-n__summary{color:var(--ss-muted)}

@media (prefers-reduced-motion:reduce){
 .ss-panel{transition:opacity .16s linear;transform:none!important;opacity:0}
 .ss.is-open .ss-panel{opacity:1}
 .ss *,.ss-meta,.ss-bell,.ss-bell *{animation:none!important}
 .ss-view{transition:none}
 .ss-bar__fill{transition:none}
}
`;

    /* ---------- 对外接口 ---------- */

    const dispose = () => {
        closeShell(true);
        Array.from(state.pages).forEach(page => {
            if (typeof page.destroy === 'function') page.destroy();
        });
        Array.from(state.bells).forEach(bell => bell.destroy());
        state.pages.clear();
        activePage = null;
        if (typeof $ !== 'undefined') $(document).off(NS);
        window.removeEventListener(UNREAD_EVENT, onUnreadEvent);
        LAYOUT_EVENTS.forEach(type => document.removeEventListener(type, syncStyle));
        if (unreadLink.channel) {
            try {
                unreadLink.channel.close();
            } catch (error) {
                // 已关闭
            }
            unreadLink.channel = null;
        }
    };

    window.addEventListener(UNREAD_EVENT, onUnreadEvent);
    LAYOUT_EVENTS.forEach(type => document.addEventListener(type, syncStyle));
    if (typeof BroadcastChannel === 'function') {
        try {
            unreadLink.channel = new BroadcastChannel(UNREAD_CHANNEL);
            unreadLink.channel.addEventListener('message', onUnreadMessage);
        } catch (error) {
            unreadLink.channel = null;
        }
    }

    if (typeof $ !== 'undefined') {
        $(document).off('pjax:beforeReplace' + NS).on('pjax:beforeReplace' + NS, () => closeShell(true));
    }

    window.StoreSocial = {
        version: STYLE_REV,
        attach: attach,
        open: open,
        openNotices: openNotices,
        refreshBadges: () => refreshUnread(true),
        available: () => state.available,
        close: () => closeShell(),
        dispose: dispose
    };
}();
