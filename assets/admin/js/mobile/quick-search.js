(function (window, document) {
    'use strict';

    // Takes a lookup from the search page to the list it belongs to, and opens the record when only one answers.
    var api = window.AdminMobile;
    if (!api) return;
    var PATIENCE = 15000;
    var pending = null;
    var asked = null;

    function path(href) {
        return new URL(href, window.location.href).pathname.replace(/\/+$/, '');
    }

    /** The address changes before the page does, so the page being left has to be gone as well */
    function arrived(wanted) {
        return path(wanted.route) === path(window.location.href) && !(wanted.leaving && wanted.leaving.isConnected);
    }

    function apply() {
        var list = api.fallback.current();
        var wanted = pending;
        if (!wanted || !list || !list.table || !list.table.isRendered || !arrived(wanted)) return;
        if (!wanted.focus) {
            asked = {id: list.id, sent: false};
            if (!api.listFilter.set(list, wanted.field, wanted.value)) {
                asked = null;
                return;
            }
        }
        pending = null;
        window.scrollTo(0, 0);
        if (wanted.focus) api.listFilter.focus(list);
    }

    /** The first answer after the question was sent is ours; whatever the reader did in the meantime comes first */
    function answer(list) {
        var status = list.snapshot.status || {};
        var rows = list.snapshot.rows || [];
        if (status.loading) asked.sent = true;
        if (status.loading || !asked.sent) return;
        asked = null;
        if (status.error || rows.length !== 1 || api.overlay.hasOpenEntries() || api.views.current()) return;
        api.listDetail.open(list, rows[0], 0);
    }

    api.quickSearch = {
        /** {route, field, value} asks one question of a list, {route, focus: true} only gets it ready for typing */
        request: function (wanted) {
            pending = Object.assign({until: Date.now() + PATIENCE}, wanted);
            asked = null;
            if (path(wanted.route) !== path(window.location.href)) {
                pending.leaving = (document.getElementById('pjax-container') || document.body).firstElementChild;
                api.navigate(wanted.route);
                return;
            }
            api.views.close();
            window.setTimeout(apply, 0);
        },
        /** The list engine reports every change of a list */
        arrive: function (list) {
            if (pending && Date.now() > pending.until) pending = null;
            if (pending) window.setTimeout(apply, 0);
            if (asked && asked.id === list.id) answer(list);
        }
    };
    document.addEventListener('admin:mobile:routechange', function () { asked = null; });
}(window, document));
