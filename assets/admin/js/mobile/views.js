(function (window, document) {
    'use strict';

    // Everything (全部) and search: views above the page, reached from the tab bar. The page underneath stays as it was.
    var api = window.AdminMobile;
    if (!api) return;
    var STATE = 'adminMobileView';
    var current = '';
    var query = '';
    var queryTimer = 0;
    var bound = false;
    var cancelled = false;
    var ui = null;
    // Lists that can be searched right from here, with the field that takes each kind of text
    var lookups = [
        {route: '/admin/order/index', fields: [
            {name: 'equal-trade_no', test: /^\d{15,24}$/},
            {name: 'equal-contact', test: /^.{2,64}$/}
        ]},
        {route: '/admin/user/index', fields: [
            {name: 'equal-id', test: /^\d{1,7}$/},
            {name: 'equal-phone', test: /^\+?\d{8,15}$/},
            {name: 'equal-email', test: /^[^@\s]+@[^@\s]+$/},
            {name: 'search-username', test: /^.{1,64}$/}
        ]},
        {route: '/admin/commodity/index', fields: [{name: 'search-name', test: /^.{1,64}$/}]},
        {route: '/admin/card/index', fields: [{name: 'search-secret', test: /^.{2,128}$/}]}
    ];

    function panel(name) {
        return document.querySelector('[data-admin-mobile-view-panel="' + name + '"]');
    }

    function host(name) {
        var section = panel(name);
        return section && section.querySelector('[data-admin-mobile-view-content]');
    }

    function field() {
        return document.querySelector('[data-admin-mobile-search-input]');
    }

    function titleOf(name) {
        return name === 'all' ? i18n('全部') : (name === 'search' ? i18n('搜索') : '');
    }

    /* Everything */

    function textOf(selector) {
        var node = document.querySelector(selector);
        return node ? (node.textContent || '').trim() : '';
    }

    function version() {
        var latest = textOf('.latest-version');
        var known = latest !== '';
        var fresh = known && latest.indexOf('Latest') >= 0;
        return {
            local: textOf('.local-version').replace(/^v/i, ''),
            next: known && !fresh ? ((latest.match(/v?[\d.]*\d/) || [''])[0].replace(/^v/i, '')) : '',
            fresh: fresh
        };
    }

    function accountRow() {
        var section = panel('all');
        var link = document.querySelector('#kt_header a[href="/admin/manage/set"]');
        var name = section.getAttribute('data-name') || i18n('管理员');
        var parts = [section.getAttribute('data-role') || '', version().local ? i18n('核心') + ' ' + version().local : ''];
        if (api.shell.isEnterprise()) parts.push(i18n('企业版'));
        return ui.row({
            className: 'admin-mobile-account',
            lead: ui.avatar(name, section.getAttribute('data-avatar')),
            label: name,
            detail: parts.filter(Boolean).join(' · '),
            href: link ? '/admin/manage/set' : null,
            run: link ? function () { api.navigate('/admin/manage/set'); } : null,
            next: !!link
        });
    }

    function leadOf(item) {
        return item.lead ? (item.lead() || api.iconNode('puzzle', 'admin-mobile-row__icon')) : null;
    }

    function menuRow(item, plain) {
        return ui.row({
            icon: item.icon,
            lead: plain ? null : leadOf(item),
            label: item.label,
            badge: item.badge,
            next: true,
            href: /^(?:#|javascript:)/i.test(item.href) ? null : item.href,
            run: function () { api.navigation.follow(item); }
        });
    }

    /** The pages of one plugin share a row that opens them as a list of their own */
    function menuRows(items) {
        var branches = [];
        return items.reduce(function (rows, item) {
            if (!item.branch) return rows.concat(menuRow(item));
            if (branches.indexOf(item.branch) >= 0) return rows;
            branches.push(item.branch);
            var pages = items.filter(function (other) { return other.branch === item.branch; });
            if (pages.length < 2) return rows.concat(menuRow(Object.assign({}, item, {label: item.branch.label})));
            var waiting = pages.reduce(function (sum, page) { return sum + (parseInt(page.badge, 10) || 0); }, 0);
            return rows.concat(ui.row({
                lead: leadOf(item.branch),
                label: item.branch.label,
                badge: waiting ? String(waiting) : '',
                next: true,
                run: function () {
                    api.openSheet({id: 'menu-pages', page: true, title: item.branch.label, content: ui.group({rows: pages.map(function (page) { return menuRow(page, true); })})});
                }
            }));
        }, []);
    }

    function languages() {
        var options = Array.from(document.querySelectorAll('#md-lang-menu [data-lang-value]'));
        var active = typeof getVar === 'function' ? getVar('LANG') || 'zh-cn' : 'zh-cn';
        return options.map(function (option) {
            var code = option.getAttribute('data-lang-value');
            return {code: code, name: (option.textContent || '').trim(), checked: code === active};
        });
    }

    function languageRow() {
        var list = languages();
        if (list.length < 2 || typeof setLang !== 'function') return null;
        return ui.row({
            icon: 'globe',
            label: i18n('语言'),
            value: (list.find(function (item) { return item.checked; }) || {}).name,
            next: 'menu',
            run: function (event, node) {
                api.openActions({id: 'language', title: i18n('语言'), anchor: node, actions: list.map(function (item) {
                    return {label: item.name, checked: item.checked, run: function () { if (!item.checked) setLang(item.code); }};
                })});
            }
        });
    }

    function serverRow() {
        var select = document.querySelector('#kt_header .app-server-select');
        if (!select || !window.jQuery) return null;
        var name = function (option) { return option ? (option.textContent || '').trim().replace(/^[^:：]*[:：]/, '') : ''; };
        return ui.row({
            icon: 'server',
            label: i18n('商店节点'),
            value: name(select.options[select.selectedIndex]),
            next: 'menu',
            run: function (event, node) {
                api.openActions({id: 'store-server', title: i18n('商店节点'), anchor: node, actions: Array.from(select.options).map(function (option) {
                    return {label: name(option), checked: option.selected, run: function () {
                        if (option.selected) return;
                        window.jQuery(select).val(option.value).trigger('change');
                        node.querySelector('.admin-mobile-row__value').textContent = name(option);
                    }};
                })});
            }
        });
    }

    function updateRow() {
        var state = version();
        return ui.row({
            icon: 'download',
            label: i18n('检查更新'),
            value: state.next ? 'v' + state.next : (state.fresh ? i18n('已是最新') : ''),
            badge: state.next ? '1' : null,
            next: true,
            // The version window belongs to global.js; its trigger stays bound while the desktop menu is hidden
            run: function () {
                var trigger = document.querySelector('.latest-update');
                if (trigger) trigger.click();
                else api.navigate('/admin/store/home');
            }
        });
    }

    function signOut() {
        var question = i18n('确定要退出当前后台账号吗？');
        var leave = function () {
            var go = function () { window.location.href = '/admin/authentication/logout'; };
            if (api.pageWorkflows && typeof api.pageWorkflows.requestLeave === 'function') api.pageWorkflows.requestLeave(go);
            else go();
        };
        if (typeof message !== 'undefined' && typeof message.ask === 'function') message.ask(question, leave, i18n('退出登录'), i18n('退出'));
        else if (window.confirm(question)) leave();
    }

    function renderAll(target) {
        var content = document.createDocumentFragment();
        content.appendChild(ui.group({rows: [accountRow()]}));
        api.navigation.menu().forEach(function (group) {
            if (group.key === 'Main') return;
            content.appendChild(ui.group({title: group.title, rows: menuRows(group.items)}));
        });
        var store = document.querySelector('#kt_header a[href="/admin/store/home"]');
        var apps = [store ? ui.row({icon: 'store', label: i18n('应用商店'), next: true, run: function () { api.navigate('/admin/store/home'); }}) : null, serverRow(), updateRow()].filter(Boolean);
        content.appendChild(ui.group({title: i18n('应用'), rows: apps}));
        content.appendChild(ui.group({title: i18n('本机'), rows: [
            ui.row({icon: 'half', label: i18n('外观'), value: api.appearance.label(), next: true, run: function () { api.appearance.open(); }}),
            languageRow()
        ].filter(Boolean)}));
        content.appendChild(ui.group({className: 'admin-mobile-section--last', rows: [
            ui.row({label: i18n('退出登录'), danger: true, center: true, run: signOut})
        ]}));
        target.replaceChildren(content);
    }

    /* Search */

    function marked(value, needle) {
        var node = ui.element('span', '');
        var position = needle ? value.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase()) : -1;
        if (position < 0) return ui.append(node, value);
        return ui.append(node, [value.slice(0, position), ui.element('mark', '', value.slice(position, position + needle.length)), value.slice(position + needle.length)]);
    }

    function functions() {
        var items = api.navigation.menu().reduce(function (list, group) { return list.concat(group.items); }, []);
        if (document.querySelector('#kt_header a[href="/admin/store/home"]')) items.push({label: i18n('应用商店'), href: '/admin/store/home', icon: 'store', group: i18n('应用')});
        items.push({label: i18n('个人设置'), href: '/admin/manage/set', icon: 'person', group: i18n('账户')});
        items.push({label: i18n('外观'), icon: 'half', group: i18n('本机'), run: function () { api.appearance.open(); }});
        return items.concat(extraFunctions());
    }

    /** Pages inside a feature, registered by the modules that own them: [{label, group, icon, href, words, run}] */
    var sources = [];
    function extraFunctions() {
        return sources.reduce(function (list, source) {
            try { return list.concat(source() || []); } catch (error) { console.error(error); return list; }
        }, []);
    }

    function functionRow(item, needle) {
        return ui.row({
            icon: item.icon,
            lead: leadOf(item),
            label: marked(item.label, needle),
            detail: item.group,
            badge: item.badge,
            next: true,
            run: function () {
                if (item.run) item.run();
                else if (item.source) api.navigation.follow(item);
                else api.navigate(item.href);
            }
        });
    }

    function lookupLabel(route) {
        return {
            '/admin/order/index': [i18n('在订单中查找'), i18n('订单号、联系方式')],
            '/admin/user/index': [i18n('在会员中查找'), i18n('用户名、UID、邮箱、手机号')],
            '/admin/commodity/index': [i18n('在商品中查找'), i18n('商品名称')],
            '/admin/card/index': [i18n('在卡密中查找'), i18n('卡密内容')]
        }[route];
    }

    function openLookup(lookup, value) {
        var match = value ? lookup.fields.find(function (candidate) { return candidate.test.test(value); }) : null;
        if (api.quickSearch && match) api.quickSearch.request({route: lookup.route, field: match.name, value: value});
        else if (api.quickSearch) api.quickSearch.request({route: lookup.route, focus: true});
        else api.navigate(lookup.route);
    }

    function lookupRows(value) {
        return lookups.filter(function (lookup) {
            return !value || lookup.fields.some(function (candidate) { return candidate.test.test(value); });
        }).map(function (lookup) {
            var label = lookupLabel(lookup.route);
            return ui.row({
                icon: api.navigation.routeIcon(lookup.route),
                label: value ? label[0] : label[1],
                detail: value ? value : label[0],
                next: true,
                run: function () { openLookup(lookup, value); }
            });
        });
    }

    function renderSearch(target) {
        var content = document.createDocumentFragment();
        var needle = query.trim();
        if (!needle) {
            var recent = api.navigation.recent().slice(0, 4);
            if (recent.length) content.appendChild(ui.group({title: i18n('最近使用'), rows: recent.map(function (item) { return functionRow(item, ''); })}));
            content.appendChild(ui.group({title: i18n('直接查找'), rows: lookupRows('')}));
        } else {
            var lower = needle.toLocaleLowerCase();
            var matching = function (fields) {
                return functions().filter(function (item) {
                    return fields.some(function (name) { return String(item[name] || '').toLocaleLowerCase().indexOf(lower) >= 0; });
                });
            };
            var found = matching(['label']);
            matching(['words']).forEach(function (item) {
                if (!found.some(function (other) { return other.label === item.label && other.group === item.group; })) found.push(item);
            });
            if (!found.length) found = matching(['group']);
            found = found.slice(0, 14);
            if (found.length) content.appendChild(ui.group({title: i18n('功能'), rows: found.map(function (item) { return functionRow(item, needle); })}));
            content.appendChild(ui.group({title: i18n('数据'), rows: lookupRows(needle)}));
        }
        target.replaceChildren(content);
    }

    function render(name) {
        var target = host(name);
        if (!target) return;
        ui = api.ui;
        if (name === 'all') renderAll(target);
        else renderSearch(target);
    }

    /* Switching */

    function show(name) {
        if (current === name) return;
        current = name;
        if (name) document.documentElement.setAttribute('data-admin-mobile-view', name);
        else document.documentElement.removeAttribute('data-admin-mobile-view');
        if (name) render(name);
        if (name !== 'search') {
            var input = field();
            if (input && document.activeElement === input) input.blur();
            if (input) input.value = '';
            query = '';
            // Cancelled: the keyboard goes on from the button that opened the view
            if (cancelled && !name) document.querySelector('[data-admin-mobile-search]').focus({preventScroll: true});
            cancelled = false;
        }
        api.navigation.refreshActive();
        api.shell.render();
        api.emit('admin:mobile:viewchange', {view: name});
    }

    function wanted() {
        var value = window.history.state && window.history.state[STATE];
        return value === 'all' || value === 'search' ? value : '';
    }

    function open(name, options) {
        if (!api.isEnabled() || !panel(name)) return;
        var enter = function () {
            if (current !== name) {
                if (current) {
                    var state = Object.assign({}, window.history.state || {});
                    state[STATE] = name;
                    window.history.replaceState(state, '', window.location.href);
                } else {
                    var extra = {};
                    extra[STATE] = name;
                    api.trail.push(extra);
                }
                show(name);
                window.scrollTo(0, 0);
            }
            if (options && options.focus && field()) field().focus({preventScroll: true});
        };
        if (api.overlay && api.overlay.hasOpenEntries()) api.dismissAllThen(enter);
        else enter();
    }

    function close() {
        if (!current) return;
        if (wanted()) window.history.back();
        else {
            show('');
            api.trail.restore();
        }
    }

    function sync() {
        var name = wanted();
        if (name === current) return false;
        show(name);
        return true;
    }

    function bind() {
        if (bound) return;
        bound = true;
        var nav = document.querySelector('[data-admin-mobile-bottom-nav]');
        var input = field();
        window.addEventListener('popstate', function () {
            if (api.isMounted() && sync()) api.trail.restore();
        });
        if (!input || !nav) return;
        var cancel = nav.querySelector('[data-admin-mobile-search-cancel]');
        var fields = [input, cancel];
        input.addEventListener('focus', function () { nav.classList.add('is-typing'); });
        fields.forEach(function (node) {
            node.addEventListener('blur', function (event) {
                if (fields.indexOf(event.relatedTarget) < 0) nav.classList.remove('is-typing');
            });
        });
        input.addEventListener('input', function () {
            window.clearTimeout(queryTimer);
            queryTimer = window.setTimeout(function () {
                query = input.value;
                if (current === 'search') render('search');
            }, 60);
        });
        input.addEventListener('keydown', function (event) {
            if (event.isComposing || event.key !== 'Enter') return;
            event.preventDefault();
            query = input.value;
            render('search');
            var first = host('search').querySelector('button.admin-mobile-row');
            if (query.trim() && first) first.click();
        });
        /** Empties the field first; with nothing in it the view goes away */
        var leave = function (keyboard) {
            if (input.value) {
                input.value = '';
                query = '';
                render('search');
                if (keyboard) input.focus({preventScroll: true});
                else input.blur();
                return;
            }
            input.blur();
            nav.classList.remove('is-typing');
            cancelled = true;
            close();
        };
        cancel.addEventListener('mousedown', function (event) { event.preventDefault(); });
        cancel.addEventListener('click', function () { leave(document.activeElement === cancel); });
        // What lies above the view answers the key first
        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !current || api.overlay.hasOpenEntries() || document.querySelector('.swal2-container')) return;
            event.preventDefault();
            if (current === 'search') leave(true);
            else close();
        });
    }

    api.views = {
        current: function () { return current; },
        title: titleOf,
        open: open,
        close: close,
        sync: sync,
        /** Let a feature add its inner pages to search: source() returns [{label, group, icon, href|run, words}] */
        addSearchSource: function (source) { if (typeof source === 'function') sources.push(source); },
        refresh: function () { if (current) render(current); },
        mount: function () {
            bind();
            sync();
        },
        unmount: function () { show(''); }
    };
    document.addEventListener('admin:mobile:appearancechange', function () { if (current === 'all') render('all'); });
    document.addEventListener('admin:mobile:storestatus', function () { if (current === 'all') render('all'); });
}(window, document));
