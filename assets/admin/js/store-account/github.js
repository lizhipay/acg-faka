/* GitHub sign-in / bind for the store account. The core server opens a ticket with the store; the admin
   finishes GitHub's authorization in a popup on the store's own domain and compares the 6-digit code shown
   here with the one on the store's confirm page; this dialog polls the core until the store reports back.
   No secret ever reaches the browser: the core keeps the poll secret and the store login in its session.
   Used by the store page (login / register dialogs) and the profile editor (bind). */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.github) return;

    const {h, mi, fill} = SA;
    const WINDOW_PREFIX = 'acg-github-auth-';
    const POLL_MS = 2000;
    const BACKOFF_MAX_MS = 30000;
    const DEFAULT_TTL = 600;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const MARK_PATH = 'M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z';
    // Answers the core gives when the store could not be reached this time; polling simply backs off.
    const TRANSIENT = ['应用商店请求错误', '应用商店暂时无法连接'];

    /** The GitHub mark as an inline icon (decorative). */
    const mark = (size, cls) => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('width', String(size || 16));
        svg.setAttribute('height', String(size || 16));
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        svg.setAttribute('class', 'sa-gh-mark' + (cls ? ' ' + cls : ''));
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('fill', 'currentColor');
        path.setAttribute('d', MARK_PATH);
        svg.append(path);
        return svg;
    };

    const httpsUrl = value => {
        if (typeof value !== 'string' || !value) return '';
        try {
            const url = new URL(value);
            return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };

    /* ---------- popup window ---------- */

    const features = () => {
        const width = 520;
        const height = 720;
        const outerW = window.outerWidth || width;
        const outerH = window.outerHeight || height;
        const left = Math.max(0, Math.round((window.screenX || 0) + (outerW - width) / 2));
        const top = Math.max(0, Math.round((window.screenY || 0) + (outerH - height) / 3));
        return `popup=yes,width=${width},height=${height},left=${left},top=${top}`;
    };

    // Shown in the blank popup while the core asks the store for a ticket.
    const placeholder = popup => {
        try {
            const doc = popup.document;
            if (!doc || !doc.body || doc.body.childElementCount) return;
            doc.title = i18n('正在前往 GitHub…');
            const meta = doc.createElement('meta');
            meta.name = 'color-scheme';
            meta.content = 'light dark';
            doc.head.append(meta);
            const text = doc.createElement('p');
            text.textContent = i18n('正在前往 GitHub…');
            Object.assign(text.style, {
                margin: '42vh 24px 0',
                font: '15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif',
                textAlign: 'center',
                opacity: '.64'
            });
            doc.body.style.margin = '0';
            doc.body.append(text);
        } catch (error) {
            // a window left over from an earlier attempt may already be on another origin
        }
    };

    /* Once `opener` is dropped and the popup has moved on to GitHub, the browser no longer lets this page
       navigate or close it. So every attempt gets a fresh window, and only a still-blank popup is closed here;
       the store's own pages tell the admin the window can be closed. */
    const sameOrigin = popup => {
        try {
            return !!popup && !popup.closed && !!popup.document;
        } catch (error) {
            return false;
        }
    };

    /**
     * Opens a new popup. Must run synchronously inside the click handler, otherwise popup blockers step in.
     * The page is navigated later, once the core has a ticket; `opener` is dropped first.
     */
    const openWindow = () => {
        let popup = null;
        try {
            popup = window.open('', WINDOW_PREFIX + Date.now().toString(36), features());
        } catch (error) {
            popup = null;
        }
        if (!popup) return null;
        try {
            popup.opener = null;
        } catch (error) {
            // cross-origin leftover: it cannot reach us anyway once navigated below
        }
        placeholder(popup);
        return popup;
    };

    const navigate = (popup, url) => {
        try {
            popup.location.replace(url);
            return true;
        } catch (error) {
            try {
                popup.location.href = url;
                return true;
            } catch (error2) {
                return false;
            }
        }
    };

    const closeWindow = popup => {
        if (!sameOrigin(popup)) return;
        try {
            popup.close();
        } catch (error) {
            // already gone
        }
    };

    /* ---------- data ---------- */

    const sanitizeTicket = raw => {
        const data = raw && typeof raw === 'object' ? raw : {};
        const id = typeof data.public_id === 'string' && /^[a-f0-9]{32}$/.test(data.public_id) ? data.public_id : '';
        const code = typeof data.user_code === 'string' && /^\d{6}$/.test(data.user_code) ? data.user_code : '';
        const url = httpsUrl(data.authorize_url);
        const ttl = Math.trunc(Number(data.expire_in));
        if (!id || !code || !url) return null;
        return {id: id, code: code, url: url, ttl: ttl > 0 && ttl <= DEFAULT_TTL ? ttl : DEFAULT_TTL};
    };

    const isTransient = error => !!error && (error.network || error.code === 503 || TRANSIENT.includes(String(error.msg || '').trim()));

    const clock = ms => {
        const total = Math.max(0, Math.ceil(ms / 1000));
        return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
    };

    /* The store's login dialog is a layer popup on a far higher z-index: lift this dialog above it and set the
       login dialog aside meanwhile (two stacked cards read as clutter); it comes back when this one closes. */
    const UNDERLAY = '.layui-layer, .layui-layer-shade';
    const setAside = dlg => {
        if (SA.phone()) return () => {};
        let top = 0;
        const hidden = [];
        document.querySelectorAll(UNDERLAY).forEach(node => {
            const style = window.getComputedStyle(node);
            const z = parseInt(style.zIndex, 10);
            if (Number.isFinite(z) && z > top) top = z;
            if (style.visibility !== 'hidden' && style.display !== 'none') {
                hidden.push([node, node.style.visibility]);
                node.style.visibility = 'hidden';
            }
        });
        const own = parseInt(window.getComputedStyle(dlg.root).zIndex, 10) || 0;
        if (top >= own) dlg.root.style.zIndex = String(top + 10);
        return () => hidden.forEach(([node, value]) => {
            node.style.visibility = value;
        });
    };

    /* ---------- views ---------- */

    const codeBlock = code => {
        const digits = code ? [code.slice(0, 3), code.slice(3)] : ['', ''];
        return h('div', {class: 'sa-gh__code' + (code ? '' : ' is-pending')},
            h('span', {class: 'sa-gh__code-label', text: i18n('确认代码')}),
            code ? h('span', {class: 'sa-sr', text: code.split('').join(' ')}) : null,
            h('span', {class: 'sa-gh__digits', 'aria-hidden': 'true'},
                digits.map(group => h('span', {class: 'sa-gh__group'}, group || '\u2007\u2007\u2007'))));
    };

    const resultView = (tone, icon, title, text) => h('div', {class: 'sa-gh sa-gh--result is-' + tone},
        h('span', {class: 'sa-gh__result-icon'}, mi(icon)),
        h('strong', {class: 'sa-gh__result-title', text: title}),
        text ? h('p', {class: 'sa-gh__result-text', text: text}) : null);

    /**
     * options: {purpose: 'login'|'bind', title, opener, popup (a window already opened in the click handler,
     *           or null when blocked), onDone({purpose}), onClose()}
     */
    const start = options => {
        const o = options || {};
        const purpose = o.purpose === 'bind' ? 'bind' : 'login';
        const s = {
            popup: o.popup !== undefined ? o.popup : openWindow(),
            ticket: null,
            expireAt: 0,
            phase: 'starting',
            seq: 0,
            failures: 0,
            pollTimer: 0,
            tickTimer: 0,
            closed: false,
            manual: false
        };
        s.blocked = !s.popup;
        const title = o.title || (purpose === 'bind' ? i18n('绑定 GitHub') : i18n('使用 GitHub 登录'));
        const ui = {};

        const stopTimers = () => {
            window.clearTimeout(s.pollTimer);
            window.clearInterval(s.tickTimer);
            s.pollTimer = 0;
            s.tickTimer = 0;
        };

        const dlg = SA.dialog.open({
            title: title,
            size: 'sm',
            className: 'sa-dlg--github',
            opener: o.opener,
            body: h('div', {class: 'sa-gh'}),
            canClose: () => s.phase !== 'finishing',
            onClose: () => {
                s.closed = true;
                s.seq++;
                stopTimers();
                restore();
                if (s.phase !== 'done' && s.phase !== 'finishing') closeWindow(s.popup);
                if (typeof o.onClose === 'function') o.onClose(s.phase);
            }
        });
        const restore = setAside(dlg);

        const cancelButton = () => SA.dialog.button(i18n('取消'), {variant: 'text', dismiss: true, onClick: () => dlg.close(true)});
        const closeButton = () => SA.dialog.button(i18n('关闭'), {variant: 'text', dismiss: true, onClick: () => dlg.close(true)});
        const restartButton = () => {
            const node = SA.dialog.button(i18n('重新开始'), {variant: 'primary', icon: 'refresh', onClick: () => {
                s.popup = openWindow();
                s.blocked = !s.popup;
                s.manual = false;
                begin();
            }});
            node.setAttribute('data-autofocus', '');
            return node;
        };
        const openLink = (text, variant, icon) => {
            const link = h('a', {
                class: (SA.phone() ? 'admin-mobile-button' + (variant === 'primary' ? ' admin-mobile-button--primary' : '') : 'sa-btn sa-btn--' + variant) + ' sa-gh__open',
                href: s.ticket.url,
                target: '_blank',
                rel: 'noopener noreferrer'
            }, icon === 'github' ? mark(18, 'sa-btn__icon') : mi(icon, 'sa-btn__icon'), h('span', {class: 'sa-btn__label', text: text}));
            link.addEventListener('click', () => {
                if (!s.blocked) return;
                s.blocked = false;
                s.manual = true;
                window.setTimeout(() => {
                    if (!s.closed && s.phase === 'waiting') showWaiting(true);
                }, 0);
            });
            return link;
        };

        /* starting */
        const showStarting = () => {
            s.phase = 'starting';
            dlg.setView({
                title: title,
                body: h('div', {class: 'sa-gh', 'aria-busy': 'true'},
                    h('div', {class: 'sa-gh__intro'},
                        h('span', {class: 'sa-gh__badge'}, mark(22)),
                        h('div', {class: 'sa-gh__intro-text'},
                            h('strong', {text: i18n('正在准备 GitHub 授权…')}))),
                    codeBlock('')),
                footer: [cancelButton()]
            });
            dlg.panel.focus({preventScroll: true});
        };

        /* waiting */
        const showWaiting = keepFocus => {
            s.phase = 'waiting';
            const ticket = s.ticket;
            ui.countdown = h('span', {class: 'sa-gh__countdown', role: 'timer'});
            ui.meter = h('span', {class: 'sa-gh__meter-fill'});
            ui.net = h('p', {class: 'sa-gh__net', role: 'status', hidden: true}, mi('sync_problem'), h('span', {text: i18n('连接不稳定，正在重试…')}));
            const head = s.blocked
                ? h('div', {class: 'sa-gh__blocked'},
                    SA.dialog.callout('warning', i18n('浏览器拦截了弹出窗口'), i18n('点下面的按钮，在新标签页中打开 GitHub 授权页。'), 'open_in_browser'),
                    openLink(i18n('打开 GitHub 授权页'), 'primary', 'github'))
                : h('div', {class: 'sa-gh__intro'},
                    h('span', {class: 'sa-gh__badge'}, mark(22)),
                    h('div', {class: 'sa-gh__intro-text'},
                        h('strong', {text: s.manual ? i18n('在新标签页中完成授权') : i18n('在新窗口中完成授权')})));
            const footer = [];
            if (!s.blocked) footer.push(openLink(i18n('重新打开授权页'), 'text', 'open_in_new'));
            footer.push(cancelButton());
            dlg.setView({
                title: title,
                body: h('div', {class: 'sa-gh'},
                    head,
                    codeBlock(ticket.code),
                    h('p', {class: 'sa-gh__hint', text: i18n('在 GitHub 授权后，确认页上的代码应与这里一致')}),
                    h('div', {class: 'sa-gh__wait'},
                        h('div', {class: 'sa-gh__status'},
                            h('span', {class: 'sa-gh__pulse', 'aria-hidden': 'true'}),
                            h('span', {class: 'sa-gh__status-text', text: i18n('等待授权')}),
                            ui.countdown),
                        h('span', {class: 'sa-gh__meter', 'aria-hidden': 'true'}, ui.meter)),
                    ui.net),
                footer: footer
            });
            dlg.footer.classList.add('sa-gh__footer');
            tick();
            if (s.blocked) {
                const link = dlg.body.querySelector('.sa-gh__open');
                if (link) link.focus({preventScroll: true});
            } else if (!keepFocus) {
                dlg.panel.focus({preventScroll: true});
            } else {
                const reopen = dlg.footer.querySelector('.sa-gh__open');
                if (reopen) reopen.focus({preventScroll: true});
            }
        };

        const tick = () => {
            if (s.phase !== 'waiting' || !ui.countdown) return;
            const left = s.expireAt - Date.now();
            if (left <= 0) {
                showExpired();
                return;
            }
            ui.countdown.textContent = fill(i18n('{time} 后失效'), {time: clock(left)});
            ui.meter.style.transform = 'scaleX(' + Math.max(0, Math.min(1, left / (s.ticket.ttl * 1000))).toFixed(4) + ')';
        };

        /* results */
        const showDone = () => {
            const login = purpose === 'login';
            dlg.setView({
                title: title,
                body: resultView('ok', 'check', login ? i18n('已登录应用商店') : i18n('已绑定 GitHub'),
                    login ? i18n('正在刷新页面…') : (ui.boundLogin ? '@' + ui.boundLogin : '')),
                footer: login ? [] : [SA.dialog.button(i18n('完成'), {variant: 'tonal', onClick: () => dlg.close(true)})]
            });
            const done = dlg.footer.querySelector('button');
            if (done) done.focus({preventScroll: true});
            else dlg.panel.focus({preventScroll: true});
            dlg.announce(login ? i18n('已登录应用商店') : i18n('已绑定 GitHub'));
        };

        const showFailed = text => {
            stopTimers();
            s.phase = 'failed';
            closeWindow(s.popup);
            s.popup = null;
            dlg.setView({
                title: title,
                body: resultView('error', 'error_outline', i18n('授权没有完成'), text || i18n('请重新开始')),
                footer: [closeButton(), restartButton()]
            });
            dlg.focusFirst();
            dlg.announce(i18n('授权没有完成') + ' ' + (text || ''));
        };

        const showExpired = () => {
            stopTimers();
            s.phase = 'expired';
            s.seq++;
            closeWindow(s.popup);
            s.popup = null;
            dlg.setView({
                title: title,
                body: resultView('muted', 'timer_off', i18n('授权已超时'), i18n('代码已失效，请重新开始。')),
                footer: [closeButton(), restartButton()]
            });
            dlg.focusFirst();
            dlg.announce(i18n('授权已超时'));
        };

        /* flow */
        const finish = () => {
            stopTimers();
            s.phase = 'finishing';
            closeWindow(s.popup);
            s.popup = null;
            dlg.setBusy(true);
            const after = purpose === 'bind'
                ? SA.request('profileGithub').then(data => {
                    if (SA.patchProfile) SA.patchProfile(data);
                    if (data && typeof data.login === 'string') ui.boundLogin = data.login.replace(/[^A-Za-z0-9-]/g, '').slice(0, 39);
                }, () => {})
                : Promise.resolve();
            after.then(() => {
                dlg.setBusy(false);
                if (s.closed) return;
                s.phase = 'done';
                showDone();
                if (typeof o.onDone === 'function') o.onDone({purpose: purpose});
            });
        };

        const schedule = delay => {
            window.clearTimeout(s.pollTimer);
            s.pollTimer = window.setTimeout(poll, delay);
        };

        const poll = () => {
            if (s.closed || s.phase !== 'waiting') return;
            if (Date.now() >= s.expireAt) {
                showExpired();
                return;
            }
            const seq = s.seq;
            SA.request('githubPoll', {public_id: s.ticket.id}).then(data => {
                if (s.closed || seq !== s.seq || s.phase !== 'waiting') return;
                s.failures = 0;
                if (ui.net) ui.net.hidden = true;
                const status = data && data.status;
                if (status === 'done') {
                    finish();
                } else if (status === 'failed') {
                    showFailed(SA.clean(data.message, 200));
                } else if (status === 'expired' || status === 'consumed') {
                    showExpired();
                } else {
                    schedule(POLL_MS);
                }
            }, error => {
                if (s.closed || seq !== s.seq || s.phase !== 'waiting') return;
                if (error && error.cancelled) {
                    schedule(POLL_MS);
                    return;
                }
                if (isTransient(error)) {
                    s.failures += 1;
                    if (ui.net) ui.net.hidden = s.failures < 2;
                    schedule(Math.min(BACKOFF_MAX_MS, POLL_MS * Math.pow(2, s.failures)));
                    return;
                }
                showFailed(SA.errorText(error));
            });
        };

        const begin = () => {
            stopTimers();
            const seq = ++s.seq;
            s.failures = 0;
            s.ticket = null;
            showStarting();
            SA.request('githubStart', {purpose: purpose}).then(data => {
                if (s.closed || seq !== s.seq) return;
                const ticket = sanitizeTicket(data);
                if (!ticket) throw {msg: i18n('GitHub 授权地址无效，请重试')};
                s.ticket = ticket;
                s.expireAt = Date.now() + ticket.ttl * 1000;
                if (s.popup && !navigate(s.popup, ticket.url)) {
                    closeWindow(s.popup);
                    s.popup = null;
                    s.blocked = true;
                }
                showWaiting(false);
                dlg.announce(i18n('确认代码') + ' ' + ticket.code.split('').join(' '));
                s.tickTimer = window.setInterval(tick, 1000);
                schedule(POLL_MS);
            }).catch(error => {
                if (s.closed || seq !== s.seq) return;
                showFailed(SA.errorText(error, i18n('应用商店暂时连不上，请稍后再试')));
            });
        };

        begin();
        return {
            close: () => dlg.close(true),
            get phase() {
                return s.phase;
            }
        };
    };

    SA.github = {start, openWindow, mark};
})(window, document);
