(function (window, document) {
    'use strict';

    // Draws every table of the admin as a grouped list and keeps the two in step. The bootstrap-table stays the source of rows,
    // paging, selection and permissions; list-text.js reads a row, list-filter.js narrows the list, list-detail.js opens and acts.
    var api = window.AdminMobile;
    if (!api) return;
    var SKELETON_ROWS = 8;
    var BAR = 'list';
    var MODE_STATE = 'adminMobileListMode';
    var lists = new Map();
    var mounted = false;
    var nearEnd = null;
    var resting = new Set();
    var stepTimer = 0;

    api.addIcons({grip: 'M4.6 8h14.8M4.6 12h14.8M4.6 16h14.8'});

    function attempt(callback, fallback) {
        try { return callback(); } catch (error) { return fallback; }
    }

    /* Selection */

    function rowState(list, index) {
        var selection = list.snapshot.selection;
        return selection && selection.enabled === true ? (selection.rowStates || [])[index] || null : null;
    }

    function selectableEntries(list) {
        return list.entries.filter(function (entry) {
            var state = rowState(list, entry.index);
            return state && state.selectable;
        });
    }

    function selectedEntries(list) {
        return selectableEntries(list).filter(function (entry) { return rowState(list, entry.index).selected; });
    }

    function select(list, entries, selected) {
        if (list.table && entries.length) list.table.setRowsSelected(entries.map(function (entry) { return entry.row; }), selected);
    }

    /** Rows a local search has hidden must not take part in what happens to the selection */
    function dropHidden(list) {
        var shown = new Set(list.entries.map(function (entry) { return entry.index; }));
        select(list, (list.snapshot.rows || []).map(function (row, index) { return {row: row, index: index}; }).filter(function (entry) {
            var state = rowState(list, entry.index);
            return state && state.selected && !shown.has(entry.index);
        }), false);
    }

    /* Buttons of the desktop page */

    function wording(button) {
        return api.listText.line(button.getAttribute('data-admin-mobile-label') || button.getAttribute('aria-label') || button.getAttribute('title') || button.textContent) || i18n('操作');
    }

    function actsOnSelection(button) {
        var marks = [button.className, wording(button)].concat(Object.values(button.dataset)).join(' ');
        return /(?:批量|选中|batch|btn-app-del|file-batch|listed|delist|\bhandle\b)/i.test(marks);
    }

    function dangerous(button) {
        return /(?:danger|删除|移除|清理|清空|卸载|解绑|驳回|拒绝|禁用|停用|停止|退出)/i.test(button.className + ' ' + wording(button));
    }

    /** Pages hide buttons in many ways when a permission or a plugin is missing; the phone must not bring them back */
    function available(button) {
        if (!button || button.hidden) return false;
        var boundary = button.closest('.card-header') || button.closest('.card') || document.body;
        for (var node = button; node && node !== boundary.parentElement; node = node.parentElement) {
            var menu = node.classList.contains('dropdown-menu');
            if (node.hidden || (node.getAttribute('aria-hidden') === 'true' && !menu)) return false;
            if (node.classList.contains('d-none') || node.classList.contains('hide') || node.classList.contains('hidden')) return false;
            if (node.style.visibility === 'hidden' || (node.style.display === 'none' && !menu)) return false;
        }
        return window.getComputedStyle(button).display !== 'none';
    }

    function busy(button) {
        return button.getAttribute('aria-busy') === 'true' || button.classList.contains('is-loading') ||
            !!button.querySelector('.fa-spin, .icon-spin, .spinner, .spinner-border, .spinner-grow') ||
            /(?:初始化任务|正在同步|同步完成，正在克隆|正在处理|加载中)/.test(button.textContent);
    }

    function configured(list, group) {
        return (list.recipe && list.recipe.actions && list.recipe.actions[group] || []).filter(function (item) { return item.selector; });
    }

    function find(list, selector) {
        return (list.card && list.card.querySelector(selector)) || document.querySelector(selector);
    }

    /** Buttons of the page nobody described, plugins' own ones included */
    function discovered(list, batch) {
        if (!list.card) return [];
        var known = configured(list, 'toolbar').concat(configured(list, 'batch')).map(function (item) { return item.selector; });
        return Array.from(list.card.querySelectorAll(':scope > .card-header :is(button, a[href], [role="button"])')).filter(function (button) {
            if (!available(button) || button.matches('[role="tab"], [data-bs-toggle="dropdown"], [data-toggle="dropdown"], [data-kt-menu-trigger]')) return false;
            if (button.closest('[role="tablist"], .nav-tabs, .nav-pills')) return false;
            if (known.some(function (selector) { return attempt(function () { return button.matches(selector); }, false); })) return false;
            return actsOnSelection(button) === batch;
        });
    }

    /** One button of the page as an action of the phone: its wording, icon and state are read from the button itself */
    function proxy(list, button, item, batch) {
        var working = busy(button);
        var own = button.getAttribute('data-admin-mobile-label');
        var label = working || button.classList.contains('refresh') || !(own || item.label) ? wording(button) : i18n(api.listText.line(own || item.label));
        var symbol = button.querySelector('i, [class*="material-icons"]');
        return {
            label: label,
            short: item.short || label.replace(/^批量/, ''),
            icon: item.icon || api.iconName(symbol && symbol.className, label) || '',
            symbol: item.icon || '',
            primary: item.role === 'primary',
            danger: item.danger === true || (item.danger === undefined && dangerous(button)),
            disabled: working || button.disabled === true || button.getAttribute('aria-disabled') === 'true' || button.classList.contains('disabled'),
            run: function () {
                return api.listDetail.confirmed(item.confirm, function () {
                    if (batch) dropHidden(list);
                    var target = button.isConnected || !item.selector ? button : find(list, item.selector);
                    if (target) target.click();
                });
            }
        };
    }

    function pageActions(list, group) {
        var batch = group === 'batch';
        return configured(list, group).map(function (item) {
            var button = find(list, item.selector);
            return button && available(button) ? proxy(list, button, item, batch) : null;
        }).filter(Boolean).concat(discovered(list, batch).map(function (button) { return proxy(list, button, {}, batch); }));
    }

    /** Labels, counters and spinners of the page's buttons change while it works */
    function watchButtons(list) {
        if (list.watcher) list.watcher.disconnect();
        list.watcher = new MutationObserver(function () {
            window.clearTimeout(list.watchTimer);
            list.watchTimer = window.setTimeout(function () { if (lists.get(list.id) === list) publish(list); }, 30);
        });
        var options = {
            attributes: true,
            attributeFilter: ['class', 'style', 'hidden', 'disabled', 'aria-busy', 'aria-disabled', 'data-admin-mobile-label'],
            childList: true,
            characterData: true,
            subtree: true
        };
        var header = list.card && list.card.querySelector(':scope > .card-header');
        if (header) list.watcher.observe(header, options);
        configured(list, 'toolbar').forEach(function (item) {
            var button = find(list, item.selector);
            if (button && !(header && header.contains(button))) list.watcher.observe(button, options);
        });
    }

    /* App bar */

    /** The one thing the page is for besides reading: adding a record */
    function creates(action) {
        return action.primary || /^(?:新增|添加|新建|创建|生成|发布|上传|导入)/.test(action.label);
    }

    function canSelect(list) {
        return !list.persistent && selectableEntries(list).length > 0 && pageActions(list, 'batch').length > 0;
    }

    function menuItems(list, actions, anchor) {
        var items = [];
        var reorder = list.table && list.table.mobileSort;
        if (canSelect(list)) items.push({label: i18n('选择'), icon: 'check-circle', run: function () { setMode(list, 'select'); }});
        if (api.listFilter.sortable(list).length) items.push({label: i18n('排序'), icon: 'sort', run: function () { api.listFilter.openSort(list, anchor); }});
        if (reorder && list.entries.length > 1) items.push({label: i18n('调整顺序'), icon: 'grip', run: function () {
            var reason = reorder.reason();
            if (reason) message.warning(reason);
            else setMode(list, 'sort');
        }});
        var separate = items.length > 0;
        actions.filter(function (action) { return !action.danger; }).forEach(function (action, index) {
            items.push(Object.assign({}, action, {group: separate && index === 0}));
        });
        return items.concat(actions.filter(function (action) { return action.danger; }));
    }

    function toolbarActions(list) {
        var split = function () {
            var actions = pageActions(list, 'toolbar');
            var direct = actions.find(creates) || null;
            return {direct: direct, rest: actions.filter(function (action) { return action !== direct; })};
        };
        var parts = split();
        var buttons = [];
        if (parts.direct) buttons.push({id: 'create', icon: parts.direct.symbol || 'plus', label: parts.direct.label, disabled: parts.direct.disabled, run: parts.direct.run});
        if (menuItems(list, parts.rest, null).length) buttons.push({id: 'more', icon: 'more', label: i18n('更多操作'), run: function (control) {
            api.openActions({id: 'list-menu', anchor: control, actions: menuItems(list, split().rest, control)});
        }});
        return buttons;
    }

    function publishMode(list) {
        var chosen = selectedEntries(list).length;
        var all = selectableEntries(list).length;
        var selecting = list.mode === 'select';
        var actions = [{id: 'done', icon: 'check', label: i18n('完成'), primary: true, run: function () { setMode(list, ''); }}];
        if (selecting && !list.snapshot.selection.single) actions.unshift({
            id: 'all',
            text: chosen && chosen === all ? i18n('取消全选') : i18n('全选'),
            label: i18n('全选'),
            run: function () {
                var entries = selectableEntries(list);
                select(list, entries, selectedEntries(list).length !== entries.length);
            }
        });
        api.shell.clearSearch('table:' + list.id);
        api.shell.setActions(BAR, actions, {priority: 30});
        api.shell.setTitle(selecting ? i18n('已选') + ' ' + chosen + ' ' + i18n('项') : i18n('调整顺序'));
        api.shell.setBack(BAR, function () { setMode(list, ''); }, {label: i18n('完成')});
    }

    /** The list on screen owns the app bar; lists inside windows carry their buttons themselves */
    function publish(list) {
        if (!list.page) {
            renderTools(list);
            return;
        }
        syncSettings(list);
        if (visibleList() !== list) return;
        if (list.mode) {
            publishMode(list);
            renderBatch(list);
            return;
        }
        // Who may not see the rows may not add or clear any either
        var refused = list.notice === 'error' && !!list.snapshot.status.error.reason;
        api.shell.setActions(BAR, refused ? [] : toolbarActions(list), {priority: 10});
        if (!refused && api.listFilter.hasSheet(list)) api.shell.setSearch({
            source: 'table:' + list.id,
            priority: 20,
            placeholder: i18n('筛选'),
            count: list.filterCount,
            run: function () { api.listFilter.open(list); }
        });
        else api.shell.clearSearch('table:' + list.id);
    }

    function renderTools(list) {
        var actions = pageActions(list, 'toolbar');
        var signature = JSON.stringify(actions.map(function (action) { return [action.label, action.disabled, action.danger]; }));
        if (list.toolSignature === signature) return;
        list.toolSignature = signature;
        if (list.tools) list.tools.remove();
        list.tools = null;
        if (!actions.length) return;
        list.tools = api.ui.element('div', 'admin-mobile-chips admin-mobile-list-tools', actions.map(function (action) {
            var button = api.ui.element('button', 'admin-mobile-chip' + (action.danger ? ' is-danger' : ''), action.label);
            button.type = 'button';
            button.disabled = action.disabled;
            button.addEventListener('click', action.run);
            return button;
        }));
        list.head.appendChild(list.tools);
        list.head.hidden = false;
    }

    /** Switches a page keeps beside its buttons follow the list as settings of the page */
    function renderSettings(list) {
        var sources = list.card && list.page ? Array.from(list.card.querySelectorAll(':scope > .card-header input[type="checkbox"][lay-skin="switch"]')) : [];
        list.settings = sources.map(function (source) {
            var holder = source.closest('.layui-form') || source.parentElement;
            var label = holder.querySelector('label, span:not(.layui-form-switch, .layui-form-switch *)');
            var note = holder.querySelector('small');
            var node = api.ui.toggle({label: label ? api.listText.line(label.textContent) : i18n('状态'), checked: source.checked, onChange: function () {
                var drawn = source.nextElementSibling;
                if (drawn && drawn.classList.contains('layui-form-switch')) drawn.click();
                else source.click();
            }});
            list.host.appendChild(api.ui.group({className: 'admin-mobile-list-setting', rows: node, note: note ? api.listText.line(note.textContent) : ''}));
            return {source: source, input: node.input};
        });
    }

    function syncSettings(list) {
        (list.settings || []).forEach(function (setting) {
            if (setting.input.checked !== setting.source.checked) setting.input.checked = setting.source.checked;
        });
    }

    /* Modes: choosing rows, changing their order. Each is a step of the history, so Back ends the mode instead of leaving the page */

    function hasStep() {
        return !!(window.history.state && window.history.state[MODE_STATE]);
    }

    function addStep() {
        window.clearTimeout(stepTimer);
        if (hasStep()) return;
        var extra = {};
        extra[MODE_STATE] = true;
        api.trail.push(extra);
    }

    /** Windows opened from the mode have entries of their own above this one, and those go first */
    function dropStep() {
        window.clearTimeout(stepTimer);
        if (!hasStep()) return;
        var state = window.history.state;
        if (api.overlay.hasOpenEntries() || state.adminMobileOverlay || state.adminMobilePopup) stepTimer = window.setTimeout(dropStep, 120);
        else window.history.back();
    }

    function onPopstate() {
        var active = Array.from(lists.values()).find(function (list) { return list.mode; });
        if (hasStep()) {
            if (!active) dropStep();
        } else if (active && window.Swal && window.Swal.isVisible()) {
            window.Swal.close();
            addStep();
        } else if (active) setMode(active, '');
    }

    function setMode(list, mode) {
        if (list.mode === mode) return;
        var left = list.mode;
        list.mode = mode;
        if (mode) addStep();
        else dropStep();
        list.acted = false;
        api.swipe.close(true);
        if (left === 'select') select(list, selectedEntries(list), false);
        list.host.classList.toggle('is-selecting', mode === 'select' || list.persistent);
        list.host.classList.toggle('is-sorting', mode === 'sort');
        list.head.toggleAttribute('inert', !!mode);
        if (mode) api.shell.setTabBar(false, BAR);
        else leaveMode(list);
        paint(list);
    }

    function leaveMode(list) {
        removeBatch(list);
        api.shell.setTitle('');
        api.shell.clearBack(BAR);
        api.shell.setTabBar(true, BAR);
    }

    function removeBatch(list) {
        if (list.batch) list.batch.remove();
        list.batch = null;
        list.batchSignature = '';
    }

    /** What can be done to the chosen rows, in place of the tab bar; what does not fit goes into a menu */
    function renderBatch(list) {
        if (list.mode !== 'select') return;
        var actions = pageActions(list, 'batch');
        var chosen = selectedEntries(list).length > 0;
        var signature = JSON.stringify(actions.map(function (action) { return [action.label, action.disabled]; })) + chosen;
        if (list.batchSignature === signature) return;
        list.batchSignature = signature;
        if (!list.batch) {
            list.batch = api.ui.element('div', 'admin-mobile-toolbar admin-mobile-glass');
            list.batch.setAttribute('role', 'toolbar');
            document.body.appendChild(list.batch);
        }
        var act = function (action) {
            list.acted = true;
            action.run();
        };
        var buttons = actions.map(function (action) {
            var button = api.ui.element('button', action.danger ? 'is-danger' : '', action.short);
            button.type = 'button';
            button.disabled = !chosen || action.disabled;
            button.setAttribute('aria-label', action.label);
            button.addEventListener('click', function () { act(action); });
            return button;
        });
        list.batch.replaceChildren.apply(list.batch, buttons);
        var folded = [];
        while (list.batch.scrollWidth > list.batch.clientWidth + 1 && folded.length < buttons.length - 1) {
            if (!folded.length) list.batch.appendChild(foldButton(folded, chosen, act));
            buttons[buttons.length - 1 - folded.length].remove();
            folded.unshift(actions[actions.length - 1 - folded.length]);
        }
    }

    function foldButton(actions, usable, act) {
        var button = api.ui.element('button', '', api.iconNode('more'));
        button.type = 'button';
        button.disabled = !usable;
        button.setAttribute('aria-label', i18n('更多操作'));
        button.addEventListener('click', function () {
            api.openActions({id: 'batch-menu', anchor: button, actions: actions.map(function (action) {
                return Object.assign({}, action, {run: function () { act(action); }});
            })});
        });
        return button;
    }

    /* Rows */

    function open(list, card) {
        var entry = card.__entry;
        if (list.mode === 'sort') return;
        if (list.mode === 'select' || list.persistent) {
            var state = rowState(list, entry.index);
            if (state && state.selectable) select(list, [entry], list.snapshot.selection.single || !state.selected);
            return;
        }
        api.listDetail.open(list, entry.row, entry.index);
    }

    function actionOf(list, card, id) {
        return id && api.listDetail.actionsFor(list, card.__entry.row).find(function (action) { return action.id === id; });
    }

    function switchValue(card) {
        return api.listDetail.switchValue(card.__entry.row, card.__entry.model.control);
    }

    function trailing(list, card, model) {
        var wanted = model.control;
        if (!wanted) return null;
        if (wanted.type === 'switch') {
            if (!api.listDetail.canSwitch(list, card.__entry.row, wanted)) return null;
            var input = card.__switch = api.ui.element('input', 'admin-mobile-switch');
            input.type = 'checkbox';
            // Inside a form of a popup layui would draw a box of its own next to it
            input.setAttribute('lay-ignore', '');
            input.setAttribute('role', 'switch');
            input.setAttribute('aria-label', api.listText.line(wanted.label || i18n('状态')) + ' ' + model.title);
            input.addEventListener('change', function () {
                api.listDetail.flip(list, card.__entry.row, card.__entry.model.control, input, function () { return switchValue(card); });
            });
            return api.ui.element('label', 'admin-mobile-card-control', input);
        }
        if (wanted.type !== 'button') return api.iconNode('next', 'admin-mobile-card-next');
        var button = api.ui.element('button', 'admin-mobile-card-cta', wanted.label);
        button.type = 'button';
        button.setAttribute('aria-label', wanted.label + ' ' + model.title);
        button.addEventListener('click', function () {
            var action = actionOf(list, card, wanted.action);
            if (action) action.run();
            else open(list, card);
        });
        return api.ui.element('span', 'admin-mobile-card-control', button);
    }

    /** Good news stays quiet in a list: only what needs attention gets a colour */
    function words(part, className) {
        var tone = part.tone && part.tone !== 'neutral' && part.tone !== 'success' ? 'admin-mobile-tone--' + part.tone : '';
        var node = api.ui.element('span', [className, tone].filter(Boolean).join(' '), part.text);
        if (part.live) api.listText.live(node, part.live);
        return node;
    }

    function joined(parts) {
        return parts.reduce(function (nodes, part, index) {
            if (index) nodes.push(' · ');
            nodes.push(words(part, ''));
            return nodes;
        }, []);
    }

    function timeText(list, source) {
        if (!api.listText.day(source)) return '';
        return list.byDay ? api.listText.hour(source) : api.listText.brief(source);
    }

    function lines(list, card, model) {
        var ui = api.ui;
        var time = timeText(list, model.time);
        var title = ui.element('strong');
        api.listText.inlineContent(title, list.layout.titleSource, card.__entry.row, model.title);
        var top = [title];
        var note = [];
        var state = model.state.text ? words(model.state, 'admin-mobile-card-status') : null;
        var clock = time ? ui.element('time', 'admin-mobile-num', time) : null;
        var badge = model.badge ? ui.element('span', 'admin-mobile-count' + (model.badge === true ? ' is-dot' : ''), model.badge === true ? '' : model.badge) : null;
        if (model.value.text) top.push(ui.element('b', 'admin-mobile-card-value admin-mobile-num' + (model.value.tone && model.value.tone !== 'neutral' ? ' admin-mobile-tone--' + model.value.tone : ''), model.value.text));
        // Conversations read like a mailbox: when it was on top, below it what is waiting
        if (list.layout.mail) {
            top.push(clock);
            note.push(badge || state);
        } else {
            (model.value.text ? note : top).push(state);
            note.push(clock, badge);
        }
        note = note.filter(Boolean);
        return [
            ui.element('span', 'admin-mobile-card-line', top),
            model.detail.length || note.length ? ui.element('span', 'admin-mobile-card-line', [
                ui.element('small', '', joined(model.detail)),
                note.length ? ui.element('span', 'admin-mobile-card-note', note) : null
            ]) : null,
            model.extra.length ? ui.element('span', 'admin-mobile-card-line is-extra', ui.element('small', '', joined(model.extra))) : null
        ];
    }

    function heading(list, card, model) {
        var still = list.persistent || (list.recipe && list.recipe.staticCard === true);
        var node = api.ui.element(still ? 'div' : 'button', 'admin-mobile-card-heading', lines(list, card, model));
        if (!still) node.type = 'button';
        node.setAttribute('data-admin-mobile-card-detail', '');
        if (list.persistent || !still) node.addEventListener('click', function () { open(list, card); });
        return node;
    }

    function selectBox(list, card, model) {
        var selection = list.snapshot.selection;
        if (!selection || selection.enabled !== true) return null;
        var input = api.ui.element('input');
        input.type = selection.type === 'radio' ? 'radio' : 'checkbox';
        input.setAttribute('lay-ignore', '');
        input.setAttribute('aria-label', i18n('选择记录：') + model.title);
        input.addEventListener('change', function () {
            var state = rowState(list, card.__entry.index);
            if (state && state.selectable) select(list, [card.__entry], input.checked);
        });
        return api.ui.element('label', 'admin-mobile-select', [input, api.ui.element('span')]);
    }

    function branchButton(list, card) {
        var button = api.ui.element('button', 'admin-mobile-tree-toggle', api.iconNode('next'));
        button.type = 'button';
        button.setAttribute('data-admin-mobile-tree-toggle', '');
        button.addEventListener('click', function () {
            var key = card.__entry.node.key;
            if (list.collapsed.has(key)) list.collapsed.delete(key);
            else list.collapsed.add(key);
            foldTree(list);
        });
        return button;
    }

    function fill(list, card) {
        var entry = card.__entry;
        var model = entry.model;
        var picture = null;
        api.swipe.release(card);
        card.__switch = null;
        if (list.pictures) {
            var item = api.listText.media(list.recipe, entry.row);
            if (model.icon) item.icon = model.icon;
            picture = api.listText.mediaNode(item, 40, 'admin-mobile-card-media');
        }
        card.replaceChildren(api.ui.element('header', '', [
            entry.node ? (entry.node.children.length ? branchButton(list, card) : api.ui.element('span', 'admin-mobile-tree-leaf')) : null,
            selectBox(list, card, model),
            picture,
            heading(list, card, model),
            trailing(list, card, model),
            list.sortable ? gripButton(model) : null
        ]));
    }

    /** What to hold on to while changing the order; the dragging itself belongs to the page (controller/trade/drag-sort.js) */
    function gripButton(model) {
        var button = api.ui.element('button', 'admin-mobile-card-grip', api.iconNode('grip'));
        button.type = 'button';
        button.setAttribute('aria-label', i18n('拖动排序') + ' ' + model.title);
        return button;
    }

    function treeAttributes(card, node) {
        if (!node) return;
        card.setAttribute('data-admin-mobile-tree-depth', node.depth);
        card.setAttribute('data-admin-mobile-tree-index', node.index);
        card.setAttribute('data-admin-mobile-tree-key', node.key);
        card.setAttribute('data-admin-mobile-tree-parent-key', node.parent ? node.parent.key : '');
        card.setAttribute('data-admin-mobile-tree-has-children', node.children.length ? 'true' : 'false');
        card.style.setProperty('--admin-mobile-tree-depth', node.depth);
    }

    function createCard(list) {
        var card = api.ui.element('article', 'admin-mobile-data-card');
        if (!list.persistent && !(list.recipe && list.recipe.staticCard === true)) card.__swipe = {
            actions: function () { return api.listDetail.swipeActions(list, card.__entry.row); },
            menu: function () { return api.listDetail.actionsFor(list, card.__entry.row); }
        };
        return card;
    }

    /** A row is only rebuilt when what it says has changed, so a refresh neither flickers nor cuts a movement short */
    function paintCard(list, entry) {
        var card = list.cards.get(entry.key) || createCard(list);
        var state = rowState(list, entry.index);
        var chosen = !!(state && state.selected);
        card.__entry = entry;
        if (card.__swipe) card.__swipe.title = entry.model.title;
        var signature = JSON.stringify([
            entry.model, list.byDay, list.persistent, list.pictures, list.sortable, !!state,
            entry.node ? entry.node.children.length > 0 : null, api.listText.media(list.recipe, entry.row)
        ]);
        if (card.__signature !== signature) {
            card.__signature = signature;
            fill(list, card);
        }
        treeAttributes(card, entry.node);
        card.classList.toggle('is-selected', chosen);
        card.classList.toggle('is-selection-disabled', !!state && !state.selectable);
        var input = card.querySelector('.admin-mobile-select > input');
        if (input) {
            input.checked = chosen;
            input.disabled = !state || !state.selectable;
        }
        if (card.__switch) card.__switch.checked = switchValue(card);
        return card;
    }

    function foldTree(list) {
        if (!list.nodes) return;
        list.cards.forEach(function (card) {
            var node = card.__entry.node;
            var hidden = false;
            for (var parent = node.parent; parent && !hidden; parent = parent.parent) hidden = list.collapsed.has(parent.key);
            card.classList.toggle('is-hidden-by-tree', hidden && !list.query);
            var button = card.querySelector('[data-admin-mobile-tree-toggle]');
            if (!button) return;
            var expanded = !!list.query || !list.collapsed.has(node.key);
            button.disabled = !!list.query;
            card.classList.toggle('is-tree-collapsed', !expanded);
            button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
            button.setAttribute('aria-label', (expanded ? i18n('收起') : i18n('展开')) + ' ' + card.__entry.model.title);
        });
    }

    /* The list */

    /** Puts the nodes into the parent in this order, moving as few as possible */
    function arrange(parent, nodes) {
        var wanted = new Set(nodes);
        Array.from(parent.childNodes).forEach(function (node) { if (!wanted.has(node)) node.remove(); });
        var cursor = parent.firstChild;
        nodes.forEach(function (node) {
            if (node === cursor) cursor = cursor.nextSibling;
            else parent.insertBefore(node, cursor);
        });
    }

    function entriesOf(list) {
        var query = String(list.query || '').trim().toLocaleLowerCase();
        var entries = (list.snapshot.rows || []).map(function (row, index) {
            return {row: row, index: index, key: list.keyOf(row, index), node: list.nodes ? list.nodes[index] : null, model: list.describe(row, index)};
        });
        if (list.dragged) entries.sort(function (a, b) { return list.dragged.indexOf(a.key) - list.dragged.indexOf(b.key); });
        if (!query) return entries;
        var matches = entries.filter(function (entry) {
            var model = entry.model;
            return [model.title, model.value.text, model.state.text].concat(model.detail.concat(model.extra).map(function (part) { return part.text; }))
                .join(' ').toLocaleLowerCase().indexOf(query) >= 0;
        });
        if (!list.nodes) return matches;
        // Inside a tree a match keeps the branches that lead to it
        var branch = new Set();
        matches.forEach(function (entry) {
            for (var node = entry.node; node && !branch.has(node); node = node.parent) branch.add(node);
        });
        return entries.filter(function (entry) { return branch.has(entry.node); });
    }

    /** Lists kept by date get a heading for every day, as long as they really run from new to old */
    function dayField(list) {
        var recipe = list.recipe;
        if (list.nodes || !recipe) return '';
        var field = recipe.group === undefined && /^(?:audit|order)-list$/.test(recipe.pageType) ? list.layout.time : recipe.group;
        if (typeof field !== 'string' || !field) return '';
        var last = Infinity;
        return list.entries.every(function (entry) {
            var time = api.relativeTimeTimestamp(api.listText.raw(entry.row, field));
            var fits = Number.isFinite(time) && time <= last;
            last = time;
            return fits;
        }) ? field : '';
    }

    function sectionsOf(list) {
        if (!list.byDay) return [{key: 'all', label: '', entries: list.entries}];
        return list.entries.reduce(function (groups, entry) {
            var day = api.listText.day(api.listText.raw(entry.row, list.byDay));
            var last = groups[groups.length - 1];
            if (last && last.key === day.key) last.entries.push(entry);
            else groups.push({key: day.key, label: day.label, entries: [entry]});
            return groups;
        }, []);
    }

    /** What a day adds up to, told only once the whole day is on screen */
    function dayTotal(list, sections, index) {
        var total = list.recipe && list.recipe.total;
        var range = rangeOf(list);
        if (typeof total !== 'function' || list.query || !sections[index].label) return '';
        if ((index === 0 && range.start > 1) || (index === sections.length - 1 && range.end < range.total)) return '';
        return attempt(function () { return total(sections[index].entries.map(function (entry) { return entry.row; })); }, '') || '';
    }

    function createSection() {
        var ui = api.ui;
        var section = {title: ui.element('span'), aside: ui.element('small', 'admin-mobile-num'), items: ui.element('div', 'admin-mobile-group admin-mobile-card-items')};
        section.heading = ui.element('h3', 'admin-mobile-group__title', [section.title, section.aside]);
        section.node = ui.element('section', 'admin-mobile-section', section.items);
        return section;
    }

    function paintRows(list) {
        var cards = new Map();
        var kept = new Map();
        var groups = sectionsOf(list);
        var nodes = groups.map(function (group, index) {
            var section = list.sections.get(group.key) || createSection();
            kept.set(group.key, section);
            section.title.textContent = group.label;
            section.aside.textContent = dayTotal(list, groups, index);
            arrange(section.items, group.entries.map(function (entry) {
                var card = paintCard(list, entry);
                cards.set(entry.key, card);
                return card;
            }));
            arrange(section.node, group.label ? [section.heading, section.items] : [section.items]);
            return section.node;
        });
        list.cards.forEach(function (card, key) { if (!cards.has(key)) api.swipe.release(card); });
        list.cards = cards;
        list.sections = kept;
        arrange(list.body, nodes);
        foldTree(list);
    }

    function skeleton(list) {
        var rows = [];
        while (rows.length < SKELETON_ROWS) rows.push(api.ui.element('span', '', [api.ui.element('i'), api.ui.element('b'), api.ui.element('em')]));
        var node = api.ui.element('div', 'admin-mobile-group admin-mobile-list-skeleton' + (list.pictures ? '' : ' is-plain'), rows);
        node.setAttribute('role', 'status');
        node.setAttribute('aria-label', i18n('正在加载'));
        return node;
    }

    /** What stands in for the rows: loading, an error, nothing found, nothing there; null while there are rows */
    function noticeOf(list) {
        var status = list.snapshot.status || {};
        if (status.error && !status.append) return {kind: 'error', options: {
            icon: 'cloud-off',
            title: i18n('加载失败'),
            detail: status.error.status ? i18n('请求状态：') + status.error.status : status.error.reason || i18n('请检查网络后重试'),
            action: {label: i18n('重新加载'), run: function () { status.retry(); }}
        }};
        if (list.entries.length) return null;
        if (status.loading) return {kind: 'loading'};
        if (api.listFilter.active(list)) return {kind: 'unmatched', options: {
            icon: 'search',
            title: i18n('没有匹配的记录'),
            action: {label: i18n('重置'), run: function () { api.listFilter.reset(list); }}
        }};
        return {kind: 'empty', options: {icon: list.recipe && list.recipe.emptyIcon || 'tray', title: i18n('暂无数据')}};
    }

    function paintNotice(list, notice) {
        if (list.notice === notice.kind) return;
        list.cards.forEach(api.swipe.release);
        list.cards = new Map();
        list.sections = new Map();
        list.body.replaceChildren(notice.kind === 'loading' ? skeleton(list) : api.ui.group({rows: api.ui.empty(notice.options)}));
    }

    /** Another question is being asked: the rows on screen are about to be replaced, not merely refreshed */
    function isStale(list, status) {
        var query = Object.assign({}, list.table && list.table.queryParams);
        ['offset', 'limit', 'page'].forEach(function (name) { delete query[name]; });
        var question = JSON.stringify(query);
        if (!status.loading) list.answered = question;
        return !!status.loading && list.answered !== undefined && list.answered !== question;
    }

    function paint(list) {
        var status = list.snapshot.status || {};
        var rows = list.snapshot.rows || [];
        list.nodes = api.listText.tree(list);
        list.layout = api.listText.layout(list);
        list.sortable = !!(list.table && list.table.mobileSort);
        list.pictures = list.recipe ? list.recipe.media !== false : rows.some(function (row) { return api.listText.media(null, row).source; });
        list.entries = entriesOf(list);
        list.byDay = dayField(list);
        list.host.setAttribute('aria-busy', status.loading ? 'true' : 'false');
        list.host.classList.toggle('is-stale', isStale(list, status));
        list.host.classList.toggle('has-branches', !!list.nodes && list.nodes.some(function (node) { return node.children.length; }));
        var notice = noticeOf(list);
        if (notice) paintNotice(list, notice);
        else paintRows(list);
        list.notice = notice ? notice.kind : '';
        paintFoot(list);
        api.listFilter.render(list);
        if (list.mode === 'select' && !status.loading && !selectableEntries(list).length) {
            setMode(list, '');
            return;
        }
        publish(list);
        api.listDetail.refresh(list);
    }

    /* End of the list */

    function rangeOf(list) {
        var pagination = list.snapshot.pagination || {};
        var shown = (list.snapshot.rows || []).length;
        var start = pagination.enabled ? (Number(pagination.pageNumber) - 1) * Number(pagination.pageSize) + 1 : 1;
        return {start: start, end: start + shown - 1, total: pagination.enabled ? Math.max(Number(pagination.total) || 0, start + shown - 1) : shown};
    }

    function footOf(list) {
        var status = list.snapshot.status || {};
        var pagination = list.snapshot.pagination || {};
        var range = rangeOf(list);
        if (!list.entries.length) return {kind: ''};
        if (status.append && status.error) return {kind: 'error', run: status.retry};
        if (pagination.enabled && !pagination.exhausted && range.end < range.total) return {kind: 'more'};
        return list.query || (!list.page && range.total < 20) ? {kind: ''} : {kind: 'total', range: range};
    }

    function footContent(list, foot) {
        var node = null;
        if (foot.kind === 'more') {
            node = api.ui.element('span', 'admin-mobile-spinner');
            node.setAttribute('role', 'status');
            node.setAttribute('aria-label', i18n('正在加载'));
        } else if (foot.kind === 'error') {
            node = api.ui.element('button', '', i18n('加载失败') + ' · ' + i18n('重试'));
            node.type = 'button';
            node.addEventListener('click', foot.run);
        } else if (foot.kind === 'total') node = api.ui.element('p', 'admin-mobile-num', i18n('共') + ' ' + foot.range.total.toLocaleString() + ' ' + i18n('条'));
        return node;
    }

    function paintFoot(list) {
        var foot = footOf(list);
        var signature = foot.kind + (foot.range ? [foot.range.start, foot.range.end, foot.range.total].join('-') : '');
        if (nearEnd) nearEnd.unobserve(list.foot);
        if (list.footSignature !== signature) {
            list.footSignature = signature;
            list.foot.textContent = '';
            api.ui.append(list.foot, footContent(list, foot));
        }
        if (foot.kind === 'more' && nearEnd) nearEnd.observe(list.foot);
    }

    function wakeEnds() {
        resting.forEach(function (foot) {
            nearEnd.unobserve(foot);
            nearEnd.observe(foot);
        });
        resting.clear();
    }

    function watchEnd() {
        if (nearEnd || typeof window.IntersectionObserver !== 'function') return;
        nearEnd = new IntersectionObserver(function (records) {
            records.forEach(function (record) {
                if (!record.isIntersecting) return;
                // Nobody has scrolled yet: what is further down can wait, unless the first rows do not even fill the screen
                if (window.scrollY <= 0 && record.boundingClientRect.top > window.innerHeight) {
                    resting.add(record.target);
                    window.addEventListener('scroll', wakeEnds, {passive: true, once: true});
                    return;
                }
                lists.forEach(function (list) { if (list.foot === record.target && list.table) list.table.loadMore(); });
            });
        }, {rootMargin: '0px 0px 900px 0px'});
    }

    /* Where a list lives */

    function pageLists() {
        return Array.from(lists.values()).filter(function (list) { return list.page && list.host.isConnected; });
    }

    /** The list the app bar speaks for: pages with two tables show one at a time */
    function visibleList() {
        var shown = pageLists();
        return shown.find(function (list) { return !list.away; }) || null;
    }

    function setAway(list, away) {
        if (list.mode && away) setMode(list, '');
        list.away = away;
        if (list.card) list.card.classList.toggle('admin-mobile-list-away', away);
    }

    /** Two tables that name themselves in `recipe.tab` (member levels, product groups) share the page behind a segment */
    function renderSwitch() {
        var tabbed = pageLists().filter(function (list) { return list.recipe && list.recipe.tab; });
        if (tabbed.length < 2 || document.querySelector('[data-admin-mobile-list-switch]')) return;
        var holder = tabbed[0].card.parentElement.closest('.row') || tabbed[0].card;
        var node = api.ui.segment({
            items: tabbed.map(function (list) { return {value: list.id, label: i18n(list.recipe.tab)}; }),
            onChange: function (id) {
                tabbed.forEach(function (list) { setAway(list, list.id !== id); });
                window.scrollTo({top: 0});
                tabbed.filter(function (list) { return list.id === id; }).forEach(paint);
            }
        });
        node.setAttribute('data-admin-mobile-list-switch', '');
        node.setAttribute('data-admin-mobile-local-tabs', '');
        holder.before(node);
        tabbed.forEach(function (list, index) { setAway(list, index > 0); });
    }

    /** The search row goes above the figures a page opens with, unless they are a section of their own with a heading */
    function placeHead(list) {
        var figures = list.page && pageLists()[0] === list ? document.querySelector('#kt_content_container [data-admin-mobile-stats]') : null;
        var before = figures && (figures.previousElementSibling === list.head ? list.head : figures).previousElementSibling;
        var titled = before && before.matches('.admin-mobile-only-section');
        if (figures && !titled && figures.compareDocumentPosition(list.host) & Node.DOCUMENT_POSITION_FOLLOWING) {
            if (list.head.nextElementSibling !== figures) figures.before(list.head);
        } else if (list.head.parentNode !== list.host) list.host.insertBefore(list.head, list.host.firstChild);
    }

    /** Choosing is the whole point of some windows; there the marks are always out */
    function alwaysSelects(list) {
        var selection = list.snapshot.selection;
        if (!selection || selection.enabled !== true) return false;
        if (list.recipe && list.recipe.selectionPersistent !== undefined) return list.recipe.selectionPersistent === true;
        return !list.page;
    }

    /* From table to list */

    function create(id) {
        var ui = api.ui;
        var list = {
            id: id,
            head: ui.element('div', 'admin-mobile-list-head'),
            conditions: ui.element('div', 'admin-mobile-list-conditions'),
            body: ui.element('div', 'admin-mobile-list-body'),
            foot: ui.element('footer', 'admin-mobile-list-foot'),
            entries: [],
            cards: new Map(),
            sections: new Map(),
            collapsed: new Set(),
            dragged: null,
            mode: '',
            query: '',
            filterCount: 0,
            record: null
        };
        list.host = ui.element('section', 'admin-mobile-card-list', [list.conditions, list.body, list.foot]);
        list.host.setAttribute('data-admin-mobile-table', id);
        // Its tabs stay where they are instead of moving under the page title
        list.head.setAttribute('data-admin-mobile-local-tabs', '');
        list.conditions.hidden = true;
        list.repaint = function () { paint(list); };
        list.describe = function (row, index) { return api.listText.describe(list, row, index); };
        list.keyOf = function (row, index) {
            var key = api.listText.raw(row, list.snapshot.selection && list.snapshot.selection.idField || 'id');
            return key === undefined || key === null || key === '' ? '#' + index : String(key);
        };
        lists.set(id, list);
        return list;
    }

    /** What the recipe changes about the table itself: no selection, or states of its own */
    function present(snapshot, recipe) {
        var changed = Object.assign({}, snapshot);
        if (recipe && recipe.selection === false) changed.selection = Object.assign({}, snapshot.selection, {enabled: false, rows: [], ids: []});
        if (recipe && Array.isArray(recipe.stateOptions) && snapshot.state) changed.state = Object.assign({}, snapshot.state, {
            options: recipe.stateOptions.map(function (option) {
                option = typeof option === 'object' ? option : {value: option, label: option};
                var value = option.value == null ? (option.id == null ? '' : option.id) : option.value;
                return {value: value, label: i18n(option.label || option.name || String(value))};
            })
        });
        return changed;
    }

    /** The picture wall of the album window stays a wall; its pictures only become reachable by keyboard */
    function useNativeTable(snapshot, desktop) {
        var list = lists.get(snapshot.id);
        if (list) remove(list);
        desktop.classList.remove('admin-mobile-desktop-table');
        snapshot.element.querySelectorAll('.photo-album-selected:not([role])').forEach(function (image, index) {
            image.setAttribute('role', 'button');
            image.setAttribute('tabindex', '0');
            image.setAttribute('aria-label', i18n('选择图片 ') + (index + 1));
            image.addEventListener('keydown', function (event) {
                if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                image.click();
            });
        });
    }

    function receive(snapshot, table) {
        if (!api.isEnabled() || !snapshot || !snapshot.element) return;
        var element = snapshot.element;
        var desktop = element.closest('.bootstrap-table') || element;
        var recipe = api.matchRecipe({queryUrl: snapshot.queryUrl, tableId: element.id || snapshot.id, snapshot: snapshot});
        if (recipe && recipe.nativeTable === true) {
            useNativeTable(snapshot, desktop);
            return;
        }
        var list = lists.get(snapshot.id) || create(snapshot.id);
        var arrived = !list.host.isConnected;
        if (!arrived && filling(list, snapshot, table || list.table)) return;
        list.snapshot = present(snapshot, recipe);
        list.table = table || list.table || null;
        list.recipe = recipe;
        list.element = element;
        list.desktop = desktop;
        list.card = desktop.closest('.card');
        list.columns = api.listText.visibleColumns(snapshot);
        list.allColumns = api.listText.detailColumns(snapshot);
        list.page = !element.closest('.admin-mobile-overlay, .layui-layer, .modal');
        list.persistent = alwaysSelects(list);
        list.host.classList.toggle('is-selection-persistent', list.persistent);
        list.host.classList.toggle('is-selecting', list.persistent || list.mode === 'select');
        desktop.classList.add('admin-mobile-desktop-table');
        if (desktop.nextElementSibling !== list.host) desktop.after(list.host);
        // A table that is one field of a larger form keeps the card of that form
        var field = list.card && Array.from(list.card.querySelectorAll('form')).some(function (form) { return !form.classList.contains('search-query') && form.contains(desktop); });
        if (list.card && !field) list.card.classList.add('admin-mobile-table-card');
        placeHead(list);
        if (arrived) {
            renderSwitch();
            renderSettings(list);
            watchButtons(list);
        }
        if (snapshot.reason === 'load-success') list.dragged = null;
        if (list.acted && snapshot.reason === 'load-success') setMode(list, '');
        paint(list);
        if (snapshot.reason === 'load-success') recount(list);
        if (api.quickSearch) api.quickSearch.arrive(list);
    }

    /** A refresh brings a hundred rows at most: the others that were on screen are fetched too before anything is drawn again */
    function filling(list, snapshot, table) {
        if (!table || snapshot.reason === 'load-error') list.wanted = 0;
        else if (snapshot.reason === 'load-success') {
            if (!list.wanted && isRefresh(list)) list.wanted = list.entries.length;
            if (!(snapshot.rows.length < list.wanted && table.loadMore(true))) list.wanted = 0;
        }
        return !!list.wanted;
    }

    function isRefresh(list) {
        return (list.table && list.table.refreshes || 0) !== (list.refreshes || 0);
    }

    /** Numbers the server prints above a list are read again from the page once the list has changed */
    function recount(list) {
        var changed = isRefresh(list);
        var numbers = '[data-admin-mobile-stats-reload] .md-stat__value';
        list.refreshes = list.table && list.table.refreshes || 0;
        if (!changed || !list.page || !document.querySelector(numbers)) return;
        window.fetch(window.location.href, {credentials: 'same-origin'}).then(function (response) { return response.text(); }).then(function (html) {
            var fresh = new window.DOMParser().parseFromString(html, 'text/html').querySelectorAll(numbers);
            var shown = document.querySelectorAll(numbers);
            if (lists.get(list.id) !== list || fresh.length !== shown.length) return;
            shown.forEach(function (node, index) { node.textContent = fresh[index].textContent; });
        }).catch(function () {});
    }

    function remove(list) {
        window.clearTimeout(list.watchTimer);
        if (list.watcher) list.watcher.disconnect();
        if (nearEnd) nearEnd.unobserve(list.foot);
        resting.delete(list.foot);
        api.swipe.close(true);
        if (list.mode) leaveMode(list);
        list.head.remove();
        list.host.remove();
        if (list.desktop) list.desktop.classList.remove('admin-mobile-desktop-table');
        if (list.card) list.card.classList.remove('admin-mobile-table-card', 'admin-mobile-list-away');
        lists.delete(list.id);
        if (!list.page) return;
        api.shell.clearSearch('table:' + list.id);
        if (!pageLists().length) api.shell.clearActions(BAR);
    }

    function clear() {
        Array.from(lists.values()).forEach(remove);
        document.querySelectorAll('[data-admin-mobile-list-switch]').forEach(function (node) { node.remove(); });
        api.listText.stopLive();
    }

    /** Lists keep what the reader did to them; only those whose table is gone leave */
    function rebuild(reason) {
        if (typeof Table === 'undefined' || typeof Table.getInstances !== 'function') return;
        var alive = new Set();
        Array.from(Table.getInstances()).forEach(function (table) {
            if (!table || table.isDestroyed || typeof table.getMobileSnapshot !== 'function') return;
            var element = table.$table && table.$table.get(0);
            if (!element || !element.isConnected) {
                table.destroy();
                return;
            }
            var snapshot;
            try { snapshot = table.getMobileSnapshot(reason || 'mobile-rebuild'); } catch (error) { console.error(error); return; }
            if (!snapshot || !snapshot.id) return;
            alive.add(snapshot.id);
            if (mounted) receive(snapshot, table);
        });
        Array.from(lists.values()).forEach(function (list) { if (!alive.has(list.id)) remove(list); });
    }

    /* Events */

    function payload(event) {
        var detail = event.detail || {};
        if (detail.detail) detail = detail.detail;
        var snapshot = detail.snapshot || detail;
        if (detail.table && snapshot) snapshot.__table = detail.table;
        return snapshot;
    }

    function onUpdate(event) {
        var snapshot = payload(event);
        if (!snapshot || !snapshot.id) return;
        receive(snapshot, snapshot.__table);
        (api.workflows || []).forEach(function (workflow) {
            if (typeof workflow.onTable !== 'function') return;
            var tableId = snapshot.element && snapshot.element.id ? snapshot.element.id : snapshot.id;
            workflow.onTable(snapshot, api.getContext({recipe: api.matchRecipe({queryUrl: snapshot.queryUrl, tableId: tableId})}));
        });
    }

    function onDestroy(event) {
        var snapshot = payload(event);
        var list = snapshot && lists.get(snapshot.id);
        if (list) remove(list);
    }

    api.fallback = {
        mount: function () {
            if (mounted) return;
            mounted = true;
            watchEnd();
            window.addEventListener('popstate', onPopstate);
            if (hasStep()) dropStep();
            window.jQuery(document)
                .off('.adminMobileFallback')
                .on('admin:table:ready.adminMobileFallback admin:table:update.adminMobileFallback', onUpdate)
                .on('admin:table:destroy.adminMobileFallback', onDestroy);
            rebuild('mobile-mount');
            lists.forEach(function (list) { if (list.table) list.table.leavePaging(); });
        },
        refresh: function () { rebuild('mobile-refresh'); },
        rebuild: rebuild,
        clear: clear,
        /** The list the page is about, null on pages without one */
        current: visibleList,
        rowOf: function (card) { return card && card.__entry ? card.__entry.row : null; },
        /** Rows were dragged into another order: the list goes by what is on screen until the table has loaded again */
        keepOrder: function (id) {
            var list = lists.get(id);
            if (list) list.dragged = Array.from(list.body.querySelectorAll('.admin-mobile-data-card')).map(function (card) { return card.__entry.key; });
        },
        unmount: function () {
            if (!mounted) return;
            mounted = false;
            window.clearTimeout(stepTimer);
            window.removeEventListener('popstate', onPopstate);
            window.jQuery(document).off('.adminMobileFallback');
            var tables = Array.from(lists.values()).map(function (list) { return list.table; });
            clear();
            tables.forEach(function (table) { if (table && !table.isDestroyed) table.resetPaging(); });
        }
    };
}(window, document));
