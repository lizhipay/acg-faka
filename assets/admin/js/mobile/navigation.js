(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;
    var RECENT_KEY = 'admin-mobile-recent';
    var observer = null;
    var root = null;
    var bound = false;
    var rebuildTimer = 0;
    var tabs = ['home', 'orders', 'tickets', 'all'];
    var routes = {home: '/admin/dashboard', orders: '/admin/order', tickets: '/admin/ticket'};
    var routeIcons = {
        '/admin/dashboard/index': 'chart',
        '/admin/user/index': 'people',
        '/admin/ticket/index': 'bubbles',
        '/admin/message/index': 'bell',
        '/admin/recharge/order': 'wallet',
        '/admin/user/bill': 'receipt',
        '/admin/user/group': 'medal',
        '/admin/user/businessLevel': 'crown',
        '/admin/cash/index': 'cash',
        '/admin/category/index': 'folder',
        '/admin/commodity/index': 'box',
        '/admin/card/index': 'key',
        '/admin/coupon/index': 'coupon',
        '/admin/order/index': 'doc',
        '/admin/store/index': 'link',
        '/admin/store/priceTemplate': 'percent',
        '/admin/config/index': 'gear',
        '/admin/manage/index': 'admin',
        '/admin/plugin/index': 'puzzle',
        '/admin/pay/plugin': 'plug',
        '/admin/pay/index': 'card',
        '/admin/file/index': 'photo',
        '/admin/lang/index': 'translate',
        '/admin/log/index': 'history'
    };

    function pathOf(href) {
        try { return new URL(href, window.location.origin).pathname.replace(/\/+$/, '') || '/'; } catch (error) { return ''; }
    }

    function activeKey() {
        var view = api.views && api.views.current();
        if (view === 'all') return 'all';
        var here = window.location.pathname;
        return Object.keys(routes).find(function (name) { return here === routes[name] || here.indexOf(routes[name] + '/') === 0; }) || 'all';
    }

    function refreshActive() { mark(activeKey()); }

    function mark(active) {
        if (!root) return;
        var bar = root.querySelector('.admin-mobile-tabbar');
        root.querySelectorAll('[data-admin-mobile-nav], [data-admin-mobile-all]').forEach(function (item) {
            var selected = (item.getAttribute('data-admin-mobile-nav') || 'all') === active;
            item.classList.toggle('is-active', selected);
            if (selected) item.setAttribute('aria-current', 'page');
            else item.removeAttribute('aria-current');
        });
        if (bar) bar.style.setProperty('--admin-mobile-tab', tabs.indexOf(active));
        var nav = root.querySelector('[data-admin-mobile-bottom-nav]');
        if (nav) nav.classList.toggle('is-seek', !!(api.views && api.views.current() === 'search'));
    }

    function isSourceMenuLinkAllowed(link, menuRoot) {
        var node = link;
        while (node && node !== menuRoot) {
            if (
                node.hidden
                || node.getAttribute('aria-hidden') === 'true'
                || node.getAttribute('aria-disabled') === 'true'
                || node.classList.contains('d-none')
                || node.classList.contains('hide')
                || node.classList.contains('hidden')
                || node.classList.contains('disabled')
            ) {
                return false;
            }
            var inlineStyle = node.style;
            if (inlineStyle && (inlineStyle.display === 'none' || inlineStyle.visibility === 'hidden')) {
                return false;
            }
            node = node.parentElement;
        }
        return true;
    }

    function groupTitle(value) {
        var title = String(value || '').trim();
        var names = {
            Main: i18n('概览'),
            User: i18n('会员'),
            Trade: i18n('交易'),
            Shared: i18n('共享'),
            Config: i18n('设置'),
            Plugin: i18n('插件'),
            Store: i18n('应用'),
            System: i18n('系统')
        };
        return names[title] || title;
    }

    /** The plugin's own menu icon, copied without its ids, styles or handlers */
    function foreignIcon(link) {
        var source = link.querySelector('.menu-icon');
        var glyph = source && source.querySelector('img, svg, i, .material-icons, .material-icons-outlined');
        if (!glyph) return null;
        var own = glyph.matches('i, .material-icons, .material-icons-outlined') ? api.fontIcon(glyph) : '';
        if (own) return api.iconNode(own, 'admin-mobile-row__icon');
        var holder = api.ui.element('span', 'admin-mobile-row__icon');
        var clone = glyph.cloneNode(true);
        [clone].concat(Array.from(clone.querySelectorAll('*'))).forEach(function (node) {
            Array.from(node.attributes).forEach(function (attribute) {
                if (attribute.name === 'id' || attribute.name === 'style' || /^on/i.test(attribute.name)) node.removeAttribute(attribute.name);
            });
        });
        clone.setAttribute('aria-hidden', 'true');
        if (clone.tagName === 'IMG') {
            clone.className = 'admin-mobile-row__icon';
            clone.alt = '';
            return clone;
        }
        holder.appendChild(clone);
        return holder;
    }

    /** Counts in a menu entry: the badges of the core, and whatever a plugin draws with nothing but a number in it */
    function countsIn(link) {
        return Array.from(link.querySelectorAll('*')).filter(function (node) {
            return node.matches('.ticket-admin-badge, .update-badge, .badge, [data-menu-badge]')
                || (!node.children.length && !node.classList.contains('menu-title') && /^\d{1,4}\+?$/.test(node.textContent.trim()));
        });
    }

    function badgeOf(link) {
        var badge = countsIn(link).find(function (node) {
            return !node.hidden && node.style.display !== 'none' && window.getComputedStyle(node).display !== 'none' && (node.textContent || '').trim();
        });
        // 「4 个更新」 is a count here, as on every other badge
        return badge ? badge.textContent.trim().replace(/^(\d+\+?).*$/, '$1') : '';
    }

    function titleOf(link) {
        var title = link.querySelector('.menu-title') || link;
        var copy = title.cloneNode(true);
        countsIn(copy).forEach(function (node) { node.remove(); });
        return ((copy.textContent || '').trim() || title.textContent || '').replace(/\s+/g, ' ').trim();
    }

    /**
     * Groups of the side menu the signed-in account may use: [{title, items: [{label, href, icon, lead, badge, source, branch}]}].
     * branch: {label, lead}, one object shared by the pages a plugin hangs under a single entry
     */
    function menu() {
        var source = document.getElementById('kt_aside_menu');
        var groups = [];
        var group = null;
        if (!source) return groups;
        Array.from(source.children).forEach(function (item) {
            var section = item.querySelector(':scope > .menu-content .menu-section');
            if (section) {
                group = {key: section.textContent.trim(), title: groupTitle(section.textContent), items: []};
                groups.push(group);
                return;
            }
            var heading = item.querySelector(':scope > .menu-sub') && item.querySelector(':scope > .menu-link');
            var branch = heading && titleOf(heading) ? {label: titleOf(heading), lead: function () { return foreignIcon(heading); }} : null;
            item.querySelectorAll('a.menu-link[href]').forEach(function (link) {
                if (!isSourceMenuLinkAllowed(link, source) || (link === heading && !isPage(link.getAttribute('href')))) return;
                var label = titleOf(link);
                if (!label) return;
                if (!group) {
                    group = {key: '', title: '', items: []};
                    groups.push(group);
                }
                var href = link.getAttribute('href');
                var icon = routeIcons[pathOf(href)] || '';
                var parent = icon ? null : branch;
                group.items.push({
                    label: label, href: href, icon: icon, badge: badgeOf(link), source: link, group: parent ? parent.label : group.title, branch: parent,
                    lead: icon ? null : function () { return foreignIcon(link) || (parent ? parent.lead() : null); }
                });
            });
        });
        return groups.filter(function (entry) { return entry.items.length; });
    }

    /** Entries without a page of their own (javascript:, #) are buttons */
    function isPage(href) {
        return !!href && !/^(?:#|javascript:)/i.test(href);
    }

    function follow(item) {
        if (!isPage(item.href)) item.source.click();
        else if (item.source.target === '_blank') window.open(item.source.href, '_blank', 'noopener');
        else api.navigate(item.href);
    }

    function remember() {
        var here = window.location.pathname;
        if (Object.keys(routes).some(function (name) { return here.indexOf(routes[name]) === 0; })) return;
        var known = menu().some(function (group) { return group.items.some(function (item) { return pathOf(item.href) === here; }); });
        if (!known) return;
        try {
            var list = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]').filter(function (path) { return typeof path === 'string' && path !== here; });
            list.unshift(here);
            window.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
        } catch (error) {}
    }

    function recent() {
        var stored = [];
        try { stored = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]'); } catch (error) {}
        if (!Array.isArray(stored)) return [];
        var items = menu().reduce(function (list, group) { return list.concat(group.items); }, []);
        return stored.map(function (path) { return items.find(function (item) { return pathOf(item.href) === path; }); }).filter(Boolean);
    }

    /** From the home screen there is no browser to reload with: the tab one is on does it, once at the top */
    function renew() {
        var list = api.fallback && api.fallback.current();
        if (list && list.table) list.table.reload({pageNumber: 1});
        else if (window.jQuery && window.jQuery.pjax) window.jQuery.pjax.reload('#pjax-container', {fragment: '#pjax-container', timeout: 8000, viewTransition: false});
    }

    function press(item, event) {
        var nav = root.querySelector('[data-admin-mobile-bottom-nav]');
        var name = item.getAttribute('data-admin-mobile-nav') || 'all';
        event.preventDefault();
        if (nav && nav.classList.contains('is-min')) {
            nav.classList.remove('is-min');
            return;
        }
        var view = api.views && api.views.current();
        if (name === 'all') {
            if (view === 'all') window.scrollTo({top: 0, behavior: 'smooth'});
            else if (view === 'search') api.views.close();
            else api.views.open('all');
            return;
        }
        var href = item.getAttribute('href');
        if (view === 'search' && activeKey() === name) {
            api.views.close();
            return;
        }
        if (!view && pathOf(href) === (window.location.pathname.replace(/\/+$/, '') || '/')) {
            if (window.scrollY > 4) window.scrollTo({top: 0, behavior: 'smooth'});
            else if (window.location.search) api.navigate(href);
            else renew();
            return;
        }
        if (view && pathOf(href) === window.location.pathname) {
            api.views.close();
            return;
        }
        if (api.closeAll) api.closeAll({silentHistory: true});
        // Tabs change at once: a cross-fade would swallow the second of two quick taps
        api.navigate(href, {instant: true});
        if (pathOf(href) === window.location.pathname) mark(name);
    }

    function handleClick(event) {
        var item = event.target.closest('[data-admin-mobile-nav], [data-admin-mobile-all]');
        if (item) {
            press(item, event);
            return;
        }
        var search = event.target.closest('[data-admin-mobile-search]');
        if (search) {
            event.preventDefault();
            if (api.views) api.views.open('search', {focus: true});
        }
    }

    /** The selection follows a finger that slides along the bar and lands where it lets go */
    function bindTracking(bar) {
        var gesture = null;
        var itemAt = function (x) {
            return Array.from(bar.querySelectorAll('[data-admin-mobile-nav], [data-admin-mobile-all]')).findIndex(function (item) {
                var box = item.getBoundingClientRect();
                return x >= box.left && x < box.right;
            });
        };
        bar.addEventListener('touchstart', function (event) {
            if (event.touches.length !== 1 || bar.parentNode.matches('.is-min, .is-seek')) return;
            gesture = {x: event.touches[0].clientX, index: -1, moved: false};
        }, {passive: true});
        bar.addEventListener('touchmove', function (event) {
            if (!gesture) return;
            var x = event.touches[0].clientX;
            if (!gesture.moved && Math.abs(x - gesture.x) < 10) return;
            gesture.moved = true;
            if (event.cancelable) event.preventDefault();
            var index = itemAt(x);
            if (index < 0) return;
            gesture.index = index;
            bar.classList.add('is-tracking');
            bar.style.setProperty('--admin-mobile-tab', index);
        }, {passive: false});
        var finish = function (event) {
            if (!gesture) return;
            var current = gesture;
            gesture = null;
            bar.classList.remove('is-tracking');
            if (!current.moved) return;
            if (event.cancelable) event.preventDefault();
            var item = event.type === 'touchend' ? bar.querySelectorAll('[data-admin-mobile-nav], [data-admin-mobile-all]')[current.index] : null;
            if (item && !item.classList.contains('is-active')) press(item, event);
            else refreshActive();
        };
        bar.addEventListener('touchend', finish);
        bar.addEventListener('touchcancel', finish);
    }

    function observeMenu() {
        var source = document.getElementById('kt_aside_menu');
        if (observer) observer.disconnect();
        observer = null;
        if (!source || !window.MutationObserver) return;
        observer = new MutationObserver(function () {
            window.clearTimeout(rebuildTimer);
            rebuildTimer = window.setTimeout(function () {
                rebuildTimer = 0;
                if (api.views) api.views.refresh();
            }, 60);
        });
        observer.observe(source, {subtree: true, childList: true, attributes: true, characterData: true});
    }

    api.navigate = function (href, options) {
        if (!href) return;
        options = options || {};
        var navigate = function () {
            if (window.jQuery && window.jQuery.pjax) window.jQuery.pjax(Object.assign({
                url: href,
                container: '#pjax-container',
                fragment: '#pjax-container',
                timeout: 8000
            }, options.instant ? {viewTransition: false} : null));
            else window.location.href = href;
        };
        if (!options.skipPageGuard && api.pageWorkflows && typeof api.pageWorkflows.requestLeave === 'function') return api.pageWorkflows.requestLeave(navigate);
        navigate();
    };

    api.navigation = {
        menu: menu,
        follow: follow,
        recent: recent,
        routeIcon: function (href) { return routeIcons[pathOf(href)] || ''; },
        openAll: function (options) {
            if (!api.views) return;
            return options && options.focusSearch ? api.views.open('search', {focus: true}) : api.views.open('all');
        },
        rebuild: function () { if (api.views) api.views.refresh(); },
        mount: function () {
            root = api.shell && api.shell.ensure();
            if (!root) return;
            if (!bound) {
                bound = true;
                root.addEventListener('click', handleClick);
                var bar = root.querySelector('.admin-mobile-tabbar');
                if (bar) bindTracking(bar);
            }
            observeMenu();
            refreshActive();
            remember();
        },
        refresh: function () {
            refreshActive();
            observeMenu();
            remember();
        },
        refreshActive: refreshActive,
        unmount: function () {
            if (observer) observer.disconnect();
            observer = null;
            if (rebuildTimer) window.clearTimeout(rebuildTimer);
            rebuildTimer = 0;
        }
    };
}(window, document));
