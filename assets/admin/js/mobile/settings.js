(function (window, document) {
    'use strict';

    // The site's settings the way a phone shows settings: one list of sections, each on a page of its own. The pages keep
    // their forms. A section shows its rows of the form, and saving sends the whole form the way the page itself does.
    var api = window.AdminMobile;
    if (!api) return;
    var ui = api.ui;
    var PATHS = {
        website: '/admin/config/index',
        other: '/admin/config/other',
        security: '/admin/config/security',
        sms: '/admin/config/sms',
        email: '/admin/config/email'
    };
    var AWAY = 'data-admin-mobile-away';
    var CHECK = 'data-admin-mobile-check';
    var HINTS = 'data-admin-mobile-hints';
    var SPACE = '.adminMobileSettings';
    var FEW = 5;
    var FIELD_CLASSES = ['form-control', 'form-control-lg', 'form-control-solid', 'form-select', 'form-select-lg', 'form-select-solid'];
    var TEXT_CLASSES = ['fw-bold', 'fs-5', 'fs-6', 'mb-3', 'mb-4', 'mt-6', 'ps-2', 'text-muted'];
    var COLUMN_CLASSES = ['col-lg-4', 'col-lg-6', 'col-lg-8', 'col-lg-12', 'fv-row', 'd-flex', 'align-items-center', 'mt-3'];
    /** Row -> its note. fields.js adds to it once, so the same one comes back every time a section is opened */
    var notes = new WeakMap();
    /** Pages of other scripts that open part by part too: name -> their items. The first is the page itself, the rest lead back to it */
    var others = {};
    var session = null;

    /* What there is, and how each entry stands */

    function facts(name) {
        var node = document.getElementById('admin-mobile-settings-facts');
        return (node && node.getAttribute('data-' + name.replace(/_/g, '-'))) || '';
    }

    /** From the form when this page has the field, else from what the server noted for the list */
    function read(name) {
        var fields = document.querySelectorAll('#data-form [name="' + name + '"]');
        var field = fields[fields.length - 1];
        if (!field) return facts(name);
        return field.type === 'checkbox' ? (field.checked ? '1' : '0') : field.value.trim();
    }

    function chosen(name) {
        var select = document.querySelector('#data-form select[name="' + name + '"]');
        return select && select.selectedOptions[0] ? select.selectedOptions[0].textContent.trim() : '';
    }

    function state(on) {
        return on ? i18n('已开启') : i18n('未开启');
    }

    function themes() {
        var source = document.getElementById('md-config-themes-source');
        try { return JSON.parse((source && source.value) || '[]'); } catch (error) { return []; }
    }

    function withdrawals() {
        return [['cash_type_alipay', i18n('支付宝')], ['cash_type_wechat', i18n('微信')], ['cash_type_usdt', 'USDT'], ['cash_type_balance', i18n('钱包余额')]]
            .filter(function (item) { return read(item[0]) === '1'; }).map(function (item) { return item[1]; }).join(' · ');
    }

    function recharges() {
        var least = read('currency_symbol') + (read('recharge_min') || 0);
        return Number(read('recharge_max')) > 0 ? least + '–' + read('recharge_max') : '≥ ' + least;
    }

    function security(mode) {
        return mode === 'enforce' ? i18n('强制拦截') : (mode === 'off' ? i18n('未开启') : i18n('仅观察'));
    }

    /** {id, page, parts: headings of the form it covers, title, icon, words: other names to find it by, value()} */
    function catalogue() {
        return [
            {title: i18n('网站'), items: [
                {id: 'content', page: 'website', parts: ['brand', 'content'], title: i18n('网站内容'), icon: 'photo', words: 'logo 品牌 图标 圖示 店铺名称 店鋪名稱 网站标题 網站標題 关键词 關鍵詞 描述 公告 seo title name notice ロゴ タイトル', value: function () { return read('shop_name'); }},
                {id: 'theme', page: 'website', title: i18n('模板与背景'), icon: 'wand', words: '主题 主題 模板 会员中心 會員中心 背景图片 背景圖片 皮肤 theme background テーマ 背景', value: function () { return chosen('user_theme').replace(/\s*\(v[^)]*\)\s*$/, ''); }, badge: function () { return themes().filter(function (theme) { return theme && theme.have_update === true && theme.plugin_id; }).length; }},
                {id: 'home', page: 'other', title: i18n('首页展示'), icon: 'display', words: '首页 首頁 推荐 推薦 默认分类 預設分類 商品 home recommend category ホーム おすすめ', value: function () { return state(read('commodity_recommend') === '1'); }},
                {id: 'access', page: 'website', title: i18n('访问状态'), icon: 'power', words: '维护 維護 关站 關站 注册开关 註冊開關 maintenance closed メンテナンス', value: function () { return read('closed') === '1' ? i18n('维护中') : i18n('正常'); }}
            ]},
            {title: i18n('会员'), items: [
                {id: 'register', page: 'website', title: i18n('注册与验证'), icon: 'person', words: '注册 註冊 登录 登入 验证码 驗證碼 找回密码 找回密碼 用户名 用戶名 会话 會話 register login captcha session 登録 認証', value: function () { return read('registered_state') === '0' ? i18n('未开启') : chosen('registered_type'); }},
                {id: 'sms', page: 'sms', title: i18n('短信'), icon: 'bubble', words: '短信 簡訊 手机验证码 手機驗證碼 阿里云 阿里雲 腾讯云 騰訊雲 短信宝 sms', value: function () { return [i18n('阿里云'), i18n('腾讯云'), i18n('短信宝')][facts('sms') === '' ? -1 : Number(facts('sms'))] || i18n('未设置'); }},
                {id: 'email', page: 'email', title: i18n('邮箱'), icon: 'mail', words: '邮件 郵件 邮箱 信箱 smtp email mail メール', value: function () { return facts('email') || i18n('未设置'); }}
            ]},
            {title: i18n('店铺'), items: [
                {id: 'domain', page: 'other', title: i18n('域名与主站'), icon: 'globe', words: '域名 網域 回调 回調 白名单 白名單 强制登录 強制登入 domain callback whitelist ドメイン', value: function () { return read('domain').split(/[\s,，]+/)[0] || i18n('未设置'); }},
                {id: 'business', page: 'other', title: i18n('店铺与分站'), icon: 'store', words: '分站 商家 商户 商戶 开店 開店 cname dns 供货商 供貨商 substation merchant 販売者', value: function () { return state(read('business_state') !== '0'); }},
                {id: 'promote', page: 'other', title: i18n('推广'), icon: 'people', words: '推广 推廣 分成 返佣 下级 下級 promote affiliate commission 紹介', value: function () { return state(read('promote_state') !== '0'); }},
                {id: 'support', page: 'other', title: i18n('客服'), icon: 'bubbles', words: '客服 qq support service サポート', value: function () { return read('service_qq') || read('service_url') || i18n('未设置'); }},
                {id: 'card-file', page: 'website', title: i18n('文件卡密'), icon: 'archive', words: '文件 檔案 压缩包 壓縮包 上传大小 上傳大小 zip file ファイル', value: function () { return read('card_file_max_size') + ' MB'; }}
            ]},
            {title: i18n('财务'), items: [
                {id: 'currency', page: 'other', title: i18n('货币'), icon: 'cash', words: '货币 貨幣 汇率 匯率 币种 幣種 小数 小數 换算 換算 currency rate 通貨 レート', value: function () { return [read('currency_code'), read('currency_symbol')].filter(Boolean).join(' '); }},
                {id: 'recharge', page: 'other', title: i18n('充值'), icon: 'wallet', words: '充值 赠送 贈送 最低 最高 recharge top up チャージ', value: recharges},
                {id: 'cash', page: 'other', title: i18n('提现'), icon: 'card', words: '提现 提現 手续费 手續費 支付宝 支付寶 微信 usdt withdraw 出金', value: function () { return withdrawals() || i18n('未开启'); }}
            ]},
            {title: i18n('安全'), items: [
                {id: 'entrance', page: 'security', title: i18n('入口与日志'), icon: 'key', words: '后台入口 後台入口 安全入口 日志 日誌 锁屏 鎖屏 entrance log lock ログ ロック', value: function () { return read('admin_entrance_secret') || facts('entrance') === '1' ? i18n('已设置') : i18n('未设置'); }},
                {id: 'ip', page: 'security', title: i18n('来源 IP'), icon: 'server', words: 'ip cdn 代理 反向代理 proxy cloudflare プロキシ', value: function () { return facts('ip') || chosen('ip_get_mode').split(' - ')[0]; }},
                {id: 'link', page: 'security', title: i18n('外链域名白名单'), icon: 'link', words: '外链 外鏈 白名单 白名單 钓鱼 釣魚 link whitelist リンク', value: function () { return state(read('link_domain_filter') !== '0'); }},
                {id: 'csp', page: 'security', title: i18n('内容安全策略 CSP'), icon: 'shield', words: 'csp xss 脚本 腳本 拦截 攔截 script スクリプト', value: function () { return security(read('csp_mode')); }}
            ]}
        ];
    }

    function items() {
        var core = catalogue().reduce(function (list, group) { return list.concat(group.items); }, []);
        return Object.keys(others).reduce(function (list, page) { return list.concat(others[page]()); }, core);
    }

    function homeOf(page) {
        return others[page] ? others[page]()[0] : null;
    }

    function addressOf(item) {
        var home = homeOf(item.page);
        return PATHS[item.page] + (item.page === 'sms' || item.page === 'email' || (home && home.id === item.id) ? '' : '?section=' + item.id);
    }

    /** {page, item} of the current address; without an item it is the list. Null on every other page */
    function locate() {
        var path = window.location.pathname.replace(/\/+$/, '');
        var page = Object.keys(PATHS).find(function (name) { return PATHS[name] === path; });
        if (!page) return null;
        var wanted = page === 'sms' || page === 'email' ? page : new URLSearchParams(window.location.search).get('section');
        var item = wanted && items().find(function (entry) { return entry.page === page && (entry.id === wanted || (entry.parts || []).indexOf(wanted) >= 0); });
        return {page: page, item: item || homeOf(page)};
    }

    /* Changes to the page's own elements, all taken back when the section is left */

    function undo(step) {
        session.undo.push(step);
    }

    function swapClass(node, remove, add) {
        var gone = remove.filter(function (name) { return node.classList.contains(name); });
        var fresh = (add || []).filter(function (name) { return !node.classList.contains(name); });
        gone.forEach(function (name) { node.classList.remove(name); });
        fresh.forEach(function (name) { node.classList.add(name); });
        undo(function () {
            fresh.forEach(function (name) { node.classList.remove(name); });
            gone.forEach(function (name) { node.classList.add(name); });
        });
    }

    function setAttribute(node, name, value) {
        var before = node.getAttribute(name);
        node.setAttribute(name, value);
        undo(function () {
            if (before === null) node.removeAttribute(name);
            else node.setAttribute(name, before);
        });
    }

    function move(node, parent, before) {
        var home = node.parentNode;
        var next = node.nextSibling;
        parent.insertBefore(node, before || null);
        undo(function () { home.insertBefore(node, next && next.parentNode === home ? next : null); });
    }

    function add(node, parent, before) {
        parent.insertBefore(node, before || null);
        undo(function () { node.remove(); });
        return node;
    }

    function rename(node, text) {
        var content = Array.from(node.childNodes);
        node.textContent = text;
        undo(function () {
            node.textContent = '';
            content.forEach(function (child) { node.appendChild(child); });
        });
    }

    /* Rows of a section */

    /** What a hint says; the page gives the long ones in a few words for the phone */
    function textOf(node) {
        return node.getAttribute('data-admin-mobile-text') || Array.from(node.childNodes).map(function (child) { return child.nodeName === 'BR' ? '\n' : child.textContent.replace(/\s+/g, ' '); }).join('').trim();
    }

    /** A command of the page as a line of its own; the page's button still does it */
    function command(button, danger) {
        return ui.row({label: button.textContent.trim(), link: !danger, danger: danger, run: function () { button.click(); }});
    }

    /** Hints go below the card. One that the page rewrites while the form is used moves there itself */
    function notesOf(row, label) {
        var hints = Array.from(row.querySelectorAll('.form-text')).filter(function (hint) { return !hint.querySelector('button'); });
        var live = hints.find(function (hint) { return hint.querySelector('[data-promote-help]'); });
        var note = notes.get(row);
        if (!note) {
            var own = label && label.getAttribute('data-admin-mobile-note');
            note = ui.element('small', 'admin-mobile-form-help', live ? null : hints.map(textOf).concat(own || []).join('\n'));
            notes.set(row, note);
        }
        if (live) move(live, note);
        return add(note, row);
    }

    /** Links and "why is that" boxes of the page, as blue text at the end of the note */
    function moreOf(row, label, note) {
        var links = [];
        if (label) label.querySelectorAll('a[href]').forEach(function (link) { links.push({label: link.textContent.trim(), href: link.href}); });
        row.querySelectorAll('details').forEach(function (details) {
            var title = details.querySelector('strong').textContent.trim();
            links.push({label: title, run: function () {
                api.openSheet({id: 'settings-why', title: title, content: ui.element('p', 'admin-mobile-settings__why', details.querySelector('p').textContent.trim())});
            }});
        });
        return links.length ? function () {
            links.forEach(function (entry) {
                var node = ui.element(entry.href ? 'a' : 'button', 'admin-mobile-settings__more', entry.label);
                if (entry.href) {
                    node.href = entry.href;
                    node.target = '_blank';
                    node.rel = 'noopener';
                } else {
                    node.type = 'button';
                    node.addEventListener('click', entry.run);
                }
                add(node, note);
            });
        } : null;
    }

    function toolButton(icon, label, run) {
        var button = ui.element('button', 'admin-mobile-settings__tool', api.iconNode(icon));
        button.type = 'button';
        button.setAttribute('aria-label', label);
        button.addEventListener('click', run);
        return button;
    }

    /** The short placeholders of the phone and the long ones of the wide layout change places when the layout does */
    function swapHints(phone) {
        if (session.form.hasAttribute(HINTS) === phone) return;
        session.form.toggleAttribute(HINTS, phone);
        session.body.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(function (field) {
            var other = field.getAttribute('data-admin-mobile-hint');
            field.setAttribute('data-admin-mobile-hint', field.getAttribute('placeholder'));
            field.setAttribute('placeholder', other === null ? field.getAttribute('placeholder') : other);
        });
    }

    /** The boxes around an input only carried its width and the things beside it */
    function flatten(control) {
        control.querySelectorAll('input:not([type="checkbox"], [type="hidden"], [type="file"]), select, textarea').forEach(function (field) {
            var box = field.parentElement;
            if (box !== control) Array.from(box.children).forEach(function (child) { move(child, control); });
            swapClass(field, FIELD_CLASSES);
            var unit = field.getAttribute('data-admin-mobile-unit');
            if (unit) add(ui.element('span', 'admin-mobile-field__unit', unit), control, field.nextSibling);
            else if (field.nextElementSibling && field.nextElementSibling.matches('span.text-muted:not([role])')) swapClass(field.nextElementSibling, TEXT_CLASSES, ['admin-mobile-field__unit']);
        });
    }

    /** What is hidden behind dots can be shown: the page has the switch, the phone draws it */
    function dressSecret(control) {
        var toggle = control.querySelector('[role="button"][id$="-toggle"]');
        var input = control.querySelector('input[type="password"]');
        if (!toggle || !input) return;
        var button = toolButton('eye', toggle.getAttribute('aria-label'), function () {
            toggle.click();
            button.textContent = '';
            button.appendChild(api.iconNode(input.type === 'password' ? 'eye' : 'eye-off'));
        });
        add(button, control);
        undo(function () { if (input.type !== 'password') toggle.click(); });
    }

    function dressSelect(row, select, title) {
        var value = add(ui.element('span', 'admin-mobile-field__value'), select.parentNode, select);
        var sync = function () {
            var text = select.selectedOptions[0] ? select.selectedOptions[0].textContent.trim() : '';
            value.textContent = select.name === 'ip_get_mode' ? text.split(' - ')[0] : text;
        };
        session.syncs.push(sync);
        sync();
        var open = select.name === 'ip_get_mode' ? openAddresses : (/_theme$/.test(select.name) ? openThemes : null);
        if (open) {
            // The field layer lays its button over the row for long lists; the list it opens is a richer one here
            setAttribute(select, 'lay-search', '');
            var onPress = function (event) {
                if (!event.target.closest('.admin-mobile-field__press')) return;
                event.stopPropagation();
                open(select, title);
            };
            row.addEventListener('click', onPress, true);
            undo(function () { row.removeEventListener('click', onPress, true); });
        }
        // The page fills some lists after it has been built
        var observer = new MutationObserver(function () {
            session.syncs.forEach(function (run) { run(); });
            if (session.fields) session.fields.refresh();
        });
        observer.observe(select, {childList: true});
        undo(function () { observer.disconnect(); });
    }

    function dressChecks(row, control) {
        setAttribute(row, 'data-admin-mobile-field', 'checkbox');
        control.querySelectorAll('.form-check').forEach(function (option) {
            swapClass(option.parentElement, COLUMN_CLASSES);
            swapClass(option, ['form-check', 'form-check-inline', 'form-check-solid', 'me-5'], ['admin-mobile-row', 'admin-mobile-settings__option']);
            swapClass(option.querySelector('input'), ['form-check-input'], ['admin-mobile-switch']);
            swapClass(option.querySelector('span'), TEXT_CLASSES, ['admin-mobile-row__text']);
        });
    }

    /** The picture in use is the button that replaces it */
    function dressUpload(row, control) {
        var original = row.querySelector('button[data-acg-proxy]');
        var input = control.querySelector('input[type="text"]');
        if (!original || !input) return;
        var button = toolButton('photo', original.getAttribute('aria-label'), function () { original.click(); });
        var shown = null;
        button.setAttribute('data-picture', '');
        var sync = function () {
            var url = input.value.trim();
            if (url === shown) return;
            shown = url;
            button.textContent = '';
            var picture = url ? ui.element('img') : api.iconNode('photo');
            if (url) {
                picture.alt = '';
                picture.addEventListener('error', function () { picture.replaceWith(api.iconNode('photo')); }, {once: true});
                picture.src = url;
            }
            button.appendChild(picture);
        };
        add(button, control);
        session.syncs.push(sync);
        sync();
    }

    function dressLogo(row) {
        var change = row.querySelector('[data-kt-image-input-action="change"]');
        swapClass(row, [], ['admin-mobile-settings__logo']);
        swapClass(change, ['btn', 'btn-icon', 'btn-circle', 'btn-active-color-primary', 'w-25px', 'h-25px', 'bg-body', 'shadow'], ['admin-mobile-settings__change']);
        add(ui.element('span', '', change.getAttribute('aria-label')), change, change.firstChild);
        if (!row.querySelector('.admin-mobile-image-input--avatar')) notesOf(row);
    }

    /** Buttons that act on their own, not part of what is saved */
    function dressCommands(control, buttons) {
        swapClass(control, [], ['admin-mobile-settings__rows']);
        add(ui.element('div', 'admin-mobile-group', buttons.map(function (button) {
            return command(button, /danger/.test(button.className));
        })), control);
    }

    /** One record of a table of the page: what it is about, where it came from, how often, and the button it had */
    function record(line) {
        var cells = Array.from(line.cells);
        var button = line.querySelector('button');
        var badge = cells[0].querySelector('.badge');
        var broad = cells[1].querySelector('.badge');
        var name = cells[1].querySelector('code') || cells[1];
        var source = cells.length > 4 && cells[2].textContent.trim().replace(window.location.origin, '');
        var page = line.getAttribute('data-document');
        var detail = [badge && badge.textContent.trim(), source && source.split(' : ')[0] === page ? '' : page, source, broad && broad.textContent.trim()].filter(Boolean).join(' · ');
        var control = button ? ui.element('button', 'admin-mobile-button admin-mobile-settings__act' + (/danger/.test(button.className) ? ' is-danger' : ''), button.textContent.trim()) : null;
        if (control) {
            control.type = 'button';
            control.addEventListener('click', function () { api.dismissAllThen(function () { button.click(); }); });
        }
        return ui.row({label: name.textContent.trim(), detail: detail, value: cells.length > 4 ? cells[3].textContent.trim() : '', wrap: true, control: control});
    }

    /** A long table shows its first lines, the others are one press away */
    function dressRecords(row, control, title) {
        var lines = Array.from(row.querySelectorAll('tbody tr'));
        var clear = row.querySelector('#csp-clear');
        var few = lines.length > FEW + 1 ? lines.slice(0, FEW) : lines;
        swapClass(control, [], ['admin-mobile-settings__rows']);
        if (lines.length) add(ui.element('div', 'admin-mobile-group', few.map(record).concat(few === lines ? [] : ui.row({
            label: i18n('查看全部'),
            value: lines.length,
            next: true,
            run: function () { api.openSheet({id: 'settings-records', title: title, content: ui.element('div', 'admin-mobile-group', lines.map(record)), fullScreen: true}); }
        }))), control);
        if (!clear) return;
        var count = Array.from(clear.parentNode.childNodes).filter(function (node) { return node !== clear; }).map(function (node) { return node.textContent; }).join('').replace(/\s+/g, ' ').trim();
        add(ui.element('small', 'admin-mobile-form-help', count), control);
        add(ui.element('div', 'admin-mobile-group', command(clear, true)), control);
    }

    function dressRow(row) {
        if (row.querySelector('.image-input')) return dressLogo(row);
        var label = Array.from(row.children).find(function (node) { return node.matches('.col-form-label'); });
        var control = Array.from(row.children).find(function (node) { return node !== label && /(?:^|\s)col-/.test(node.className); });
        if (!control) return null;
        splitSecret(row, control, !!label);
        if (!label) {
            label = control.querySelector('.security-heading');
            if (label) move(label, row, control);
        }
        var more = moreOf(row, label, notesOf(row, label));
        if (label) {
            swapClass(label, COLUMN_CLASSES.concat(TEXT_CLASSES), ['admin-mobile-field__label']);
            if (label.hasAttribute('data-admin-mobile-label')) rename(label, label.getAttribute('data-admin-mobile-label'));
            // Nothing to fill in, or left blank to keep what is stored
            if (row.querySelector('.form-switch, [type="password"][data-admin-mobile-hint]')) swapClass(label, ['required']);
        }
        swapClass(row, [], ['admin-mobile-field']);
        swapClass(control, COLUMN_CLASSES, ['admin-mobile-field__control']);
        var title = label ? label.textContent.trim() : '';
        var buttons = Array.from(control.querySelectorAll('.request-log-clear, #currency-convert-btn'));
        var editor = control.querySelector('.notice-editor');
        if (control.querySelector('.form-check-inline')) dressChecks(row, control);
        else if (buttons.length) dressCommands(control, buttons);
        else if (row.querySelector('table:not([id])')) dressRecords(row, control, title);
        else if (editor) setAttribute(row, 'data-admin-mobile-field', 'editorv2');
        else if (!control.querySelector('table')) {
            flatten(control);
            dressSecret(control);
            dressUpload(row, control);
            control.querySelectorAll('select').forEach(function (select) { dressSelect(row, select, title); });
        }
        return more;
    }

    /** The page keeps the switch of the request log and its key in one block; they are two settings */
    function splitSecret(row, control, labelled) {
        var heading = labelled && control.querySelector('.form-switch') && control.querySelector('.security-heading');
        if (!heading) return;
        var column = ui.element('div', 'col-lg-12');
        var second = add(ui.element('div', 'row mb-6', column), row.parentNode, row.nextSibling);
        while (heading.nextElementSibling) move(heading.nextElementSibling, column);
        move(heading, column, column.firstChild);
        session.extra.push(second);
    }

    /* The richer lists */

    function openAddresses(select, title) {
        api.pick({
            title: title,
            items: Array.from(select.options).map(function (option) {
                var parts = option.textContent.trim().split(' - ');
                return {value: option.value, label: parts[0], detail: parts.slice(1).join(' - ')};
            }),
            values: [select.value],
            onPick: function (value) { api.select.commit(select, value); }
        });
    }

    function themeIcon(theme, name) {
        var letter = ui.element('span', 'admin-mobile-settings__theme-icon', String(name || '').trim().charAt(0).toUpperCase());
        if (!theme || !theme.icon) return letter;
        var picture = ui.element('img', 'admin-mobile-settings__theme-icon');
        picture.src = theme.icon;
        picture.alt = '';
        picture.loading = 'lazy';
        picture.addEventListener('error', function () { picture.replaceWith(letter); }, {once: true});
        return picture;
    }

    /** config/index.js answers to any element marked like the buttons in its own dropdown */
    function themeAct(name, key) {
        api.dismissAllThen(function () {
            var button = ui.element('button');
            button.hidden = true;
            button.setAttribute('data-theme-act', name);
            button.setAttribute('data-theme-key', key);
            document.body.appendChild(button);
            button.click();
            button.remove();
        });
    }

    function themeMenu(theme, anchor) {
        var key = theme.info.KEY;
        var used = Array.from(session.form.querySelectorAll('select[name$="_theme"]')).some(function (select) { return select.value === key; });
        api.openActions({id: 'settings-theme-menu', title: theme.info.NAME, anchor: anchor, actions: [
            theme.have_update === true ? {label: i18n('更新到') + ' v' + theme.update_version, icon: 'update', run: function () { themeAct('update', key); }} : null,
            {label: i18n('模板配置'), icon: 'gear', run: function () { themeAct('setting', key); }},
            used ? null : {label: i18n('卸载'), icon: 'trash', danger: true, run: function () { themeAct('uninstall', key); }}
        ].filter(Boolean)});
    }

    function openThemes(select, title) {
        var known = themes();
        var sheet = null;
        var rows = Array.from(select.options).map(function (option) {
            var theme = known.find(function (item) { return item && item.info && item.info.KEY === option.value; });
            var label = theme ? theme.info.NAME : option.textContent.trim();
            var summary = theme ? String(theme.info.DESCRIPTION || '').trim() : '';
            var detail = theme ? ['v' + theme.info.VERSION, summary === label ? '' : summary].filter(Boolean).join(' · ') : '';
            var row = ui.row({
                lead: theme ? themeIcon(theme, label) : null,
                label: label,
                detail: detail,
                badge: theme && theme.have_update === true ? ui.element('span', 'admin-mobile-settings__fresh', i18n('有更新')) : null,
                run: function () {
                    sheet.close();
                    api.select.commit(select, option.value);
                }
            });
            row.setAttribute('role', 'option');
            row.setAttribute('aria-selected', option.selected ? 'true' : 'false');
            row.insertBefore(api.iconNode('check', 'admin-mobile-pick__tick'), row.firstChild);
            if (!theme) return row;
            var more = toolButton('more', label + ' ' + i18n('更多操作'), function () { themeMenu(theme, more); });
            more.setAttribute('aria-haspopup', 'menu');
            return ui.element('div', 'admin-mobile-settings__theme', [row, more]);
        });
        var list = ui.element('div', 'admin-mobile-group admin-mobile-pick admin-mobile-settings__themes', rows);
        list.setAttribute('role', 'listbox');
        sheet = api.openSheet({id: 'settings-themes', title: title, content: list, fullScreen: true});
        var current = list.querySelector('[aria-selected="true"]');
        if (current) current.scrollIntoView({block: 'center'});
    }

    /* A section */

    function sift() {
        var part = '';
        var parts = session.item.parts || [session.item.id];
        Array.from(session.body.children).forEach(function (node) {
            if (node.hasAttribute('data-admin-mobile-section')) part = node.getAttribute('data-admin-mobile-section');
            var away = part !== '' && parts.indexOf(part) < 0;
            if (node.hasAttribute(AWAY) !== away) node.toggleAttribute(AWAY, away);
        });
    }

    function saveButton() {
        return session.form.querySelector('.save-data, #submit');
    }

    function save() {
        var button = saveButton();
        if (!button || button.disabled) return;
        if (document.activeElement && session.body.contains(document.activeElement)) document.activeElement.blur();
        if (everywhere(function () { return api.pageWorkflows.validateForm(session.form); })) button.click();
    }

    /** The form is sent as a whole, so a value missing in another section stops it too: reveal() then brings up that section */
    function everywhere(run) {
        session.form.setAttribute(CHECK, '');
        try { return run(); } finally { if (session) session.form.removeAttribute(CHECK); }
    }

    function isDirty() {
        return session.form.hasAttribute('data-admin-mobile-form-dirty');
    }

    function syncActions() {
        if (session.item.parts && !session.item.parts.length) return api.shell.clearActions('settings');
        var button = saveButton();
        api.shell.setActions('settings', [{
            id: 'save',
            icon: 'check',
            label: i18n('保存'),
            primary: true,
            busy: !!button && (button.disabled || button.getAttribute('aria-busy') === 'true'),
            disabled: !isDirty(),
            run: save
        }], {priority: 30});
    }

    function dressSection(item) {
        session.item = item;
        session.syncs = [];
        session.extra = [];
        setAttribute(session.container, 'data-admin-mobile-settings', 'section');
        sift();
        var rows = Array.from(session.body.children).filter(function (node) { return node.matches('.row') && !node.hasAttribute(AWAY); });
        var later = rows.map(dressRow);
        later = later.concat(session.extra.map(dressRow));
        session.body.querySelectorAll(':scope > .alert:not([' + AWAY + '])').forEach(function (alert) {
            var words = alert.querySelector('[data-admin-mobile-text]');
            if (words) rename(words, textOf(words));
            swapClass(alert, ['alert', 'alert-primary', 'alert-dismissible', 'bg-light-primary', 'd-flex', 'flex-column', 'flex-sm-row', 'align-items-center', 'p-5', 'mb-5', 'mb-10'], ['admin-mobile-settings__note']);
        });
        session.form.querySelectorAll('.send-test-message').forEach(function (button) {
            add(ui.element('div', 'admin-mobile-group', command(button)), session.body);
        });
        if (!rows.length) swapClass(session.form.closest('.card'), [], ['d-none']);
        if (item.dress) item.dress(kit);
        session.fields = api.fields.mount(session.body);
        later.forEach(function (run) { if (run) run(); });
        var fields = session.fields;
        undo(function () { fields.unmount(); });
        undo(function () { session.fields = null; });
        api.shell.setTitle(item.title, {large: 'none'});
        syncActions();
    }

    /** What the items of other scripts build with. All of it goes away with the section */
    var kit = {
        add: function (node) { return add(node, session.container); },
        /** A line at the end of the fields that can only be read */
        tell: function (label, value) {
            var rows = session.body.querySelectorAll(':scope > .row:not([' + AWAY + '])');
            var input = ui.element('input');
            input.type = 'text';
            input.readOnly = true;
            input.value = value;
            add(ui.element('div', 'row admin-mobile-field', [
                ui.element('label', 'admin-mobile-field__label', label),
                ui.element('div', 'admin-mobile-field__control', input)
            ]), session.body, rows[rows.length - 1].nextSibling);
        },
        enter: function (id) { enter(items().find(function (item) { return item.id === id && item.page === session.place.page; })); },
        /** Runs now, and again whenever one of the nodes changes */
        watch: function (nodes, run) {
            var observer = new MutationObserver(run);
            nodes.filter(Boolean).forEach(function (node) { observer.observe(node, {childList: true, subtree: true, characterData: true, attributes: true}); });
            undo(function () { observer.disconnect(); });
            run();
        }
    };

    /** A row of another section needs attention: show that section. The address stays, back still leads to the list */
    function reveal(row) {
        if (!session || !session.item || !row.hasAttribute(AWAY)) return;
        session.form.removeAttribute(CHECK);
        var part = '';
        Array.from(session.body.children).some(function (node) {
            if (node.hasAttribute('data-admin-mobile-section')) part = node.getAttribute('data-admin-mobile-section');
            return node === row;
        });
        var item = items().find(function (entry) { return entry.page === session.place.page && (entry.parts || [entry.id]).indexOf(part) >= 0; });
        if (!item) return;
        takeBack();
        dressSection(item);
    }

    /* The list */

    function plainName(link) {
        var text = link.textContent.trim();
        return text.replace(/^[^0-9A-Za-z\u00c0-\u024f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/, '') || text;
    }

    /** Settings pages that plugins add to the tabs of the wide layout */
    function added() {
        var core = Object.keys(PATHS).map(function (name) { return PATHS[name]; });
        return Array.from(document.querySelectorAll('#kt_toolbar .md-tabs a[href]')).filter(function (link) { return core.indexOf(link.pathname) < 0; }).map(function (link) {
            return ui.row({icon: 'puzzle', label: plainName(link), href: link.getAttribute('href'), next: true});
        });
    }

    function showList() {
        var place = session.place;
        var sections = catalogue().map(function (group) {
            var rows = group.items.filter(function (item) { return place.page === 'website' || item.page === place.page; }).map(function (item) {
                var badge = item.badge && item.badge();
                return ui.row({icon: item.icon, label: item.title, value: item.value(), badge: badge || null, next: true, href: addressOf(item), run: function () { enter(item); }});
            });
            return rows.length ? ui.group({title: place.page === 'website' ? group.title : '', rows: rows}) : null;
        }).filter(Boolean);
        var plugins = place.page === 'website' ? added() : [];
        if (plugins.length) sections.push(ui.group({title: i18n('插件'), rows: plugins}));
        setAttribute(session.container, 'data-admin-mobile-settings', 'list');
        add(ui.element('div', 'admin-mobile-settings__list', sections), session.container, session.container.firstChild);
        api.shell.setTitle('');
        api.shell.clearActions('settings');
    }

    /* Going from one to the other. Both are the same document, so the browser's history gets an entry and nothing is loaded */

    function fade(update) {
        if (typeof document.startViewTransition !== 'function' || document.visibilityState !== 'visible' || api.motion.reduced()) return update();
        var transition = document.startViewTransition(update);
        transition.ready.catch(function () {});
        transition.finished.catch(function () {});
        return transition;
    }

    /** pjax goes by the id of an entry: with the same one it leaves going back and forth to us */
    function setAddress(address) {
        var url = new URL(address, window.location.origin).href;
        window.history.replaceState(Object.assign({}, window.history.state || {}, {url: url}), '', url);
        var pjax = window.jQuery && window.jQuery.pjax;
        if (pjax && pjax.state) pjax.state = Object.assign({}, pjax.state, {url: url});
    }

    function enter(item) {
        if (session.leaving) return;
        if (item.page !== session.place.page || api.views.current()) {
            api.navigate(addressOf(item));
            return;
        }
        api.pageWorkflows.requestLeave(function () {
            var given = isDirty();
            session.leaving = true;
            api.trail.push();
            setAddress(addressOf(item));
            show(given, function () { window.scrollTo(0, 0); });
        });
    }

    /** What was typed and given up must not come back with the next visit */
    function show(given, settle) {
        if (given) window.jQuery.pjax.reload({container: '#pjax-container', fragment: '#pjax-container', timeout: 8000});
        else fade(function () {
            api.mount('section');
            settle();
        });
    }

    /** Opened by its address there is nothing to go back to: the list takes the place of the section */
    function leaveUp() {
        api.pageWorkflows.requestLeave(function () {
            var home = homeOf(session.place.page);
            if (!home && session.place.page !== 'website') {
                window.jQuery.pjax({url: PATHS.website, container: '#pjax-container', fragment: '#pjax-container', timeout: 8000, push: false, replace: true});
                return;
            }
            var given = isDirty();
            setAddress(home ? addressOf(home) : PATHS.website);
            show(given, function () { window.scrollTo(0, 0); });
        });
    }

    window.addEventListener('popstate', function () {
        if (!session || !api.isMounted()) return;
        var place = locate();
        var pjax = window.jQuery && window.jQuery.pjax;
        var entry = window.history.state;
        if (!place || place.page !== session.place.page || (place.item && place.item.id) === (session.place.item && session.place.item.id)) return;
        if (pjax && pjax.state && entry && entry.id !== pjax.state.id) return;
        setAddress(window.location.href);
        show(isDirty(), function () { api.trail.restore(); });
    });

    /* Life */

    function takeBack() {
        session.undo.splice(0).reverse().forEach(function (step) { step(); });
    }

    function mount() {
        var container = document.getElementById('kt_content_container');
        var form = container && container.querySelector('#data-form');
        var body = form && form.querySelector('.card-body');
        if (!body) return;
        var $ = window.jQuery;
        session = {place: locate(), item: null, container: container, form: form, body: body, undo: [], syncs: [], extra: [], fields: null, frame: 0, leaving: false};
        // Without this class the wide layout leaves the form alone, and its dropdowns go with it
        container.classList.remove('md-settings');
        container.classList.add('admin-mobile-settings');
        body.classList.add('admin-mobile-fields');
        swapHints(true);
        if ($.fn.select2) $(form).find('select.select2-hidden-accessible').select2('destroy');
        api.shell.setContextTabs(false);
        if (session.place.item) dressSection(session.place.item);
        else showList();
        var home = homeOf(session.place.page);
        if (session.place.item && !(home && home.id === session.place.item.id) && !api.trail.canGoBack()) api.shell.setBack('settings', leaveUp, {label: home ? home.title : i18n('网站设置')});

        var sync = function () {
            if (!session || session.frame) return;
            session.frame = window.requestAnimationFrame(function () {
                session.frame = 0;
                session.syncs.forEach(function (run) { run(); });
                if (session.item) syncActions();
            });
        };
        $(form).on('input' + SPACE + ' change' + SPACE, sync);
        document.addEventListener('admin:mobile:form-dirty', sync);
        session.observer = new MutationObserver(function (records) {
            if (session.item && records.some(function (record) { return record.type === 'childList'; })) sift();
            sync();
        });
        session.observer.observe(body, {childList: true});
        session.observer.observe(form, {attributes: true, attributeFilter: ['data-admin-mobile-form-dirty']});
        if (saveButton()) session.observer.observe(saveButton(), {attributes: true, attributeFilter: ['disabled', 'aria-busy']});
        session.stop = function () {
            $(form).off(SPACE);
            document.removeEventListener('admin:mobile:form-dirty', sync);
            session.observer.disconnect();
        };
    }

    function unmount() {
        if (!session) return;
        if (session.stop) session.stop();
        window.cancelAnimationFrame(session.frame);
        takeBack();
        session.body.querySelectorAll(':scope > [' + AWAY + ']').forEach(function (node) { node.removeAttribute(AWAY); });
        session.body.classList.remove('admin-mobile-fields');
        if (!api.isEnabled()) {
            swapHints(false);
            session.body.querySelectorAll('.admin-mobile-field__press').forEach(function (button) { button.remove(); });
        }
        session.container.classList.remove('admin-mobile-settings');
        session.container.classList.add('md-settings');
        if (session.container.isConnected && !api.isEnabled() && window.mdReinitSettingsSelect2) window.mdReinitSettingsSelect2([]);
        session = null;
    }

    api.settings = {
        isActive: function () { return !!locate(); },
        reveal: reveal,
        add: function (page, path, list) {
            PATHS[page] = path;
            others[page] = list;
        },
        /** The server refused the form: point at the field it means, in whichever section that is */
        focusError: function (form, message) {
            if (session && session.item) everywhere(function () { return api.pageWorkflows.focusFormError(form, message); });
            else api.pageWorkflows.focusFormError(form, message);
        }
    };

    // Marks the page as a form, so that leaving it half changed asks like the other settings do
    api.registerRecipe({id: 'admin-config-security', title: '安全设置', pageType: 'settings', workflow: 'settings-form', match: {routes: [PATHS.security]}});

    api.registerWorkflow({id: 'admin-mobile-settings', match: function () { return !!locate(); }, mount: mount, unmount: unmount});

    // Pages of plugins among the settings: the list replaces the tabs that lead from one to the next
    api.registerWorkflow({
        id: 'admin-mobile-settings-added',
        match: function () { return !locate() && !!document.querySelector('#kt_toolbar .md-tabs a[href$="' + PATHS.website + '"]'); },
        mount: function () {
            api.shell.setContextTabs(false);
            if (!api.trail.canGoBack()) api.shell.setBack('settings', function () { api.navigate(PATHS.website); }, {label: i18n('网站设置')});
        }
    });

    api.views.addSearchSource(function () {
        return items().filter(function (item) { return item.words; }).map(function (item) {
            var home = homeOf(item.page);
            return {label: item.title, group: home ? home.title : i18n('网站设置'), icon: item.icon, words: item.words, href: addressOf(item)};
        });
    });
}(window, document));
