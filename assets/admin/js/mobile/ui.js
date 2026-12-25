(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;

    /** Element with class, text or children; every string lands in textContent, never in markup */
    function element(tag, className, content) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        append(node, content);
        return node;
    }

    function append(node, content) {
        if (content == null || content === false) return node;
        if (Array.isArray(content)) content.forEach(function (item) { append(node, item); });
        else if (content instanceof window.Node) node.appendChild(content);
        else node.appendChild(document.createTextNode(String(content)));
        return node;
    }

    function leading(options) {
        if (options.lead instanceof window.Node) return options.lead;
        if (options.image) {
            var image = element('img', 'admin-mobile-row__icon');
            image.src = options.image;
            image.alt = '';
            image.loading = 'lazy';
            image.decoding = 'async';
            return image;
        }
        return options.icon ? api.iconNode(options.icon, 'admin-mobile-row__icon', options.label) : null;
    }

    /**
     * One line of a grouped list. {icon|image|lead, label, detail, value, badge, control, href, run, next, danger, center, link, wrap, disabled}
     * next: true draws the chevron, 'menu' the up/down mark; a row with href or run is a real link or button.
     */
    function row(options) {
        var tag = options.href ? 'a' : (options.run ? 'button' : (options.tag || 'div'));
        var node = element(tag, 'admin-mobile-row' +
            (options.danger ? ' is-danger' : '') + (options.center ? ' is-center' : '') +
            (options.link ? ' is-link' : '') + (options.wrap ? ' is-wrap' : '') +
            (options.className ? ' ' + options.className : ''));
        if (options.href) node.href = options.href;
        if (tag === 'button') node.type = 'button';
        if (options.disabled) {
            if (tag === 'button') node.disabled = true;
            node.setAttribute('aria-disabled', 'true');
        }
        append(node, leading(options));
        var copy = element('span', 'admin-mobile-row__text', element('strong', '', options.label));
        if (options.detail) copy.appendChild(element('small', '', options.detail));
        if (options.center) append(node, options.label);
        else node.appendChild(copy);
        if (options.badge) node.appendChild(options.badge instanceof window.Node ? options.badge : element('span', 'admin-mobile-count', options.badge));
        if (options.value != null && options.value !== '') node.appendChild(element('span', 'admin-mobile-row__value', options.value));
        append(node, options.control);
        if (options.next) node.appendChild(api.iconNode(options.next === 'menu' ? 'up-down' : 'next', 'admin-mobile-row__next' + (options.next === 'menu' ? ' is-menu' : '')));
        if (typeof options.run === 'function') node.addEventListener('click', function (event) {
            event.preventDefault();
            options.run(event, node);
        });
        return node;
    }

    /** Heading, card and footnote as one section */
    function group(options) {
        var section = element('section', 'admin-mobile-section' + (options.className ? ' ' + options.className : ''));
        if (options.title) {
            var heading = element('h3', 'admin-mobile-group__title', element('span', '', options.title));
            if (options.aside) heading.appendChild(options.aside instanceof window.Node ? options.aside : element('small', '', options.aside));
            section.appendChild(heading);
        }
        section.appendChild(element('div', 'admin-mobile-group', options.rows));
        if (options.note) section.appendChild(element('p', 'admin-mobile-group__note', options.note));
        return section;
    }

    /** Segmented control. items: [{value, label}]; the node gets setValue(value) */
    function segment(options) {
        var node = element('div', 'admin-mobile-segment', element('span', 'admin-mobile-segment__thumb'));
        var items = options.items || [];
        node.setAttribute('role', 'tablist');
        if (options.label) node.setAttribute('aria-label', options.label);
        node.style.setProperty('--count', items.length);
        var buttons = items.map(function (item) {
            var button = element('button', '', item.label);
            button.type = 'button';
            button.setAttribute('role', 'tab');
            button.addEventListener('click', function () {
                if (node.value === item.value) return;
                node.setValue(item.value);
                if (typeof options.onChange === 'function') options.onChange(item.value, item);
            });
            button.addEventListener('keydown', function (event) {
                var step = event.key === 'ArrowRight' ? 1 : (event.key === 'ArrowLeft' ? -1 : 0);
                if (!step) return;
                event.preventDefault();
                var next = buttons[(buttons.indexOf(button) + step + buttons.length) % buttons.length];
                next.focus();
                next.click();
            });
            node.appendChild(button);
            return button;
        });
        node.setValue = function (value) {
            node.value = value;
            items.forEach(function (item, index) {
                var selected = item.value === value;
                buttons[index].setAttribute('aria-selected', selected ? 'true' : 'false');
                buttons[index].setAttribute('tabindex', selected ? '0' : '-1');
                if (selected) node.style.setProperty('--index', index);
            });
        };
        node.setValue(options.value === undefined && items[0] ? items[0].value : options.value);
        return node;
    }

    /** Row that is one big switch */
    function toggle(options) {
        var input = element('input', 'admin-mobile-switch');
        input.type = 'checkbox';
        input.setAttribute('role', 'switch');
        input.checked = !!options.checked;
        input.disabled = !!options.disabled;
        input.addEventListener('change', function () {
            if (typeof options.onChange === 'function') options.onChange(input.checked, input);
        });
        var node = row(Object.assign({}, options, {tag: 'label', control: input, run: null, href: null}));
        node.input = input;
        return node;
    }

    function empty(options) {
        var node = element('div', 'admin-mobile-empty', [
            options.icon ? api.iconNode(options.icon) : null,
            options.title ? element('strong', '', options.title) : null,
            options.detail ? element('span', '', options.detail) : null
        ]);
        if (options.action) {
            var button = element('button', 'admin-mobile-button', options.action.label);
            button.type = 'button';
            button.addEventListener('click', options.action.run);
            node.appendChild(button);
        }
        return node;
    }

    /** Name initial on the neutral gradient, or the picture when there is one */
    function avatar(name, image) {
        if (image) {
            var picture = element('img', 'admin-mobile-avatar');
            picture.src = image;
            picture.alt = '';
            picture.addEventListener('error', function () { picture.replaceWith(avatar(name)); }, {once: true});
            return picture;
        }
        var node = element('span', 'admin-mobile-avatar', String(name || '').trim().charAt(0).toUpperCase());
        node.setAttribute('aria-hidden', 'true');
        return node;
    }

    /** Translation when the dictionary has one. For text that may be a record's own name: i18n() would report those as missing entries */
    function known(text) {
        var dictionary = typeof getVar === 'function' && getVar('LANG') !== 'zh-cn' ? getVar('I18N') : null;
        return dictionary && Object.prototype.hasOwnProperty.call(dictionary, text) ? dictionary[text] : text;
    }

    api.ui = {known: known, element: element, append: append, row: row, group: group, segment: segment, toggle: toggle, empty: empty, avatar: avatar};
}(window, document));
