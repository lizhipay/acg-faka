(function (window, document) {
    'use strict';

    // Choosing from a list that is too long for the phone's own menu, from a tree, or from a search on the server:
    // a sheet with a search field and ticked rows. The control it belongs to keeps its value and fires its own events.
    var api = window.AdminMobile;
    if (!api) return;
    var ui = api.ui;
    var LONG = 12;

    function searchField(placeholder, onInput) {
        var input = ui.element('input');
        input.type = 'search';
        input.placeholder = placeholder || i18n('搜索');
        input.setAttribute('enterkeyhint', 'search');
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('autocapitalize', 'none');
        input.setAttribute('spellcheck', 'false');
        var clear = ui.element('button', 'admin-mobile-pick__clear', api.iconNode('close'));
        clear.type = 'button';
        clear.hidden = true;
        clear.setAttribute('aria-label', i18n('清空'));
        var changed = function () {
            clear.hidden = !input.value;
            onInput(input.value);
        };
        input.addEventListener('input', changed);
        input.addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && !event.isComposing) input.blur();
        });
        clear.addEventListener('click', function (event) {
            event.preventDefault();
            input.value = '';
            changed();
            input.focus();
        });
        var node = ui.element('label', 'admin-mobile-search', [api.iconNode('search'), input, clear]);
        node.input = input;
        return node;
    }

    /** An entry shows when it matches, when something below it does, or when it sits below a match */
    function matching(items, text) {
        var word = text.trim().toLowerCase();
        var shown = items.map(function (item) { return !word || (item.label + ' ' + (item.detail || '')).toLowerCase().indexOf(word) >= 0; });
        if (!word) return shown;
        var path = [];
        items.forEach(function (item, index) {
            var level = item.level || 0;
            path.length = level;
            if (shown[index]) path.forEach(function (parent) { if (!parent.hit) shown[parent.index] = true; });
            else if (path.some(function (parent) { return parent.hit; })) shown[index] = true;
            path[level] = {index: index, hit: (item.label || '').toLowerCase().indexOf(word) >= 0};
        });
        return shown;
    }

    /**
     * {title, items: [{value, label, detail, level, heading, disabled}], values: [], multiple, search, placeholder,
     *  load(text, done(items)), hint, onPick(value, item) - or (values, items) with multiple}
     */
    api.pick = function (options) {
        var items = [];
        var rows = [];
        var chosen = (options.values || []).map(String);
        var known = {};
        var remote = typeof options.load === 'function';
        var long = remote || options.search === true || (options.items || []).length > LONG;
        var list = ui.element('div', 'admin-mobile-group admin-mobile-pick');
        var blank = ui.empty({icon: 'search', title: i18n('没有找到匹配结果')});
        var timer = 0;
        var request = 0;
        var sheet = null;

        list.setAttribute('role', 'listbox');
        if (options.multiple) list.setAttribute('aria-multiselectable', 'true');

        function mark() {
            rows.forEach(function (row, index) {
                if (!items[index].heading) row.setAttribute('aria-selected', chosen.indexOf(String(items[index].value)) >= 0 ? 'true' : 'false');
            });
        }

        function choose(item) {
            var value = String(item.value);
            if (options.multiple) {
                var position = chosen.indexOf(value);
                if (position >= 0) chosen.splice(position, 1);
                else chosen.push(value);
                mark();
                return;
            }
            chosen = [value];
            mark();
            sheet.close();
            options.onPick(item.value, item);
        }

        function show(visible) {
            var first = true;
            rows.forEach(function (row, index) {
                row.hidden = !visible[index];
                row.classList.toggle('is-top', visible[index] && first);
                if (visible[index]) first = false;
            });
            blank.hidden = !first;
            list.hidden = first;
        }

        function fill(next) {
            items = next;
            rows = items.map(function (item) {
                known[String(item.value)] = item;
                if (item.heading) return ui.element('div', 'admin-mobile-pick__heading', item.label);
                var row = ui.row({label: item.label, detail: item.detail, disabled: item.disabled, wrap: true, run: function () { choose(item); }});
                row.setAttribute('role', 'option');
                if (item.level) row.style.setProperty('--level', item.level);
                row.appendChild(api.iconNode('check', 'admin-mobile-pick__tick'));
                return row;
            });
            list.textContent = '';
            ui.append(list, rows);
            mark();
            show(items.map(function () { return true; }));
        }

        function search(text) {
            if (!remote) {
                show(matching(items, text));
                return;
            }
            window.clearTimeout(timer);
            var number = ++request;
            text = text.trim();
            if (!text) {
                fill(options.items || []);
                blank.hidden = !options.hint || (options.items || []).length > 0;
                blank.querySelector('strong').textContent = options.hint || '';
                return;
            }
            timer = window.setTimeout(function () {
                list.hidden = true;
                blank.hidden = true;
                wait.hidden = false;
                options.load(text, function (found) {
                    if (number !== request) return;
                    wait.hidden = true;
                    blank.querySelector('strong').textContent = i18n('没有找到匹配结果');
                    fill(found || []);
                });
            }, 300);
        }

        var wait = ui.element('div', 'admin-mobile-load-state', ui.element('span', 'admin-mobile-spinner'));
        var field = long ? searchField(options.placeholder, search) : null;
        wait.hidden = true;
        if (remote) field.input.setAttribute('autofocus', '');
        sheet = api.openSheet({
            id: 'pick',
            title: options.title,
            content: ui.element('div', '', [field, list, blank, wait]),
            fullScreen: long,
            className: 'admin-mobile-overlay--pick' + (long ? ' has-search' : ''),
            primary: options.multiple ? {
                label: i18n('完成'),
                run: function () {
                    sheet.close();
                    options.onPick(chosen.slice(), chosen.map(function (value) { return known[value] || {value: value, label: value}; }));
                }
            } : null
        });
        if (!sheet) return null;
        if (field) sheet.element.querySelector('.admin-mobile-overlay__head').appendChild(field);
        // The sheet looks for its autofocus field while it opens; iOS only raises the keyboard from within the tap
        if (remote) field.input.focus({preventScroll: true});
        if (remote) search('');
        else fill(options.items || []);
        var current = list.querySelector('[aria-selected="true"]');
        var body = sheet.element.querySelector('.admin-mobile-overlay__body');
        if (current && current.offsetTop > body.clientHeight * .6) body.scrollTop = current.offsetTop - body.clientHeight / 2;
        return sheet;
    };

    /** The entries of a native select, with its option groups as headings */
    function optionItems(select) {
        var items = [];
        Array.from(select.children).forEach(function (node) {
            if (node.tagName === 'OPTGROUP') {
                items.push({heading: true, value: '', label: node.label});
                Array.from(node.children).forEach(function (option) { items.push(entry(option)); });
            } else items.push(entry(node));
        });
        function entry(option) {
            return {value: option.value, label: option.textContent.trim(), disabled: option.disabled};
        }
        return items;
    }

    /** Choose a value the way the page's own dropdown does, so its listeners run */
    function commit(select, value) {
        var skin = select.nextElementSibling;
        var entry = skin && skin.classList.contains('layui-form-select') ? Array.from(skin.querySelectorAll('dl > dd')).find(function (item) {
            return (item.getAttribute('lay-value') || '') === String(value);
        }) : null;
        if (entry) entry.click();
        else {
            select.value = value;
            select.dispatchEvent(new Event('input', {bubbles: true}));
            select.dispatchEvent(new Event('change', {bubbles: true}));
        }
        api.touchPopup(select);
    }

    function treeOf(control) {
        var body = control.querySelector('.layui-treeSelect-body');
        var plugin = window.jQuery && window.jQuery.fn.zTree;
        return body && plugin ? plugin.getZTreeObj(body.id) : null;
    }

    function treeItems(nodes, level, leavesOnly, items) {
        (nodes || []).forEach(function (node) {
            var children = node.children && node.children.length ? node.children : null;
            items.push({value: node.tId, label: util.plainText(String(node.name == null ? '' : node.name)), level: level, disabled: leavesOnly && !!children, node: node});
            if (children) treeItems(children, level + 1, leavesOnly, items);
        });
        return items;
    }

    function xmInstance(node) {
        return window.xmSelect ? window.xmSelect.get().find(function (instance) {
            var host = instance.options.el;
            if (typeof host === 'string') host = document.querySelector(host);
            return host === node.parentElement;
        }) : null;
    }

    api.select = {
        LONG: LONG,
        commit: commit,
        open: function (select, title) {
            return api.pick({
                title: title,
                items: optionItems(select),
                values: [select.value],
                search: select.hasAttribute('lay-search'),
                onPick: function (value) { commit(select, value); }
            });
        },
        /** options.leavesOnly: branches cannot be chosen */
        openTree: function (control, title, options) {
            var tree = treeOf(control);
            if (!tree) return null;
            var items = treeItems(tree.getNodes(), 0, !!(options && options.leavesOnly), []);
            var input = control.querySelector('input[type="hidden"][name]');
            var current = input && input.value !== '' ? items.filter(function (item) { return String(item.node.id) === input.value; }) : [];
            return api.pick({
                title: title,
                items: items,
                values: current.map(function (item) { return item.value; }),
                onPick: function (value, item) {
                    tree.setting.callback.onClick(null, tree.setting.treeId, item.node);
                    tree.selectNode(item.node);
                    api.touchPopup(control);
                }
            });
        },
        openRemote: function (node, title) {
            var instance = xmInstance(node);
            if (!instance) return null;
            var settings = instance.options;
            var single = settings.radio === true;
            var entries = function (list) {
                return (list || []).map(function (item) {
                    return {value: item[settings.prop.value], label: util.plainText(String(item[settings.prop.name])), disabled: item[settings.prop.disabled] === true, source: item};
                });
            };
            var selected = entries(instance.getValue());
            var put = function (items) {
                instance.setValue(items.map(function (item) { return item.source; }), false, true);
                api.touchPopup(node);
            };
            return api.pick({
                title: title,
                items: settings.remoteSearch ? selected : entries(settings.data),
                values: selected.map(function (item) { return item.value; }),
                multiple: !single,
                search: true,
                hint: settings.searchTips,
                load: settings.remoteSearch ? function (text, done) {
                    settings.remoteMethod(text, function (list) { done(entries(list)); }, true, 1);
                } : null,
                onPick: function (value, item) { put(single ? [item] : item); }
            });
        }
    };
}(window, document));
