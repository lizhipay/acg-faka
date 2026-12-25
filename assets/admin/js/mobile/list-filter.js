(function (window, document) {
    'use strict';

    // Everything that narrows a list: the search row, the tabs, the filter sheet, sorting, and the conditions in force.
    // The page's own search form stays the one source of truth; this only reads it, writes to it and submits it.
    var api = window.AdminMobile;
    if (!api) return;
    var SEGMENTS = 4;
    var CAPSULES = 8;
    var KINDS = {input: 'input', date: 'date', select: 'select', remoteSelect: 'remote', treeSelect: 'treeSelect'};
    var holders = new WeakMap();
    var fitting = new Map();

    function searchOf(list) {
        var search = list.snapshot.search && list.snapshot.search.instance;
        return search && !search.isDestroyed && search.$instance && search.$instance[0] ? search : null;
    }

    function stateOf(list) {
        var state = list.snapshot.state;
        return state && typeof state.select === 'function' && state.options && state.options.length > 1 ? state : null;
    }

    function definitionsOf(search) {
        return search ? search.definitions() : [];
    }

    /** "Member ID, 0 for guests" and "Card (exact, fast)" are a label and a hint. Hints too long for the row stay in the label */
    function wording(title) {
        var text = api.listText.line(title);
        var match = /^([^()（）]+?)\s*[(（]([^()（）]{1,18})[)）]$/.exec(text) || /^([^()（）,，:：]+?)\s*[,，:：]\s*(.{1,18})$/.exec(text);
        return {label: match ? match[1] : text, hint: match ? match[2] : ''};
    }

    function labelOf(source) {
        return wording(source).label.replace(/[(（\[【].*$/, '').trim();
    }

    /** Only what is typed into has room for a hint. A choice keeps its title whole: 「时长(天)」 and 「时长(月)」 are two rules of an item */
    function takesHint(definition) {
        return definition.type === 'input' || definition.type === 'date';
    }

    /* The form behind the list */

    function field(search, name) {
        return Array.from(search.$instance[0].elements).find(function (element) { return element.name === name; }) || null;
    }

    /** {value, text} of one search field. The form's own getters hand out URL-encoded text, so the controls are read directly */
    function reading(search, definition) {
        if (definition.type === 'date') {
            var ends = ['betweenStart', 'betweenEnd'].map(function (end) {
                var input = field(search, definition.name.replace('between', end));
                return input ? input.value : '';
            });
            return {value: ends, text: ends[0] || ends[1] ? ends.map(function (end) { return end ? api.listText.date(end) : ''; }).join(' – ').trim() : ''};
        }
        var control = search.controls && search.controls[definition.name];
        if (definition.type === 'remoteSelect' && control && typeof control.getValue === 'function') {
            var chosen = control.getValue() || [];
            return {value: chosen, text: chosen.map(function (item) { return item.name; }).join('、')};
        }
        var element = field(search, definition.name);
        var value = element ? element.value : '';
        if (value === '') return {value: '', text: ''};
        if (element.tagName === 'SELECT') return {value: value, text: element.selectedIndex >= 0 ? element.options[element.selectedIndex].text : value};
        if (definition.type === 'treeSelect') {
            var visible = element.parentNode.querySelector('input[type="text"]');
            return {value: value, text: visible && visible.value || value};
        }
        return {value: value, text: value};
    }

    function blank(definition) {
        return definition.type === 'date' ? ['', ''] : (definition.type === 'remoteSelect' ? [] : '');
    }

    function clearFields(search, definitions) {
        definitions.forEach(function (definition) {
            // Pages add and remove dependent fields when the field they hang on changes
            if (search.item[definition.name] && reading(search, definition).text) search.setValue(definition.name, blank(definition), true);
        });
    }

    /* Keyword */

    function keywordFields(list) {
        var search = searchOf(list);
        var configured = list.recipe && list.recipe.search;
        if (!search || configured === false) return [];
        if (configured && configured.fields) {
            return configured.fields.map(function (item) { return typeof item === 'string' ? {name: item} : item; })
                .filter(function (item) { return search.item[item.name]; });
        }
        var inputs = definitionsOf(search).filter(function (definition) { return definition.type === 'input' && !definition.hide; });
        var best = inputs.find(function (definition) { return /^(?:search-|keywords?$)/.test(definition.name); }) || inputs[0];
        return best ? [{name: best.name}] : [];
    }

    function placeholder(list, fields) {
        var configured = list.recipe && list.recipe.search;
        if (configured && configured.placeholder) return api.listText.line(configured.placeholder);
        var definition = fields[0] && searchOf(list).item[fields[0].name];
        return definition && labelOf(definition.title) || i18n('搜索');
    }

    function activeKeyword(list) {
        var search = searchOf(list);
        return keywordFields(list).map(function (item) {
            return {name: item.name, value: reading(search, search.item[item.name]).value};
        }).find(function (item) { return item.value !== ''; }) || null;
    }

    function suits(item, words) {
        if (!item.test) return true;
        return typeof item.test === 'function' ? item.test(words) : item.test.test(words);
    }

    /** Words go to the first field that recognises them, the others are emptied, and the page's form is submitted */
    function search(list, words) {
        var form = searchOf(list);
        words = String(words || '').trim();
        if (!form) {
            list.query = words;
            list.repaint();
            return;
        }
        var fields = keywordFields(list);
        fields.forEach(function (item) {
            if (reading(form, form.item[item.name]).value !== '') form.setValue(item.name, '', false);
        });
        var target = words && (fields.find(function (item) { return suits(item, words); }) || fields[fields.length - 1]);
        if (target) form.setValue(target.name, words, false);
        form.submit();
    }

    /** Lists without a search form are short: they filter what is already on screen while typing */
    function filtersLocally(list) {
        var rows = list.snapshot.rows || [];
        var pagination = list.snapshot.pagination || {};
        if (searchOf(list) || (list.recipe && list.recipe.search === false)) return false;
        if (list.query) return true;
        return rows.length >= 8 && (!pagination.enabled || rows.length >= pagination.total);
    }

    function buildSearch(list) {
        var input = api.ui.element('input');
        input.type = 'search';
        input.autocomplete = 'off';
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('spellcheck', 'false');
        input.setAttribute('enterkeyhint', 'search');
        var clear = api.ui.element('button', 'admin-mobile-list-clear', api.iconNode('close'));
        clear.type = 'button';
        clear.setAttribute('aria-label', i18n('清空'));
        var run = function () {
            if (searchOf(list)) search(list, input.value);
        };
        input.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            input.blur();
            run();
        });
        input.addEventListener('input', function () {
            clear.hidden = !input.value;
            if (!searchOf(list)) search(list, input.value);
            else if (!input.value && activeKeyword(list)) run();
        });
        clear.addEventListener('click', function (event) {
            event.preventDefault();
            input.value = '';
            clear.hidden = true;
            if (!searchOf(list) || activeKeyword(list)) search(list, '');
            input.focus();
        });
        return {node: api.ui.element('label', 'admin-mobile-search', [api.iconNode('search'), input, clear]), input: input, clear: clear};
    }

    function renderSearch(list) {
        var fields = keywordFields(list);
        var available = fields.length || filtersLocally(list);
        var row = list.searchRow;
        if (!available) {
            if (row) row.node.remove();
            list.searchRow = null;
            return;
        }
        if (!row) {
            row = list.searchRow = buildSearch(list);
            list.head.insertBefore(row.node, list.head.firstChild);
        }
        var hint = fields.length ? placeholder(list, fields) : i18n('搜索');
        if (row.input.placeholder !== hint) {
            row.input.placeholder = hint;
            row.input.setAttribute('aria-label', hint);
        }
        if (document.activeElement !== row.input) {
            var active = fields.length ? activeKeyword(list) : null;
            row.input.value = fields.length ? (active ? active.value : '') : (list.query || '');
            row.clear.hidden = !row.input.value;
        }
    }

    /* Tabs */

    /** Tabs the page draws and answers itself: ours press its buttons */
    function pageTabs(list, selector) {
        var buttons = Array.from(document.querySelectorAll(selector));
        buttons.forEach(function (button) {
            var bar = button.closest('[role="tablist"]');
            if (!bar || bar.hasAttribute('data-admin-mobile-local-tabs')) return;
            bar.setAttribute('data-admin-mobile-local-tabs', '');
            bar.classList.add('admin-mobile-list-tab-source');
        });
        return buttons.map(function (button, index) {
            return {value: index, label: api.listText.line(button.textContent), button: button, fields: {}};
        });
    }

    /** Tabs the recipe composes from several fields, the page's own, or the table's states */
    function tabsOf(list) {
        var configured = list.recipe && list.recipe.segments;
        var state = stateOf(list);
        if (configured === false) return [];
        if (configured && configured.controls) return pageTabs(list, configured.controls);
        if (configured) return configured.map(function (item, index) {
            return {value: index, label: api.listText.line(item.label), state: item.state, fields: item.values || {}};
        });
        return state ? state.options.map(function (option, index) {
            return {value: index, label: api.listText.line(option.label) || i18n('全部'), state: String(option.value), fields: {}};
        }) : [];
    }

    function currentTab(list, tabs) {
        var search = searchOf(list);
        var state = stateOf(list);
        return tabs.find(function (tab) {
            if (tab.button) return tab.button.getAttribute('aria-selected') === 'true';
            if (tab.state !== undefined && String(tab.state) !== String(state ? state.value : '')) return false;
            return Object.keys(tab.fields).every(function (name) {
                var definition = search && search.item[name];
                return !definition || String(reading(search, definition).value) === String(tab.fields[name]);
            });
        }) || null;
    }

    function chooseTab(list, tab) {
        var search = searchOf(list);
        var state = stateOf(list);
        if (tab.button) {
            tab.button.click();
            return;
        }
        Object.keys(tab.fields).forEach(function (name) {
            if (search && search.item[name]) search.setValue(name, tab.fields[name], false);
        });
        if (state && tab.state !== undefined && String(tab.state) !== String(state.value)) state.select(tab.state);
        else if (search) search.submit();
    }

    /** Fonts and widths can only be read once the whole page has been laid out, too dear for every paint: kept until the window changes */
    function fits(list, tabs) {
        var labels = tabs.map(function (tab) { return tab.label; });
        var key = [list.page ? '' : list.id].concat(labels).join('\n');
        if (!fitting.has(key)) {
            var ruler = document.createElement('canvas').getContext('2d');
            ruler.font = '600 15px ' + window.getComputedStyle(document.body).fontFamily;
            var widest = Math.max.apply(null, labels.map(function (label) { return ruler.measureText(label).width; }));
            var width = !list.page && list.host.clientWidth || window.innerWidth - 32;
            fitting.set(key, widest + 18 <= (width - 4) / tabs.length);
        }
        return fitting.get(key);
    }

    function tabStyle(list, tabs) {
        var wanted = list.recipe && list.recipe.tabs;
        if (tabs.length < 2 || wanted === false) return '';
        if (tabs.length <= SEGMENTS && wanted !== 'capsules' && fits(list, tabs)) return 'segment';
        return tabs.length <= CAPSULES || wanted === 'capsules' ? 'capsules' : '';
    }

    function capsules(tabs, onChange) {
        var node = api.ui.element('div', 'admin-mobile-chips admin-mobile-list-capsules');
        var buttons = tabs.map(function (tab) {
            var button = api.ui.element('button', 'admin-mobile-chip', tab.label);
            button.type = 'button';
            button.setAttribute('aria-pressed', 'false');
            button.addEventListener('click', function () {
                if (node.value === tab.value) return;
                node.setValue(tab.value);
                onChange(tab.value);
            });
            node.appendChild(button);
            return button;
        });
        node.setValue = function (value) {
            if (node.value === value) return;
            node.value = value;
            tabs.forEach(function (tab, index) {
                var selected = tab.value === value;
                var button = buttons[index];
                button.setAttribute('aria-pressed', selected ? 'true' : 'false');
                if (!selected || !node.clientWidth) return;
                node.scrollTo({left: button.offsetLeft - (node.clientWidth - button.offsetWidth) / 2, behavior: api.motion.reduced() ? 'auto' : 'smooth'});
            });
        };
        return node;
    }

    function renderTabs(list) {
        var tabs = tabsOf(list);
        var style = tabStyle(list, tabs);
        var signature = style + '\n' + tabs.map(function (tab) { return tab.label; }).join('\n');
        if (list.tabSignature !== signature) {
            if (list.tabs) list.tabs.remove();
            list.tabs = null;
            list.tabSignature = signature;
            if (style) {
                var change = function (index) {
                    var tab = tabsOf(list)[index];
                    if (tab) chooseTab(list, tab);
                };
                list.tabs = style === 'segment'
                    ? api.ui.segment({items: tabs, value: null, label: i18n('状态'), onChange: change})
                    : capsules(tabs, change);
                list.head.appendChild(list.tabs);
            }
        }
        if (!list.tabs) return;
        var current = currentTab(list, tabs);
        list.tabs.classList.toggle('is-none', !current);
        list.tabs.setValue(current ? current.value : null);
    }

    /* Sorting */

    function sortable(list) {
        return list.table ? (list.snapshot.columns || []).filter(function (column) { return column && column.sort === true && column.field; }) : [];
    }

    function sorting(list) {
        var query = list.table && list.table.queryParams;
        return query && query.sort_rule && query.sort_field ? {field: query.sort_field, rule: query.sort_rule} : null;
    }

    function sort(list, name, rule) {
        list.table.reload({pageNumber: 1, query: {sort_rule: rule, sort_field: name}});
    }

    function sortLabel(column, rule) {
        return labelOf(column.title || column.field) + ' · ' + i18n(rule === 'asc' ? '升序' : '降序');
    }

    function openSort(list, anchor) {
        var columns = sortable(list);
        if (!columns.length) return false;
        var current = sorting(list);
        var actions = [{label: i18n('默认排序'), checked: !current, run: function () { if (current) sort(list, '', ''); }}];
        columns.forEach(function (column) {
            var active = current && current.field === column.field;
            var natural = /sort|name|排序|名称/i.test(column.field + column.title) ? 'asc' : 'desc';
            actions.push({
                label: active ? sortLabel(column, current.rule) : labelOf(column.title || column.field),
                checked: !!active,
                run: function () { sort(list, column.field, active ? (current.rule === 'asc' ? 'desc' : 'asc') : natural); }
            });
        });
        return api.openActions({id: 'sort-' + list.id, title: i18n('排序方式'), actions: actions, anchor: anchor});
    }

    /* Conditions in force */

    function stateLabel(list) {
        var state = stateOf(list);
        var column = state && (list.snapshot.columns || []).find(function (item) { return item.field === state.field; });
        return list.recipe && list.recipe.stateLabel || column && labelOf(column.title) || i18n('状态');
    }

    function covered(list) {
        var current = list.tabs ? currentTab(list, tabsOf(list)) : null;
        var state = stateOf(list);
        var names = {};
        if (!current) return names;
        Object.keys(current.fields).forEach(function (name) { names[name] = true; });
        if (state && current.state !== undefined) names['equal-' + state.field] = true;
        return names;
    }

    /** Every condition the search row and the tabs do not already show, each with a way to drop it */
    function conditions(list) {
        var search = searchOf(list);
        var state = stateOf(list);
        var hidden = covered(list);
        var keyword = activeKeyword(list);
        var stateName = state ? 'equal-' + state.field : '';
        var items = [];
        if (keyword) hidden[keyword.name] = true;
        definitionsOf(search).forEach(function (definition) {
            if (hidden[definition.name]) return;
            var held = reading(search, definition);
            if (!held.text) return;
            if (definition.name === stateName) hidden[stateName] = true;
            items.push({label: takesHint(definition) ? labelOf(definition.title) : api.listText.line(definition.title), text: api.listText.line(held.text), clear: function () {
                if (definition.name === stateName) {
                    state.select('');
                    return;
                }
                search.setValue(definition.name, blank(definition), true);
                search.submit();
            }});
        });
        if (state && !hidden[stateName] && String(state.value) !== '') {
            var active = state.options.find(function (option) { return String(option.value) === String(state.value); });
            items.push({label: stateLabel(list), text: active ? api.listText.line(active.label) : String(state.value), clear: function () { state.select(''); }});
        }
        return items;
    }

    /** The table asks again with every state allowed and whatever the form holds now */
    function askAnew(list) {
        var search = searchOf(list);
        var state = stateOf(list);
        var first = tabsOf(list)[0];
        if (first && first.button && first.button.getAttribute('aria-selected') !== 'true') first.button.click();
        if (state && String(state.value) !== '') state.select('');
        else if (search) search.submit();
    }

    function reset(list) {
        var search = searchOf(list);
        if (search) clearFields(search, definitionsOf(search));
        askAnew(list);
    }

    function renderConditions(list) {
        var items = conditions(list);
        var current = sorting(list);
        var column = current && sortable(list).find(function (item) { return item.field === current.field; });
        list.filterCount = items.length;
        if (column) items.push({label: '', text: sortLabel(column, current.rule), clear: function () { sort(list, '', ''); }});
        var signature = items.map(function (item) { return item.label + '\n' + item.text; }).join('\n\n');
        if (list.conditionSignature === signature) return;
        list.conditionSignature = signature;
        list.conditions.hidden = !items.length;
        list.conditions.replaceChildren.apply(list.conditions, items.map(function (item) {
            var chip = api.ui.element('button', 'admin-mobile-list-condition', [
                item.label ? api.ui.element('span', '', item.label) : null,
                api.ui.element('b', '', item.text),
                api.iconNode('close')
            ]);
            chip.type = 'button';
            chip.setAttribute('aria-label', [item.label, item.text, i18n('移除')].filter(Boolean).join(' '));
            chip.addEventListener('click', item.clear);
            return chip;
        }).concat(items.length > 2 ? [clearAll(list)] : []));
    }

    function clearAll(list) {
        var chip = api.ui.element('button', 'admin-mobile-list-condition is-reset', i18n('重置'));
        chip.type = 'button';
        chip.addEventListener('click', function () { reset(list); });
        return chip;
    }

    /* Filter sheet */

    /** Whether the form offers more than the search row and the tabs already do */
    function hasSheet(list) {
        var search = searchOf(list);
        var state = stateOf(list);
        var shown = {};
        keywordFields(list).forEach(function (item) { shown[item.name] = true; });
        if (list.tabs) {
            tabsOf(list).forEach(function (tab) { Object.keys(tab.fields).forEach(function (name) { shown[name] = true; }); });
            if (state) shown['equal-' + state.field] = true;
        }
        if (keywordFields(list).length > 1) return true;
        return definitionsOf(search).some(function (definition) { return !shown[definition.name] && !definition.hide; }) || !!(state && !list.tabs);
    }

    function pickerOpen() {
        return Array.from(document.querySelectorAll(
            '.select2-container--open, .layui-form-select.layui-form-selected, .layui-dropdown.layui-show, .layui-laydate:not(.layui-laydate-static), ' +
            'xm-select.xm-select-show, xm-select[aria-expanded="true"], xm-select .xm-body:not(.relative), ' +
            '[role="combobox"][aria-expanded="true"], [aria-haspopup="listbox"][aria-expanded="true"]'
        )).some(function (node) {
            return !node.hidden && node.getAttribute('aria-hidden') !== 'true' && node.getClientRects().length > 0 && window.getComputedStyle(node).visibility !== 'hidden';
        });
    }

    function submitsOnEnter(event) {
        var target = event.target;
        if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;
        if (!target || target.tagName !== 'INPUT' || target.disabled || target.readOnly || ['text', 'search'].indexOf(target.type) < 0) return false;
        if (target.matches('[list], [role="combobox"], [aria-autocomplete], [aria-haspopup="listbox"], .select2-search__field, .xm-search-input')) return false;
        if (target.closest('.select2-container, .select2-dropdown, .select2-search, .layui-form-select, .layui-select-title, .layui-dropdown, .layui-laydate, xm-select, [role="combobox"]')) return false;
        return !pickerOpen();
    }

    function stateRow(list, state, choice) {
        var labelFor = function (value) {
            var option = state.options.find(function (item) { return String(item.value) === value; });
            return option ? api.listText.line(option.label) || i18n('全部') : i18n('全部');
        };
        return api.ui.row({label: stateLabel(list), value: labelFor(choice.value), next: 'menu', run: function (event, node) {
            api.openActions({id: 'filter-state', title: stateLabel(list), anchor: node, actions: state.options.map(function (option) {
                return {label: api.listText.line(option.label) || i18n('全部'), checked: String(option.value) === choice.value, run: function () {
                    choice.value = String(option.value);
                    node.querySelector('.admin-mobile-row__value').textContent = labelFor(choice.value);
                }};
            })});
        }});
    }

    /** One control of the page's form becomes a row: what is in it moves into a holder it keeps for the next time */
    function dressField(item, definition, end) {
        var label = item.querySelector(':scope > .mui-sf__label');
        var held = holders.get(item);
        var words = takesHint(definition) ? wording(definition.title) : {label: api.listText.line(definition.title), hint: ''};
        if (!label) return null;
        if (!held) {
            held = {control: api.ui.element('div', 'admin-mobile-field__control'), select: item.classList.contains('mui-sf--select')};
            holders.set(item, held);
        }
        held.title = label.textContent;
        held.hint = words.hint || i18n('不限');
        held.control.prepend.apply(held.control, Array.from(item.childNodes).filter(function (node) { return node !== label; }));
        item.appendChild(held.control);
        item.classList.remove('mui-sf', 'mui-sf--select');
        item.classList.add('admin-mobile-field');
        item.setAttribute('data-admin-mobile-field', KINDS[definition.type] || 'custom');
        label.classList.remove('mui-sf__label');
        label.classList.add('admin-mobile-field__label');
        label.textContent = end || words.label;
        held.control.querySelectorAll(':scope > input').forEach(function (input) {
            if (!input.hasAttribute('enterkeyhint')) input.setAttribute('enterkeyhint', 'search');
        });
        return held;
    }

    function undressField(item) {
        var held = holders.get(item);
        var label = item.querySelector(':scope > .admin-mobile-field__label');
        if (!held || !label) return;
        item.prepend.apply(item, Array.from(held.control.childNodes).filter(function (node) {
            return node.nodeType !== 1 || !node.matches('input.admin-mobile-field__native, .admin-mobile-field__press');
        }));
        held.control.remove();
        item.classList.remove('admin-mobile-field');
        item.classList.add('mui-sf');
        item.classList.toggle('mui-sf--select', held.select);
        item.removeAttribute('data-admin-mobile-field');
        item.removeAttribute('data-admin-mobile-break');
        label.classList.remove('admin-mobile-field__label');
        label.classList.add('mui-sf__label');
        label.textContent = held.title;
        item.querySelectorAll(':scope > input').forEach(function (input) { input.placeholder = ' '; });
    }

    /** Typed, chosen and dated fields each get a card, unless that would leave a string of single rows */
    function separate(items) {
        var runs = [];
        items.forEach(function (entry) {
            var last = runs[runs.length - 1];
            var kind = entry.definition.type === 'input' ? 'input' : (entry.definition.type === 'date' ? 'date' : 'choice');
            if (last && last.kind === kind) last.items.push(entry.item);
            else runs.push({kind: kind, items: [entry.item]});
        });
        var even = runs.every(function (run) { return run.items.length > 1; });
        runs.forEach(function (run, index) {
            run.items[0].toggleAttribute('data-admin-mobile-break', index > 0 && run.kind !== 'date' && (even || runs[index - 1].kind === 'date'));
        });
    }

    /** The form as a list of fields, kept so while the page adds and removes dependent ones. Returns the way back */
    function dress(search) {
        var form = search.$instance[0];
        var fields = null;
        var arrange = function () {
            var rows = [];
            definitionsOf(search).forEach(function (definition) {
                var items = Array.from(form.children).filter(function (item) { return item.classList.contains('e-' + definition.name); });
                var ends = items.filter(function (item) { return item.querySelector(':scope > :is(.mui-sf__label, .admin-mobile-field__label)'); });
                ends.forEach(function (item, index) {
                    if (item.classList.contains('admin-mobile-field')) return;
                    if (definition.type === 'date' && !index) form.insertBefore(api.ui.element('h3', 'admin-mobile-group__title admin-mobile-filter-title', api.ui.element('span', '', wording(definition.title).label)), item);
                    dressField(item, definition, definition.type === 'date' ? i18n(index ? '到' : '从') : '');
                });
                if (!definition.hide) ends.forEach(function (item) { rows.push({item: item, definition: definition}); });
            });
            rows.sort(function (a, b) { return a.item.compareDocumentPosition(b.item) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1; });
            separate(rows);
            if (fields) fields.refresh();
            rows.forEach(function (row) {
                var held = holders.get(row.item);
                held.control.querySelectorAll(':scope > input:not(.admin-mobile-field__native)').forEach(function (input) { input.placeholder = held.hint; });
                if (row.definition.type === 'date') held.control.querySelectorAll('.admin-mobile-field__native').forEach(function (input) { input.setAttribute('aria-label', held.title); });
            });
        };
        var observer = new MutationObserver(function (records) {
            var fresh = records.some(function (record) {
                return Array.from(record.addedNodes).some(function (node) { return node.nodeType === 1 && node.querySelector(':scope > .mui-sf__label'); });
            });
            if (fresh) arrange();
        });
        form.classList.add('admin-mobile-native-search', 'admin-mobile-fields');
        arrange();
        observer.observe(form, {childList: true});
        fields = api.fields.mount(form);
        arrange();
        return function () {
            observer.disconnect();
            fields.unmount();
            form.classList.remove('admin-mobile-native-search', 'admin-mobile-fields');
            form.querySelectorAll(':scope > .admin-mobile-filter-title').forEach(function (title) { title.remove(); });
            Array.from(form.children).forEach(undressField);
        };
    }

    /** The page's form moves into the sheet and back again, so every control keeps its events and dependencies */
    function open(list) {
        var search = searchOf(list);
        var state = stateOf(list);
        if (!search && !state) return false;
        var form = search && search.$instance[0];
        var before = definitionsOf(search).map(function (definition) { return {definition: definition, value: reading(search, definition).value}; });
        var duplicate = state && search && search.item['equal-' + state.field];
        var choice = {value: state ? String(state.value) : ''};
        var content = api.ui.element('div', 'admin-mobile-filter-form');
        var place = document.createComment('admin-mobile-search-position');
        var undress = null;
        var applied = false;
        if (state && !duplicate && !list.tabs) content.appendChild(api.ui.group({rows: [stateRow(list, state, choice)]}));
        if (form) {
            form.parentNode.insertBefore(place, form);
            content.appendChild(form);
        }
        var putBack = function () {
            if (!form) return;
            if (undress) undress();
            if (place.parentNode) place.replaceWith(form);
            if (applied || search.isDestroyed) return;
            before.forEach(function (held) {
                var definition = search.item[held.definition.name];
                if (definition && JSON.stringify(reading(search, held.definition).value) !== JSON.stringify(held.value)) search.setValue(definition.name, held.value, typeof definition.change === 'function');
            });
        };
        var sheet = null;
        var apply = function () {
            applied = true;
            var next = duplicate ? String(reading(search, duplicate).value) : choice.value;
            var known = state && state.options.some(function (option) { return String(option.value) === next; });
            if (known && next !== String(state.value)) state.select(next);
            else if (search) search.submit();
            sheet.close();
        };
        content.appendChild(api.ui.group({className: 'admin-mobile-filter-reset', rows: [api.ui.row({label: i18n('重置'), center: true, link: true, run: function () {
            applied = true;
            reset(list);
            sheet.close();
        }})]}));
        content.addEventListener('keydown', function (event) {
            if (!submitsOnEnter(event)) return;
            event.preventDefault();
            event.stopPropagation();
            apply();
        }, true);
        sheet = api.openSheet({
            id: 'filters-' + list.id,
            title: i18n('筛选'),
            content: content,
            fullScreen: before.length > 9,
            primary: {label: i18n('应用筛选'), run: apply},
            onClose: putBack
        });
        if (!sheet) putBack();
        else if (form) undress = dress(search);
        return !!sheet;
    }

    /* Head of the list */

    function renderButton(list) {
        var needed = !list.page && hasSheet(list);
        if (!needed) {
            if (list.filterButton) list.filterButton.remove();
            list.filterButton = null;
            return;
        }
        if (!list.filterButton) {
            list.filterButton = api.ui.element('button', 'admin-mobile-list-filter', [api.iconNode('filter'), api.ui.element('b', '')]);
            list.filterButton.type = 'button';
            list.filterButton.addEventListener('click', function () { open(list); });
        }
        if (list.filterButton.parentNode !== list.head) list.head.insertBefore(list.filterButton, list.searchRow ? list.searchRow.node.nextSibling : list.head.firstChild);
        list.filterButton.lastChild.textContent = list.filterCount || '';
        list.filterButton.setAttribute('aria-label', i18n('筛选') + (list.filterCount ? ' ' + list.filterCount : ''));
    }

    function render(list) {
        renderSearch(list);
        renderTabs(list);
        renderConditions(list);
        renderButton(list);
        list.head.classList.toggle('has-filter', !!list.filterButton);
        list.head.hidden = !list.head.childElementCount;
    }

    window.addEventListener('resize', function () { fitting.clear(); }, {passive: true});

    api.listFilter = {
        render: render,
        open: open,
        hasSheet: hasSheet,
        reset: reset,
        /** Whether anything at all keeps rows out of the list */
        active: function (list) {
            var tab = list.tabs ? currentTab(list, tabsOf(list)) : null;
            return !!(list.query || activeKeyword(list) || conditions(list).length || (tab && tab.value !== 0));
        },
        search: search,
        focus: function (list) {
            if (!list.searchRow) return false;
            list.searchRow.input.focus();
            return true;
        },
        /** One field of the page's form and nothing else, for a lookup that already knows where to search */
        set: function (list, name, value) {
            var form = searchOf(list);
            if (!form || !form.item[name]) return false;
            clearFields(form, definitionsOf(form));
            form.setValue(name, value, false);
            askAnew(list);
            return true;
        },
        sortable: sortable,
        sorting: sorting,
        openSort: openSort
    };
}(window, document));
