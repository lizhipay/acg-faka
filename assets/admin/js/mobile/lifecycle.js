(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;
    var mounted = false;
    var routeKey = '';
    // Of the page on screen, see api.page
    var address = null;
    var cleanups = [];
    var activeWorkflows = [];
    var refreshFrame = 0;
    // Mounted in this order, taken down in reverse. Each one is optional
    var parts = ['trail', 'shell', 'views', 'navigation', 'overlay', 'dialogs', 'fallback'];

    function each(method, order) {
        (order || parts).forEach(function (name) {
            var part = api[name];
            if (part && typeof part[method] === 'function') part[method]();
        });
    }

    function runCleanups() {
        cleanups.splice(0).reverse().forEach(function (cleanup) {
            try { cleanup(); } catch (error) { console.error(error); }
        });
    }

    function applyLayout(enabled) {
        var value = enabled ? 'mobile' : 'desktop';
        // Pages redraw when this is written, and every focus change ends up here. Only a real switch may do that
        [document.documentElement, document.body].forEach(function (node) {
            if (node && node.getAttribute('data-admin-layout') !== value) node.setAttribute('data-admin-layout', value);
        });
    }

    function updateRecipe(extra) {
        var context = api.getContext(extra);
        var previous = api.activeRecipe || null;
        api.activeRecipe = api.matchRecipe(context);
        if (api.activeRecipe && api.activeRecipe.id) {
            document.documentElement.setAttribute('data-admin-mobile-recipe', api.activeRecipe.id);
            if (document.body) document.body.setAttribute('data-admin-mobile-recipe', api.activeRecipe.id);
        } else {
            document.documentElement.removeAttribute('data-admin-mobile-recipe');
            if (document.body) document.body.removeAttribute('data-admin-mobile-recipe');
        }
        // Plugin pages bring their own styles, compat.css brings those in line
        document.documentElement.toggleAttribute('data-admin-mobile-plugin', /^\/plugin\//i.test(context.route));
        if (previous !== api.activeRecipe) {
            api.emit('admin:mobile:recipechange', {recipe: api.activeRecipe, previous: previous, context: context});
        }
        activeWorkflows.forEach(function (workflow) {
            if (typeof workflow.onRoute === 'function') workflow.onRoute(context, api.activeRecipe);
        });
    }

    function mountWorkflows() {
        var context = api.getContext({recipe: api.activeRecipe});
        activeWorkflows = api.workflows.filter(function (workflow) {
            if (typeof workflow.match === 'function') return workflow.match(context) === true;
            if (workflow.match || workflow.routes) return api.matches(workflow.match || {routes: workflow.routes}, context);
            return true;
        });
        activeWorkflows.forEach(function (workflow) {
            if (typeof workflow.mount === 'function') workflow.mount(context);
        });
    }

    function unmountWorkflows() {
        var context = api.getContext({recipe: api.activeRecipe});
        activeWorkflows.splice(0).forEach(function (workflow) {
            if (typeof workflow.unmount === 'function') workflow.unmount(context);
        });
    }

    function keepAddress() {
        address = {pathname: window.location.pathname, search: window.location.search, href: window.location.href};
    }

    function mount(reason) {
        if (mounted) {
            var next = window.location.pathname + window.location.search;
            // The address changes as soon as a page is asked for, and a resize or focus must not take that for the new page
            if (next !== routeKey && reason !== 'viewport') routeChanged(reason || 'refresh');
            else {
                applyLayout(true);
                if (reason === 'viewport') return;
                if (api.views) api.views.sync();
                each('refresh', ['shell', 'navigation', 'fallback']);
            }
            return;
        }
        mounted = true;
        applyLayout(true);
        each('mount');
        updateRecipe();
        // The first Shell render happens before the route recipe is known.
        // Refresh once more so mobile pages use their concise APP title.
        if (api.shell) api.shell.refresh();
        mountWorkflows();
        routeKey = window.location.pathname + window.location.search;
        keepAddress();
        api.emit('admin:mobile:mount', {reason: reason || 'mount', context: api.getContext()});
    }

    function unmount(reason) {
        if (!mounted) {
            applyLayout(false);
            if (api.shell) {
                api.shell.mount();
                api.shell.unmount();
            }
            return;
        }
        mounted = false;
        if (api.overlay) api.overlay.closeAll({silentHistory: true});
        unmountWorkflows();
        each('unmount', parts.slice().reverse());
        runCleanups();
        applyLayout(false);
        document.documentElement.removeAttribute('data-admin-mobile-recipe');
        document.documentElement.removeAttribute('data-admin-mobile-plugin');
        if (document.body) document.body.removeAttribute('data-admin-mobile-recipe');
        api.emit('admin:mobile:unmount', {reason: reason || 'unmount', context: api.getContext()});
    }

    function routeChanged(reason) {
        if (!mounted) return;
        var next = window.location.pathname + window.location.search;
        var changed = next !== routeKey;
        routeKey = next;
        keepAddress();
        if (api.overlay) api.overlay.closeAll({silentHistory: true});
        if (api.views) api.views.sync();
        unmountWorkflows();
        updateRecipe();
        mountWorkflows();
        each('refresh', ['shell', 'navigation', 'fallback']);
        api.emit('admin:mobile:routechange', {reason: reason || 'route', changed: changed, context: api.getContext()});
    }

    api.isMounted = function () { return mounted; };
    api.addCleanup = function (cleanup) {
        if (typeof cleanup === 'function') cleanups.push(cleanup);
        return cleanup;
    };
    api.refreshRecipe = function (extra) {
        if (!mounted) return;
        updateRecipe(extra);
        if (api.fallback) api.fallback.refresh();
    };
    api.refreshWorkflows = function () {
        if (!mounted) return;
        unmountWorkflows();
        mountWorkflows();
    };
    api.mount = mount;
    api.unmount = unmount;
    function apply(reason) {
        if (refreshFrame) window.cancelAnimationFrame(refreshFrame);
        refreshFrame = 0;
        if (api.isEnabled()) mount(reason); else unmount(reason);
    }
    api.refresh = function (reason) {
        if (refreshFrame) window.cancelAnimationFrame(refreshFrame);
        refreshFrame = window.requestAnimationFrame(function () { apply(reason); });
    };

    if (window.jQuery) {
        window.jQuery(document)
            .off('.adminMobileLifecycle')
            .on('pjax:beforeSend.adminMobileLifecycle', function (event, xhr, settings) { if (settings && settings.push) keepAddress(); })
            .on('pjax:start.adminMobileLifecycle', function () { api.leaving = address; })
            // In the same turn as the new content, so the page transition already shows the finished layout
            .on('pjax:complete.adminMobileLifecycle', function (event, xhr, status) {
                if (xhr && xhr.adminMobileStay) return;
                api.leaving = null;
                if (status !== 'abort') apply(event.type);
            })
            .on('pjax:beforeReplace.adminMobileLifecycle', function () {
                api.leaving = null;
                // New content under the same address is a new page too
                routeKey = '';
                if (api.fallback) api.fallback.clear();
                if (api.shell) api.shell.reset();
            });
    }
    document.addEventListener('DOMContentLoaded', function () { api.refresh('ready'); }, {once: true});
    if (document.readyState !== 'loading') api.refresh('load');
}(window, document));
