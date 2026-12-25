/* Store account (header chip, notices, profile): shared helpers, state and lazy loader.
   Loaded on every admin page from Footer.html; the header chip, popover and poller build on it. */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount = window.StoreAccount || {};
    if (SA.core) return;

    const script = document.currentScript;
    const self = script && script.src ? new URL(script.src, window.location.href) : null;
    const BASE = self ? self.pathname.replace(/[^/]+$/, '') : '/assets/admin/js/store-account/';
    const QUERY = self ? self.search : '';
    const CSS_BASE = '/assets/admin/css/';
    const API = '/admin/api/app/';
    const STORE_HOME = '/admin/store/home';

    const tr = text => (typeof window.i18n === 'function' ? window.i18n(text) : text);
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    const count = value => Math.max(0, Math.trunc(Number(value) || 0));
    const clean = (value, max) => {
        const text = String(value ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
        return max ? Array.from(text).slice(0, max).join('') : text;
    };
    const httpUrl = value => {
        if (!value || typeof value !== 'string') return '';
        try {
            const url = new URL(value, window.location.origin);
            return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };
    const matches = query => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
    const reducedMotion = () => matches('(prefers-reduced-motion: reduce)');
    // The admin's phone interface, or null: there the panels are its own sheets, rows and icons (css/mobile/store.css).
    const phone = () => window.AdminMobile && typeof window.AdminMobile.isEnabled === 'function' && window.AdminMobile.isEnabled() && window.AdminMobile.market ? window.AdminMobile : null;
    const mobileLayout = () => document.documentElement.getAttribute('data-admin-layout') === 'mobile';
    const sheetMode = () => mobileLayout() || matches('(max-width: 575.98px)');

    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else if (key === 'style' && typeof value === 'object') Object.entries(value).forEach(([k, v]) => node.style.setProperty(k, v));
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    const PHONE_GLYPH = {open_in_new: 'external', open_in_browser: 'external', gpp_maybe: 'warning'};
    const glyph = name => (phone() && PHONE_GLYPH[name]) || name;
    const mi = (name, cls) => phone()
        ? phone().iconNode(glyph(name), cls)
        : h('span', {class: 'material-icons-outlined' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', text: name});
    let seq = 0;
    const uid = prefix => (prefix || 'sa') + '-' + (++seq) + '-' + Math.random().toString(36).slice(2, 7);

    /* ---------- avatars ---------- */

    const CRC_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c >>> 0;
        }
        return table;
    })();
    const crc32 = text => {
        const bytes = new TextEncoder().encode(text);
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        return (crc ^ 0xFFFFFFFF) >>> 0;
    };
    // Same formula as the store (Identity::hue) so the fallback matches what others see.
    const hueFor = userId => {
        const id = count(userId);
        return id > 0 ? crc32('acg-avatar:' + id) % 360 : 210;
    };
    const initial = name => {
        const text = clean(name);
        if (!text) return '?';
        let first = '';
        if (typeof Intl !== 'undefined' && Intl.Segmenter) {
            try {
                const it = new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text)[Symbol.iterator]().next();
                first = it.value ? it.value.segment : '';
            } catch (error) {
                first = '';
            }
        }
        if (!first) first = Array.from(text)[0] || '?';
        return /^[a-z]/.test(first) ? first.toUpperCase() : first;
    };

    /** person: {name, avatar, hue, role}; returns a decorative circle (the name is always rendered next to it). */
    const avatar = (person, size, cls) => {
        const p = person || {};
        const node = h('span', {class: 'sa-av' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true'});
        node.style.setProperty('--sa-av', size + 'px');
        const url = httpUrl(p.avatar);
        //认证标志只给没有个人资料的「官方」（后台以官方身份发言）；官方账号有自己的昵称与头像
        const official = Number(p.role) === 2 && !url && (!p.name || String(p.name) === '官方');
        const showFallback = () => {
            node.classList.add('sa-av--text');
            node.classList.toggle('sa-av--official', official);
            node.style.setProperty('--h', String(count(p.hue) % 360));
            node.replaceChildren(official ? mi('verified') : document.createTextNode(initial(p.name)));
        };
        if (url) {
            const img = h('img', {alt: '', src: url, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false'});
            img.addEventListener('error', showFallback, {once: true});
            node.append(img);
        } else {
            showFallback();
        }
        return node;
    };

    /* ---------- time (store times are UTC+8 "Y-m-d H:i:s") ---------- */

    const locale = () => {
        const lang = typeof window.getVar === 'function' ? String(window.getVar('LANG') || 'zh-cn') : 'zh-cn';
        return ({'zh-cn': 'zh-CN', 'zh-tw': 'zh-TW', en: 'en', ja: 'ja'})[lang] || lang;
    };
    const storeStamp = value => {
        const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(value || ''));
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], (+m[4] || 0) - 8, +m[5] || 0, +m[6] || 0) : NaN;
    };
    const pad = n => String(n).padStart(2, '0');
    const fullTime = stamp => {
        const d = new Date(stamp);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const shortTime = stamp => {
        const d = new Date(stamp);
        const sameYear = d.getFullYear() === new Date().getFullYear();
        return (sameYear ? '' : d.getFullYear() + '-') + `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
                // fall through to a calendar date
            }
        }
        const d = new Date(stamp);
        return (d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '-') + `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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

    /* ---------- requests ---------- */

    const request = (action, data) => new Promise((resolve, reject) => {
        if (typeof util === 'undefined' || !util || typeof util.post !== 'function') {
            reject({code: -1, msg: '', network: true});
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
                reject({code: Number(failure && failure.code) || -1, msg: failure ? String(failure.msg || '') : '', network: true});
            },
            cancel: res => reject({code: Number(res && res.code) || 0, msg: '', cancelled: true})
        });
    });
    const errorText = (error, fallback) => {
        if (error && error.cancelled) return '';
        if (error && error.network && fallback) return fallback;
        if (error && error.msg) return tr(error.msg);
        return fallback || i18n('网络异常，请稍后重试');
    };

    /* ---------- state + events ---------- */

    const listeners = new Map();
    const on = (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
        return () => listeners.get(type).delete(fn);
    };
    const emit = (type, detail) => {
        (listeners.get(type) || []).forEach(fn => {
            try {
                fn(detail);
            } catch (error) {
                console.error(error);
            }
        });
    };

    const state = {
        account: null,      // sanitized /admin/api/app/service data
        profile: null,      // /admin/api/app/profile .profile
        unread: 0,
        notices: [],        // latest unread notices (max 5)
        noticesAt: 0,
        noticesStale: true,
        noticesError: false,
        available: true     // false after the store said notices are unavailable
    };

    const levelOf = value => (value === 0 || value === '0' ? 0 : value === 1 || value === '1' ? 1 : null);
    // Plain decimal strings or numbers only (no sign, exponent or separators); anything else is unknown.
    const amountOf = value => {
        if (typeof value !== 'string' && typeof value !== 'number') return null;
        const text = String(value).trim();
        if (!/^\d{1,15}(?:\.\d{1,8})?$/.test(text)) return null;
        const number = Number(text);
        return Number.isFinite(number) && number >= 0 ? number : null;
    };
    const sanitizeAccount = raw => {
        const data = raw && typeof raw === 'object' ? raw : {};
        const id = count(data.id);
        if (id <= 0) return null;
        const username = clean(data.username, 64);
        const nickname = clean(data.nickname, 32);
        const alias = clean(data.alias, 16);
        return {
            id: id,
            username: username,
            nickname: nickname,
            alias: alias,
            displayName: clean(data.display_name, 32) || nickname || alias || username,
            avatar: httpUrl(data.avatar),
            level: levelOf(data.level),
            developer: data.developer === 1 || data.developer === '1' || data.developer === true,
            balance: amountOf(data.balance),
            hue: hueFor(id),
            unread: data.unread === undefined || data.unread === null ? null : count(data.unread)
        };
    };
    // Store status shown as marks on the chip and badges in the panel: plan first, then developer.
    const statusMarks = account => {
        const list = [];
        if (!account) return list;
        if (account.level === 1) list.push({key: 'ent', icon: 'workspace_premium', text: i18n('企业版'), tip: i18n('企业版用户')});
        else if (account.level === 0) list.push({key: 'pro', icon: 'workspace_premium', text: i18n('专业版'), tip: i18n('专业版')});
        if (account.developer) list.push({key: 'dev', icon: 'code', text: i18n('开发者'), tip: i18n('开发者')});
        return list;
    };
    const flag = (value, fallback) => {
        if (value === true || value === 1 || value === '1' || value === 'true') return true;
        if (value === false || value === 0 || value === '0' || value === 'false') return false;
        return fallback;
    };
    // {bound, login, avatar_url, bound_at} from /profile.github, /profileGithub and /profileGithubUnbind
    const sanitizeGithub = raw => {
        const g = raw && typeof raw === 'object' ? raw : {};
        const login = typeof g.login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(g.login) ? g.login : '';
        const bound = flag(g.bound, false) && !!login;
        return {
            bound: bound,
            login: bound ? login : '',
            avatar: bound ? httpUrl(g.avatar_url) : '',
            boundAt: bound && Number.isFinite(storeStamp(g.bound_at)) ? String(g.bound_at) : ''
        };
    };
    const sanitizeProfile = raw => {
        const p = raw && typeof raw === 'object' ? raw : {};
        const rules = p.rules && typeof p.rules === 'object' ? p.rules : {};
        const rejection = p.last_rejection && typeof p.last_rejection === 'object' ? p.last_rejection : null;
        const optionalCount = value => value === undefined || value === null || value === '' ? null : count(value);
        return {
            passwordSet: flag(p.password_set, true),
            github: sanitizeGithub(p.github),
            nickname: clean(p.nickname, 32),
            alias: clean(p.alias, 16),
            displayName: clean(p.display_name, 32),
            avatar: httpUrl(p.avatar),
            nicknameState: ['none', 'active', 'rejected', 'reset'].includes(p.nickname_state) ? p.nickname_state : 'none',
            nicknameLocked: p.nickname_locked === true || p.nickname_locked === 1 || p.nickname_locked === '1',
            nextChangeAt: Number.isFinite(storeStamp(p.nickname_next_change_at)) ? String(p.nickname_next_change_at) : '',
            nicknameAttemptsLeft: optionalCount(p.nickname_attempts_left),
            lastRejection: rejection ? {
                nickname: clean(rejection.nickname, 32),
                category: clean(rejection.category, 32),
                reason: clean(rejection.reason, 120),
                date: String(rejection.date || '')
            } : null,
            avatarLocked: p.avatar_locked === true || p.avatar_locked === 1 || p.avatar_locked === '1',
            avatarAttemptsLeft: optionalCount(p.avatar_attempts_left),
            rules: {
                min: count(rules.min) || 2,
                max: count(rules.max) || 16,
                cooldownDays: count(rules.cooldown_days) || 7
            }
        };
    };

    const setAccount = raw => {
        const account = sanitizeAccount(raw);
        state.account = account;
        emit('account', account);
        return account;
    };
    // A profile response also refreshes what the header chip shows.
    const setProfile = raw => {
        const profile = sanitizeProfile(raw);
        state.profile = profile;
        if (state.account) {
            state.account.nickname = profile.nickname;
            state.account.alias = profile.alias || state.account.alias;
            state.account.avatar = profile.avatar;
            state.account.displayName = profile.displayName || profile.nickname || profile.alias || state.account.username;
            emit('account', state.account);
        }
        emit('profile', profile);
        return profile;
    };
    // GitHub / password answers carry only part of the profile: merge them into the one we have.
    const patchProfile = raw => {
        if (!state.profile || !raw || typeof raw !== 'object') return state.profile;
        const next = Object.assign({}, state.profile);
        if ('bound' in raw) next.github = sanitizeGithub(raw);
        else if (raw.github && typeof raw.github === 'object') next.github = sanitizeGithub(raw.github);
        if ('password_set' in raw) next.passwordSet = flag(raw.password_set, next.passwordSet);
        state.profile = next;
        emit('profile', next);
        return next;
    };

    /* ---------- lazy loading (editor parts are only fetched when used) ---------- */

    const loaded = new Map();
    const loadScript = name => {
        if (loaded.has(name)) return loaded.get(name);
        const promise = new Promise((resolve, reject) => {
            const node = document.createElement('script');
            node.src = BASE + name + '.js' + QUERY;
            node.async = false;
            node.onload = () => resolve();
            node.onerror = () => {
                loaded.delete(name);
                node.remove();
                reject(new Error('load ' + name));
            };
            document.body.append(node);
        });
        loaded.set(name, promise);
        return promise;
    };
    const loadStyle = name => {
        const key = 'css:' + name;
        if (loaded.has(key)) return loaded.get(key);
        const promise = new Promise(resolve => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = CSS_BASE + name + '.css' + QUERY;
            link.onload = () => resolve();
            link.onerror = () => resolve();
            document.head.append(link);
        });
        loaded.set(key, promise);
        return promise;
    };
    const load = names => names.reduce((chain, name) => chain.then(() => loadScript(name)), Promise.resolve());

    const notify = (type, text) => {
        if (!text) return;
        if (typeof message !== 'undefined' && message && typeof message[type] === 'function') message[type](text);
    };

    Object.assign(SA, {
        core: true,
        API, STORE_HOME,
        tr, fill, count, clean, httpUrl, matches, reducedMotion, mobileLayout, sheetMode, phone,
        h, mi, glyph, uid, avatar, initial, hueFor,
        storeStamp, relativeTime, timeNode, fullTime, shortTime,
        request, errorText, notify,
        on, emit, state, setAccount, setProfile, sanitizeProfile, sanitizeGithub, patchProfile, statusMarks,
        load, loadStyle
    });
})(window, document);
