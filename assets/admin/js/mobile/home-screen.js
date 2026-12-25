(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;
    var tags = [];

    function add(name, attributes) {
        var tag = document.createElement(name);
        Object.keys(attributes).forEach(function (key) { tag.setAttribute(key, attributes[key]); });
        document.head.appendChild(tag);
        tags.push(tag);
    }

    /** Only while the mobile layout is on: on a computer these tags tint the window and add an install button */
    function mount() {
        if (tags.length) return;
        add('link', {rel: 'manifest', href: '/admin/dashboard/manifest', crossorigin: 'use-credentials'});
        add('meta', {name: 'theme-color', 'data-admin-mobile-theme-color': ''});
        api.appearance.apply();
    }

    /**
     * From the iPhone home screen the page is laid out below the status bar first and under it a moment later.
     * Safari may keep the first offset, a gap above the title that stays until something scrolls.
     */
    function settleTop() {
        var until = Date.now() + 5000;
        function nudge() {
            if (Date.now() > until) { window.removeEventListener('resize', nudge); return; }
            if (window.scrollY > 0) return;
            window.scrollTo(0, 1);
            window.requestAnimationFrame(function () { window.scrollTo(0, 0); });
        }
        window.addEventListener('resize', nudge);
        window.addEventListener('load', nudge, {once: true});
    }

    if (window.navigator.standalone) settleTop();
    document.addEventListener('admin:mobile:mount', mount);
    document.addEventListener('admin:mobile:unmount', function () {
        tags.splice(0).forEach(function (tag) { tag.remove(); });
    });
    if (api.isMounted && api.isMounted()) mount();
}(window, document));
