(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;
    var MAX_ICONS = 3;
    var root = null;
    var clickHandler = null;
    var scrollFrame = 0;
    var fitFrame = 0;
    var lastScroll = 0;
    var turnScroll = 0;
    var actionSources = new Map();
    var actionRoute = '';
    var actionSignature = '';
    var backSources = new Map();
    var tabbarSources = new Map();
    var customTitle = null;
    var contextTabsOff = false;
    var searchState = {source: '', priority: -1};
    var storeStatusObserver = null;
    var storeStatusSource = null;
    // Pages reached from the tab bar itself have nothing above them, so they show no back button
    var rootRoutes = ['/admin/dashboard/index', '/admin/order/index', '/admin/ticket/index'];

    function ensure() {
        root = document.getElementById('admin-mobile-shell');
        if (root) return root;
        // Pages without the shared footer still get sheets and menus, just no bars
        root = document.createElement('div');
        root.id = 'admin-mobile-shell';
        root.className = 'admin-mobile-shell';
        root.innerHTML = '<div class="admin-mobile-backdrop" data-admin-mobile-backdrop></div><div class="admin-mobile-overlay-host" data-admin-mobile-overlay-host></div>';
        document.body.appendChild(root);
        return root;
    }

    function part(name) {
        return ensure().querySelector('[data-admin-mobile-' + name + ']');
    }

    function heading() {
        return document.querySelector('[data-admin-mobile-heading]');
    }

    function path() {
        return api.page().pathname.replace(/\/+$/, '') || '/';
    }

    function routeKey() {
        return api.page().pathname + api.page().search;
    }

    function topValue(sources) {
        var best = null;
        sources.forEach(function (entry) { if (!best || entry.priority >= best.priority) best = entry; });
        return best;
    }

    /* Title */

    function currentTitle() {
        if (customTitle) return customTitle.title;
        if (api.activeRecipe && api.activeRecipe.title) return i18n(String(api.activeRecipe.title).trim());
        // A section heading only speaks for the page when it is on the screen: plugins keep the ones of their other tabs in the document
        var source = document.querySelector('#kt_toolbar .md-page-title, #pjax-container h1')
            || Array.prototype.find.call(document.querySelectorAll('#pjax-container h2'), function (item) { return item.getClientRects().length > 0; });
        if (source && source.textContent.trim()) return source.textContent.trim();
        return (document.title || i18n('后台管理')).split('-')[0].trim();
    }

    function renderTitle() {
        var view = api.views && api.views.current();
        var title = currentTitle() || i18n('后台管理');
        var large = document.querySelector('h1[data-admin-mobile-title]');
        var bar = part('bar-title');
        if (large && large.textContent !== title) large.textContent = title;
        if (bar) bar.textContent = view ? api.views.title(view) : title;
        var mode = customTitle && customTitle.large === false ? 'compact' : (customTitle && customTitle.large === 'none' ? 'none' : '');
        if (mode) document.documentElement.setAttribute('data-admin-mobile-title', mode);
        else document.documentElement.removeAttribute('data-admin-mobile-title');
        fitTitle();
        syncScroll(true);
    }

    /* Leading side: back */

    function renderBack() {
        var button = part('back');
        if (!button) return;
        var view = api.views && api.views.current();
        var custom = topValue(backSources);
        var show = !view && (!!custom || rootRoutes.indexOf(path()) < 0);
        button.closest('.admin-mobile-pill').hidden = !show;
        button.setAttribute('aria-label', custom && custom.label ? custom.label : i18n('返回'));
    }

    function goBack() {
        if (api.overlay && api.overlay.hasOpenEntries() && api.closeTop) {
            api.closeTop();
            return;
        }
        var custom = topValue(backSources);
        if (custom && typeof custom.run === 'function') {
            custom.run();
            return;
        }
        if (api.trail && api.trail.canGoBack()) {
            window.history.back();
            return;
        }
        var leave = function () { if (api.views) api.views.open('all'); };
        if (api.pageWorkflows && typeof api.pageWorkflows.requestLeave === 'function') api.pageWorkflows.requestLeave(leave);
        else leave();
    }

    /* Trailing side: page actions */

    function visibleActions() {
        if (api.views && api.views.current()) return [];
        var entries = [];
        actionSources.forEach(function (entry) { entries.push(entry); });
        entries.sort(function (left, right) { return right.priority - left.priority || left.order - right.order; });
        return entries.reduce(function (list, entry) {
            return list.concat(entry.actions.filter(function (action) { return action && !action.hidden; }));
        }, []);
    }

    function runAction(action, control) {
        if (!action || action.disabled || action.busy) return;
        var menu = typeof action.menu === 'function' ? action.menu() : action.menu;
        if (Array.isArray(menu)) {
            api.openActions({id: 'bar-' + action.id, actions: menu, anchor: control});
            return;
        }
        if (action.href) {
            api.navigate(action.href);
            return;
        }
        if (typeof action.run === 'function') action.run(control);
    }

    function actionControl(action, find) {
        var control = document.createElement('button');
        control.type = 'button';
        control.setAttribute('aria-label', action.label || '');
        control.className = action.active ? 'is-active' : '';
        control.disabled = !!action.disabled;
        if (action.menu) control.setAttribute('aria-haspopup', 'menu');
        if (action.busy) control.setAttribute('aria-busy', 'true');
        if (action.text) {
            control.classList.add('is-text');
            control.textContent = action.text;
        } else control.appendChild(api.iconNode(action.icon || 'more', '', action.label));
        var badge = action.badge;
        if (badge) {
            var mark = document.createElement('span');
            mark.className = 'admin-mobile-pill__badge' + (action.alert ? ' is-alert' : '');
            mark.textContent = Number(badge) > 99 ? '99+' : String(badge);
            control.appendChild(mark);
        }
        control.addEventListener('click', function () { runAction(find(), control); });
        return control;
    }

    function renderActions() {
        var host = part('actions');
        if (!host) return;
        var actions = visibleActions();
        var signature = JSON.stringify(actions.map(function (action) {
            return [action.id, action.icon, action.text, action.label, !!action.active, action.badge || 0, !!action.disabled, !!action.busy, !!action.primary, !!action.danger, !!action.menu];
        }));
        if (signature === actionSignature) return;
        actionSignature = signature;
        var primary = actions.filter(function (action) { return action.primary; });
        var ordinary = actions.filter(function (action) { return !action.primary; });
        var finder = function (id) {
            return function () { return visibleActions().find(function (action) { return action.id === id; }); };
        };
        host.textContent = '';
        if (ordinary.length > MAX_ICONS) {
            var rest = ordinary.splice(MAX_ICONS - 1).map(function (action) { return action.id; });
            ordinary.push({
                id: 'rest', icon: 'more', label: i18n('更多操作'), menu: function () {
                    return visibleActions().filter(function (action) { return rest.indexOf(action.id) >= 0; }).map(function (action) {
                        return {label: action.label, icon: action.icon, danger: action.danger, disabled: action.disabled, run: function () { runAction(action, null); }};
                    });
                }
            });
        }
        if (ordinary.length) {
            var pill = document.createElement('span');
            pill.className = 'admin-mobile-pill admin-mobile-glass';
            ordinary.forEach(function (action) {
                pill.appendChild(actionControl(action, action.id === 'rest' ? function () { return action; } : finder(action.id)));
            });
            host.appendChild(pill);
        }
        primary.forEach(function (action) {
            var pill = document.createElement('span');
            pill.className = 'admin-mobile-pill admin-mobile-glass is-primary' + (action.danger ? ' is-danger' : '');
            pill.appendChild(actionControl(action, finder(action.id)));
            host.appendChild(pill);
        });
        fitTitle();
    }

    /** A page being built changes the bar a dozen times; it is measured once, before the next frame shows */
    function fitTitle() {
        if (!fitFrame) fitFrame = window.requestAnimationFrame(measureTitle);
    }

    /** The small title stays centred while it fits between the wider side and its mirror, else it takes the room that is left */
    function measureTitle() {
        fitFrame = 0;
        var row = ensure().querySelector('.admin-mobile-appbar__row');
        var title = part('bar-title');
        if (!row || !title) return;
        function sideOf(name) {
            var side = row.querySelector('.admin-mobile-appbar__' + name);
            return side && side.offsetWidth ? side.offsetWidth + 12 : 0;
        }
        function inset(left, right) {
            row.style.setProperty('--admin-mobile-bar-left', left + 'px');
            row.style.setProperty('--admin-mobile-bar-right', right + 'px');
        }
        var left = sideOf('lead');
        var right = sideOf('trail');
        inset(Math.max(left, right), Math.max(left, right));
        if (title.scrollWidth > title.clientWidth) inset(left, right);
    }

    /* Store link, account and store messages belong to the dashboard, the store and the full list of features */

    function renderExtras() {
        var view = api.views && api.views.current();
        var here = path();
        var show = view === 'all' || (!view && (here === '/admin/dashboard/index' || /^\/admin\/store\/(?:home|developer)/.test(here)));
        document.documentElement.toggleAttribute('data-admin-mobile-extras', show);
        var link = ensure().querySelector('[data-admin-mobile-store]');
        if (!link) return;
        link.hidden = !document.querySelector('#kt_header a[href="/admin/store/home"]');
        if (/^\/admin\/store\/home/.test(here) && !view) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    }

    function isEnterprise() {
        return Boolean(storeStatusSource && /(?:企业版|企業版)/.test(storeStatusSource.textContent || ''));
    }

    function observeStoreStatus() {
        var source = document.querySelector('#kt_header .store-text');
        if (source === storeStatusSource) return;
        if (storeStatusObserver) storeStatusObserver.disconnect();
        storeStatusSource = source;
        storeStatusObserver = null;
        if (!source) return;
        storeStatusObserver = new MutationObserver(function () { api.emit('admin:mobile:storestatus', {enterprise: isEnterprise()}); });
        storeStatusObserver.observe(source, {childList: true, subtree: true, characterData: true});
    }

    /* Page tabs */

    function contextTabAllowed(link, boundary) {
        var node = link;
        while (node) {
            if (
                node.hidden ||
                node.getAttribute('aria-hidden') === 'true' ||
                node.getAttribute('aria-disabled') === 'true' ||
                node.classList.contains('d-none') ||
                node.classList.contains('hide') ||
                node.classList.contains('hidden') ||
                node.classList.contains('disabled') ||
                node.style.display === 'none' ||
                node.style.visibility === 'hidden'
            ) return false;
            if (node === boundary) break;
            node = node.parentElement;
        }
        return true;
    }

    function refreshContextTabs() {
        var target = document.querySelector('[data-admin-mobile-context-tabs]');
        if (!target) return;
        var source = contextTabsOff ? null : document.querySelector('#kt_toolbar .md-tabs');
        target.innerHTML = '';
        if (source) {
            source.querySelectorAll('a[href]').forEach(function (link) {
                if (!contextTabAllowed(link, source)) return;
                var clone = link.cloneNode(true);
                var active = link.classList.contains('active');
                clone.className = 'admin-mobile-context-tab' + (active ? ' is-active' : '');
                if (active) clone.setAttribute('aria-current', 'page');
                else clone.removeAttribute('aria-current');
                clone.removeAttribute('id');
                clone.removeAttribute('style');
                clone.textContent = api.ui.known(clone.textContent.trim());
                target.appendChild(clone);
            });
        }
        var hasTabs = target.children.length > 0;
        target.hidden = !hasTabs;
        document.documentElement.toggleAttribute('data-admin-mobile-has-tabs', hasTabs);
        revealActiveTab(target);
    }

    function revealActiveTab(target) {
        var active = target.querySelector('.is-active');
        if (!active || target.scrollWidth <= target.clientWidth) return;
        target.scrollLeft = active.offsetLeft - (target.clientWidth - active.offsetWidth) / 2;
    }

    /* Scrolling: the bar turns solid once the large title has passed, the tab bar folds on the way down */

    function solidAfter() {
        var large = null;
        if (api.views && api.views.current()) large = document.querySelector('[data-admin-mobile-view-panel="' + api.views.current() + '"] > h1');
        else if (document.documentElement.getAttribute('data-admin-mobile-title') === null) large = document.querySelector('h1[data-admin-mobile-title]');
        return large && large.offsetHeight ? Math.max(12, large.offsetHeight - 6) : 4;
    }

    function syncScroll(force) {
        var bar = part('appbar');
        var nav = part('bottom-nav');
        if (!bar && !nav) return;
        var top = Math.max(0, window.scrollY);
        // A sheet freezes the page; the bars keep the state they had
        if (!force && document.body.classList.contains('admin-mobile-overlay-open')) return;
        if (bar) bar.classList.toggle('is-solid', top > solidAfter());
        if (nav) {
            var limit = document.documentElement.scrollHeight - window.innerHeight;
            if ((top - turnScroll) * (top - lastScroll) < 0) turnScroll = lastScroll;
            var travelled = top - turnScroll;
            if (top < 40 || travelled < -14 || force) nav.classList.remove('is-min');
            else if (travelled > 26 && top > 90 && limit > 200 && top < limit + 1) nav.classList.add('is-min');
        }
        lastScroll = top;
    }

    function handleScroll() {
        if (scrollFrame) return;
        scrollFrame = window.requestAnimationFrame(function () {
            scrollFrame = 0;
            syncScroll(false);
        });
    }

    function renderTabbar() {
        var nav = part('bottom-nav');
        var rule = topValue(tabbarSources);
        var hidden = !!(rule && rule.visible === false) && !(api.views && api.views.current());
        if (nav) nav.classList.toggle('is-away', hidden);
        if (hidden) document.documentElement.setAttribute('data-admin-mobile-tabbar', 'hidden');
        else document.documentElement.removeAttribute('data-admin-mobile-tabbar');
    }

    function resetForRoute() {
        if (actionRoute === routeKey()) return;
        actionRoute = routeKey();
        actionSources.clear();
        backSources.clear();
        tabbarSources.clear();
        customTitle = null;
        contextTabsOff = false;
        document.documentElement.removeAttribute('data-admin-mobile-tabs-off');
        searchState = {source: '', priority: -1};
    }

    function render() {
        renderTitle();
        renderBack();
        renderActions();
        renderExtras();
        renderTabbar();
        fitTitle();
    }

    function handleClick(event) {
        if (event.target.closest('[data-admin-mobile-back]')) {
            goBack();
            return;
        }
        if (event.target.closest('[data-admin-mobile-bar-title]')) {
            window.scrollTo({top: 0, behavior: 'smooth'});
            return;
        }
        var layout = event.target.closest('[data-admin-mobile-layout]');
        if (!layout) return;
        var mode = layout.getAttribute('data-admin-mobile-layout');
        if (api.dismissAllThen) api.dismissAllThen(function () { api.setLayoutMode(mode); });
        else api.setLayoutMode(mode);
    }

    var order = 0;
    api.shell = {
        ensure: ensure,
        heading: heading,
        render: render,
        isEnterprise: isEnterprise,

        /** Page title; {large: false} keeps it in the bar only, {large: 'none'} also removes the heading block */
        setTitle: function (title, options) {
            resetForRoute();
            customTitle = title ? {title: String(title), large: options ? options.large : undefined} : null;
            render();
        },

        /**
         * Buttons on the right of the app bar. Up to three icons show, the rest fold into a menu; a primary action is its own tinted circle.
         * action: {id, icon, label, text, run, menu, href, primary, danger, active, badge, alert, disabled, hidden}
         */
        setActions: function (source, actions, options) {
            resetForRoute();
            var known = actionSources.get(source);
            actionSources.set(source, {
                actions: actions || [],
                priority: Number(options && options.priority) || 0,
                order: known ? known.order : ++order
            });
            renderActions();
        },
        clearActions: function (source) {
            if (source) actionSources.delete(source);
            else actionSources.clear();
            renderActions();
        },

        /** A page with its own levels (chat, settings) takes over the back button until it clears it */
        setBack: function (source, run, options) {
            resetForRoute();
            backSources.set(source, {run: run, label: options && options.label, priority: Number(options && options.priority) || 0});
            renderBack();
            fitTitle();
        },
        clearBack: function (source) {
            backSources.delete(source);
            renderBack();
            fitTitle();
        },
        goBack: goBack,

        setTabBar: function (visible, source) {
            resetForRoute();
            if (visible === false) tabbarSources.set(source || 'page', {visible: false, priority: 0});
            else tabbarSources.delete(source || 'page');
            renderTabbar();
        },

        /** A page that offers its sibling pages in another way (the settings list) turns the tabs under the title off */
        setContextTabs: function (visible) {
            resetForRoute();
            contextTabsOff = visible === false;
            document.documentElement.toggleAttribute('data-admin-mobile-tabs-off', contextTabsOff);
            refreshContextTabs();
        },

        /** Page filters. Older callers use this form; it becomes the filter button with the number of active conditions */
        setSearch: function (options) {
            options = options || {};
            resetForRoute();
            var priority = Number(options.priority || 0);
            if (searchState.source && searchState.source !== options.source && priority < searchState.priority) return false;
            searchState = {source: options.source || '', priority: priority};
            var count = Math.max(0, Number(options.count || 0) || 0);
            var name = options.placeholder || i18n('筛选');
            api.shell.setActions('search', [{
                id: 'search',
                icon: 'filter',
                label: count > 0 ? i18n('{name}，已启用 {count} 个条件').replace('{name}', name).replace('{count}', count) : name,
                active: count > 0,
                badge: count,
                run: options.run
            }], {priority: 20});
            return true;
        },
        clearSearch: function (source) {
            if (source && source !== searchState.source) return;
            searchState = {source: '', priority: -1};
            api.shell.clearActions('search');
        },

        /** The next page starts with an empty bar, whatever the leaving page still registers */
        reset: function () { actionRoute = ''; },
        refresh: function () {
            ensure();
            resetForRoute();
            observeStoreStatus();
            refreshContextTabs();
            render();
            root.setAttribute('aria-hidden', api.isEnabled() ? 'false' : 'true');
            if (api.appearance) api.appearance.apply();
        },
        revealActiveTab: function () {
            var target = document.querySelector('[data-admin-mobile-context-tabs]');
            if (target) revealActiveTab(target);
        },
        mount: function () {
            ensure();
            if (!clickHandler) {
                clickHandler = handleClick;
                root.addEventListener('click', clickHandler);
                window.addEventListener('scroll', handleScroll, {passive: true});
            }
            api.shell.refresh();
        },
        unmount: function () {
            if (storeStatusObserver) storeStatusObserver.disconnect();
            storeStatusObserver = null;
            storeStatusSource = null;
            ['data-admin-mobile-extras', 'data-admin-mobile-title', 'data-admin-mobile-tabbar', 'data-admin-mobile-has-tabs', 'data-admin-mobile-tabs-off'].forEach(function (name) {
                document.documentElement.removeAttribute(name);
            });
            if (root) root.setAttribute('aria-hidden', api.isViewportEligible() && api.getLayoutMode() === 'desktop' ? 'false' : 'true');
        }
    };
}(window, document));
