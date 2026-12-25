(function (window, document) {
    'use strict';

    // Where the reader is inside the admin's own history: whether "back" has a page to return to, and how far each page was scrolled
    var api = window.AdminMobile;
    if (!api) return;
    var KEY = 'adminMobileIndex';
    var PAGE_GUARD_KEY = 'adminMobilePageGuard';
    var SPARE = 'adminMobileSpare';
    var index = 0;
    // The entry whose page is on screen. It trails behind index while another page is being fetched
    var shown = 0;
    var pushing = false;
    var returning = false;
    var staying = false;
    var spare = false;
    var scrolls = {};
    var restoreTimer = 0;
    var stopRestore = function () {};

    function stored() {
        var state = window.history.state;
        var value = state && state[KEY];
        return Number.isInteger(value) && value >= 0 ? value : null;
    }

    function write() {
        if (stored() === index) return;
        var state = Object.assign({}, window.history.state || {});
        state[KEY] = index;
        window.history.replaceState(state, '', window.location.href);
    }

    /** pjax only describes the first page once it leaves it. A view opened on top of that page needs the description to come back to */
    function adopt() {
        var pjax = window.jQuery && window.jQuery.pjax;
        if (!pjax || pjax.state || !document.getElementById('pjax-container')) return;
        pjax.state = {
            id: Date.now(),
            url: window.location.href,
            title: document.title,
            container: '#pjax-container',
            fragment: '#pjax-container',
            timeout: 8000
        };
        window.history.replaceState(Object.assign({}, window.history.state || {}, pjax.state), '', window.location.href);
    }

    /** Reloaded with a panel open: the panel is gone, its entry is still there and free for the next one. Otherwise every reload would leave a step back that does nothing */
    function freePanels() {
        var state = Object.assign({}, window.history.state || {});
        if (!state.adminMobileOverlay && !state.adminMobilePopup && !state[PAGE_GUARD_KEY]) return;
        delete state.adminMobileOverlay;
        delete state.adminMobilePopup;
        delete state[PAGE_GUARD_KEY];
        if (window.history.length > 1) state[SPARE] = true;
        window.history.replaceState(state, '', window.location.href);
    }

    function isSpare() {
        return !!(window.history.state && window.history.state[SPARE]);
    }

    /** One more entry on the same address */
    function put(state) {
        delete state[SPARE];
        window.history[isSpare() ? 'replaceState' : 'pushState'](state, '', window.location.href);
        spare = false;
    }

    /** No answer at all: pjax would leave for the browser's own error page, and a home-screen app has no button to come back from that */
    function lost(xhr, status) {
        return !!xhr && !xhr.status && (status === 'error' || (status === 'timeout' && window.navigator.onLine === false));
    }

    /** Keep the page on screen and take the address back to it */
    function stay(options) {
        var steps = options.push && !options.replace ? -1 : shown - index;
        if (steps) {
            staying = true;
            window.history.go(steps);
        } else api.leaving = null;
        if (typeof message !== 'undefined') message.error('网络连接失败，请检查网络后重试');
    }

    function cameFromAdmin() {
        if (!document.referrer || window.history.length < 2) return false;
        try {
            var url = new URL(document.referrer);
            return url.origin === window.location.origin && /^\/admin\//.test(url.pathname) && !/\/authentication\//.test(url.pathname);
        } catch (error) { return false; }
    }

    function remember() {
        scrolls[index] = window.scrollY;
    }

    /** Lists fill in after the page is there, so keep trying until it is tall enough or the reader takes over */
    function restore() {
        stopRestore();
        var target = index;
        var wanted = scrolls[target] || 0;
        window.scrollTo(0, wanted);
        if (!wanted || Math.abs(window.scrollY - wanted) < 2) return;
        var started = Date.now();
        var attempt = function () {
            if (index !== target || Date.now() - started > 4000) return stopRestore();
            if (document.documentElement.scrollHeight - window.innerHeight >= wanted - 2) {
                window.scrollTo(0, wanted);
                return stopRestore();
            }
            restoreTimer = window.setTimeout(attempt, 80);
        };
        stopRestore = function () {
            window.clearTimeout(restoreTimer);
            window.removeEventListener('touchstart', stopRestore, true);
            window.removeEventListener('wheel', stopRestore, true);
            stopRestore = function () {};
        };
        window.addEventListener('touchstart', stopRestore, {capture: true, passive: true});
        window.addEventListener('wheel', stopRestore, {capture: true, passive: true});
        restoreTimer = window.setTimeout(attempt, 80);
    }

    api.trail = {
        canGoBack: function () { return index > 0 || cameFromAdmin(); },
        restore: restore,
        /** A root view (all, search) is one step deeper than the page it covers */
        push: function (extra) {
            remember();
            stopRestore();
            index += 1;
            shown = index;
            var state = Object.assign({}, window.history.state || {}, extra || {});
            delete state[PAGE_GUARD_KEY];
            state[KEY] = index;
            put(state);
        },
        put: put,
        mount: function () {
            if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
            adopt();
            write();
        },
        unmount: function () {
            if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'auto';
        }
    };

    freePanels();
    spare = isSpare();
    index = shown = stored() || 0;
    window.addEventListener('popstate', function (event) {
        var value = stored();
        var unused = spare;
        spare = isSpare();
        // Back from an entry nothing took over: the page below looks the same, so the step goes on
        if (unused && !spare && value === index && !staying) {
            event.stopImmediatePropagation();
            window.history.back();
            return;
        }
        if (staying) {
            staying = false;
            api.leaving = null;
            if (value !== null) index = value;
            if (api.navigation) api.navigation.refreshActive();
            return;
        }
        if (value === null || value === index) return;
        remember();
        returning = true;
        index = value;
        // The same page under another entry (a view, a panel): nothing is fetched for it
        var pjax = window.jQuery && window.jQuery.pjax;
        if (pjax && pjax.state && window.history.state.id === pjax.state.id) shown = index;
    });
    if (window.jQuery) window.jQuery(document)
        .off('.adminMobileTrail')
        // Going back: the entry is already another one here, and its number must survive
        .on('pjax:beforeSend.adminMobileTrail', function (event, xhr, settings) { if (api.isEnabled() && (!settings || settings.push !== false)) write(); })
        .on('pjax:start.adminMobileTrail', function (event, xhr, options) {
            pushing = !!(options && options.push && !options.replace);
            if (!pushing) return;
            stopRestore();
            remember();
        })
        .on('pjax:error.adminMobileTrail', function (event, xhr, status, error, options) {
            if (!api.isEnabled() || !lost(xhr, status)) return;
            event.preventDefault();
            xhr.adminMobileStay = true;
            pushing = false;
            returning = false;
            stay(options);
        })
        .on('pjax:complete.adminMobileTrail', function (event, xhr, status) {
            if (status === 'abort' || !window.history.state || (xhr && xhr.adminMobileStay)) return;
            if (pushing) {
                index += 1;
                delete scrolls[index];
            }
            shown = index;
            spare = isSpare();
            if (api.isEnabled()) write();
            if (returning && !pushing && api.isEnabled()) restore();
            pushing = false;
            returning = false;
        });
}(window, document));
