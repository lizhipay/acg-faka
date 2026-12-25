!function () {
    'use strict';
    /* People in the app store: commenters, notice actors and third-party plugin authors.
       The store sends a display name (nickname or a random letter alias) and an avatar URL or null.
       An avatar image sits on top of the hue + first-letter fallback inside a fixed box, so loading
       never shifts the layout and a broken image quietly falls back. Loaded before social.js. */

    const STYLE_ID = 'store-people-style';
    const STYLE_REV = 'people-1';
    const SIZES = [16, 18, 20, 22, 24, 26, 28, 32, 36, 40];
    const OFFICIAL_ICON = 'verified';

    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);

    // Only absolute http(s) URLs without credentials; anything else falls back to the letter avatar
    const avatarUrl = value => {
        if (typeof value !== 'string' || !value || value.length > 2048) return '';
        try {
            const url = new URL(value);
            return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };

    const segmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, {granularity: 'grapheme'})
        : null;
    // First grapheme, so a letter with combining marks stays whole; latin letters upper-cased
    const initial = name => {
        const text = String(name ?? '').replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim();
        if (!text) return '?';
        let first = '';
        if (segmenter) {
            const iterator = segmenter.segment(text)[Symbol.iterator]();
            const step = iterator.next();
            first = step.done ? '' : step.value.segment;
        } else {
            first = Array.from(text)[0] || '';
        }
        return /^[a-z]/.test(first) ? first.toUpperCase() : (first || '?');
    };

    const hashHue = text => {
        let hash = 0;
        for (const ch of String(text ?? '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
        return hash % 360;
    };
    const hueOf = person => {
        const raw = person && person.hue;
        const value = Number(raw);
        if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(value)) return ((Math.trunc(value) % 360) + 360) % 360;
        return hashHue(person && person.name);
    };

    const sizeOf = value => {
        const size = Math.round(Number(value) || 36);
        return Math.max(12, Math.min(96, size));
    };
    const isOfficial = (person, options) => options && typeof options.official === 'boolean'
        ? options.official
        : Number(person && person.role) === 2;
    //认证标志只给没有个人资料的「官方」（后台以官方身份发言、官方插件作者）；官方账号有自己的昵称与头像，照一般人画
    const officialMark = (person, official, url) => official && !url && (!person.name || String(person.name) === '官方');

    const markLoaded = img => {
        const box = img.closest('.pf');
        if (!box) return;
        if (img.naturalWidth > 0) {
            box.classList.remove('is-pending');
            box.classList.add('is-loaded');
        } else {
            markFailed(img);
        }
    };
    const markFailed = img => {
        const box = img.closest('.pf');
        img.remove();
        if (!box) return;
        box.classList.remove('has-img', 'is-pending', 'is-loaded');
        box.classList.add('is-fallback');
        const hue = box.getAttribute('data-h');
        if (hue !== null) box.style.setProperty('--h', hue);
    };

    const classes = (official, url, size, extra) => ['pf',
        SIZES.includes(size) ? 'pf--' + size : '',
        official ? 'pf--official' : '',
        url ? 'has-img' : '',
        extra || ''].filter(Boolean).join(' ');

    /**
     * Round avatar node.
     * person: {name, avatar, hue, role}; options: {size, official, className, eager}
     */
    const avatar = (person, options) => {
        const opts = options || {};
        const data = person || {};
        const size = sizeOf(opts.size);
        const url = avatarUrl(data.avatar);
        const official = officialMark(data, isOfficial(data, opts), url);
        const node = document.createElement('span');
        node.className = classes(official, url, size, opts.className);
        node.setAttribute('aria-hidden', 'true');
        if (!SIZES.includes(size)) node.style.setProperty('--pf-size', size + 'px');
        node.style.setProperty('--h', String(hueOf(data)));
        if (official) {
            if (window.AdminMobile && AdminMobile.isEnabled()) {
                node.append(AdminMobile.iconNode(OFFICIAL_ICON));
                return node;
            }
            const icon = document.createElement('span');
            icon.className = 'material-icons-outlined pf__mark';
            node.append(icon);
            return node;
        }
        //The letter is drawn from an attribute: it never leaks into copied text or text extracted from markup
        const letter = document.createElement('span');
        letter.className = 'pf__letter';
        letter.setAttribute('data-l', initial(data.name));
        node.append(letter);
        if (!url) return node;
        const img = document.createElement('img');
        img.className = 'pf__img';
        img.alt = '';
        img.decoding = 'async';
        img.loading = opts.eager ? 'eager' : 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.draggable = false;
        img.width = size;
        img.height = size;
        img.addEventListener('load', () => markLoaded(img), {once: true});
        img.addEventListener('error', () => markFailed(img), {once: true});
        img.src = url;
        node.append(img);
        //Already in the memory cache: show at once, no fade
        if (img.complete && img.naturalWidth > 0) node.classList.add('is-loaded');
        else node.classList.add('is-pending');
        return node;
    };

    /**
     * The same avatar as an HTML string, for table formatters that return markup.
     * Every value is escaped; load and error are handled by the capture listeners below.
     */
    const avatarHtml = (person, options) => {
        const opts = options || {};
        const data = person || {};
        //Markup cannot set the size variable without an inline style: snap to the nearest preset
        const wanted = sizeOf(opts.size);
        const size = SIZES.reduce((best, item) => Math.abs(item - wanted) < Math.abs(best - wanted) ? item : best, SIZES[0]);
        const url = avatarUrl(data.avatar);
        const official = officialMark(data, isOfficial(data, opts), url);
        const hue = hueOf(data);
        const head = `<span class="${escapeHtml(classes(official, url, size, opts.className))}" style="--h:${hue}" data-h="${hue}" aria-hidden="true">`;
        if (official) return `${head}<span class="material-icons-outlined pf__mark"></span></span>`;
        const img = url
            ? `<img class="pf__img" src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" draggable="false" width="${size}" height="${size}">`
            : '';
        return `${head}<span class="pf__letter" data-l="${escapeHtml(initial(data.name))}"></span>${img}</span>`;
    };

    // Plugin rows describe the author as {username, official, avatar}: a small avatar only when there is a real image
    const authorPerson = user => {
        if (!user || Number(user.official) === 1 || !avatarUrl(user.avatar)) return null;
        return {name: String(user.username ?? ''), avatar: user.avatar, hue: user.hue};
    };
    const authorAvatar = (user, size, className) => {
        const person = authorPerson(user);
        return person ? avatar(person, {size: size, official: false, className: className}) : null;
    };
    const authorAvatarHtml = (user, size, className) => {
        const person = authorPerson(user);
        return person ? avatarHtml(person, {size: size, official: false, className: className}) : '';
    };

    // Markup avatars: settle the ones whose image finished before anyone listened
    const sweep = root => {
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        scope.querySelectorAll('.pf.has-img:not(.is-loaded) > img.pf__img').forEach(img => {
            if (img.complete) markLoaded(img);
        });
    };

    const CSS = `
.pf{--pf-size:36px;--pf-ring:rgba(15,23,42,.1);--pf-skel:color-mix(in srgb,var(--md-on-surface,#1f2328) 7%,var(--md-surface,#fff));--pf-official:#6d4aff;
 position:relative;display:inline-grid;place-items:center;flex:none;box-sizing:border-box;width:var(--pf-size);height:var(--pf-size);min-width:var(--pf-size);
 margin:0;padding:0;overflow:hidden;border-radius:50%;isolation:isolate;vertical-align:middle;user-select:none;-webkit-user-select:none;
 background:hsl(var(--h,210) 72% 93%);color:hsl(var(--h,210) 46% 34%);
 font:700 clamp(8px,calc(var(--pf-size) * .4 + .5px),20px)/1 var(--md-font,inherit);letter-spacing:0;text-transform:none;text-indent:0;
 transition:background-color .2s ease}
:root[data-theme="dark"] .pf{--pf-ring:rgba(255,255,255,.12);--pf-official:#b4a2ff;background:hsl(var(--h,210) 28% 25%);color:hsl(var(--h,210) 75% 82%)}
.pf--16{--pf-size:16px}.pf--18{--pf-size:18px}.pf--20{--pf-size:20px}.pf--22{--pf-size:22px}.pf--24{--pf-size:24px}
.pf--26{--pf-size:26px}.pf--28{--pf-size:28px}.pf--32{--pf-size:32px}.pf--36{--pf-size:36px}.pf--40{--pf-size:40px}
.pf__letter{display:block;line-height:1;white-space:nowrap}
.pf__letter::before{content:attr(data-l)}
.pf__img{position:absolute;inset:0;z-index:1;display:block;box-sizing:border-box;width:100%;height:100%;max-width:none;min-width:0;margin:0;padding:0;border:0;
 border-radius:inherit;object-fit:cover;object-position:center;background:transparent;opacity:1;transition:opacity .22s ease}
.pf.has-img{background:var(--pf-skel)}
.pf.has-img .pf__letter{visibility:hidden}
.pf.has-img::after{content:"";position:absolute;inset:0;z-index:2;border-radius:inherit;box-shadow:inset 0 0 0 1px var(--pf-ring);pointer-events:none}
.pf.is-loaded{background:var(--md-surface,#fff)}
.pf.is-pending .pf__img{opacity:0}
.pf--official{background:color-mix(in srgb,var(--pf-official) 14%,transparent);color:var(--pf-official)}
.pf__mark.material-icons-outlined{font-size:calc(var(--pf-size) * .56);line-height:1}
.pf__mark::before{content:"${OFFICIAL_ICON}"}
@media (prefers-reduced-motion:reduce){.pf,.pf__img{transition:none}}
`;

    const ensureStyle = () => {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.setAttribute('data-rev', STYLE_REV);
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    };
    ensureStyle();

    //load/error do not bubble; capture them once for avatars inserted as markup. Survives pjax re-runs.
    if (!window.__storePeopleCapture) {
        window.__storePeopleCapture = true;
        document.addEventListener('load', event => {
            const target = event.target;
            if (target instanceof HTMLImageElement && target.classList.contains('pf__img')) markLoaded(target);
        }, true);
        document.addEventListener('error', event => {
            const target = event.target;
            if (target instanceof HTMLImageElement && target.classList.contains('pf__img')) markFailed(target);
        }, true);
    }

    window.StorePeople = {
        version: STYLE_REV,
        avatar: avatar,
        avatarHtml: avatarHtml,
        authorAvatar: authorAvatar,
        authorAvatarHtml: authorAvatarHtml,
        avatarUrl: avatarUrl,
        initial: initial,
        sweep: sweep,
        ensureStyle: ensureStyle
    };
}();
