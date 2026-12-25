(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;
    var EDGE = 12;
    var pressed = null;

    function plainText(value) {
        var template = document.createElement('template');
        template.innerHTML = String(value == null ? '' : value);
        return (template.content.textContent || '').replace(/\s+/g, ' ').trim();
    }

    document.addEventListener('click', function (event) {
        var control = event.target.closest && event.target.closest('button, a, [role="button"], summary, label, .admin-mobile-row');
        pressed = control && event.isTrusted !== false ? {element: control, time: Date.now()} : null;
    }, true);

    /** The control the menu belongs to: given, or the one just pressed */
    function anchorOf(options) {
        if (options.anchor === false || options.anchor === null) return null;
        var element = options.anchor || (pressed && Date.now() - pressed.time < 700 ? pressed.element : null);
        if (!element || !element.isConnected || element.closest('.admin-mobile-overlay--menu')) return null;
        var box = element.getBoundingClientRect();
        if (!box.width || !box.height || box.bottom < 0 || box.top > window.innerHeight) return null;
        return element;
    }

    function clamp(value, minimum, maximum) {
        return Math.max(minimum, Math.min(maximum, value));
    }

    function inset(name) {
        return parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;
    }

    /** A round button is covered by its menu, a wide control keeps showing with the menu beside it, under the value at its end */
    function place(overlay, anchor) {
        var box = anchor.getBoundingClientRect();
        var width = overlay.offsetWidth;
        var height = overlay.offsetHeight;
        var ceiling = Math.max(inset('--admin-mobile-safe-top'), 8);
        var floor = window.innerHeight - Math.max(inset('--admin-mobile-safe-bottom'), EDGE);
        var small = box.width <= 88 && box.height <= 56;
        var wide = box.width > window.innerWidth * .6;
        var fromRight = wide || (box.left + box.right) / 2 > window.innerWidth / 2;
        var middle = wide ? box.right - 44 : (box.left + box.right) / 2;
        var left = clamp(fromRight ? box.right - width - (wide ? 8 : 0) : box.left, EDGE, Math.max(EDGE, window.innerWidth - width - EDGE));
        var top = small ? box.top : box.bottom + 8;
        if (top + height > floor) {
            var above = small ? box.bottom - height : box.top - 8 - height;
            top = above >= ceiling ? above : Math.max(ceiling, floor - height);
        }
        overlay.style.left = Math.round(left) + 'px';
        overlay.style.top = Math.round(top) + 'px';
        overlay.style.transformOrigin = Math.round(clamp(middle - left, 22, width - 22)) + 'px ' +
            Math.round(clamp((box.top + box.bottom) / 2 - top, 0, height)) + 'px';
    }

    function item(action, checkable) {
        var usable = action.disabled !== true;
        var label = api.ui.known(plainText(action.label || action.title || i18n('操作')));
        var control = document.createElement(action.href && usable ? 'a' : 'button');
        if (action.href && usable) control.href = action.href;
        else control.type = 'button';
        var icon = checkable ? 'check' : (api.iconName(action.icon, label) || !action.danger ? action.icon : 'warning');
        var blank = checkable ? !action.checked : !icon && !api.iconName('', label);
        control.className = [action.danger ? 'is-danger' : '', blank ? 'is-off' : '', action.group ? 'is-group' : ''].filter(Boolean).join(' ');
        control.disabled = !usable;
        control.setAttribute('role', checkable ? 'menuitemradio' : 'menuitem');
        if (checkable) control.setAttribute('aria-checked', action.checked ? 'true' : 'false');
        control.appendChild(api.iconNode(icon, checkable ? 'is-heavy' : '', label));
        control.appendChild(api.ui.element('span', '', [
            api.ui.element('strong', '', label),
            action.description ? api.ui.element('small', '', plainText(action.description)) : null
        ]));
        var run = action.run || action.onClick;
        if (typeof run === 'function') control.addEventListener('click', function (event) {
            event.preventDefault();
            api.overlay.runAfterClose(run, event);
        });
        return control;
    }

    function moveFocus(list, event) {
        var step = event.key === 'ArrowDown' ? 1 : (event.key === 'ArrowUp' ? -1 : 0);
        if (!step) return;
        var items = Array.from(list.children).filter(function (node) { return !node.disabled; });
        if (!items.length) return;
        event.preventDefault();
        items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    }

    /**
     * A menu that grows out of the pressed control, or a panel at the bottom when there is none.
     * action: {label, description, icon, danger, disabled, href, run, checked, group}
     */
    api.openActions = function (options) {
        options = options || {};
        // A toast would lie over the menu
        if (typeof toastr !== 'undefined') toastr.remove();
        var actions = options.actions || [];
        var anchor = anchorOf(options);
        var checkable = actions.some(function (action) { return typeof action.checked === 'boolean'; });
        var list = document.createElement('div');
        list.className = 'admin-mobile-action-list';
        list.setAttribute('role', 'menu');
        var ordinary = actions.some(function (action) { return !action.danger; });
        var danger = false;
        actions.forEach(function (action) {
            var control = item(action, checkable);
            if (action.danger && ordinary && !danger) control.classList.add('is-group');
            danger = danger || !!action.danger;
            list.appendChild(control);
        });
        list.addEventListener('keydown', function (event) { moveFocus(list, event); });
        var content = list;
        var caption = anchor && options.subtitle ? plainText(options.subtitle) : '';
        if (caption) {
            content = document.createElement('div');
            content.appendChild(api.ui.element('p', 'admin-mobile-action-caption', caption));
            content.appendChild(list);
        }
        return api.openSheet({
            id: options.id || 'actions',
            title: options.title || i18n('选择操作'),
            subtitle: options.subtitle,
            content: content,
            className: anchor ? 'admin-mobile-overlay--menu' : 'admin-mobile-overlay--actions',
            menu: !!anchor,
            onClose: options.onClose,
            present: anchor ? function (overlay) { place(overlay, anchor); } : null
        });
    };
}(window, document));
