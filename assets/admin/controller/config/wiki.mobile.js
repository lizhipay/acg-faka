(function (window, document) {
    'use strict';

    // A plugin's documents on the phone: the text is the page, the list of documents and the search over them open as a sheet
    var api = window.AdminMobile;
    var body = document.body;
    if (!api || !body || !body.classList.contains('admin-wiki-page')) return;

    var root = document.documentElement;
    var SOURCE = 'wiki';
    var FIRST = 'adminWikiFirst';
    var name = (document.title || '').split(' - ')[0].trim() || i18n('插件');
    var title = name;
    var menuRequest = null;
    var closeDocs = null;

    /* Side menu: the page has none of its own, so 「全部」 reads the one of the dashboard */

    function hasMenu() {
        return !!document.getElementById('kt_aside_menu');
    }

    function installMenu(html) {
        var page = new window.DOMParser().parseFromString(html, 'text/html');
        var menu = page.getElementById('kt_aside_menu');
        if (!menu) throw new Error(i18n('后台菜单不可用'));
        if (hasMenu()) return;
        // The version window belongs to the dashboard
        menu.querySelectorAll('.latest-update').forEach(function (node) { node.classList.remove('latest-update'); });
        var header = document.createElement('div');
        header.id = 'kt_header';
        ['a[href="/admin/store/home"]', 'a[href="/admin/manage/set"]', '#md-lang-menu'].forEach(function (selector) {
            var node = page.querySelector('#kt_header ' + selector);
            if (node) header.appendChild(document.importNode(node, true));
        });
        [document.importNode(menu, true), header].forEach(function (node) {
            node.hidden = true;
            node.classList.add('admin-wiki-menu-source');
            body.appendChild(node);
        });
        api.navigation.rebuild();
    }

    function loadMenu() {
        if (hasMenu()) return Promise.resolve();
        if (!menuRequest) {
            menuRequest = window.fetch('/admin/dashboard/index', {credentials: 'same-origin', headers: {'Accept': 'text/html'}}).then(function (response) {
                if (!response.ok) throw new Error(i18n('后台菜单加载失败'));
                return response.text();
            }).then(installMenu).finally(function () { menuRequest = null; });
        }
        return menuRequest;
    }

    function menuFailed() {
        if (!api.isEnabled()) return;
        api.openSheet({
            id: 'wiki-menu-error',
            title: i18n('全部'),
            content: api.ui.empty({
                icon: 'cloud',
                title: i18n('暂时无法读取后台菜单'),
                action: {label: i18n('返回后台'), run: function () { window.location.href = '/admin/dashboard/index'; }}
            })
        });
    }

    /* Documents */

    /** docsify scrolls to a heading only after a link it saw being pressed, and not at all to the address it is on */
    function visit(href, hash) {
        if (href === window.location.href) {
            var heading = document.getElementById(decodeURIComponent(hash.split('?id=')[1] || ''));
            window.scrollTo({top: heading ? window.scrollY + heading.getBoundingClientRect().top - window.$docsify.topMargin : 0, behavior: 'smooth'});
            return;
        }
        var step = document.createElement('a');
        step.href = href;
        body.appendChild(step);
        step.click();
        step.remove();
    }

    function follow(event) {
        var link = event.target.closest('a[href]');
        if (!link || link.target === '_blank') return;
        if (link.origin !== window.location.origin || link.pathname !== window.location.pathname) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        api.dismissAllThen(visit.bind(null, link.href, link.hash));
    }

    function openDocs() {
        var sidebar = document.querySelector('main > aside.sidebar');
        if (closeDocs || !sidebar) return;
        var place = document.createComment('sidebar');
        sidebar.replaceWith(place);
        sidebar.addEventListener('click', follow, true);
        closeDocs = function () {
            closeDocs = null;
            sidebar.removeEventListener('click', follow, true);
            place.replaceWith(sidebar);
        };
        var sheet = api.openSheet({
            id: 'wiki-documents',
            title: i18n('文档'),
            content: sidebar,
            fullScreen: true,
            className: 'admin-wiki-docs-sheet',
            onClose: function () { if (closeDocs) closeDocs(); }
        });
        if (!sheet) closeDocs();
    }

    /** docsify draws the clear button as a plain box */
    function nameClearButton() {
        var clear = document.querySelector('.sidebar .search .clear-button');
        if (!clear || clear.hasAttribute('role')) return;
        clear.setAttribute('role', 'button');
        clear.setAttribute('tabindex', '0');
        clear.setAttribute('aria-label', i18n('清除文档搜索'));
        clear.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            clear.click();
        });
    }

    /* Page */

    /** The heading of the document is the title of the page; the one in the text stays for the wide layout */
    function readTitle() {
        var heading = document.querySelector('.markdown-section > h1:first-child');
        title = heading ? heading.textContent.trim() || name : name;
        if (api.isEnabled()) api.shell.setTitle(title);
    }

    /** The page opens in a tab of its own, where nothing lies behind the first document */
    function markFirst() {
        if (window.history.length > 1) return;
        var state = Object.assign({}, window.history.state || {});
        state[FIRST] = true;
        window.history.replaceState(state, '', window.location.href);
    }

    function back() {
        if (window.history.state && window.history.state[FIRST]) window.location.href = '/admin/plugin/index';
        else window.history.back();
    }

    function configure() {
        if (!api.isEnabled()) return;
        api.shell.setTitle(title);
        api.shell.setBack(SOURCE, back);
        api.shell.setActions(SOURCE, [{id: 'documents', icon: 'list', label: i18n('文档'), run: openDocs}]);
        loadMenu().catch(function () {});
    }

    function setPageInert(inert) {
        var main = document.querySelector('.admin-wiki-page > main');
        if (main) main.inert = inert;
    }

    window.$docsify = window.$docsify || {};
    if (api.isEnabled()) {
        window.$docsify.topMargin = document.querySelector('[data-admin-mobile-appbar]').offsetHeight + 12;
        // By its own address the first document is marked in the list and shows its headings there
        if (/^(?:#\/?)?$/.test(window.location.hash)) window.history.replaceState(window.history.state, '', '#/' + String(window.$docsify.homepage || 'README.md').replace(/\.md$/i, ''));
    }
    window.$docsify.plugins = (window.$docsify.plugins || []).concat(function (hook) {
        hook.mounted(nameClearButton);
        hook.ready(markFirst);
        hook.doneEach(readTitle);
    });

    document.addEventListener('admin:mobile:mount', configure);
    document.addEventListener('admin:mobile:unmount', function () {
        if (closeDocs) closeDocs();
        setPageInert(false);
    });
    document.addEventListener('admin:mobile:overlayopen', function () { setPageInert(true); });
    document.addEventListener('admin:mobile:overlayclose', function (event) {
        if (!event.detail || !event.detail.remaining) setPageInert(false);
    });
    new MutationObserver(function () {
        if (root.hasAttribute('data-admin-mobile-view') && !hasMenu()) loadMenu().catch(menuFailed);
    }).observe(root, {attributes: true, attributeFilter: ['data-admin-mobile-view']});
    configure();
}(window, document));
