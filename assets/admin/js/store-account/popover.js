/* Account popover (desktop, anchored under the chip), bottom sheet (narrow screens) or the admin's own sheet (phone):
   identity, developer balance and plan, latest unread notices with deep links into the store page, and the account actions. */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.popover) return;

    const {h, mi, state, fill, avatar, timeNode, uid, statusMarks, STORE_HOME} = SA;
    const DEVELOPER_EARNINGS = '/admin/store/developer#earnings';
    const TOOLS = ['dialog', 'avatar-cropper', 'nickname-form', 'password', 'github', 'profile-editor'];
    const GAP = 8;
    const EDGE = 12;
    const WIDTH = 360;

    const verbOf = type => type === 1 ? i18n('评论了你的插件') : type === 2 ? i18n('在你的插件下回复') : i18n('回复了你');
    const noticeHref = item => {
        if (item.plugin.id && item.threadId && item.commentId) {
            return `${STORE_HOME}#comment=${item.plugin.id}:${item.threadId}:${item.commentId}`;
        }
        return STORE_HOME + '#notices';
    };
    const plainClick = event => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    // "32439.98" → {whole: "32,439", fraction: "98"}; grouping is fixed so figures line up the same in every language.
    const money = value => {
        const [whole, fraction] = (Math.round(value * 100) / 100).toFixed(2).split('.');
        return {whole: whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','), fraction: fraction};
    };

    let ui = null;          // {root, panel, body, mode, trigger, live}; on the phone {sheet, body, live, mode, trigger}
    let unsubscribe = [];

    /* ---------- content ---------- */

    const badge = mark => h('span', {class: 'sa-badge sa-badge--' + mark.key, title: mark.tip}, mi(mark.icon, 'sa-badge__icon'), h('span', {text: mark.text}));

    const heroBlock = () => {
        const account = state.account;
        const profile = state.profile;
        const nickname = profile ? profile.nickname : account.nickname;
        const alias = (profile && profile.alias) || account.alias;
        const display = account.displayName || nickname || alias || account.username;
        const marks = statusMarks(account);
        let hint = null;
        if (!nickname && alias) {
            const text = fill(i18n('未设置昵称，别人看到的是 {alias}'), {alias: alias});
            hint = h('button', {type: 'button', class: 'sa-pop__hint sa-nav', 'data-key': 'nickname', title: i18n('编辑个人资料'), 'aria-label': text + '，' + i18n('编辑个人资料')},
                mi('visibility', 'sa-pop__hint-icon'),
                h('span', {class: 'sa-pop__hint-text', text: text}),
                mi('chevron_right', 'sa-pop__hint-chev'));
            hint.addEventListener('click', () => openTool('profile'));
        }
        const hero = h('div', {class: 'sa-pop__hero'},
            h('div', {class: 'sa-pop__id'},
                avatar({name: display, avatar: account.avatar, hue: account.hue}, 52, 'sa-pop__avatar'),
                h('div', {class: 'sa-pop__who'},
                    h('strong', {class: 'sa-pop__name', id: ui.titleId, text: display}),
                    marks.length ? h('div', {class: 'sa-pop__marks'}, marks.map(badge)) : null,
                    h('div', {class: 'sa-pop__account'},
                        mi('lock', 'sa-pop__lock'),
                        h('span', {class: 'sa-pop__login', text: fill(i18n('登录账号 {name}'), {name: account.username})}),
                        h('span', {class: 'sa-pop__private', text: i18n('仅自己可见')})))),
            hint);
        return hero;
    };

    const summaryBlock = () => {
        const account = state.account;
        const rows = [];
        if (account.developer) {
            const value = account.balance;
            const amount = value === null ? null : money(value);
            const figure = amount
                ? h('span', {class: 'sa-wallet__amount'},
                    h('span', {class: 'sa-wallet__cur', text: '¥'}),
                    h('span', {class: 'sa-wallet__whole', text: amount.whole}),
                    h('span', {class: 'sa-wallet__frac', text: '.' + amount.fraction}))
                : h('span', {class: 'sa-wallet__amount is-unknown', text: '—'});
            const link = h('a', {
                class: 'sa-wallet sa-nav',
                href: DEVELOPER_EARNINGS,
                'data-key': 'wallet',
                'aria-label': i18n('余额') + ' ' + (amount ? '¥' + amount.whole + '.' + amount.fraction : '—') + '，' + i18n('收益与提现')
            },
                h('span', {class: 'sa-wallet__icon'}, mi('account_balance_wallet')),
                h('span', {class: 'sa-wallet__main'},
                    h('span', {class: 'sa-wallet__label', text: i18n('余额')}),
                    figure),
                h('span', {class: 'sa-wallet__go'}, h('span', {text: i18n('收益与提现')}), mi('chevron_right')));
            link.addEventListener('click', event => {
                if (plainClick(event)) close(false);
            });
            rows.push(link);
        }
        if (account.level === 1) {
            const plan = h('a', {class: 'sa-plan sa-nav', href: STORE_HOME, 'data-key': 'plan'},
                h('span', {class: 'sa-plan__mark'}, mi('workspace_premium')),
                h('span', {class: 'sa-plan__text'},
                    h('b', {text: i18n('企业版')}),
                    h('span', {text: i18n('企业版应用可直接安装')})),
                mi('chevron_right', 'sa-plan__chev'));
            plan.addEventListener('click', event => {
                if (plainClick(event)) close(false);
            });
            rows.push(plan);
        }
        return rows.length ? h('div', {class: 'sa-pop__summary'}, h('div', {class: 'sa-summary'}, rows)) : null;
    };

    const noticeRow = item => {
        const link = h('a', {class: 'sa-notice sa-nav', href: noticeHref(item), 'data-notice': item.id},
            avatar(item.actor, 32, 'sa-notice__av'),
            h('span', {class: 'sa-notice__main'},
                h('span', {class: 'sa-notice__line'},
                    h('b', {class: 'sa-notice__actor' + (item.actor.role === 2 ? ' is-official' : ''), text: item.actor.name || i18n('匿名用户')}),
                    item.actor.role === 1 ? h('span', {class: 'sa-notice__badge', text: i18n('作者')}) : null,
                    h('span', {class: 'sa-notice__verb', text: verbOf(item.type)}),
                    timeNode(item.date, 'sa-notice__time')),
                item.summary ? h('span', {class: 'sa-notice__summary', text: item.summary}) : null,
                item.plugin.name ? h('span', {class: 'sa-notice__plugin'}, mi('extension'), h('span', {text: item.plugin.name})) : null));
        link.addEventListener('click', event => {
            if (SA.poller) SA.poller.markRead([item.id]);
            if (plainClick(event)) close(false);
        });
        return link;
    };

    const noticesBlock = () => {
        const unread = state.unread;
        const all = h('a', {class: 'sa-pop__all sa-nav', href: STORE_HOME + '#notices', 'data-key': 'all'},
            h('span', {text: i18n('查看全部通知')}), mi('chevron_right'));
        all.addEventListener('click', event => {
            if (plainClick(event)) close(false);
        });
        const head = h('div', {class: 'sa-pop__section-head'},
            h('h3', {class: 'sa-pop__section-title', id: ui.noticesId},
                h('span', {text: i18n('最新通知')}),
                unread > 0 ? h('span', {class: 'sa-count', text: fill(i18n('{count} 条未读'), {count: unread > 999 ? '999+' : unread})}) : null),
            all);
        let body;
        const loading = state.noticesLoading && (state.noticesStale || !state.notices.length) && unread > 0;
        if (loading) {
            body = h('div', {class: 'sa-notices sa-notices--loading', 'aria-busy': 'true'},
                [0, 1, 2].slice(0, Math.min(3, unread)).map(() => h('div', {class: 'sa-skel'},
                    h('span', {class: 'sa-skel__av'}), h('span', {class: 'sa-skel__lines'}, h('span'), h('span')))));
        } else if (state.notices.length) {
            body = h('ul', {class: 'sa-notices', 'aria-labelledby': ui.noticesId},
                state.notices.map(item => h('li', null, noticeRow(item))));
        } else if (unread > 0 && state.noticesError) {
            const retry = h('button', {type: 'button', class: 'sa-link-btn sa-nav', 'data-key': 'retry', text: i18n('重试')});
            retry.addEventListener('click', () => refresh(true));
            body = h('div', {class: 'sa-empty is-error'},
                h('span', {class: 'sa-empty__icon'}, mi('cloud_off')),
                h('span', {class: 'sa-empty__text'}, h('b', {text: i18n('通知暂时无法加载')})),
                retry);
        } else {
            body = h('div', {class: 'sa-empty'},
                h('span', {class: 'sa-empty__icon'}, mi('notifications_none')),
                h('span', {class: 'sa-empty__text'},
                    h('b', {text: i18n('没有未读通知')}),
                    h('span', {text: i18n('新的评论和回复会出现在这里')})));
        }
        return h('section', {class: 'sa-pop__section', 'aria-labelledby': ui.noticesId}, head, body);
    };

    const actionsBlock = () => {
        const row = (key, icon, text, handler) => {
            const button = h('button', {type: 'button', class: 'sa-action sa-nav', 'data-key': key}, mi(icon, 'sa-action__icon'), h('span', {text: text}));
            button.addEventListener('click', handler);
            return button;
        };
        // Accounts created with GitHub have no password yet: offer to set one instead of changing it.
        const noPassword = !!(state.profile && state.profile.passwordSet === false);
        return h('div', {class: 'sa-pop__actions'},
            row('profile', 'manage_accounts', i18n('编辑个人资料'), () => openTool('profile')),
            noPassword
                ? row('password', 'key', i18n('设置密码'), () => openTool('set-password'))
                : row('password', 'key', i18n('修改密码'), () => openTool('password')));
    };

    /* ---------- the same on the phone: grouped rows ---------- */

    const phoneIdentity = kit => {
        const account = state.account;
        const profile = state.profile;
        const nickname = profile ? profile.nickname : account.nickname;
        const alias = (profile && profile.alias) || account.alias;
        const marks = statusMarks(account);
        const display = account.displayName || nickname || alias || account.username;
        return kit.group({rows: [
            kit.row({
                className: 'admin-mobile-store-account__me', wrap: true,
                lead: avatar({name: display, avatar: account.avatar, hue: account.hue}, 60),
                label: display,
                detail: [
                    marks.length ? h('span', {text: marks.map(mark => mark.text).join(' · ')}) : null,
                    h('span', {text: fill(i18n('登录账号 {name}'), {name: account.username}) + ' · ' + i18n('仅自己可见')})
                ]
            }),
            !nickname && alias ? kit.row({icon: 'eye', label: fill(i18n('未设置昵称，别人看到的是 {alias}'), {alias: alias}), wrap: true, next: true, run: () => openTool('profile')}) : null
        ]});
    };

    const phoneMoney = kit => {
        const account = state.account;
        const amount = account.balance === null ? null : money(account.balance);
        const rows = [
            account.developer ? kit.row({
                icon: 'wallet', label: i18n('余额'), detail: i18n('收益与提现'), href: DEVELOPER_EARNINGS, next: true,
                value: h('span', {class: 'admin-mobile-num', text: amount ? '¥' + amount.whole + '.' + amount.fraction : '—'})
            }) : null,
            account.level === 1 ? kit.row({icon: 'crown', label: i18n('企业版'), detail: i18n('企业版应用可直接安装'), href: STORE_HOME, next: true}) : null
        ].filter(Boolean);
        return rows.length ? kit.group({rows: rows}) : null;
    };

    const phoneNotice = item => {
        const link = h('a', {class: 'ss-n is-unread', href: noticeHref(item)},
            avatar(item.actor, 36),
            h('span', {class: 'ss-n__main'},
                h('span', {class: 'ss-n__line'},
                    h('b', {class: 'ss-n__actor', text: item.actor.name || i18n('匿名用户')}),
                    item.actor.role === 1 ? h('span', {class: 'ss-badge', text: i18n('作者')}) : null,
                    h('span', {class: 'ss-n__verb', text: verbOf(item.type)})),
                item.summary ? h('span', {class: 'ss-n__summary', text: item.summary}) : null,
                h('span', {class: 'ss-n__meta'}, item.plugin.name ? h('span', {class: 'ss-n__plugin', text: item.plugin.name}) : null, timeNode(item.date, 'ss-n__time'))));
        link.addEventListener('click', () => {
            if (SA.poller) SA.poller.markRead([item.id]);
        });
        return link;
    };

    const phoneNotices = kit => {
        const unread = state.unread;
        let rows;
        if (state.noticesLoading && (state.noticesStale || !state.notices.length) && unread > 0) {
            rows = h('div', {class: 'ss-skeleton', 'aria-busy': 'true'}, [0, 1, 2].slice(0, Math.min(3, unread)).map(() => h('div', {class: 'ss-skel'},
                h('i', {class: 'ss-skel__av'}),
                h('span', {class: 'ss-skel__lines'}, h('i', {class: 'ss-skel__line ss-skel__line--short'}), h('i', {class: 'ss-skel__line ss-skel__line--mid'})))));
        } else if (state.notices.length) {
            rows = state.notices.map(phoneNotice);
        } else if (unread > 0 && state.noticesError) {
            rows = kit.empty({icon: 'cloud-off', title: i18n('通知暂时无法加载'), action: {label: i18n('重试'), run: () => refresh(true)}});
        } else {
            rows = kit.row({icon: 'bell', label: i18n('没有未读通知'), detail: i18n('新的评论和回复会出现在这里'), wrap: true});
        }
        return kit.group({
            title: i18n('最新通知'),
            aside: unread > 0 ? fill(i18n('{count} 条未读'), {count: unread > 999 ? '999+' : unread}) : '',
            rows: [rows, kit.row({label: i18n('查看全部通知'), href: STORE_HOME + '#notices', next: true})]
        });
    };

    const phoneActions = kit => {
        const noPassword = !!(state.profile && state.profile.passwordSet === false);
        return kit.group({rows: [
            kit.row({icon: 'person', label: i18n('编辑个人资料'), next: true, run: () => openTool('profile')}),
            kit.row({icon: 'key', label: noPassword ? i18n('设置密码') : i18n('修改密码'), next: true, run: () => openTool(noPassword ? 'set-password' : 'password')})
        ]});
    };

    const openPhone = (mobile, trigger) => {
        const body = h('div', {class: 'admin-mobile-store-account'});
        const live = h('div', {class: 'sa-sr', 'aria-live': 'polite'});
        ui = {mode: 'phone', trigger, body, live, sheet: null};
        const mine = ui;
        trigger.setAttribute('aria-expanded', 'true');
        paint();
        ui.sheet = mobile.openSheet({
            id: 'store-account',
            title: i18n('应用商店账户'),
            content: h('div', null, body, live),
            onClose: () => {
                trigger.setAttribute('aria-expanded', 'false');
                if (ui !== mine) return;
                ui = null;
                unsubscribe.forEach(fn => fn());
                unsubscribe = [];
            }
        });
        follow();
        SA.load(TOOLS).catch(() => {});
    };

    const focusKey = () => {
        const active = document.activeElement;
        if (!ui || !active || !ui.panel.contains(active)) return null;
        if (active.getAttribute('data-notice')) return '[data-notice="' + active.getAttribute('data-notice') + '"]';
        if (active.getAttribute('data-key')) return '[data-key="' + active.getAttribute('data-key') + '"]';
        return 'panel';
    };
    const restoreFocus = key => {
        if (!key || key === 'panel' || !ui) return;
        const node = ui.panel.querySelector(key) || ui.panel.querySelector('.sa-notice, .sa-pop__all') || ui.panel;
        node.focus({preventScroll: true});
    };
    const focusFirst = () => {
        if (!ui) return;
        const target = ui.panel.querySelector('.sa-notice') || ui.panel.querySelector('.sa-wallet, .sa-plan, .sa-action') || ui.panel;
        target.focus({preventScroll: true});
    };

    const paint = () => {
        if (!ui || !state.account) return;
        if (ui.mode === 'phone') {
            const kit = SA.phone() && SA.phone().ui;
            if (kit) ui.body.replaceChildren(...[phoneIdentity(kit), phoneMoney(kit), phoneNotices(kit), phoneActions(kit)].filter(Boolean));
            return;
        }
        const key = focusKey();
        ui.panel.style.setProperty('--h', String(state.account.hue));
        ui.body.replaceChildren(...[heroBlock(), summaryBlock(), noticesBlock(), actionsBlock()].filter(Boolean));
        restoreFocus(key);
        if (ui.mode === 'popover') position();
    };

    /* ---------- presentation ---------- */

    const position = () => {
        if (!ui || ui.mode !== 'popover' || !ui.trigger.isConnected) return;
        const rect = ui.trigger.getBoundingClientRect();
        const width = Math.min(WIDTH, window.innerWidth - EDGE * 2);
        let left = rect.left;
        if (left + width > window.innerWidth - EDGE) left = window.innerWidth - EDGE - width;
        left = Math.max(EDGE, left);
        const top = rect.bottom + GAP;
        ui.panel.style.setProperty('--sa-pop-left', Math.round(left) + 'px');
        ui.panel.style.setProperty('--sa-pop-top', Math.round(top) + 'px');
        ui.panel.style.setProperty('--sa-pop-width', Math.round(width) + 'px');
        ui.panel.style.setProperty('--sa-pop-max', Math.max(240, window.innerHeight - top - EDGE) + 'px');
        ui.panel.style.setProperty('--sa-pop-origin', Math.round(Math.min(Math.max(rect.left + 24 - left, 16), width - 16)) + 'px');
    };

    const focusables = () => Array.from(ui.panel.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(node => node.offsetParent !== null || node === document.activeElement);

    const onKeydown = event => {
        if (!ui) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            close(true);
            return;
        }
        if (event.key === 'Tab' && ui.mode === 'sheet') {
            const list = focusables();
            if (!list.length) return;
            const first = list[0];
            const last = list[list.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        }
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && document.activeElement && document.activeElement.matches('.sa-nav')) {
            const list = focusables().filter(node => node.matches('.sa-nav'));
            const index = list.indexOf(document.activeElement);
            if (index < 0) return;
            event.preventDefault();
            const next = list[(index + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length];
            next.focus();
        }
    };

    const onPointerDown = event => {
        if (!ui || ui.mode !== 'popover') return;
        if (ui.panel.contains(event.target) || ui.trigger.contains(event.target)) return;
        close(false);
    };

    const onFocusIn = event => {
        if (!ui || ui.mode !== 'popover') return;
        if (ui.panel.contains(event.target) || ui.trigger.contains(event.target)) return;
        if (event.target.closest && event.target.closest('.sa-dialog-root')) return;
        close(false);
    };

    const onViewport = () => {
        if (!ui) return;
        const wantSheet = SA.sheetMode();
        if ((ui.mode === 'sheet') !== wantSheet) {
            close(false);
            return;
        }
        position();
    };

    /* ---------- bottom sheet drag-to-close ---------- */

    const bindDrag = (grip, panel) => {
        let start = null;
        grip.addEventListener('pointerdown', event => {
            if (event.button !== 0) return;
            start = {y: event.clientY, t: performance.now(), id: event.pointerId};
            grip.setPointerCapture(event.pointerId);
            panel.classList.add('is-dragging');
        });
        grip.addEventListener('pointermove', event => {
            if (!start || event.pointerId !== start.id) return;
            const dy = Math.max(0, event.clientY - start.y);
            panel.style.transform = `translateY(${dy}px)`;
        });
        const end = event => {
            if (!start || event.pointerId !== start.id) return;
            const dy = Math.max(0, event.clientY - start.y);
            const speed = dy / Math.max(1, performance.now() - start.t);
            start = null;
            panel.classList.remove('is-dragging');
            if (dy > Math.min(140, panel.offsetHeight * .33) || speed > .6) {
                close(true);
            } else {
                panel.style.transform = '';
            }
        };
        grip.addEventListener('pointerup', end);
        grip.addEventListener('pointercancel', end);
    };

    const open = trigger => {
        if (!state.account) return;
        if (ui) close(false, true);
        if (SA.phone()) {
            openPhone(SA.phone(), trigger);
            return;
        }
        const mode = SA.sheetMode() ? 'sheet' : 'popover';
        const titleId = uid('sa-pop-title');
        const noticesId = uid('sa-pop-notices');
        const body = h('div', {class: 'sa-pop__body'});
        const live = h('div', {class: 'sa-sr', 'aria-live': 'polite'});
        let root;
        let panel;
        if (mode === 'sheet') {
            const scrim = h('div', {class: 'sa-scrim'});
            const grip = h('div', {class: 'sa-sheet__grip', 'aria-hidden': 'true'}, h('span'));
            const closeBtn = h('button', {type: 'button', class: 'sa-icon-btn sa-sheet__close', 'aria-label': i18n('关闭')}, mi('close'));
            panel = h('div', {class: 'sa-sheet sa-pop sa-scope', role: 'dialog', 'aria-modal': 'true', tabindex: '-1'},
                grip, closeBtn, body, live);
            root = h('div', {class: 'sa-sheet-root sa-scope'}, scrim, panel);
            scrim.addEventListener('click', () => close(true));
            closeBtn.addEventListener('click', () => close(true));
            bindDrag(grip, panel);
            document.documentElement.classList.add('sa-lock-scroll');
        } else {
            panel = h('div', {class: 'sa-popover sa-pop sa-scope', role: 'dialog', 'aria-modal': 'false', tabindex: '-1'}, body, live);
            root = panel;
        }
        panel.id = 'sa-account-panel';
        panel.setAttribute('aria-label', i18n('应用商店账户'));
        ui = {root, panel, body, mode, trigger, live, titleId, noticesId};
        trigger.setAttribute('aria-expanded', 'true');
        trigger.setAttribute('aria-controls', panel.id);
        trigger.classList.add('is-open');
        paint();
        document.body.append(root);
        position();
        requestAnimationFrame(() => {
            if (ui && ui.root === root) root.classList.add('is-open');
        });
        document.addEventListener('keydown', onKeydown, true);
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('focusin', onFocusIn);
        window.addEventListener('resize', onViewport);
        follow();
        // While notices load the panel itself holds focus; the first row takes it once they arrive.
        if (state.noticesLoading) panel.focus({preventScroll: true});
        else focusFirst();
    };

    // Keep what is shown up to date while the panel is open.
    const follow = () => {
        unsubscribe = [SA.on('notices', paint), SA.on('account', paint), SA.on('profile', paint), SA.on('unread', paint)];
        refresh(false);
        if (!state.profile) {
            SA.request('profile').then(data => {
                if (data && data.profile) SA.setProfile(data.profile);
            }, () => {});
        }
    };

    const refresh = force => {
        if (!SA.poller) return;
        if (!force && !SA.poller.needsRefresh()) return;
        state.noticesLoading = true;
        paint();
        SA.poller.refresh().finally(() => {
            state.noticesLoading = false;
            paint();
            if (ui && ui.panel && document.activeElement === ui.panel) focusFirst();
            if (ui && state.notices.length && ui.live) ui.live.textContent = fill(i18n('{count} 条未读通知'), {count: state.unread});
        });
    };

    function close(restoreFocus, immediate) {
        if (!ui) return;
        if (ui.mode === 'phone') {
            ui.sheet.commit();
            return;
        }
        const {root, panel, trigger, mode} = ui;
        ui = null;
        unsubscribe.forEach(fn => fn());
        unsubscribe = [];
        document.removeEventListener('keydown', onKeydown, true);
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('focusin', onFocusIn);
        window.removeEventListener('resize', onViewport);
        trigger.setAttribute('aria-expanded', 'false');
        trigger.classList.remove('is-open');
        if (mode === 'sheet') document.documentElement.classList.remove('sa-lock-scroll');
        if (restoreFocus && trigger.isConnected) trigger.focus({preventScroll: true});
        if (immediate || SA.reducedMotion()) {
            root.remove();
            return;
        }
        root.classList.remove('is-open');
        root.classList.add('is-closing');
        panel.style.transform = '';
        window.setTimeout(() => root.remove(), 220);
    }

    const openTool = name => {
        const trigger = ui ? ui.trigger : null;
        // On the phone the next sheet lies on top of this one
        if (!ui || ui.mode !== 'phone') close(false);
        const opener = trigger && trigger.isConnected ? trigger : null;
        const run = name === 'profile'
            ? () => SA.load(TOOLS).then(() => SA.profileEditor.open(opener))
            : name === 'set-password'
                ? () => SA.load(['dialog', 'password']).then(() => SA.passwordDialog.openSet(opener))
                : () => SA.load(['dialog', 'password']).then(() => SA.passwordDialog.open(opener));
        run().catch(() => {
            if (name === 'password' && typeof window.__acgStorePasswordPopup === 'function') {
                window.__acgStorePasswordPopup();
                return;
            }
            SA.notify('error', i18n('页面资源加载失败，请刷新后重试'));
        });
    };

    SA.popover = {
        open,
        close: restore => close(restore !== false),
        toggle: trigger => {
            if (ui && ui.trigger === trigger) close(true);
            else open(trigger);
        },
        isOpen: () => !!ui
    };
})(window, document);
