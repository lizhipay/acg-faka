(function (window, document) {
    'use strict';

    // The page of the person signed in: name and picture, how to sign in, where they are signed in. The controls of the
    // wide layout stay the ones that act and are read for what they say; here they show as rows.
    var api = window.AdminMobile;
    if (!api || !api.settings) return;
    var ui = api.ui;

    function one(selector) {
        return document.querySelector(selector);
    }

    function textOf(node) {
        return node ? node.textContent.trim() : '';
    }

    function offered(node) {
        return !!node && node.style.display !== 'none';
    }

    function press(selector) {
        return function () { api.dismissAllThen(function () { one(selector).click(); }); };
    }

    /** A button of the page as a row with the button's own words; nothing while the page hides it */
    function command(selector, danger) {
        var button = one(selector);
        return offered(button) ? ui.row({label: textOf(button).replace(/^vpn_key/, ''), link: !danger, danger: danger, disabled: button.disabled, run: press(selector)}) : null;
    }

    /** A place for rows that are drawn again whenever the page changes what they are made of */
    function live(kit, sources, rows) {
        var place = kit.add(ui.element('div', 'admin-mobile-settings__live'));
        kit.watch(sources.map(one), function () { place.replaceChildren.apply(place, rows().filter(Boolean)); });
    }

    /* Passkeys */

    function passkeys() {
        return Array.from(document.querySelectorAll('#passkey-list .pk-item')).map(function (node) {
            return {
                name: textOf(node.querySelector('.pk-name')),
                detail: textOf(node.querySelector('.pk-item__meta')),
                own: '#passkey-list .pk-item[data-id="' + Number(node.getAttribute('data-id')) + '"] '
            };
        });
    }

    function passkeyRow(passkey) {
        return ui.row({icon: 'key', label: passkey.name, detail: passkey.detail, control: api.iconNode('more', 'admin-mobile-settings__dots'), run: function (event, row) {
            api.openActions({id: 'account-passkey', title: passkey.name, anchor: row.querySelector('.admin-mobile-settings__dots'), actions: [
                {label: i18n('重命名'), icon: 'edit', run: press(passkey.own + '.pk-rename')},
                {label: i18n('删除'), icon: 'trash', danger: true, run: press(passkey.own + '.pk-del')}
            ]});
        }});
    }

    function showPasskeys(kit) {
        live(kit, ['#passkey-list', '#passkey-add-btn', '#passkey-hint'], function () {
            var hint = one('#passkey-hint');
            return [ui.group({
                rows: passkeys().map(passkeyRow).concat(command('#passkey-add-btn')),
                note: offered(hint) ? textOf(hint) : i18n('Touch ID / Windows Hello / 安全密钥，免密码登录与解锁')
            })];
        });
    }

    /* Verification codes */

    function showCode(kit) {
        live(kit, ['#g2fa-status', '#g2fa-bind-btn', '#g2fa-unbind-btn', '#g2fa-retry-btn'], function () {
            return [ui.group({rows: [ui.row({label: i18n('状态'), value: textOf(one('#g2fa-status'))})]}), ui.group({rows: [
                command('#g2fa-bind-btn'),
                command('#g2fa-unbind-btn', true),
                command('#g2fa-retry-btn')
            ]})];
        });
    }

    /* Devices */

    function devices() {
        return Array.from(document.querySelectorAll('#md-device-session-list .md-device-session')).map(function (node) {
            var revoke = node.querySelector('.md-device-session__revoke');
            return {
                name: textOf(node.querySelector('strong')),
                current: node.classList.contains('is-current'),
                icon: node.querySelector('.fa-display') ? 'display' : 'phone',
                facts: Array.from(node.querySelectorAll('.md-device-session__meta-item')).map(function (item) {
                    var label = item.querySelector('b').textContent;
                    return {label: label.replace(/[：:]\s*$/, ''), value: item.textContent.slice(label.length).trim(), detail: item.title};
                }),
                revoke: revoke ? '.md-device-session__revoke[data-session-id="' + Number(revoke.dataset.sessionId) + '"]' : ''
            };
        });
    }

    function openDevice(device) {
        api.openSheet({id: 'account-device', title: device.name, content: ui.element('div', '', [
            ui.group({rows: device.facts.map(function (fact) { return ui.row(fact); })}),
            device.revoke ? ui.group({rows: [ui.row({label: i18n('退出'), danger: true, run: press(device.revoke)})]}) : null
        ])});
    }

    function deviceRow(device) {
        var seen = device.facts[1] ? device.facts[1].value : '';
        var address = device.facts[3] ? device.facts[3].value : '';
        return ui.row({icon: device.icon, label: device.name, detail: [seen, address].filter(Boolean).join(' · '), next: true, run: function () { openDevice(device); }});
    }

    function showDevices(kit) {
        live(kit, ['#md-device-session-list', '#md-device-session-status', '.md-session-retry', '.md-session-revoke-others', '.md-session-revoke-all'], function () {
            var list = devices();
            var others = list.filter(function (device) { return !device.current; });
            if (!list.length) return [ui.group({rows: [ui.row({label: textOf(one('#md-device-session-status')), className: 'is-quiet', wrap: true}), command('.md-session-retry')]})];
            return [
                ui.group({title: i18n('当前设备'), rows: list.filter(function (device) { return device.current; }).map(deviceRow).concat(
                    others.length ? command('.md-session-revoke-others', true) : null,
                    command('.md-session-revoke-all', true)
                )}),
                others.length ? ui.group({title: i18n('其他设备'), rows: others.map(deviceRow)}) : null
            ];
        });
    }

    /* The page itself */

    /** Asks in the words of the same line at the end of the list of everything */
    function signOut() {
        api.ask({title: i18n('退出登录'), text: i18n('确定要退出当前后台账号吗？'), action: i18n('退出')}, function () {
            api.pageWorkflows.requestLeave(function () { window.location.href = one('#data-form .logout').href; });
        });
    }

    function showProfile(kit) {
        kit.tell(i18n('邮箱'), one('#data-form').getAttribute('data-admin-mobile-email'));
        live(kit, ['#g2fa-status', '#passkey-list', '#md-device-session-list'], function () {
            return [ui.group({title: i18n('安全'), rows: [
                ui.row({icon: 'lock', label: i18n('修改密码'), next: true, run: function () { kit.enter('password'); }}),
                ui.row({icon: 'key', label: i18n('通行密钥'), value: passkeys().length || i18n('未设置'), next: true, run: function () { kit.enter('passkey'); }}),
                ui.row({icon: 'shield', label: i18n('谷歌验证器'), value: textOf(one('#g2fa-status')), next: true, run: function () { kit.enter('code'); }}),
                ui.row({icon: 'phone', label: i18n('登录设备'), value: devices().length || '', next: true, run: function () { kit.enter('devices'); }})
            ]})];
        });
        kit.add(ui.group({rows: [ui.row({label: i18n('退出登录'), danger: true, center: true, run: signOut})]}));
    }

    api.settings.add('account', '/admin/manage/set', function () {
        return [
            {id: 'account', page: 'account', title: i18n('个人设置'), icon: 'person', dress: showProfile},
            {id: 'password', page: 'account', title: i18n('修改密码'), icon: 'lock', words: '密码 密碼 password パスワード'},
            {id: 'passkey', page: 'account', parts: [], title: i18n('通行密钥'), icon: 'key', words: '通行密钥 通行密鑰 指纹 指紋 面容 passkey touch id face id windows hello パスキー', dress: showPasskeys},
            {id: 'code', page: 'account', parts: [], title: i18n('谷歌验证器'), icon: 'shield', words: '两步验证 兩步驗證 动态码 動態碼 二次验证 二次驗證 google authenticator 2fa totp 認証', dress: showCode},
            {id: 'devices', page: 'account', parts: [], title: i18n('登录设备'), icon: 'phone', words: '登录设备 登入裝置 会话 會話 退出 登出 session device sign out 端末 ログアウト', dress: showDevices}
        ];
    });
}(window, document));
