(function (window, document) {
    'use strict';

    // Edit forms (component.popup) as sheets: close at the top left, the confirming button at the top right, tabs pinned below the title.
    // The rows inside are fields.js. Windows other code opens with layer.open get the same frame around their own content
    var api = window.AdminMobile;
    if (!api) return;
    var DONE = /^(?:保存|储存|儲存|确定|確定|确认|確認|完成|提交|送出|修改|更新|save|ok|done|confirm|submit|apply|update|保存する|確定する|完了|送信|適用)$/i;
    var DANGER = /删除|刪除|清空|卸载|解除|移除|封禁|封鎖|重置|停用|delete|remove|clear|uninstall|revoke|reset|disable|\bban\b|削除|クリア|禁止|リセット|無効/i;
    var DISMISS = /^(?:关闭|關閉|取消|返回|close|cancel|閉じる|キャンセル)$/i;
    var LARGE = ['editor', 'editorv2', 'html', 'image', 'file', 'treeCheckbox', 'treeSelect', 'widget', 'attribute'];
    var INPUT_MODES = ['none', 'text', 'tel', 'url', 'email', 'numeric', 'decimal', 'search'];
    var ENTER_KEYS = ['enter', 'done', 'go', 'next', 'previous', 'search', 'send'];
    var dialogs = [];
    var sending = null;
    var watching = false;
    var token = 0;

    function plainText(value) {
        var template = document.createElement('template');
        template.innerHTML = String(value == null ? '' : value);
        return (template.content.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function wide(text) {
        return Array.from(text).reduce(function (total, character) { return total + (character.charCodeAt(0) > 255 ? 2 : 1); }, 0);
    }

    function layerElement(value, index) {
        var element = value && value.jquery ? value.get(0) : value;
        return element && element.nodeType === 1 ? element : document.getElementById('layui-layer' + index);
    }

    /* Tabs */

    /** The names fade out at an end of the bar where more of them follow */
    function fadeEnds(bar) {
        bar.classList.toggle('is-start', bar.scrollLeft < 6);
        bar.classList.toggle('is-end', bar.scrollLeft > bar.scrollWidth - bar.clientWidth - 6);
    }

    function selectTab(wrapper, index, focusTab) {
        index = String(index);
        var scroller = wrapper.closest('.layui-layer-content');
        wrapper.querySelectorAll('.admin-mobile-popup-tab').forEach(function (panel) {
            var selected = panel.getAttribute('data-admin-mobile-popup-panel') === index;
            if (!panel.hidden && !selected && scroller) panel.dataset.scroll = scroller.scrollTop;
            panel.hidden = !selected;
        });
        wrapper.querySelectorAll('[data-admin-mobile-popup-tab]').forEach(function (button, position) {
            var selected = button.getAttribute('data-admin-mobile-popup-tab') === index;
            button.classList.toggle('is-active', selected);
            button.setAttribute('aria-selected', selected ? 'true' : 'false');
            button.setAttribute('tabindex', selected ? '0' : '-1');
            if (!selected) return;
            var bar = button.parentNode;
            bar.style.setProperty('--index', position);
            if (bar.scrollWidth > bar.clientWidth) bar.scrollTo({left: button.offsetLeft - (bar.clientWidth - button.offsetWidth) / 2, behavior: api.motion.reduced() ? 'auto' : 'smooth'});
            if (focusTab) button.focus({preventScroll: true});
        });
        var shown = wrapper.querySelector('.admin-mobile-popup-tab:not([hidden])');
        if (scroller && shown) scroller.scrollTop = Number(shown.dataset.scroll) || 0;
        var dialog = dialogs.find(function (item) { return item.wrapper === wrapper; });
        if (dialog && dialog.fields) dialog.fields.refresh();
    }

    function tabBar(wrapper, tabs, id) {
        var bar = api.ui.element('nav', 'admin-mobile-popup-tabs', api.ui.element('span', 'admin-mobile-segment__thumb'));
        var title = plainText(tabs[0].rendered.title);
        bar.setAttribute('role', 'tablist');
        bar.style.setProperty('--count', tabs.length);
        var widest = 0;
        tabs.forEach(function (tab, position) {
            // The first tab usually carries the name of the whole form, which is already the title
            var label = plainText(tab.rendered.title);
            if (position === 0 && (!label || label === title && tab.titled)) label = i18n('基本信息');
            var button = api.ui.element('button', position === 0 ? 'is-active' : '', label || String(position + 1));
            widest = Math.max(widest, wide(button.textContent));
            button.type = 'button';
            button.id = id + '-tab-' + tab.index;
            button.setAttribute('role', 'tab');
            button.setAttribute('data-admin-mobile-popup-tab', String(tab.index));
            button.setAttribute('aria-controls', id + '-panel-' + tab.index);
            button.setAttribute('aria-selected', position === 0 ? 'true' : 'false');
            button.setAttribute('tabindex', position === 0 ? '0' : '-1');
            button.addEventListener('click', function () { selectTab(wrapper, tab.index, false); });
            button.addEventListener('keydown', function (event) {
                var next = {ArrowRight: position + 1, ArrowLeft: position - 1, Home: 0, End: tabs.length - 1}[event.key];
                if (next === undefined) return;
                event.preventDefault();
                selectTab(wrapper, tabs[(next + tabs.length) % tabs.length].index, true);
            });
            bar.appendChild(button);
        });
        // Eight units of a half-width letter per 60px: names that would be cut scroll sideways instead
        if (tabs.length > 4 || (widest * 7.6 + 16) * tabs.length > Math.min(window.innerWidth, 640) - 36) {
            bar.classList.add('is-scroll');
            bar.addEventListener('scroll', function () { fadeEnds(bar); }, {passive: true});
        }
        return bar;
    }

    function applyHints(panel, fields) {
        (fields || []).forEach(function (field) {
            var control = field && field.name ? panel.querySelector('[name="' + window.CSS.escape(field.name) + '"]') : null;
            if (!control) return;
            var mode = String(field.inputmode || field.inputMode || '').toLowerCase();
            var key = String(field.enterkeyhint || field.enterKeyHint || '').toLowerCase();
            if (INPUT_MODES.indexOf(mode) >= 0) control.setAttribute('inputmode', mode);
            if (ENTER_KEYS.indexOf(key) >= 0) control.setAttribute('enterkeyhint', key);
        });
    }

    function formContent(tabs) {
        var id = 'admin-mobile-popup-' + (++token);
        var wrapper = api.ui.element('div', 'admin-mobile-popup-form');
        if (tabs.length > 1) wrapper.appendChild(tabBar(wrapper, tabs, id));
        tabs.forEach(function (tab, position) {
            var panel = api.ui.element('div', 'admin-mobile-popup-tab');
            panel.id = id + '-panel-' + tab.index;
            panel.setAttribute('data-admin-mobile-popup-panel', String(tab.index));
            if (tabs.length > 1) {
                panel.setAttribute('role', 'tabpanel');
                panel.setAttribute('aria-labelledby', id + '-tab-' + tab.index);
            }
            panel.hidden = position !== 0;
            panel.innerHTML = tab.rendered.content || '';
            applyHints(panel, tab.definition.form);
            wrapper.appendChild(panel);
        });
        return wrapper;
    }

    /* The confirming button */

    /**
     * "Save" and its kin become a tick, other short words a text capsule. Anything longer stays a wide button at the bottom,
     * and so does a word that would leave no room for the title: 8px of air on both sides of a centred title
     */
    function placeConfirm(element, label) {
        var button = element.querySelector(':scope > .layui-layer-btn .layui-layer-btn0');
        if (!button) return;
        var title = element.querySelector(':scope > .layui-layer-title > span');
        var capsule = Math.max(60, wide(label) * 8.5 + 36);
        var room = Math.min(window.innerWidth - 16, 640) - 2 * (capsule + 24);
        var kind = DONE.test(label) ? 'check' : (wide(label) <= 8 && (!title || title.scrollWidth <= room) ? 'text' : 'bottom');
        element.setAttribute('data-admin-mobile-confirm', kind);
        button.textContent = '';
        button.setAttribute('aria-label', label);
        button.appendChild(kind === 'check' ? api.iconNode('check') : api.ui.element('span', '', label));
    }

    function setPending(dialog, change) {
        dialog.pending = Math.max(0, dialog.pending + change);
        dialog.element.toggleAttribute('data-admin-mobile-busy', dialog.pending > 0);
    }

    /** Requests started by a submit belong to its dialog: the button spins until the last of them has answered */
    function watchRequests() {
        if (watching || !window.jQuery) return;
        watching = true;
        window.jQuery(document).on('ajaxSend', function (event, request) {
            if (!sending || !sending.element) return;
            request.adminMobileDialog = sending;
            setPending(sending, 1);
        }).on('ajaxComplete', function (event, request) {
            if (request.adminMobileDialog) setPending(request.adminMobileDialog, -1);
        });
    }

    function submit(dialog, index, run) {
        var button = dialog.element && dialog.element.querySelector(':scope > .layui-layer-btn .layui-layer-btn0');
        var time = Date.now();
        if (dialog.pending > 0 || time - dialog.submitted < 400) return;
        if (button && (button.getAttribute('aria-busy') === 'true' || button.getAttribute('aria-disabled') === 'true')) return;
        dialog.submitted = time;
        sending = dialog;
        try { run(index); } finally { sending = null; }
    }

    /* Values the page refuses */

    /** form.js asks here when a value is missing or wrong. The reason goes below the row, and the row comes into view */
    api.rejectField = function (form, definition, tabIndex, reason) {
        var dialog = dialogs.find(function (item) { return item.form === form; });
        if (!dialog || !dialog.element) return false;
        var item = dialog.wrapper.querySelector('[data-admin-mobile-popup-panel="' + tabIndex + '"] .block-' + window.CSS.escape(definition.name));
        if (!item || !item.classList.contains('admin-mobile-field')) return false;
        var panel = item.closest('.admin-mobile-popup-tab');
        if (panel.hidden) selectTab(dialog.wrapper, tabIndex, false);
        if (!item.offsetParent) return false;
        api.fields.setError(item, reason);
        item.scrollIntoView({behavior: api.motion.reduced() ? 'auto' : 'smooth', block: 'center'});
        var control = item.querySelector('input:not([type="hidden"], [type="file"], [type="radio"], [type="checkbox"], .admin-mobile-field__native, [tabindex="-1"]), textarea');
        if (control && control.offsetParent) window.setTimeout(function () { control.focus({preventScroll: true}); }, 260);
        return true;
    };

    /** A choice made in a picker is an edit too, although the event it fires is not the reader's own tap */
    api.touchPopup = function (node) {
        var dialog = dialogs.find(function (item) { return item.element && item.element.contains(node); });
        if (!dialog || !dialog.entry.guardUnsaved) return;
        dialog.entry.touched = true;
        if (dialog.element.hasAttribute('data-admin-mobile-dirty')) return;
        dialog.element.setAttribute('data-admin-mobile-dirty', 'true');
        var title = dialog.element.querySelector('.layui-layer-title');
        if (title) title.appendChild(api.ui.element('span', 'admin-mobile-unsaved-indicator', i18n('未保存')));
    };

    function dress(element, id) {
        element.setAttribute('role', 'dialog');
        element.setAttribute('aria-modal', 'true');
        element.setAttribute('tabindex', '-1');
        // Layer draws its close button as a bare span
        var close = element.querySelector(':scope > .layui-layer-setwin .layui-layer-close');
        if (close && !close.hasAttribute('role')) {
            close.setAttribute('role', 'button');
            close.setAttribute('tabindex', '0');
            close.addEventListener('keydown', function (event) {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                close.click();
            });
        }
        var title = element.querySelector(':scope > .layui-layer-title');
        if (!title) return;
        var text = api.ui.element('span');
        title.querySelectorAll('i, svg, img, .material-icons-outlined').forEach(function (icon) { icon.remove(); });
        while (title.firstChild) text.appendChild(title.firstChild);
        title.appendChild(text);
        title.id = id + '-title';
        element.setAttribute('aria-labelledby', title.id);
    }

    function visibleTabs(context) {
        var definitions = (context.options && context.options.tab) || [];
        return (context.tab || []).map(function (rendered, index) {
            return {index: index, rendered: rendered || {}, definition: definitions[index] || {}};
        }).filter(function (tab) { return tab.definition.hide !== true; });
    }

    api.presentPopup = function (context) {
        if (!api.isEnabled() || !context || !context.form) return false;
        var workflow = (api.workflows || []).find(function (item) { return typeof item.presentPopup === 'function' && item.presentPopup(context, api.getContext()) === true; });
        if (workflow) return true;
        if (!window.layer || typeof window.layer.open !== 'function') return false;
        watchRequests();
        var options = context.options || {};
        var tabs = visibleTabs(context);
        var fields = tabs.reduce(function (list, tab) { return list.concat(tab.definition.form || []); }, []).filter(function (field) { return field && !field.hide; });
        var large = tabs.length > 1 || fields.length > 6 || fields.some(function (field) { return LARGE.indexOf(field.type) >= 0; });
        var title = api.ui.known(plainText(options.mobileTitle)) || plainText(tabs[0] && tabs[0].rendered.title) || i18n('操作');
        var label = i18n(plainText(options.confirmText) || '保存');
        if (tabs[0]) tabs[0].titled = title === plainText(tabs[0].rendered.title);
        var content = formContent(tabs);
        // Layer moves an element it is given only when that element is in the document already
        content.style.display = 'none';
        content.addEventListener('submit', function (event) { event.preventDefault(); });
        document.body.appendChild(content);
        var entry = api.overlay.popup.entry({form: context.form, options: options, guardUnsaved: !!options.submit});
        var dialog = {form: context.form, entry: entry, wrapper: content, element: null, fields: null, pending: 0, submitted: 0};
        var dismiss = function () {
            api.overlay.popup.requestClose(entry);
            return false;
        };
        var attempt = function (action) {
            try { action(); } catch (error) { console.error(error); }
        };
        try {
            entry.index = window.layer.open({
                type: 1,
                title: title,
                content: window.jQuery(content),
                area: large ? ['100%', '100%'] : ['100%', 'auto'],
                offset: large ? 'auto' : 'b',
                skin: ['component-popup admin-mobile-layer-popup', large ? 'admin-mobile-layer-popup--task' : 'admin-mobile-layer-popup--sheet', options.danger ? 'admin-mobile-layer-popup--danger-submit' : '', context.form.getUnique()].filter(Boolean).join(' '),
                shade: options.shade == null ? 0.46 : options.shade,
                shadeClose: options.submit ? false : options.shadeClose === true,
                closeBtn: options.closeBtn == null ? 1 : options.closeBtn,
                maxmin: false,
                resize: false,
                move: false,
                anim: -1,
                btn: options.submit ? [label, i18n('取消')] : false,
                yes: function (index) {
                    submit(dialog, index, context.submit);
                    return false;
                },
                btn2: dismiss,
                cancel: dismiss,
                success: function (layer, index) {
                    dialog.element = layerElement(layer, index);
                    dialogs.push(dialog);
                    dress(dialog.element, entry.token);
                    placeConfirm(dialog.element, label);
                    api.overlay.popup.opened(entry, dialog.element, index);
                    content.querySelectorAll('.admin-mobile-popup-tabs.is-scroll').forEach(fadeEnds);
                    attempt(function () { context.register(index); });
                    dialog.fields = api.fields.mount(content, {
                        form: context.form,
                        // A form of a single field is sent with the Return key
                        onReturn: function () {
                            if (options.submit && fields.length === 1) dialog.element.querySelector(':scope > .layui-layer-btn .layui-layer-btn0').click();
                        }
                    });
                },
                end: function () {
                    dialogs = dialogs.filter(function (item) { return item !== dialog; });
                    if (dialog.fields) dialog.fields.unmount();
                    api.overlay.popup.closed(entry, function () {
                        attempt(function () { context.form.destroy(); });
                        attempt(function () { if (typeof options.end === 'function') options.end(); });
                        content.remove();
                    });
                }
            });
        } catch (error) {
            content.remove();
            throw error;
        }
        return {handled: true, index: entry.index, close: function () { return api.overlay.popup.requestClose(entry); }};
    };

    /* Windows other code opens */

    /** The close button already dismisses, so one that only does the same goes. A single action left moves to the top right */
    function placeButtons(element, options) {
        var bar = element.querySelector(':scope > .layui-layer-btn');
        if (!bar) return;
        var closable = !!element.querySelector(':scope > .layui-layer-setwin .layui-layer-close');
        var kept = Array.from(bar.children).filter(function (button, index) {
            button.hidden = closable && DISMISS.test(button.textContent.trim()) && typeof options[index ? 'btn' + (index + 1) : 'yes'] !== 'function';
            return !button.hidden;
        });
        bar.hidden = !kept.length;
        if (kept.length === 1 && kept[0] === bar.firstElementChild) placeConfirm(element, kept[0].textContent.trim());
    }

    /** A table too wide for the phone: figures keep their heading above them, the words before them become the title of the row */
    function stackTables(element) {
        element.querySelectorAll('.layui-layer-content table.table').forEach(function (table) {
            var heads = Array.from(table.querySelectorAll('thead th')).map(function (cell) { return cell.textContent.trim(); });
            var rows = Array.from(table.querySelectorAll('tbody tr'));
            if (heads.length < 4 || table.querySelector('input, select, button') || rows.some(function (row) { return row.children.length !== heads.length; })) return;
            table.classList.add('admin-mobile-stacked');
            rows.forEach(function (row) {
                Array.from(row.children).forEach(function (cell, index) {
                    var text = cell.textContent.trim();
                    cell.classList.toggle('is-empty', text === '' || text === '-');
                    if (!/^[-+]?[\d.,]+%?$/.test(text)) return;
                    cell.classList.add('is-figure');
                    cell.setAttribute('data-label', heads[index]);
                });
            });
        });
    }

    /** What layer.confirm, layer.alert and layer.prompt show is an alert, any other window with a title is a sheet. A picture keeps its look but closes with Back */
    function adapt(options) {
        var skin = String(options.skin || '');
        var type = options.type || 0;
        var alert = type === 0 && options.btn !== false && options.title !== false || skin.indexOf('layui-layer-prompt') >= 0;
        var sheet = !alert && (type === 1 || type === 2) && options.title !== false && options.title !== undefined && skin.indexOf('component-popup') < 0;
        var picture = skin.indexOf('md-image-preview-layer') >= 0;
        if (!alert && !sheet && !picture) return options;
        var ready = picture || skin.indexOf('admin-mobile-layer-popup') >= 0;
        var entry = api.overlay.popup.entry({options: options});
        var adapted = Object.assign({}, options, {
            anim: -1,
            maxmin: false,
            resize: false,
            move: false,
            success: function (layer, index) {
                var element = layerElement(layer, index);
                var confirm = element.querySelector(':scope > .layui-layer-btn .layui-layer-btn0');
                dress(element, entry.token);
                if (sheet) placeButtons(element, options);
                else if (confirm && confirm.nextElementSibling) element.classList.toggle('is-destructive', DANGER.test(confirm.textContent));
                if (!ready) stackTables(element);
                api.overlay.popup.opened(entry, element, index);
                if (typeof options.success === 'function') options.success.apply(this, arguments);
                element.querySelectorAll('.log-textarea:not([placeholder])').forEach(function (log) { log.placeholder = i18n('暂无数据'); });
            },
            end: function () {
                var scope = this;
                var values = arguments;
                api.overlay.popup.closed(entry, function () { if (typeof options.end === 'function') options.end.apply(scope, values); });
            }
        });
        if (alert) {
            adapted.skin = skin + ' admin-mobile-layer-alert';
            adapted.title = options.title === undefined ? false : options.title;
            adapted.closeBtn = 0;
            delete adapted.area;
        } else if (!ready) {
            var height = String([].concat(options.area || '')[1] || '');
            var tall = type === 2 || parseFloat(height) > (height.slice(-1) === '%' ? 60 : 440);
            adapted.skin = skin + ' admin-mobile-layer-popup admin-mobile-layer-popup--raw admin-mobile-layer-popup--' + (tall ? 'task' : 'sheet');
            adapted.area = ['100%', tall ? '100%' : 'auto'];
            adapted.offset = tall ? 'auto' : 'b';
        }
        return adapted;
    }

    function wrapLayer() {
        var layer = window.layer;
        if (!layer || typeof layer.open !== 'function') return;
        var open = layer.open;
        layer.open = function (options) {
            return open.call(layer, options && api.isEnabled() && api.isMounted() ? adapt(options) : options);
        };
    }

    wrapLayer();

    /** Switch the form around a control to one of its tabs; false when the control is not inside a form dialog */
    api.activatePopupTab = function (control, index, focusTab) {
        var wrapper = control && control.closest && control.closest('.admin-mobile-popup-form');
        if (!wrapper || !wrapper.querySelector('[data-admin-mobile-popup-panel="' + index + '"]')) return false;
        selectTab(wrapper, index, focusTab);
        return true;
    };
}(window, document));
