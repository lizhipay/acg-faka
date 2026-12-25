(function (window, document) {
    'use strict';

    // Form fields as rows of a grouped list. The inputs, their names and their events stay the page's own; this names the kinds
    // for form.css, lays the phone's pickers over them and decides which rows share a card.
    var api = window.AdminMobile;
    if (!api) return;
    var ui = api.ui;
    var UNIT = /\s*[(（]\s*(%|‰|元|¥|￥|\$|USDT|USD|CNY|[KMG]B|px|秒|分钟|分鐘|分|小时|小時|时|時|天|日|月|年|个|個|件|条|條|次|人|位|字|張|张|s|ms|min|h|sec(?:onds?)?|minutes?|hours?|days?|months?|円|個|回|人|文字|時間|日間)\s*[)）]\s*$/i;
    var VERB = /^(?:请|請)?(?:输入|輸入|填写|填寫|填入|选择|選擇|设置|設置|設定|上传|上傳)(?:您的|你的|一个|一個)?|^(?:please)?(?:enter|input|fillin|select|choose|upload|type)(?:the|an?|your)?|(?:を|は)?(?:入力|選択|設定|記入|アップロード)(?:して)?(?:ください|下さい)?$/i;
    var ASKS = /^(?:请|請)?(?:输入|輸入|填写|填寫|选择|選擇)|^(?:please )?(?:enter|input|fill in|select|choose)\b|(?:入力|選択)(?:して)?(?:ください|下さい)?$/i;
    var TELLS = /[\d，,。.；;：:（(]|不|可|空|如|例|\b(?:with|without|only|if|leave|blank)\b/i;
    var OPTIONAL = /可空|可为空|可為空|可选|可選|可不|选填|選填|不填|不选|不選|留空|任意|省略|空欄|optional|blank|empty/i;
    var KINDS = {attribute: 'block', treeCheckbox: 'block'};
    /** Parts the page redraws on its own: the new ones need their place in the row again */
    var REDRAWN = '.image-render, .file-render, .ev2-editor, .editor-wrapper, .notice-editor';
    var states = new WeakMap();
    var canvas = null;
    var seed = 0;

    function direct(node, selector) {
        return Array.from(node.children).find(function (child) { return child.matches(selector); }) || null;
    }

    function measure(text, size, weight) {
        canvas = canvas || document.createElement('canvas').getContext('2d');
        canvas.font = (weight || 400) + ' ' + size + 'px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        return canvas.measureText(text).width;
    }

    function squash(text) {
        return String(text || '').toLowerCase().replace(/[\s"'“”‘’「」『』《》:：,，.。、!！?？()（）\-_/~～…]+/g, '');
    }

    function shown(item) {
        return !item.hidden && window.getComputedStyle(item).display !== 'none';
    }

    function identify(control) {
        if (!control.id) control.id = 'admin-mobile-field-' + (++seed);
        return control.id;
    }

    /** What the page declared for the row, or what is found in it */
    function typeOf(state) {
        var declared = state.item.getAttribute('data-admin-mobile-field');
        var control = state.control;
        if (declared && declared !== 'custom') return declared;
        if (control.querySelector(':scope > xm-select, :scope > span > xm-select, :scope > .xm-select > xm-select')) return 'remote';
        if (declared) return declared;
        if (control.querySelector('.tree-select, .layui-treeSelect')) return 'treeSelect';
        if (control.querySelector('.ev2-editor, .editor-wrapper')) return 'editorv2';
        if (control.querySelector('input[type="radio"]')) return 'radio';
        if (control.querySelector('.form-switch, input[lay-skin="switch"], .admin-mobile-switch')) return 'switch';
        if (control.querySelector('input[type="checkbox"]')) return 'checkbox';
        if (control.querySelector('select')) return 'select';
        if (control.querySelector('textarea')) return 'textarea';
        var input = control.querySelector('input:not([type="hidden"])');
        if (!input) return 'custom';
        return input.hasAttribute('lay-key') ? 'date' : (input.type === 'number' ? 'number' : (input.type === 'password' ? 'password' : 'input'));
    }

    function stateOf(item) {
        var state = states.get(item);
        if (state) return state;
        state = {
            item: item,
            label: direct(item, '.admin-mobile-field__label, .col-form-label, .mui-sf__label'),
            control: direct(item, '.admin-mobile-field__control') || item,
            form: null,
            definition: {},
            dressed: {}
        };
        state.title = state.label && !state.label.classList.contains('hide') ? state.label.textContent.replace(/\s+/g, ' ').trim() : '';
        states.set(item, state);
        return state;
    }

    function link(state, target) {
        if (state.label && target && !state.label.htmlFor) state.label.htmlFor = identify(target);
        if (target && state.title && !target.getAttribute('aria-label')) target.setAttribute('aria-label', state.title);
    }

    function setKind(state, names) {
        var wanted = names.map(function (name) { return 'is-' + name; });
        ['row', 'area', 'block', 'list', 'free', 'note', 'text', 'menu', 'push', 'switch', 'segment', 'inline', 'media', 'date', 'file', 'bare', 'unit'].forEach(function (name) {
            var className = 'is-' + name;
            if (state.item.classList.contains(className) !== (wanted.indexOf(className) >= 0)) state.item.classList.toggle(className);
        });
    }

    /* Text */

    function noteOf(state) {
        return direct(state.item, '.admin-mobile-form-help');
    }

    function addNote(state, text) {
        var note = noteOf(state);
        if (!note) {
            note = ui.element('small', 'admin-mobile-form-help');
            state.item.appendChild(note);
        }
        if (squash(note.textContent).indexOf(squash(text)) >= 0) return;
        note.textContent = note.textContent ? text + '\n' + note.textContent : text;
    }

    /** "Price, 0 for free" below or beside "Price" only needs to say "0 for free" */
    function withoutTitle(state, text) {
        if (!state.title || text.toLowerCase().indexOf(state.title.toLowerCase()) !== 0) return text;
        var rest = text.slice(state.title.length);
        return /^\s*[,，:：、]/.test(rest) ? rest.replace(/^[\s,，:：、]+/, '') : text;
    }

    /** An invitation to type or to choose that says nothing more than the title does */
    function onlyAsks(hint) {
        return ASKS.test(hint) && !TELLS.test(hint);
    }

    /**
     * A hint that repeats the label or the note says nothing, and a whole sentence does not fit beside the label: the second
     * goes below the card, and what stays is whether the field may be left empty
     */
    function tidyHint(state, input, room) {
        if (state.dressed.hint) return;
        state.dressed.hint = true;
        var note = noteOf(state);
        if (note) note.textContent = withoutTitle(state, note.textContent.trim());
        var required = state.definition.required === true || (state.label && state.label.classList.contains('required'));
        var original = (input.getAttribute('placeholder') || '').trim();
        var optional = OPTIONAL.test(original + (note ? note.textContent : ''));
        var fallback = input.disabled || input.readOnly ? '' : i18n(required ? '必填' : (optional ? '选填' : '未填写'));
        var hint = withoutTitle(state, original);
        var rest = squash(hint).replace(VERB, '');
        if (state.title && (!rest || squash(state.title).indexOf(rest) >= 0)) hint = fallback;
        else if (note && !/^https?:\/\//.test(hint) && squash(note.textContent).indexOf(squash(hint)) >= 0) hint = fallback;
        else if (measure(hint, 17) > room) {
            if (!onlyAsks(hint)) addNote(state, hint);
            hint = fallback;
        }
        input.setAttribute('placeholder', hint);
    }

    /** "Choose a category" beside "Category" says it twice */
    function tidyChoice(state, input) {
        if (!input) return;
        input.tabIndex = -1;
        var hint = withoutTitle(state, (input.getAttribute('placeholder') || '').trim());
        var rest = squash(hint).replace(VERB, '');
        var plain = !rest || squash(state.title).indexOf(rest) >= 0 || onlyAsks(hint);
        var long = measure(hint, 17) > room(state) - 20;
        if (long && !plain) addNote(state, hint);
        if (long || plain) hint = i18n('请选择');
        if (input.getAttribute('placeholder') !== hint) input.setAttribute('placeholder', hint);
    }

    /** "Share (%)" keeps its unit behind the number */
    function moveUnit(state, input) {
        if (state.dressed.unit || !state.label) return;
        state.dressed.unit = true;
        var node = Array.from(state.label.childNodes).find(function (child) { return child.nodeType === 3 && UNIT.test(child.nodeValue); }) ||
            Array.from(state.label.querySelectorAll('span')).find(function (child) { return !child.children.length && UNIT.test(child.textContent); });
        if (!node) return;
        var text = node.textContent;
        var unit = UNIT.exec(text)[1];
        node.textContent = text.replace(UNIT, '');
        input.insertAdjacentElement('afterend', ui.element('span', 'admin-mobile-field__unit', unit));
        state.unit = true;
    }

    function room(state) {
        var width = state.item.clientWidth || Math.min(window.innerWidth, 640) - 32;
        return width - Math.min(measure(state.title, 17), width * .62) - 56;
    }

    /* Kinds */

    function dressInput(state, type) {
        var input = state.control.querySelector('input:not([type="hidden"]):not(.admin-mobile-field__native)');
        if (!input) return ['free'];
        link(state, input);
        if (type === 'number' && !input.hasAttribute('inputmode') && !/sort|rank|premium/.test(input.name)) input.setAttribute('inputmode', 'decimal');
        if (type !== 'password') moveUnit(state, input);
        tidyHint(state, input, room(state));
        return state.unit ? ['row', 'unit'] : ['row'];
    }

    function toNative(value) {
        var match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(value || '');
        return match ? match[1] + 'T' + (match[2] || '00:00') : '';
    }

    /** The page's own text stays visible, the phone's date wheel lies over it and writes back in the same format */
    function dressDate(state) {
        var input = state.control.querySelector('input:not(.admin-mobile-field__native)');
        if (!input) return ['row'];
        var native = input.nextElementSibling;
        var fit = function () { input.style.setProperty('--width', Math.ceil(measure(input.value.replace(/\d/g, '0'), 17)) + 32 + 'px'); };
        if (!native || !native.classList.contains('admin-mobile-field__native')) {
            native = ui.element('input', 'admin-mobile-field__native');
            native.type = 'datetime-local';
            native.addEventListener('click', function () { openPicker(native); });
            native.addEventListener('focus', function () { native.value = toNative(input.value); });
            native.addEventListener('change', function () {
                input.value = native.value ? native.value.replace('T', ' ').slice(0, 16) + ':00' : '';
                fit();
                input.dispatchEvent(new Event('input', {bubbles: true}));
                input.dispatchEvent(new Event('change', {bubbles: true}));
            });
            input.addEventListener('change', fit);
            input.insertAdjacentElement('afterend', native);
            input.tabIndex = -1;
            input.placeholder = i18n('未设置');
            if (state.label) state.label.htmlFor = identify(native);
            native.setAttribute('aria-label', state.title);
        }
        native.value = toNative(input.value);
        fit();
        return ['row', 'date'];
    }

    /** Opens by itself on a phone; a desktop browser in a narrow window needs to be told */
    function openPicker(control) {
        if (window.matchMedia('(pointer: coarse)').matches || typeof control.showPicker !== 'function') return;
        try { control.showPicker(); } catch (error) {}
    }

    function press(state, open) {
        var button = direct(state.control, '.admin-mobile-field__press');
        if (!button) {
            button = ui.element('button', 'admin-mobile-field__press');
            button.type = 'button';
            button.setAttribute('aria-haspopup', 'dialog');
            button.addEventListener('click', function () { state.open(); });
            state.control.appendChild(button);
        } else if (state.control.lastElementChild !== button) state.control.appendChild(button);
        state.open = open;
        link(state, button);
        button.disabled = !!state.control.querySelector('.layui-select-disabled, input:disabled, select:disabled');
        return button;
    }

    function release(state) {
        var button = direct(state.control, '.admin-mobile-field__press');
        if (button) button.remove();
        if (state.label) state.label.removeAttribute('for');
    }

    /** The real select lies unseen on top of the dropdown layui drew for it, so a tap opens the phone's own menu */
    function dressSelect(state) {
        var select = state.control.querySelector('select');
        if (!select) return ['row'];
        var skin = select.nextElementSibling;
        var long = select.hasAttribute('lay-search') || select.options.length > api.select.LONG;
        tidyChoice(state, skin && skin.querySelector('.layui-select-title > input'));
        select.classList.toggle('admin-mobile-field__native', !long);
        if (long) {
            press(state, function () { api.select.open(select, state.title); });
            return ['row', 'push'];
        }
        release(state);
        link(state, select);
        if (!state.dressed.select) {
            state.dressed.select = true;
            select.addEventListener('change', function (event) {
                if (event.target === select && skinOf(select)) api.select.commit(select, select.value);
            });
            select.addEventListener('click', function () { openPicker(select); });
        }
        if (skin && skin.classList.contains('layui-form-select')) skin.setAttribute('aria-hidden', 'true');
        return ['row', 'menu'];
    }

    function skinOf(select) {
        var skin = select.nextElementSibling;
        return skin && skin.classList.contains('layui-form-select') ? skin : null;
    }

    function radios(control) {
        return Array.from(control.querySelectorAll('input[type="radio"]')).map(function (input) {
            var skin = input.nextElementSibling;
            return {input: input, skin: skin && skin.classList.contains('layui-form-radio') ? skin : null, label: input.title || (skin ? skin.textContent.trim() : '')};
        });
    }

    /** Layui draws spans over the real boxes, and spans take neither focus nor keys */
    function takeKeys(skin, inTurn) {
        skin.tabIndex = inTurn === false ? -1 : 0;
        if (skin.dataset.adminMobileKeys) return;
        skin.dataset.adminMobileKeys = 'true';
        skin.addEventListener('keydown', function (event) {
            if (event.key !== ' ' && event.key !== 'Enter') return;
            event.preventDefault();
            skin.click();
        });
    }

    function stepRadio(state, event) {
        var step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[event.key];
        var options = radios(state.control);
        var at = options.findIndex(function (option) { return option.skin === event.target; });
        if (!step || at < 0) return;
        event.preventDefault();
        var next = (at + step + options.length) % options.length;
        options[next].skin.click();
        var skin = radios(state.control)[next].skin;
        if (skin) skin.focus();
    }

    /** -1 while nothing is chosen: a first option that only looks chosen would be missing from what is sent */
    function chosen(options) {
        return options.findIndex(function (option) { return option.input.checked; });
    }

    function dressRadio(state) {
        var options = radios(state.control);
        if (!options.length) return ['row'];
        var width = state.item.clientWidth || Math.min(window.innerWidth, 640) - 32;
        var widest = options.reduce(function (most, option) { return Math.max(most, measure(option.label, 15, 600)); }, 0);
        var checked = chosen(options);
        state.item.classList.toggle('is-none', checked < 0);
        if (!state.dressed.radio) {
            state.dressed.radio = true;
            state.control.addEventListener('click', function (event) {
                if (event.target.closest('.layui-form-radio')) syncRadio(state);
            });
            state.control.addEventListener('keydown', function (event) { stepRadio(state, event); });
        }
        options.forEach(function (option, index) {
            if (!option.skin) return;
            option.skin.setAttribute('role', 'radio');
            option.skin.setAttribute('aria-checked', index === checked ? 'true' : 'false');
            takeKeys(option.skin, index === Math.max(0, checked));
        });
        state.control.setAttribute('role', 'radiogroup');
        state.control.setAttribute('aria-label', state.title);
        var helper = direct(state.control, 'select.admin-mobile-field__native');
        var value = direct(state.control, '.admin-mobile-field__value');
        if (options.length > 1 && options.length <= 4 && (widest + 14) * options.length + 28 <= width) {
            if (helper) helper.remove();
            if (value) value.remove();
            state.control.style.setProperty('--count', options.length);
            state.control.style.setProperty('--index', Math.max(0, checked));
            var beside = !state.title || measure(state.title, 17) + (widest + 22) * options.length + 56 <= width;
            return ['row', 'segment'].concat(beside && state.title ? 'inline' : []);
        }
        if (widest > width * .6) {
            if (helper) helper.remove();
            if (value) value.remove();
            return ['list'];
        }
        if (!helper) {
            helper = ui.element('select', 'admin-mobile-field__native');
            helper.setAttribute('lay-ignore', '');
            helper.addEventListener('click', function () { openPicker(helper); });
            helper.addEventListener('change', function () {
                var options = radios(state.control);
                var target = options[helper.selectedIndex - helper.length + options.length];
                if (target && target.skin) target.skin.click();
                syncRadio(state);
            });
            state.control.appendChild(helper);
        }
        if (!value) {
            value = ui.element('span', 'admin-mobile-field__value');
            state.control.insertBefore(value, helper);
        }
        helper.textContent = '';
        if (checked < 0) helper.appendChild(ui.element('option', '', i18n('请选择'))).value = '';
        options.forEach(function (option, index) {
            var node = ui.element('option', '', option.label);
            node.value = option.input.value;
            node.disabled = option.input.disabled;
            node.selected = index === checked;
            helper.appendChild(node);
        });
        if (state.label) state.label.removeAttribute('for');
        link(state, helper);
        value.textContent = checked < 0 ? i18n('请选择') : options[checked].label;
        return ['row', 'menu'];
    }

    function syncRadio(state) {
        var options = radios(state.control);
        var checked = chosen(options);
        if (checked < 0) return;
        var value = direct(state.control, '.admin-mobile-field__value');
        var helper = direct(state.control, 'select.admin-mobile-field__native');
        state.item.classList.remove('is-none');
        state.control.style.setProperty('--index', checked);
        options.forEach(function (option, index) {
            if (!option.skin) return;
            option.skin.setAttribute('aria-checked', index === checked ? 'true' : 'false');
            option.skin.tabIndex = index === checked ? 0 : -1;
        });
        if (value) value.textContent = options[checked].label;
        if (!helper) return;
        if (helper.length > options.length) helper.remove(0);
        helper.selectedIndex = checked;
    }

    function dressChecks(state) {
        state.control.querySelectorAll('.layui-form-checkbox').forEach(function (skin) {
            skin.setAttribute('role', 'checkbox');
            takeKeys(skin);
            skin.setAttribute('aria-checked', skin.classList.contains('layui-form-checked') ? 'true' : 'false');
        });
        if (!state.dressed.checks) {
            state.dressed.checks = true;
            state.control.addEventListener('click', function (event) {
                if (event.target.closest('.layui-form-checkbox')) dressChecks(state);
            });
        }
        return ['list'];
    }

    function dressSwitch(state) {
        var skin = state.control.querySelector('.layui-form-switch');
        var input = state.control.querySelector('input[type="checkbox"]');
        if (skin) {
            skin.setAttribute('role', 'switch');
            takeKeys(skin);
            skin.setAttribute('aria-checked', skin.classList.contains('layui-form-onswitch') ? 'true' : 'false');
            if (state.title) skin.setAttribute('aria-label', state.title);
            if (!state.dressed['switch']) {
                state.dressed['switch'] = true;
                state.control.addEventListener('click', function () { dressSwitch(state); });
            }
        } else if (input) link(state, input);
        return ['row', 'switch'];
    }

    /** One line for names that may wrap, a card of its own for real text */
    function dressTextarea(state) {
        var area = state.control.querySelector('textarea');
        if (!area) return ['free'];
        link(state, area);
        var height = parseInt(state.definition.height, 10);
        var short = height > 0 && height <= 60 || area.rows === 1;
        if (!state.dressed.area) {
            state.dressed.area = true;
            area.addEventListener('input', function () { grow(area); });
            if (short) area.rows = 1;
        }
        area.style.removeProperty('height');
        tidyHint(state, area, short ? room(state) : Infinity);
        grow(area);
        return short ? ['row', 'text'] : ['area'];
    }

    /** Text boxes are as tall as their text: only the form scrolls. Browsers that size them by themselves need nothing here */
    function grow(area) {
        if (window.CSS && CSS.supports('field-sizing', 'content')) return;
        if (!area.offsetParent) return;
        area.style.height = 'auto';
        area.style.height = area.scrollHeight + 'px';
    }

    function fieldValue(state) {
        var input = state.control.querySelector('input[name]');
        return input ? input.value : '';
    }

    function imageMenu(state) {
        var album = state.label && state.label.querySelector('.photo-album');
        var external = state.label && state.label.querySelector('.external-input');
        var url = fieldValue(state);
        var actions = [];
        if (url) actions.push({label: i18n('查看大图'), icon: 'eye', run: function () { component.previewImage(url); }});
        if (album) actions.push({label: i18n('相册'), icon: 'photo', run: function () { album.click(); }});
        if (external) actions.push({label: i18n('图片链接'), icon: 'link', run: function () { external.click(); }});
        if (url && state.definition.required !== true && state.form) actions.push({label: i18n('移除'), icon: 'trash', danger: true, run: function () {
            state.form.setImage(state.definition.name, '');
            state.form.setData(state.definition.name, '');
            if (state.definition.change) state.definition.change(state.form, '', {append: {thumb_url: ''}});
            api.touchPopup(state.item);
        }});
        return actions;
    }

    /** The picture itself opens the phone's picker (a file input only answers to a direct tap); everything else is in the menu beside it */
    function dressImage(state) {
        var more = direct(state.control, '.admin-mobile-field__more');
        if (!more) {
            more = ui.element('button', 'admin-mobile-field__more', api.iconNode('more'));
            more.type = 'button';
            more.setAttribute('aria-label', i18n('更多操作'));
            more.setAttribute('aria-haspopup', 'menu');
            more.addEventListener('click', function () {
                api.openActions({id: 'field-image', title: state.title, actions: imageMenu(state), anchor: more});
            });
            state.control.insertBefore(more, state.control.firstChild);
            state.item.addEventListener('click', function (event) {
                if (event.target.closest('.image-render, .admin-mobile-field__more, .admin-mobile-form-help, a')) return;
                var picture = state.control.querySelector('.image-upload');
                if (picture) picture.click();
            });
        }
        var target = state.control.querySelector('.image-upload');
        if (target) {
            target.setAttribute('role', 'button');
            target.setAttribute('aria-label', (state.title ? state.title + ' ' : '') + i18n('选择图片'));
        }
        return ['row', 'media'];
    }

    function dressFile(state) {
        if (!state.dressed.file) {
            state.dressed.file = true;
            state.item.addEventListener('click', function (event) {
                if (event.target.closest('.file-render, .admin-mobile-form-help, a')) return;
                var button = state.control.querySelector('.file-upload');
                if (button) button.click();
            });
        }
        state.item.classList.toggle('is-filled', fieldValue(state) !== '');
        return ['row', 'file'];
    }

    /** Editors are as tall as what is in them, so that only the form scrolls. A very long source keeps a scroller of its own */
    function dressEditor(state) {
        var markdown = state.control.querySelector('.ev2-editor');
        if (markdown && !state.dressed.preview) {
            state.dressed.preview = true;
            var toggle = markdown.querySelector('.ev2-preview-toggle');
            markdown.setAttribute('data-preview', 'off');
            if (toggle) {
                toggle.classList.remove('active');
                toggle.setAttribute('aria-pressed', 'false');
            }
        }
        state.control.querySelectorAll('.CodeMirror').forEach(function (node) {
            var editor = node.CodeMirror;
            if (!editor || !node.offsetParent || node.dataset.adminMobileFit) return;
            node.dataset.adminMobileFit = 'true';
            editor.setOption('viewportMargin', Infinity);
            editor.refresh();
        });
        state.control.querySelectorAll('.ace_editor').forEach(function (node) {
            var editor = node.env && node.env.editor;
            if (!editor || !node.offsetParent || node.dataset.adminMobileFit) return;
            node.dataset.adminMobileFit = 'true';
            var long = editor.session.getLength() > 800;
            editor.setOptions({fontSize: 14, minLines: 6, maxLines: long ? 30 : Infinity, showFoldWidgets: false});
            editor.renderer.setScrollMargin(14, 14);
            editor.clearSelection();
            node.toggleAttribute('data-admin-mobile-keep-touch', long);
        });
        return ['block'];
    }

    /** A few words a page put between its fields read as a note, below a title as its value; anything with a structure of its own is left alone */
    function dressCustom(state) {
        var text = state.control.textContent.trim();
        var parts = Array.from(state.control.querySelectorAll('*'));
        if (!text || parts.some(function (node) { return node.matches('table, ul, ol, pre, img, svg, canvas, iframe, input, select, textarea, button'); })) return ['free'];
        if (state.title && parts.length < 2 && text.length <= 40) return ['row', 'text'];
        return parts.some(function (node) { return node.classList.length; }) ? ['free'] : ['free', 'note'];
    }

    /** The type menu inside a control card is a real select under the one layui drew */
    function dressWidgets(state) {
        if (!state.dressed.widgets) {
            state.dressed.widgets = true;
            state.control.addEventListener('change', function (event) {
                if (event.target.matches('select') && skinOf(event.target)) api.select.commit(event.target, event.target.value);
            });
        }
        return ['block'];
    }

    function dress(state) {
        var type = typeOf(state);
        var names;
        if (type === 'input' || type === 'number' || type === 'password') names = dressInput(state, type);
        else if (type === 'date') names = dressDate(state);
        else if (type === 'select') names = dressSelect(state);
        else if (type === 'treeSelect') {
            tidyChoice(state, state.control.querySelector('.layui-select-title > input'));
            press(state, function () { api.select.openTree(state.control, state.title, {leavesOnly: state.definition.parent === false}); });
            names = ['row', 'push'];
        } else if (type === 'remote') {
            press(state, function () { api.select.openRemote(state.control.querySelector('xm-select'), state.title); });
            names = ['row', 'push'];
        } else if (type === 'radio') names = dressRadio(state);
        else if (type === 'checkbox') names = dressChecks(state);
        else if (type === 'switch') names = dressSwitch(state);
        else if (type === 'textarea') names = dressTextarea(state);
        else if (type === 'image') names = dressImage(state);
        else if (type === 'file') names = dressFile(state);
        else if (type === 'editor' || type === 'editorv2' || type === 'html') names = dressEditor(state);
        else if (type === 'widget') names = dressWidgets(state);
        else if (type === 'custom') names = dressCustom(state);
        else names = [KINDS[type] || 'free'];
        if (!state.title) names = names.concat('bare');
        setKind(state, names);
        state.item.setAttribute('data-admin-mobile-type', type);
    }

    /** Neighbouring rows share a card. A note, a block or anything the page put in between ends it */
    function arrange(container) {
        var run = [];
        var top = null;
        var close = function () {
            run.forEach(function (item, index) {
                item.classList.toggle('is-first', index === 0);
                item.classList.toggle('is-last', index === run.length - 1);
            });
            run = [];
        };
        Array.from(container.children).forEach(function (item) {
            if (!shown(item)) return;
            item.classList.toggle('is-top', !top);
            top = top || item;
            if (!item.classList.contains('admin-mobile-field')) {
                close();
                return;
            }
            if (!item.classList.contains('is-row')) {
                close();
                item.classList.add('is-first', 'is-last');
                return;
            }
            if (item.hasAttribute('data-admin-mobile-break')) close();
            run.push(item);
            var note = direct(item, '.admin-mobile-form-help');
            if (note && note.textContent.trim()) close();
        });
        close();
    }

    /* Keyboard */

    function textFields(container) {
        return Array.from(container.querySelectorAll('.is-row > .admin-mobile-field__control > input:not([type="hidden"], [type="file"], [type="radio"], [type="checkbox"], [tabindex="-1"], .admin-mobile-field__native), .is-row.is-text textarea')).filter(function (input) {
            return !input.disabled && !input.readOnly && input.offsetParent;
        });
    }

    function hintKeys(container) {
        var inputs = textFields(container);
        inputs.forEach(function (input, index) {
            if (input.hasAttribute('enterkeyhint') && !input.dataset.adminMobileKey) return;
            input.dataset.adminMobileKey = 'true';
            input.setAttribute('enterkeyhint', index < inputs.length - 1 ? 'next' : 'done');
        });
    }

    /** Return moves on to the next text field; after the last one it puts the keyboard away, or does what the form wants */
    function goOn(event, container, done) {
        if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return;
        var inputs = textFields(container);
        var index = inputs.indexOf(event.target);
        if (index < 0) return;
        event.preventDefault();
        if (inputs[index + 1]) inputs[index + 1].focus();
        else {
            event.target.blur();
            if (done) done(inputs.length);
        }
    }

    /** Where the reader is writing: the line of the caret in a tall editor, the whole control otherwise */
    function writingAt(control) {
        var code = control.closest('.CodeMirror');
        if (code && code.CodeMirror) return code.CodeMirror.cursorCoords(null, 'window');
        var ace = control.closest('.ace_editor');
        if (ace && ace.querySelector('.ace_cursor')) return ace.querySelector('.ace_cursor').getBoundingClientRect();
        var box = control.getBoundingClientRect();
        if (control.tagName !== 'TEXTAREA' || box.height < 120) return box;
        var line = box.top + box.height * (control.value ? control.selectionEnd / control.value.length : 0);
        return {top: Math.max(box.top, line - 40), bottom: Math.min(box.bottom, line + 40)};
    }

    /** The sheet gets shorter when the keyboard rises, which can leave what is being written below its edge */
    function reveal() {
        var control = document.activeElement;
        var scroller = control && control.closest('.admin-mobile-field') && control.closest('.layui-layer-content, .admin-mobile-overlay__body');
        if (!scroller || !document.documentElement.hasAttribute('data-admin-mobile-keyboard-open')) return;
        var place = writingAt(control);
        var area = scroller.getBoundingClientRect();
        var tabs = scroller.querySelector('.admin-mobile-popup-tabs');
        var top = area.top + parseFloat(window.getComputedStyle(scroller).paddingTop) + (tabs ? tabs.offsetHeight : 0);
        if (place.bottom > area.bottom - 20) scroller.scrollTop += place.bottom - area.bottom + 20;
        else if (place.top < top + 8) scroller.scrollTop -= top + 8 - place.top;
    }

    var raised = false;
    document.addEventListener('admin:mobile:viewportchange', function () {
        var open = document.documentElement.hasAttribute('data-admin-mobile-keyboard-open');
        if (open && !raised) window.setTimeout(reveal, 80);
        raised = open;
    });

    /* Errors */

    function clearError(item) {
        var text = direct(item, '.admin-mobile-field__error');
        if (text) text.remove();
        item.classList.remove('admin-mobile-field-invalid');
        item.removeAttribute('aria-invalid');
    }

    function setError(item, text) {
        clearError(item);
        item.classList.add('admin-mobile-field-invalid');
        item.setAttribute('aria-invalid', 'true');
        var node = ui.element('p', 'admin-mobile-field__error', text);
        node.setAttribute('role', 'alert');
        var note = direct(item, '.admin-mobile-form-help');
        item.insertBefore(node, note);
        var clear = function () {
            clearError(item);
            item.removeEventListener('input', clear, true);
            item.removeEventListener('change', clear, true);
            item.removeEventListener('click', clear, true);
        };
        item.addEventListener('input', clear, true);
        item.addEventListener('change', clear, true);
        window.setTimeout(function () { item.addEventListener('click', clear, true); }, 400);
    }

    /**
     * Arrange every list of fields inside root, and keep it arranged while the page adds, hides or redraws them.
     * options.form: the Form that owns them; options.onReturn(count): Return pressed in the last of its text fields.
     * Returns {refresh, unmount}
     */
    function mount(root, options) {
        options = options || {};
        var selector = '.admin-mobile-fields';
        var containers = root.matches(selector) ? [root] : Array.from(root.querySelectorAll(selector));
        var observer = null;
        var onKey = function (event) { goOn(event, this, options.onReturn); };

        function adopt(item) {
            var fresh = !states.has(item);
            var state = stateOf(item);
            if (fresh && options.form) {
                state.form = options.form;
                var name = Object.keys(options.form.form || {}).find(function (key) { return item.classList.contains('block-' + key); });
                state.definition = name ? options.form.form[name] : {};
            }
            dress(state);
            if (!observer) return;
            observer.observe(item, {attributes: true, attributeFilter: ['style', 'class', 'hidden']});
            if (state.control !== item) observer.observe(state.control, {childList: true});
            item.querySelectorAll(REDRAWN).forEach(function (part) { observer.observe(part, {childList: true}); });
        }

        function refresh() {
            containers.forEach(function (container) {
                Array.from(container.children).forEach(function (item) {
                    if (item.classList.contains('admin-mobile-field')) adopt(item);
                });
                arrange(container);
                hintKeys(container);
            });
            if (observer) observer.takeRecords();
        }

        if (window.MutationObserver) {
            observer = new MutationObserver(refresh);
            containers.forEach(function (container) { observer.observe(container, {childList: true}); });
        }
        containers.forEach(function (container) { container.addEventListener('keydown', onKey); });
        refresh();
        return {
            refresh: refresh,
            unmount: function () {
                if (observer) observer.disconnect();
                observer = null;
                containers.forEach(function (container) { container.removeEventListener('keydown', onKey); });
            }
        };
    }

    api.fields = {mount: mount, setError: setError, clearError: clearError};
}(window, document));
