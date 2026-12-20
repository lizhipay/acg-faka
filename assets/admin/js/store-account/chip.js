/* Header store-account chip: avatar + username + unread dot + plan / developer marks on desktop, an avatar
   button in the mobile app bar. _admin.js renders the chip row after /admin/api/app/service and hands the data
   over through StoreAccount.mount(), which also retires its separate level / developer / balance badges;
   if this file is missing it keeps those badges and its old password popup. */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.chip) return;

    const {h, mi, state, fill, count, avatar, emit, statusMarks} = SA;
    const LEGACY_BADGES = '.store-text .store-level-badge, .store-text .store-dev-badge, .store-text .store-balance-badge';
    const LEGACY_ICONS = ['terminal', 'account_balance_wallet'];

    // 浏览器若还留着旧的 _admin.js（档名不变、只靠版本号刷新快取），它画的等级／开发者／余额标签没有记号：再按图示认一次
    const legacyBadges = () => {
        const found = new Set(document.querySelectorAll(LEGACY_BADGES));
        document.querySelectorAll('.store-text .a-badge').forEach(node => {
            if (node.classList.contains('sa-chip') || node.classList.contains('edit-store-user')) return;
            const icon = node.querySelector('.material-icons-outlined');
            if (node.querySelector('.fa-crown') || (icon && LEGACY_ICONS.includes(icon.textContent.trim()))) found.add(node);
        });
        return Array.from(found);
    };

    const chips = new Set();
    let appbarButton = null;
    let lastUnread = 0;

    const unreadLabel = unread => unread > 0
        ? fill(i18n('{count} 条未读通知'), {count: unread > 999 ? '999+' : unread})
        : i18n('没有未读通知');

    const selfPerson = account => ({
        name: account.displayName || account.username,
        avatar: account.avatar,
        hue: account.hue,
        role: 0
    });

    const pop = node => {
        if (!node || SA.reducedMotion()) return;
        node.classList.remove('is-pop');
        void node.offsetWidth;
        node.classList.add('is-pop');
    };

    /* ---------- desktop chip ---------- */

    const buildChip = () => {
        const av = h('span', {class: 'sa-chip__av'});
        const name = h('span', {class: 'sa-chip__name'});
        const dot = h('span', {class: 'sa-dot', 'aria-hidden': 'true', hidden: true}, h('span', {class: 'sa-dot__halo'}));
        const marks = h('span', {class: 'sa-chip__marks', 'aria-hidden': 'true', hidden: true});
        const label = h('span', {class: 'sa-sr'});
        const button = h('button', {
            type: 'button',
            class: 'a-badge a-badge-light edit-store-user sa-chip',
            'aria-haspopup': 'dialog',
            'aria-expanded': 'false'
        }, av, h('span', {class: 'sa-chip__label'}, name, dot), marks, label);
        button.addEventListener('click', event => {
            event.preventDefault();
            if (SA.popover) SA.popover.toggle(button);
        });
        const chip = {button, av, name, dot, marks, label, key: ''};
        chips.add(chip);
        return chip;
    };

    // An empty title keeps the chip's own tooltip from doubling up with the mark's.
    const markNode = mark => h('span', {class: 'sa-mark sa-mark--' + mark.key, 'data-sa-tip': mark.tip, title: ''}, mi(mark.icon));

    const statusLabel = marks => marks.length ? '，' + marks.map(mark => mark.text).join(' · ') : '';

    const paintChip = chip => {
        const account = state.account;
        if (!account) return;
        chip.av.replaceChildren(avatar(selfPerson(account), 24));
        chip.name.textContent = account.username;
        const marks = statusMarks(account);
        const key = marks.map(mark => mark.key).join(',');
        if (key !== chip.key) {
            chip.key = key;
            chip.marks.replaceChildren(...marks.map(markNode));
            chip.marks.hidden = !marks.length;
            chip.button.classList.toggle('has-marks', marks.length > 0);
        }
        const unread = state.unread;
        chip.dot.hidden = unread <= 0;
        chip.button.classList.toggle('has-unread', unread > 0);
        chip.label.textContent = statusLabel(marks) + '，' + unreadLabel(unread);
        chip.button.title = i18n('应用商店账户') + (unread > 0 ? ' · ' + unreadLabel(unread) : '');
    };

    /* ---------- mobile app bar ---------- */

    const ensureAppbar = () => {
        const bar = document.querySelector('#admin-mobile-shell .admin-mobile-appbar__top');
        if (!bar) return null;
        if (appbarButton && appbarButton.button.isConnected) return appbarButton;
        const av = h('span', {class: 'sa-appbar__av'});
        const dot = h('span', {class: 'sa-dot sa-dot--corner', 'aria-hidden': 'true', hidden: true}, h('span', {class: 'sa-dot__halo'}));
        const mark = h('span', {class: 'sa-appbar__mark', 'aria-hidden': 'true', hidden: true});
        const button = h('button', {
            type: 'button',
            class: 'admin-mobile-icon-button sa-appbar',
            'aria-haspopup': 'dialog',
            'aria-expanded': 'false'
        }, h('span', {class: 'sa-appbar__ring'}, av, mark, dot));
        button.addEventListener('click', event => {
            event.preventDefault();
            if (SA.popover) SA.popover.toggle(button);
        });
        bar.append(button);
        bar.classList.add('sa-has-account');
        appbarButton = {button, av, dot, mark};
        return appbarButton;
    };

    const paintAppbar = () => {
        const account = state.account;
        const entry = ensureAppbar();
        if (!entry || !account) return;
        entry.av.replaceChildren(avatar(selfPerson(account), 30));
        entry.dot.hidden = state.unread <= 0;
        // One corner mark only: the plan outranks the developer mark.
        const marks = statusMarks(account);
        const top = marks[0];
        entry.mark.hidden = !top;
        entry.mark.className = 'sa-appbar__mark' + (top ? ' sa-appbar__mark--' + top.key : '');
        entry.mark.replaceChildren(...(top ? [mi(top.icon)] : []));
        const label = i18n('应用商店账户') + statusLabel(marks) + '，' + unreadLabel(state.unread);
        entry.button.setAttribute('aria-label', label);
        entry.button.title = label;
    };

    const paintAll = () => {
        chips.forEach(chip => {
            if (!chip.button.isConnected) {
                chips.delete(chip);
                return;
            }
            paintChip(chip);
        });
        paintAppbar();
    };

    const onUnread = detail => {
        const unread = count(detail && detail.unread);
        paintAll();
        if (unread > lastUnread) {
            chips.forEach(chip => pop(chip.dot));
            if (appbarButton) pop(appbarButton.dot);
        }
        lastUnread = unread;
    };

    /* ---------- mount ---------- */

    const mount = data => {
        const account = SA.setAccount(data);
        if (!account) {
            // unexpected /service data: keep the old chip working
            if (typeof window.__acgStorePasswordPopup === 'function') {
                document.querySelectorAll('.store-text .edit-store-user:not(.sa-chip)').forEach(old => old.addEventListener('click', window.__acgStorePasswordPopup));
            }
            return false;
        }
        // The chip now carries the plan and developer marks and the balance lives in the panel. The old badges are
        // hidden rather than removed: the mobile shell still reads the plan from the header's text.
        legacyBadges().forEach(node => {
            node.hidden = true;
            node.setAttribute('aria-hidden', 'true');
            node.style.setProperty('display', 'none', 'important');
        });
        document.querySelectorAll('.store-text .edit-store-user').forEach(old => {
            if (old.classList.contains('sa-chip')) return;
            const chip = buildChip();
            old.replaceWith(chip.button);
        });
        if (!chips.size) {
            const holder = document.querySelector('#kt_header .store-text .a-badge-group, #kt_header .store-text');
            if (holder) holder.prepend(buildChip().button);
        }
        paintAll();
        lastUnread = state.unread;
        if (SA.poller) SA.poller.start(account.unread);
        if (state.unread > 0) {
            chips.forEach(chip => pop(chip.dot));
            if (appbarButton) pop(appbarButton.dot);
        }
        emit('mounted', account);
        return true;
    };

    SA.on('account', paintAll);
    SA.on('unread', onUnread);

    SA.chip = {
        triggers: () => Array.from(chips).map(chip => chip.button).concat(appbarButton ? [appbarButton.button] : [])
    };
    SA.mount = mount;

    // _admin.js may have received /service before this file arrived.
    if (window.__acgStoreService) mount(window.__acgStoreService);
})(window, document);
