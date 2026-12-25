(function (window, document) {
    'use strict';

    // One record as a pushed page: picture, amount and state on top, up to four tiles for what is done most, then its fields in groups.
    // What can be done to a row is worked out here too, so swiping, the long-press menu and the page always offer the same things.
    var api = window.AdminMobile;
    if (!api) return;
    var MARK = 'adminMobileRecords';
    var TILES = 4;
    var EDITABLE = ['switch', 'input', 'select'];
    var INPUT_MODES = ['none', 'text', 'decimal', 'numeric', 'tel', 'search', 'email', 'url'];
    var ENTER_KEYS = ['enter', 'done', 'go', 'next', 'previous', 'search', 'send'];
    var ruler = null;
    var away = false;
    var COPYABLE = /(?:单号|编号|卡密|券码|优惠码|联系|邮箱|手机|电话|账号|帐号|收款|地址|域名|网址|链接|密码|密钥|用户名|会员名|QQ|\bID\b|\bIP\b|\bUA\b|\bURL\b)/i;
    var COPYABLE_FIELD = /(?:^|[._])(?:id|uid|trade_no|code|secret|contact|email|phone|qq|url|domain|password|username|key|token|ua|wallet_address|alipay)$|(?:_ip|_no|_id)$/i;

    /* What can be done to a row */

    function configuredAction(recipe, id) {
        var groups = (recipe && recipe.actions) || {};
        return ['primary', 'more'].reduce(function (found, group) {
            return found || (groups[group] || []).find(function (item) { return item.id === id; });
        }, null) || null;
    }

    var INFERRED = [
        [/trash|delete|remove/i, '删除'], [/pen-to-square|edit|pencil/i, '编辑'], [/gear|cog|setting/i, '配置'], [/copy|clone/i, '复制'],
        [/download|down-to-line/i, '下载'], [/upload|up-from-bracket/i, '上传'], [/unlock|lock-open/i, '解锁'], [/lock/i, '锁定'],
        [/eye|view|detail|circle-info/i, '查看'], [/plus|add/i, '新增'], [/sync|rotate|arrows/i, '同步'], [/link/i, '连接']
    ];

    /** Buttons that are only an icon on the desktop get their name from it */
    function actionLabel(action, configured) {
        if (configured && configured.label) return api.listText.line(configured.label);
        if (action.title) return api.listText.line(action.title);
        var signature = [action.icon, action.class, action.field, action.definition && action.definition.tips].filter(Boolean).join(' ');
        var inferred = INFERRED.find(function (item) { return item[0].test(signature); });
        return i18n(inferred ? inferred[1] : '操作');
    }

    function confirmed(options, run) {
        if (!options) return run();
        if (typeof options === 'string') options = {message: options};
        return message.ask(options.message || '确认执行此操作吗？', run, options.title || '确认操作', options.confirmText || '确认');
    }

    function actionTone(label, danger, configured) {
        if (configured && configured.tone) return configured.tone;
        if (danger) return 'danger';
        return /发货|锁定|停用|禁用|封禁|下架|驳回|打款|补单|退款/.test(label) ? 'work' : 'view';
    }

    /* Leaving an open record for another page, and finding it open again on the way back */

    /** The history entry the reader is on remembers which records are open: pages = [{id, top, …}] */
    function keep(kind, pages) {
        var state = Object.assign({}, window.history.state || {});
        state[MARK] = {kind: kind, pages: pages};
        window.history.replaceState(state, '', window.location.href);
    }

    /** What was open here, told once */
    function recall(kind) {
        var state = Object.assign({}, window.history.state || {});
        var mark = state[MARK];
        if (!mark || mark.kind !== kind) return null;
        delete state[MARK];
        delete state.adminMobileOverlay;
        window.history.replaceState(state, '', window.location.href);
        return mark.pages;
    }

    function leave(href, kind, pages) {
        api.dismissAllThen(function () {
            if (kind) keep(kind, pages);
            away = true;
            api.navigate(href);
        });
    }

    /** A table's own id changes with every visit, its recipe or its element does not */
    function kindOf(list) {
        return 'list-' + ((list.recipe && list.recipe.id) || list.element.id);
    }

    function visit(list, href) {
        var page = list.record;
        leave(href, page ? kindOf(list) : '', page ? [{id: page.key, top: page.scroller.scrollTop}] : []);
    }

    /** Pages of the backend open in place and lead back to the record; everything else opens beside it */
    function isOutside(href) {
        var url = new URL(href, window.location.href);
        return url.origin !== window.location.origin || !/^\/(?:admin|plugin\/[^/]+)\/(?!api\/)/i.test(url.pathname);
    }

    function followLink(list, link) {
        var scheme = new URL(link.href, window.location.href).protocol;
        if (/^(?:mailto|tel):$/.test(scheme)) window.location.href = link.href;
        else if (!/^https?:$/.test(scheme)) return;
        else if (link.download) {
            var anchor = api.ui.element('a');
            Object.assign(anchor, {href: link.href, target: '_blank', rel: 'noopener', download: ''});
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
        } else if (isOutside(link.href)) window.open(link.href, '_blank', 'noopener');
        else visit(list, link.href);
    }

    /** A recipe can name the page an action leads to, also for buttons that would open a new window */
    function addressOf(configured, row) {
        return configured && typeof configured.href === 'function' ? configured.href(row) || '' : '';
    }

    /** What the phone adds to the table's buttons: copying a field, or going to the page of a related record */
    function ownAction(list, configured, row) {
        var content = configured.copyField ? api.listText.raw(row, configured.copyField) : '';
        var href = addressOf(configured, row);
        if (href) return function () { followLink(list, {href: href}); };
        return api.listText.filled(content) ? function () { return api.listText.copy(content); } : null;
    }

    /** Every action of a row in the recipe's order, the dangerous ones last: [{id, label, icon, tone, danger, run()}] */
    function actionsFor(list, row) {
        var recipe = list.recipe;
        var order = ['primary', 'more'].reduce(function (ids, group) {
            return ids.concat((((recipe && recipe.actions) || {})[group] || []).map(function (item) { return item.id; }));
        }, []);
        var actions = (list.snapshot.actions || []).filter(function (action) {
            try { return typeof action.show !== 'function' || action.show(row); } catch (error) { return false; }
        }).map(function (action) {
            var configured = configuredAction(recipe, action.id);
            var href = addressOf(configured, row);
            var label = actionLabel(action, configured);
            var danger = action.danger === true || !!(configured && configured.danger === true);
            if (configured && configured.danger === false) danger = false;
            return {
                id: action.id,
                label: label,
                icon: configured && configured.icon || api.iconName(action.icon, label) || action.icon,
                tone: actionTone(label, danger, configured),
                danger: danger,
                run: function () {
                    if (href) return followLink(list, {href: href});
                    return confirmed(configured && configured.confirm, function () { return action.invoke(null, row); });
                }
            };
        });
        ['primary', 'more'].forEach(function (group) {
            (((recipe && recipe.actions) || {})[group] || []).forEach(function (configured) {
                var run = actions.some(function (action) { return action.id === configured.id; }) ? null : ownAction(list, configured, row);
                if (run) actions.push({id: configured.id, label: api.listText.line(configured.label), icon: configured.icon || 'copy', tone: 'view', danger: false, run: run});
            });
        });
        return actions.map(function (action, position) {
            var rank = order.indexOf(action.id);
            return {action: action, rank: (rank < 0 ? order.length + position : rank) + (action.danger ? 1000 : 0)};
        }).sort(function (left, right) { return left.rank - right.rank; }).map(function (item) { return item.action; });
    }

    /** Up to three actions for a swipe: the recipe's choice, else what a row is opened for most and deleting */
    function swipeActions(list, row) {
        var actions = actionsFor(list, row);
        var wanted = list.recipe && list.recipe.swipe;
        if (wanted === false) return [];
        if (wanted) return wanted.map(function (id) {
            return actions.find(function (action) { return action.id === id; });
        }).filter(Boolean).slice(0, 3);
        var safe = actions.filter(function (action) { return !action.danger; });
        var danger = actions.filter(function (action) { return action.danger; });
        return safe.slice(0, danger.length ? 2 : 3).concat(danger.slice(0, 1));
    }

    /* Values that can be changed in place */

    function editable(column, row) {
        if (!column || !column.field || EDITABLE.indexOf(column.type) < 0) return false;
        try { return typeof column.show !== 'function' || column.show(row) !== false; } catch (error) { return false; }
    }

    function editableColumn(list, field, row) {
        if (!list.table || typeof list.table.updateField !== 'function') return null;
        return (list.snapshot.columns || []).find(function (column) { return String(column.field) === String(field) && editable(column, row); }) || null;
    }

    function update(list, row, column, value) {
        return list.table.updateField(row, column.field, value, {reload: column.reload === true});
    }

    function isOn(value) {
        return /^(?:1|ON|TRUE|YES)$/i.test(String(value == null ? '' : value).trim());
    }

    /* Switches: a column that is written, or the page's own actions for on and off */

    function switchValue(row, control) {
        return control.checked === undefined ? isOn(api.listText.raw(row, control.field)) : !!control.checked;
    }

    function switchAction(list, row, control, wanted) {
        var id = wanted ? control.on : control.off;
        return actionsFor(list, row).find(function (action) { return action.id === id; }) || null;
    }

    function canSwitch(list, row, control) {
        return control.on ? !!switchAction(list, row, control, !switchValue(row, control)) : !!editableColumn(list, control.field, row);
    }

    /** The switch shows what was asked for while the page confirms and saves it, then what became of it */
    function settle(input, read) {
        var timer = window.setInterval(function () {
            if (input.isConnected && ((window.Swal && window.Swal.isVisible()) || window.jQuery.active)) return;
            window.clearInterval(timer);
            input.checked = read();
        }, 250);
    }

    function flip(list, row, control, input, read) {
        if (!control.on) {
            var column = editableColumn(list, control.field, row);
            if (!column || update(list, row, column, input.checked ? 1 : 0) === false) input.checked = !input.checked;
            return;
        }
        var action = switchAction(list, row, control, input.checked);
        if (action) action.run();
        settle(input, read);
    }

    function columnTitle(column) {
        return api.listText.line(column.title || column.field);
    }

    function selectOptions(list, row, column) {
        var root = list.element.closest('.bootstrap-table') || list.element.parentElement;
        var control = root && Array.from(root.querySelectorAll('select[data-field]')).find(function (select) {
            return select.getAttribute('data-field') === String(column.field) && String(select.getAttribute('data-id')) === String(row.id);
        });
        if (control && control.options.length) return Array.from(control.options).map(function (option) { return {value: option.value, label: option.textContent}; });
        return (Array.isArray(column.dict) ? column.dict : []).map(function (option) {
            return {value: option.id == null ? option.value : option.id, label: api.listText.line(option.name || option.label || option.value)};
        });
    }

    function pick(list, row, column, anchor) {
        var current = String(api.listText.raw(row, column.field));
        return api.openActions({
            id: 'field-options',
            title: columnTitle(column),
            anchor: anchor,
            actions: selectOptions(list, row, column).map(function (option) {
                return {label: option.label, checked: String(option.value) === current, run: function () { update(list, row, column, option.value); }};
            })
        });
    }

    function edit(list, row, column) {
        var current = api.listText.raw(row, column.field);
        var input = api.ui.element('input');
        var title = columnTitle(column);
        var mode = String(column.inputmode || column.inputMode || '').toLowerCase();
        var key = String(column.enterkeyhint || column.enterKeyHint || 'done').toLowerCase();
        input.type = 'text';
        input.autocomplete = 'off';
        input.value = current == null ? '' : String(current);
        input.setAttribute('aria-label', title);
        if (INPUT_MODES.indexOf(mode) >= 0) input.inputMode = mode;
        else if (/^-?\d+(?:\.\d+)?$/.test(input.value)) input.inputMode = 'decimal';
        if (ENTER_KEYS.indexOf(key) >= 0) input.enterKeyHint = key;
        var save = function () {
            if (update(list, row, column, input.value)) sheet.commit();
        };
        var sheet = api.openSheet({
            id: 'field-' + String(column.field).replace(/[^a-z0-9_-]+/gi, '-'),
            title: title,
            content: api.ui.group({rows: [api.ui.element('label', 'admin-mobile-row admin-mobile-list-field', input)]}),
            guardUnsaved: true,
            primary: {label: i18n('保存'), run: save}
        });
        if (!sheet) return false;
        input.addEventListener('keydown', function (event) {
            if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            save();
        });
        window.setTimeout(function () {
            if (!input.isConnected) return;
            input.focus();
            input.select();
        }, 60);
        return true;
    }

    /* Fields of a record */

    /** The recipe's own labels win, the table's detail definitions add formatters, and every remaining column (plugins add some) follows */
    function definitionsFor(list) {
        var merged = [];
        var known = Object.create(null);
        var add = function (item) {
            if (!item) return;
            item = typeof item === 'string' ? {field: item, label: item} : Object.assign({}, item);
            if (!item.field || item.field === 'detail_view') return;
            // Titles in a table's detail definitions are still in the source language
            item.label = item.label || (item.title ? api.ui.known(item.title) : item.field);
            var existing = known[item.field];
            if (!existing) {
                known[item.field] = item;
                merged.push(item);
                return;
            }
            Object.keys(item).forEach(function (property) {
                if (existing[property] === undefined || existing[property] === null || existing[property] === '') existing[property] = item[property];
            });
        };
        var detail = list.snapshot.detail || {};
        api.listText.definitions(list.recipe, 'details').forEach(add);
        ((detail.column && Array.isArray(detail.column.fields) && detail.column.fields) || []).forEach(add);
        if (Array.isArray(detail.definition)) detail.definition.forEach(add);
        if (Array.isArray(detail.button)) detail.button.forEach(add);
        list.allColumns.forEach(function (column) { add(Object.assign({}, column, {label: columnTitle(column), __mobileColumn: true})); });
        return merged;
    }

    function copyable(definition, label) {
        if (definition.copy !== undefined) return definition.copy === true;
        return COPYABLE_FIELD.test(definition.field) || COPYABLE.test(label);
    }

    /** {kind, key, label, …} of one field; null when there is nothing to show */
    function fieldModel(page, definition) {
        var list = page.scope;
        var row = page.row;
        if (typeof definition.show === 'function') {
            try { if (!definition.show(row)) return null; } catch (error) {}
        }
        var label = api.listText.line(definition.label);
        if (definition.control) {
            var control = typeof definition.control === 'function' ? definition.control(row) : definition.control;
            return control && canSwitch(list, row, control) ? {kind: 'switch', key: definition.field, label: label, control: definition.control, checked: switchValue(row, control)} : null;
        }
        var column = definition.readonly ? null : editableColumn(list, definition.field, row);
        var stored = api.listText.raw(row, definition.field);
        if (column && column.type === 'switch') return {kind: 'switch', key: definition.field, label: label, column: column, checked: isOn(stored)};
        if (column && column.type === 'select') {
            var option = selectOptions(list, row, column).find(function (item) { return String(item.value) === String(stored); });
            return {kind: 'select', key: definition.field, label: label, column: column, value: option ? option.label : api.listText.line(stored)};
        }
        if (column) return {kind: 'input', key: definition.field, label: label, column: column, value: api.listText.line(stored)};
        var content = api.listText.value(list, definition, row, page.index);
        var copies = copyable(definition, label);
        if (Array.isArray(definition.dict || (columnOf(list, definition.field) || {}).dict)) content = api.ui.known(content);
        if (content === '-') {
            var pictures = picturesIn(api.listText.markup(list, definition, row, page.index));
            return pictures.length ? {kind: 'pictures', key: definition.field, label: label, pictures: pictures} : null;
        }
        var href = typeof definition.link === 'function' ? definition.link(row) : '';
        if (href) return {kind: 'link', key: definition.field, label: label, value: content, href: href};
        var links = linksIn(list, definition, row, page.index);
        if (links.length === 1 && links[0].label === content && label) {
            if (!copies) return {kind: 'link', key: definition.field, label: label, value: content, href: links[0].href};
            links = [];
        }
        links.slice().reverse().forEach(function (link) {
            if (!copies && content.slice(-link.label.length) === link.label) content = content.slice(0, -link.label.length).trim();
            if (link.label !== content) link.label = link.label.replace(content, '').trim();
        });
        return {
            kind: 'text',
            key: definition.field,
            label: label,
            value: content,
            tone: definition.tone ? api.listText.tone(definition, content, row, page.index, list.snapshot) : '',
            links: links,
            copy: copies ? (typeof definition.copyValue === 'function' ? definition.copyValue(row) : content) : '',
            stacked: definition.wrap === true,
            live: definition.relativeTime === true ? function () { return api.listText.value(list, definition, row, page.index); } : null
        };
    }

    function columnOf(list, name) {
        return (list.allColumns || []).find(function (column) { return column.field === name; }) || null;
    }

    /** The markup a page has its own formatter for. A table on screen only hands out the text of its cells */
    function printed(list, definition, row, index) {
        var column = columnOf(list, definition.field);
        var format = definition.formatter || (column && column.fn && column.fn.formatter ? column.mobileFormatter : null);
        try { return typeof format === 'function' ? String(format(api.listText.raw(row, definition.field), row, index) || '') : ''; } catch (error) { return ''; }
    }

    /** Links the page writes into a cell. A word in a sentence is too small to tap, so each gets a row of its own */
    function linksIn(list, definition, row, index) {
        var markup = printed(list, definition, row, index);
        if (!/<a\b/i.test(markup)) return [];
        var template = document.createElement('template');
        template.innerHTML = markup;
        template.content.querySelectorAll('[class*="material-icons"], [aria-hidden="true"]').forEach(function (icon) { icon.remove(); });
        return Array.from(template.content.querySelectorAll('a[href]')).map(function (link) {
            var picture = link.querySelector('img');
            var name = link.textContent.trim() || link.getAttribute('aria-label') || link.title || (picture && (picture.alt || picture.title)) || '';
            return {label: api.listText.line(name) || link.getAttribute('href'), href: link.getAttribute('href'), download: link.hasAttribute('download')};
        }).filter(function (link) { return /^(?:https?:|mailto:|tel:|\/(?!\/))/i.test(link.href); });
    }

    function picturesIn(markup) {
        if (typeof markup !== 'string' || !/<img\b/i.test(markup)) return [];
        var template = document.createElement('template');
        template.innerHTML = markup;
        return Array.from(template.content.querySelectorAll('img')).map(function (image) { return image.getAttribute('src') || ''; })
            .filter(function (source) { return /^(?:https?:\/\/|\/|data:image\/|blob:)/i.test(source); });
    }

    function preview(source) {
        if (typeof component !== 'undefined' && component && typeof component.previewImage === 'function') component.previewImage(source);
    }

    function widthOf(words) {
        if (!ruler) {
            ruler = document.createElement('canvas').getContext('2d');
            ruler.font = '17px ' + window.getComputedStyle(document.body).fontFamily;
        }
        return ruler.measureText(words).width;
    }

    /** Whether a name and its value fit side by side, less the margins, the gap and the icon at the end */
    function fits(label, words, ending) {
        return !/\n/.test(words) && widthOf(label) + widthOf(words) < Math.min(window.innerWidth, 780) - (ending ? 114 : 82);
    }

    /** A name and its value, long values underneath: {label, value: text or node, copy, run, external, stacked, tone, live} */
    function field(model) {
        var words = model.value instanceof window.Node ? model.value.textContent : String(model.value);
        var value = api.ui.element('span', 'admin-mobile-row__value' + (model.tone && model.tone !== 'neutral' ? ' admin-mobile-tone--' + model.tone : ''), model.value);
        var glyph = model.external ? 'external' : (model.copy && !model.run ? 'copy' : '');
        var stacked = model.stacked || !fits(model.label || '', words, glyph || model.run);
        if (model.live) api.listText.live(value, model.live);
        return api.ui.row({
            label: model.label,
            control: [value, glyph ? api.iconNode(glyph, 'admin-mobile-record__copy') : null],
            next: !!model.run && !model.external,
            className: 'admin-mobile-record__field' + (stacked ? ' is-stacked' : '') + (model.label ? '' : ' is-prose'),
            run: model.run || (model.copy ? function () { api.listText.copy(model.copy); } : null)
        });
    }

    function fieldNode(page, model) {
        var list = page.list;
        var ui = api.ui;
        if (model.kind === 'switch') {
            var control = function () {
                if (model.column) return {field: model.key};
                return typeof model.control === 'function' ? model.control(page.row) : model.control;
            };
            var node = ui.toggle({label: model.label, checked: model.checked, onChange: function (checked, input) {
                page.acted = true;
                flip(list, page.row, control(), input, function () { return switchValue(page.row, control()); });
            }});
            page.switches[model.key] = node.input;
            return node;
        }
        if (model.kind === 'link') return field({label: model.label, value: model.value, external: isOutside(model.href), run: function () { followLink(list, model); }});
        if (model.kind === 'select') return ui.row({label: model.label, value: model.value, next: 'menu', run: function (event, control) { pick(list, page.row, model.column, control); }});
        if (model.kind === 'input') return ui.row({label: model.label, value: model.value, next: true, run: function () { edit(list, page.row, model.column); }});
        if (model.kind === 'pictures') {
            return ui.element('div', 'admin-mobile-row admin-mobile-record__pictures', [
                ui.element('span', 'admin-mobile-row__text', ui.element('strong', '', model.label)),
                ui.element('span', '', model.pictures.map(function (source) {
                    var button = ui.element('button', '', api.ui.element('img'));
                    button.type = 'button';
                    button.setAttribute('aria-label', i18n('预览'));
                    button.firstChild.src = source;
                    button.firstChild.alt = '';
                    button.addEventListener('click', function () { preview(source); });
                    return button;
                }))
            ]);
        }
        if (!model.links || !model.links.length) return field(model);
        return [model.value ? field(model) : null].concat(model.links.map(function (link) {
            var glyph = link.download ? 'download' : (isOutside(link.href) ? 'external' : '');
            return ui.row({
                label: link.label,
                link: true,
                next: !glyph,
                control: glyph ? api.iconNode(glyph, 'admin-mobile-record__copy') : null,
                run: function () { followLink(list, link); }
            });
        }));
    }

    /* The page */

    function excludedFields(list, row) {
        var recipe = list.recipe;
        var names = Object.create(null);
        var title = api.listText.definitions(recipe, 'recordTitle')[0] || api.listText.definitions(recipe, 'primary')[0];
        if (title) names[title.field] = true;
        api.listText.mediaFields(recipe, row).forEach(function (name) { names[name] = true; });
        ((recipe && recipe.recordDetailExclude) || []).forEach(function (name) { names[name] = true; });
        return names;
    }

    /** Badges of older recipes read better as one line of text */
    function badgeModels(page) {
        return api.listText.definitions(page.list.recipe, 'recordBadges').map(function (definition) {
            var source = api.listText.raw(page.row, definition.field);
            var values = Array.isArray(source) ? source : (source && typeof source === 'object' ? Object.keys(source).map(function (key) { return source[key]; }) : [source]);
            var names = values.map(function (item) {
                return api.listText.line(item && typeof item === 'object' ? item.label || item.name || item.title || item.value : item);
            }).filter(function (item, position, all) { return item && all.indexOf(item) === position; });
            var label = api.listText.line(definition.title || definition.label || definition.field);
            return names.length ? {kind: 'text', key: definition.field, label: label, value: names.join('、')} : null;
        }).filter(Boolean);
    }

    function groupModels(page) {
        var recipe = page.list.recipe;
        var excluded = excludedFields(page.list, page.row);
        var available = recipe && recipe.recordDetails === false ? api.listText.definitions(recipe, 'details') : definitionsFor(page.scope);
        var used = Object.create(null);
        var build = function (definition) {
            if (used[definition.field]) return null;
            used[definition.field] = true;
            return fieldModel(page, definition);
        };
        var groups = ((recipe && recipe.groups) || []).map(function (group) {
            return {title: api.listText.line(group.title), fields: group.fields.map(function (item) {
                var name = typeof item === 'string' ? item : item.field;
                var definition = available.find(function (candidate) { return candidate.field === name; });
                return build(typeof item === 'string' ? definition || api.listText.definitionOf(page.scope, item) : Object.assign({}, definition, item));
            }).filter(Boolean)};
        });
        var rest = available.filter(function (definition) { return !excluded[definition.field] || definition.field === '__card_secret'; }).map(build).filter(Boolean);
        var badges = badgeModels(page).filter(function (model) { return !used[model.key]; });
        if (rest.length || badges.length) groups.push({title: groups.some(function (group) { return group.fields.length; }) ? i18n('其他') : '', fields: badges.concat(rest)});
        return groups.filter(function (group) { return group.fields.length; });
    }

    /** What the page's own detail function draws, cleaned; plugins use it for free-form content */
    function customContent(page) {
        var detail = page.list.snapshot.detail || {};
        if (typeof detail.definition !== 'function' || typeof detail.render !== 'function') return null;
        var rendered;
        try { rendered = detail.render(page.row); } catch (error) { return null; }
        if (!rendered) return null;
        var node = api.ui.element('div', 'admin-mobile-group admin-mobile-record__custom');
        if (typeof rendered === 'string') {
            var template = document.createElement('template');
            template.innerHTML = rendered;
            node.appendChild(api.listText.sanitize(template.content));
        } else if (rendered.nodeType) node.appendChild(rendered.cloneNode(true));
        else if (rendered.jquery) rendered.each(function () { node.appendChild(this.cloneNode(true)); });
        api.listText.sanitize(node);
        return node.childNodes.length ? node : null;
    }

    function heroModel(page) {
        var list = page.scope;
        var recipe = list.recipe || {};
        var hero = recipe.hero || {};
        var offer = recipe.cardCta && recipe.cardCta.offer;
        var part = function (item) { return api.listText.part(list, item, page.row, page.index); };
        var painted = page.model;
        var amount = hero.amount === undefined ? (/^[+\-]?[\d.,]+$/.test(painted.value.text) || api.listText.isMoney(painted.value.text) ? painted.value : {text: ''}) : part(hero.amount);
        var states = (hero.state === undefined ? [painted.state] : [].concat(hero.state).map(part)).filter(function (state) { return state && state.text; });
        if (offer && offer.field) {
            amount = part(Object.assign({}, offer, {tone: null}));
            states = (offer.benefits || []).filter(function (benefit) {
                try { return typeof benefit.show !== 'function' || benefit.show(page.row, page.index, list.snapshot); } catch (error) { return false; }
            }).map(function (benefit) { return {text: i18n(api.listText.line(benefit.label)), tone: ''}; });
        }
        var note = hero.note !== undefined ? part(hero.note).text : (offer ? painted.detail.map(function (item) { return item.text; }).join(' · ') : '');
        return {title: page.title, amount: amount, states: states, note: note};
    }

    /** A long word without a break gets a smaller size rather than a torn last letter */
    function titleNode(title) {
        return api.ui.element('h2', 'admin-mobile-record__title' + (/[!-~]{24}/.test(title instanceof window.Node ? title.textContent : title) ? ' is-long' : ''), title);
    }

    function amountNode(amount, tone) {
        return api.ui.element('strong', 'admin-mobile-record__amount admin-mobile-num' + (String(amount).length > 15 ? ' is-long' : '') + (tone && tone !== 'neutral' ? ' admin-mobile-tone--' + tone : ''), amount);
    }

    function heroNode(page, model) {
        var ui = api.ui;
        var recipe = page.list.recipe;
        var node = ui.element('header', 'admin-mobile-record__hero');
        var item = api.listText.media(recipe, page.row);
        if (page.model.icon) item.icon = page.model.icon;
        var picture = api.listText.mediaNode(item, 72, 'admin-mobile-record__media');
        if (item.preview) {
            var button = ui.element('button', 'admin-mobile-record__preview', picture);
            button.type = 'button';
            button.setAttribute('aria-label', i18n('预览'));
            button.addEventListener('click', function () { if (picture.classList.contains('has-image')) preview(item.source); });
            picture = button;
        }
        node.appendChild(picture);
        var title = titleNode(model.title);
        api.listText.inlineContent(title, api.listText.definitions(recipe, 'recordTitle')[0] || api.listText.definitions(recipe, 'primary')[0], page.row, model.title);
        if (recipe && recipe.hero && recipe.hero.title) title.textContent = model.title;
        node.appendChild(title);
        if (model.note) node.appendChild(ui.element('p', 'admin-mobile-record__note', model.note));
        if (model.amount.text) node.appendChild(amountNode(model.amount.text, model.amount.tone));
        if (model.states.length) {
            node.appendChild(ui.element('p', 'admin-mobile-record__state', model.states.reduce(function (nodes, state, position) {
                if (position) nodes.push(' · ');
                var text = ui.element('span', state.tone && state.tone !== 'neutral' && state.tone !== 'success' ? 'admin-mobile-tone--' + state.tone : '', state.text);
                if (state.live) api.listText.live(text, state.live);
                nodes.push(text);
                return nodes;
            }, [])));
        }
        return node;
    }

    /** Tiles for the most used actions, a menu for what does not fit, red rows at the end for what cannot be undone */
    function divide(page) {
        var actions = actionsFor(page.list, page.row).map(function (action) {
            return Object.assign({}, action, {run: function () {
                page.acted = true;
                return action.run();
            }});
        });
        var wanted = page.list.recipe && page.list.recipe.tiles;
        var tiles = wanted
            ? wanted.map(function (id) { return actions.find(function (action) { return action.id === id; }); }).filter(Boolean)
            : actions.filter(function (action) { return !action.danger; });
        tiles = tiles.slice(0, TILES);
        var rest = actions.filter(function (action) { return tiles.indexOf(action) < 0; });
        return {
            tiles: tiles,
            menu: rest.filter(function (action) { return !action.danger; }),
            danger: rest.filter(function (action) { return action.danger; })
        };
    }

    function tilesNode(actions) {
        return api.ui.element('div', 'admin-mobile-record__tiles', actions.map(function (action) {
            var tile = api.ui.element('button', action.danger ? 'is-danger' : '', [api.iconNode(action.icon, '', action.label), api.ui.element('span', '', action.label)]);
            tile.type = 'button';
            tile.disabled = !!action.disabled;
            tile.addEventListener('click', action.run);
            return tile;
        }));
    }

    function signatureOf(model) {
        return JSON.stringify(model, function (key, value) {
            if (key === 'column' || key === 'control' || key === 'live' || key === 'run') return undefined;
            // A switch the reader just flipped is right already; redrawing it would cut its movement short
            return key === 'checked' ? undefined : value;
        });
    }

    function fill(page) {
        var hero = heroModel(page);
        var groups = groupModels(page);
        var actions = divide(page);
        var custom = customContent(page);
        var signature = signatureOf([hero, groups, actions]) + (custom ? custom.innerHTML : '');
        if (page.signature === signature) {
            groups.forEach(function (group) {
                group.fields.forEach(function (field) {
                    var input = page.switches[field.key];
                    if (field.kind === 'switch' && input && input.checked !== field.checked) input.checked = field.checked;
                });
            });
            page.actions = actions;
            return;
        }
        page.signature = signature;
        page.switches = Object.create(null);
        page.actions = actions;
        page.content.replaceChildren.apply(page.content, [
            heroNode(page, hero),
            actions.tiles.length ? tilesNode(actions.tiles) : null
        ].concat(groups.map(function (group) {
            return api.ui.group({title: group.title, rows: group.fields.map(function (field) { return fieldNode(page, field); })});
        }), [
            custom,
            actions.danger.length ? api.ui.group({className: 'admin-mobile-record__danger', rows: actions.danger.map(function (action) {
                return api.ui.row({label: action.label, danger: true, center: true, run: action.run});
            })}) : null
        ]).filter(Boolean));
        if (page.sheet) {
            var pill = page.sheet.element.querySelector('.admin-mobile-overlay__trail');
            if (pill) pill.hidden = !actions.menu.length;
        }
    }

    function load(page, row, index) {
        page.row = row;
        page.index = index;
        page.scope = Object.assign(Object.create(page.list), {columns: page.list.allColumns});
        page.model = page.list.describe(row, index);
        var recipe = page.list.recipe;
        var definition = api.listText.definitions(recipe, 'recordTitle')[0];
        var title = recipe && recipe.hero && recipe.hero.title
            ? api.listText.part(page.scope, recipe.hero.title, row, index).text
            : (definition ? api.listText.value(page.scope, definition, row, index) : page.model.title);
        page.title = api.listText.line(title) || page.model.title;
    }

    function openPage(list, row, index, still) {
        var page = {list: list, key: list.keyOf(row, index), signature: '', switches: {}, content: api.ui.element('div', 'admin-mobile-record')};
        load(page, row, index);
        fill(page);
        page.sheet = api.openSheet({
            id: 'record-' + list.id,
            title: page.title,
            content: page.content,
            className: 'admin-mobile-overlay--record' + (still ? ' is-still' : ''),
            page: true,
            hero: true,
            actions: [{icon: 'more', label: i18n('更多操作'), menu: function () { return page.actions.menu; }}],
            onClose: function () { if (list.record === page) list.record = null; }
        });
        if (!page.sheet) return false;
        page.scroller = page.sheet.element.querySelector('.admin-mobile-overlay__body');
        page.sheet.element.querySelector('.admin-mobile-overlay__trail').hidden = !page.actions.menu.length;
        list.record = page;
        return true;
    }

    /** Back on the list a record led away from: its page is there again, as it was left */
    function reopen(list) {
        var rows = list.snapshot.rows || [];
        if (away || !rows.length || (list.snapshot.status || {}).loading) return;
        var pages = recall(kindOf(list));
        var index = pages ? rows.findIndex(function (row, position) { return list.keyOf(row, position) === pages[0].id; }) : -1;
        if (index >= 0 && openPage(list, rows[index], index, true)) list.record.scroller.scrollTop = pages[0].top || 0;
    }

    /** What a tap on a row does: the field the list exists for, the page's own detail view, or the record page */
    function open(list, row, index) {
        var recipe = list.recipe;
        if (recipe && recipe.staticCard === true) return false;
        var column = recipe && recipe.openInlineField ? editableColumn(list, recipe.openInlineField, row) : null;
        if (column) return edit(list, row, column);
        if (recipe && recipe.openAction) {
            var action = actionsFor(list, row).find(function (item) { return item.id === recipe.openAction; });
            if (action) return action.run();
        }
        return openPage(list, row, index);
    }

    api.listDetail = {
        open: open,
        openPage: openPage,
        actionsFor: actionsFor,
        swipeActions: swipeActions,
        confirmed: confirmed,
        editableColumn: editableColumn,
        isOn: isOn,
        switchValue: switchValue,
        canSwitch: canSwitch,
        flip: flip,
        update: update,
        edit: edit,
        field: field,
        title: titleNode,
        amount: amountNode,
        tiles: tilesNode,
        keep: keep,
        recall: recall,
        leave: leave,
        /** New data arrived: the open page follows its record, and leaves when something done here took the record off the list */
        refresh: function (list) {
            var page = list.record;
            if (!page) reopen(list);
            if (!page || !page.sheet) return;
            var index = (list.snapshot.rows || []).findIndex(function (row, position) { return list.keyOf(row, position) === page.key; });
            if (index < 0) {
                if (page.acted) page.sheet.close();
                return;
            }
            load(page, list.snapshot.rows[index], index);
            fill(page);
        }
    };
    document.addEventListener('admin:mobile:routechange', function () { away = false; });
}(window, document));
