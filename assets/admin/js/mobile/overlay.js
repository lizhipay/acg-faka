(function (window, document) {
    'use strict';

    // The stack of open sheets and form dialogs: history entries, focus, unsaved-change questions and closing order
    var api = window.AdminMobile;
    if (!api) return;
    var host = null;
    var backdrop = null;
    var rootElement = null;
    var stack = [];
    var popupStack = [];
    var token = 0;
    var mounted = false;
    var ignoredPopstates = [];
    var waitingPushes = [];
    var leaving = null;
    var inertRecords = new Map();
    var lastEditableFocus = null;
    var navigationPending = false;
    var PAGE_HISTORY_GUARD_KEY = 'adminMobilePageGuard';

    function ensure() {
        rootElement = api.shell && api.shell.ensure();
        if (!rootElement) return false;
        host = rootElement.querySelector('[data-admin-mobile-overlay-host]');
        backdrop = rootElement.querySelector('[data-admin-mobile-backdrop]');
        return !!host;
    }

    function allEntries(includeClosing) {
        return stack.concat(popupStack).filter(function (entry) {
            return includeClosing === true || !entry.closing;
        });
    }

    function topEntry() {
        return allEntries(false).sort(function (left, right) { return left.order - right.order; }).pop() || null;
    }

    function elementZIndex(element) {
        if (!element) return 0;
        var value = parseInt(window.getComputedStyle(element).zIndex, 10);
        return Number.isFinite(value) ? value : 0;
    }

    function syncSheetLayering() {
        if (!host || !backdrop) return;
        var connectedEntries = stack.concat(popupStack).filter(function (entry) {
            return entry && entry.element && entry.element.isConnected;
        }).sort(function (left, right) { return left.order - right.order; });
        var active = connectedEntries[connectedEntries.length - 1];
        var popupZIndex = active && active.kind === 'sheet' ? connectedEntries.reduce(function (maximum, entry) {
            return entry.kind === 'popup' && entry.order < active.order
                ? Math.max(maximum, elementZIndex(entry.element))
                : maximum;
        }, 0) : 0;
        if (!popupZIndex) {
            host.style.removeProperty('z-index');
            backdrop.style.removeProperty('z-index');
            return;
        }
        backdrop.style.zIndex = String(popupZIndex + 1);
        host.style.zIndex = String(popupZIndex + 2);
    }

    function setManagedInert(element, inert) {
        if (!element) return;
        var record = inertRecords.get(element);
        if (inert) {
            if (!record) {
                record = {
                    hadInert: element.hasAttribute('inert'),
                    ariaHidden: element.getAttribute('aria-hidden')
                };
                inertRecords.set(element, record);
            }
            element.setAttribute('inert', '');
            element.setAttribute('aria-hidden', 'true');
            return;
        }
        if (!record) return;
        if (!record.hadInert) element.removeAttribute('inert');
        if (record.ariaHidden === null) element.removeAttribute('aria-hidden');
        else element.setAttribute('aria-hidden', record.ariaHidden);
        inertRecords.delete(element);
    }

    function syncModalState() {
        var entries = allEntries(true);
        var active = topEntry();
        var desired = new Set();
        syncSheetLayering();
        if (entries.length) {
            ['#pjax-container', '#kt_aside', '#kt_header', '[data-admin-mobile-heading]', '[data-admin-mobile-view-panel]', '[data-admin-mobile-appbar]', '[data-admin-mobile-bottom-nav]'].forEach(function (selector) {
                document.querySelectorAll(selector).forEach(function (element) { desired.add(element); });
            });
            entries.forEach(function (entry) {
                if (entry.element && (entry !== active || entry.closing || entry.confirming)) desired.add(entry.element);
            });
        }
        Array.from(inertRecords.keys()).forEach(function (element) {
            if (!desired.has(element)) setManagedInert(element, false);
        });
        desired.forEach(function (element) { setManagedInert(element, true); });

        var sheets = stack.filter(function (entry) { return !entry.closing; });
        var panels = sheets.filter(function (entry) { return !entry.menu; });
        sheets.forEach(function (entry) {
            entry.element.classList.toggle('is-behind', !entry.menu && panels.indexOf(entry) < panels.length - 1);
        });
        if (backdrop) {
            backdrop.classList.toggle('is-open', sheets.length > 0);
            // A menu leaves the page as bright as it was
            if (sheets.length) {
                backdrop.classList.toggle('is-clear', panels.length === 0);
                backdrop.classList.toggle('is-page', panels.length > 0 && panels.every(function (entry) { return entry.element.classList.contains('admin-mobile-overlay--page'); }));
            }
        }
        if (document.body) document.body.classList.toggle('admin-mobile-overlay-open', entries.length > 0);
    }

    function focusables(element) {
        if (!element) return [];
        var selector = 'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, iframe, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
        return Array.from(element.querySelectorAll(selector)).filter(function (node) {
            return !node.closest('[inert], [aria-hidden="true"], [hidden]') && (node.offsetParent !== null || node === document.activeElement);
        });
    }

    /** Focus goes to the window itself unless a control asks for it: focusing a field would raise the keyboard */
    function focusEntry(entry, preferred) {
        if (!entry || !entry.element || entry.closing) return;
        var target = preferred || entry.element.querySelector('[autofocus]') || (entry.menu ? focusables(entry.element)[0] : null) || entry.element;
        if (!target.hasAttribute('tabindex') && target === entry.element) target.setAttribute('tabindex', '-1');
        window.setTimeout(function () {
            if (document.contains(target) && typeof target.focus === 'function') target.focus({preventScroll: true});
        }, 30);
    }

    function restoreFocus(entry, wasTop) {
        if (!wasTop) return;
        var active = topEntry();
        if (active) {
            if (entry.focus && active.element && active.element.contains(entry.focus) && typeof entry.focus.focus === 'function') {
                window.setTimeout(function () { entry.focus.focus({preventScroll: true}); }, 0);
            } else {
                focusEntry(active);
            }
        } else if (entry.focus && document.contains(entry.focus) && typeof entry.focus.focus === 'function') {
            window.setTimeout(function () { entry.focus.focus({preventScroll: true}); }, 0);
        }
    }

    function renderContent(target, content) {
        if (content instanceof window.Node) target.appendChild(content);
        else target.innerHTML = String(content || '');
    }

    function historyKey(entry) {
        return entry && entry.kind === 'popup' ? 'adminMobilePopup' : 'adminMobileOverlay';
    }

    function historyMatches(entry) {
        return !!(entry && window.history.state && window.history.state[historyKey(entry)] === entry.token);
    }

    /** A panel on its way out whose history entry is still the current one: the next panel takes that entry over */
    function leavingEntry() {
        return stack.concat(popupStack, leaving || []).find(function (entry) {
            var going = entry.closing || entry.element && entry.element.classList.contains('layer-anim-close');
            return going && !entry.silentHistory && !(entry.closeOptions && entry.closeOptions.silentHistory) && historyMatches(entry);
        });
    }

    function pushHistory(entry, replace) {
        // A step back still on its way would take the new entry with it
        if (!replace && ignoredPopstates.length) {
            waitingPushes.push(entry);
            return;
        }
        var state = Object.assign({}, window.history.state || {});
        var previous = replace ? null : leavingEntry();
        if (previous) delete state[historyKey(previous)];
        replace = replace || !!previous;
        // A page-level unsaved-form sentinel must identify only its own
        // history entry. Inheriting it into a Sheet/Popup entry makes the page
        // guard mistake the overlay for its sentinel and rewind just one of
        // two entries when a navigation is confirmed.
        delete state[PAGE_HISTORY_GUARD_KEY];
        state[historyKey(entry)] = entry.token;
        if (replace) window.history.replaceState(state, '', window.location.href);
        else api.trail.put(state);
        entry.historyPushed = true;
    }

    function restorePoppedHistory(entry) {
        if (!entry || entry.closing || historyMatches(entry)) return;
        var state = Object.assign({}, window.history.state || {});
        delete state[PAGE_HISTORY_GUARD_KEY];
        state[historyKey(entry)] = entry.token;
        window.history.pushState(state, '', window.location.href);
        entry.historyPushed = true;
    }

    function ignoreNextPopstate() {
        var marker = {timer: 0};
        marker.timer = window.setTimeout(function () {
            var index = ignoredPopstates.indexOf(marker);
            if (index >= 0) ignoredPopstates.splice(index, 1);
            pushWaiting();
        }, 1200);
        ignoredPopstates.push(marker);
        return marker;
    }

    function consumeIgnoredPopstate() {
        var marker = ignoredPopstates.shift();
        if (!marker) return false;
        window.clearTimeout(marker.timer);
        pushWaiting();
        return true;
    }

    function pushWaiting() {
        if (ignoredPopstates.length) return;
        waitingPushes.splice(0).forEach(function (entry) {
            if (!entry.closing && !entry.closed) pushHistory(entry, false);
        });
    }

    /** A closing panel takes a step back in the history. A page load started before that step is over would be stopped by it */
    function settled(action) {
        window.setTimeout(function () {
            if (ignoredPopstates.length) settled(action);
            else action();
        }, 40);
    }

    function rewindHistory(steps, action) {
        if (steps < 1) {
            action();
            return;
        }
        var finished = false;
        var fallbackTimer = 0;
        var finish = function () {
            if (finished) return;
            finished = true;
            window.clearTimeout(fallbackTimer);
            window.removeEventListener('popstate', finish);
            action();
        };
        ignoreNextPopstate();
        window.addEventListener('popstate', finish, {once: true});
        window.history.go(-steps);
        fallbackTimer = window.setTimeout(finish, 500);
    }

    function cleanupEntry(entry) {
        (entry.cleanups || []).splice(0).forEach(function (cleanup) {
            try { cleanup(); } catch (error) { console.error(error); }
        });
    }

    function finishSheetClose(entry) {
        if (!entry || entry.closed) return;
        entry.closed = true;
        if (entry.closeAnimationCleanup) entry.closeAnimationCleanup();
        entry.closeAnimationCleanup = null;
        var index = stack.indexOf(entry);
        if (index >= 0) stack.splice(index, 1);
        cleanupEntry(entry);
        if (entry.element) entry.element.remove();
        if (typeof entry.onClose === 'function') {
            leaving = entry;
            try { entry.onClose(); } catch (error) { console.error(error); }
            leaving = null;
        }
        syncModalState();
        restoreFocus(entry, entry.closeWasTop);
        try {
            api.emit('admin:mobile:overlayclose', {id: entry.id, remaining: allEntries(false).length});
        } catch (error) { console.error(error); }
        if (!entry.closeOptions.silentHistory && historyMatches(entry)) {
            ignoreNextPopstate();
            window.history.back();
        }
        (entry.closeCallbacks || []).splice(0).forEach(function (callback) {
            try { callback(); } catch (error) { console.error(error); }
        });
        if (entry.resolveClose) entry.resolveClose(true);
    }

    function finalize(entry, options) {
        options = options || {};
        var index = stack.indexOf(entry);
        if (index < 0 || entry.closed) return false;
        if (typeof options.afterClose === 'function') {
            entry.closeCallbacks = entry.closeCallbacks || [];
            entry.closeCallbacks.push(options.afterClose);
        }
        if (entry.closing) {
            if (options.silentHistory) entry.closeOptions.silentHistory = true;
            return false;
        }
        entry.closeWasTop = topEntry() === entry;
        entry.closeOptions = {silentHistory: !!options.silentHistory};
        entry.closePromise = new Promise(function (resolve) { entry.resolveClose = resolve; });
        entry.closing = true;
        if (entry.frame) {
            window.cancelAnimationFrame(entry.frame);
            entry.frame = 0;
        }
        if (typeof entry.stopDragging === 'function') entry.stopDragging(true);
        var element = entry.element;
        if (!element || !document.contains(element)) {
            finishSheetClose(entry);
            return true;
        }
        var finished = false;
        var timer = 0;
        var complete = function () {
            if (finished) return;
            finished = true;
            window.clearTimeout(timer);
            element.removeEventListener('transitionend', handleTransitionEnd);
            finishSheetClose(entry);
        };
        var handleTransitionEnd = function (event) {
            if (event.target !== element || (event.propertyName && event.propertyName !== 'transform')) return;
            complete();
        };
        entry.closeAnimationCleanup = function () {
            window.clearTimeout(timer);
            element.removeEventListener('transitionend', handleTransitionEnd);
        };
        if (options.instant) {
            complete();
            return true;
        }
        element.addEventListener('transitionend', handleTransitionEnd);
        element.classList.remove('is-dragging', 'is-settling', 'is-open', 'is-behind');
        element.classList.add('is-closing');
        syncModalState();
        timer = window.setTimeout(complete, api.motion.fallbackDelay(element));
        return true;
    }

    function visible(element) {
        return !!(element && element.offsetParent !== null && window.getComputedStyle(element).visibility !== 'hidden');
    }

    function editable(element) {
        return !!(element && element.matches && element.matches('input:not([type="hidden"]), textarea, [contenteditable="true"], .CodeMirror textarea, .ace_text-input'));
    }

    function closeTransientInput() {
        var entry = topEntry();
        // The App Bar back button is also available on full-page task forms.
        // Use the document as the fallback scope so its first press dismisses a
        // page keyboard or picker instead of immediately navigating away.
        var scope = entry && entry.element ? entry.element : document;
        var select2 = scope.querySelector('.select2-container--open');
        var layuiSelect = scope.querySelector('.layui-form-selected');
        var xmBody = Array.from(scope.querySelectorAll('xm-select .xm-body')).find(visible);
        var treeBody = Array.from(document.querySelectorAll('.layui-treeSelect-body, .layui-treeSelect .ztree')).find(visible);
        var laydate = Array.from(document.querySelectorAll('.layui-laydate:not(.layui-laydate-static)')).find(visible);
        if (select2 && window.jQuery) {
            var select = window.jQuery(select2).prev('select');
            if (select.length && typeof select.select2 === 'function') select.select2('close');
            return true;
        }
        if (layuiSelect) {
            layuiSelect.classList.remove('layui-form-selected');
            return true;
        }
        if (xmBody || treeBody) {
            window.dispatchEvent(new MouseEvent('click', {bubbles: false}));
            document.body.dispatchEvent(new MouseEvent('click', {bubbles: true}));
            return true;
        }
        if (laydate) {
            var key = laydate.getAttribute('lay-key');
            if (typeof layui !== 'undefined' && layui.laydate && typeof layui.laydate.close === 'function') layui.laydate.close(key);
            else laydate.remove();
            return true;
        }
        var viewport = window.visualViewport;
        var keyboard = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
        var focused = editable(document.activeElement) ? document.activeElement : lastEditableFocus;
        var keyboardIsOpen = keyboard > 80 || document.documentElement.hasAttribute('data-admin-mobile-keyboard-open');
        if (keyboardIsOpen && focused && document.contains(focused)) {
            focused.blur();
            lastEditableFocus = null;
            return true;
        }
        return false;
    }

    function stableValue(value, seen) {
        if (value === null) return null;
        if (value === undefined) return '__undefined__';
        if (typeof value !== 'object') return value;
        if (seen.indexOf(value) >= 0) return '__circular__';
        seen.push(value);
        var normalized;
        if (Array.isArray(value)) {
            normalized = value.map(function (item) { return stableValue(item, seen); });
        } else {
            normalized = {};
            Object.keys(value).sort().forEach(function (key) { normalized[key] = stableValue(value[key], seen); });
        }
        seen.pop();
        return normalized;
    }

    function formFingerprint(entry) {
        if (!entry.form || typeof entry.form.getData !== 'function') return null;
        try { return JSON.stringify(stableValue(entry.form.getData(), [])); } catch (error) { return null; }
    }

    function entryIsDirty(entry) {
        if (!entry || !entry.guardUnsaved || entry.discarded || entry.forceClose) return false;
        // Until somebody touches the form, whatever changes in it is the page still filling it in
        if (!entry.touched && !entry.handled) return false;
        if (entry.baseline !== null) {
            var current = formFingerprint(entry);
            if (current !== null) return current !== entry.baseline;
        }
        return entry.touched === true;
    }

    function markTouched(entry) {
        if (!entry || !entry.guardUnsaved || entry.closing) return;
        entry.touched = true;
        if (!entry.element.hasAttribute('data-admin-mobile-dirty')) {
            entry.element.setAttribute('data-admin-mobile-dirty', 'true');
            var title = entry.element.querySelector('.layui-layer-title, .admin-mobile-overlay__head > div');
            if (title && !title.querySelector('.admin-mobile-unsaved-indicator')) {
                var badge = document.createElement('span');
                badge.className = 'admin-mobile-unsaved-indicator';
                badge.textContent = i18n('未保存');
                title.appendChild(badge);
            }
        }
    }

    function setupDirtyTracking(entry) {
        if (!entry.guardUnsaved || !entry.element) return;
        // Searching a list inside the panel is looking, not editing
        var looking = function (event) { return !!(event.target.closest && event.target.closest('.admin-mobile-list-head, [data-admin-mobile-lookup]')); };
        var userChange = function (event) {
            if (event.isTrusted === false || looking(event)) return;
            markTouched(entry);
        };
        var editorKey = function (event) {
            if (event.isTrusted === false || event.metaKey || event.ctrlKey || event.altKey || looking(event)) return;
            if (event.target && event.target.closest && event.target.closest('.photo-album, .external-input')) return;
            if (event.key.length === 1 || ['Backspace', 'Delete', 'Enter'].indexOf(event.key) >= 0) markTouched(entry);
        };
        var controlClick = function (event) {
            if (event.isTrusted === false) return;
            var selector = '.layui-form-checkbox, .layui-form-radio, .layui-form-switch, xm-select .xm-option, .widget-add-control, .widget-remove-control, .attribute-add-control, .image-render input[type="file"], .file-render input[type="file"]';
            if (event.target.closest(selector)) markTouched(entry);
        };
        var captureBaseline = function () {
            if (entry.closing || entry.touched || entry.handled) return;
            var fingerprint = formFingerprint(entry);
            if (fingerprint !== null) entry.baseline = fingerprint;
        };
        var firstTouch = function (event) {
            if (event.isTrusted === false || entry.handled || !event.target.closest('.layui-layer-content, .admin-mobile-overlay__body')) return;
            captureBaseline();
            entry.handled = true;
        };
        entry.element.addEventListener('pointerdown', firstTouch, true);
        entry.element.addEventListener('keydown', firstTouch, true);
        entry.element.addEventListener('input', userChange, true);
        entry.element.addEventListener('change', userChange, true);
        entry.element.addEventListener('cut', userChange, true);
        entry.element.addEventListener('paste', userChange, true);
        entry.element.addEventListener('drop', userChange, true);
        entry.element.addEventListener('keydown', editorKey, true);
        entry.element.addEventListener('click', controlClick, true);
        entry.cleanups.push(function () {
            entry.element.removeEventListener('input', userChange, true);
            entry.element.removeEventListener('change', userChange, true);
            entry.element.removeEventListener('cut', userChange, true);
            entry.element.removeEventListener('paste', userChange, true);
            entry.element.removeEventListener('drop', userChange, true);
            entry.element.removeEventListener('keydown', editorKey, true);
            entry.element.removeEventListener('click', controlClick, true);
            entry.element.removeEventListener('pointerdown', firstTouch, true);
            entry.element.removeEventListener('keydown', firstTouch, true);
        });
        captureBaseline();
        [250, 1000].forEach(function (delay) {
            var timer = window.setTimeout(captureBaseline, delay);
            entry.cleanups.push(function () { window.clearTimeout(timer); });
        });
    }

    /** The second half of a double tap was meant for what was there before the window came */
    function settleTaps(entry) {
        var opened = Date.now();
        var swallow = function (event) {
            // A press of the keyboard has no detail
            if (!event.detail || Date.now() - opened > 350) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        [entry.element, entry.kind === 'sheet' ? backdrop : document.getElementById('layui-layer-shade' + entry.index)].filter(Boolean).forEach(function (part) {
            ['mousedown', 'click'].forEach(function (type) {
                part.addEventListener(type, swallow, true);
                entry.cleanups.push(function () { part.removeEventListener(type, swallow, true); });
            });
        });
    }

    function confirmDiscard(entry) {
        if (!entryIsDirty(entry)) return Promise.resolve(true);
        if (entry.confirmPromise) return entry.confirmPromise;
        if (entry.element && entry.element.contains(document.activeElement) && typeof document.activeElement.blur === 'function') document.activeElement.blur();
        entry.confirming = true;
        syncModalState();
        var result;
        if (window.Swal && typeof window.Swal.fire === 'function') {
            result = window.Swal.fire({
                title: i18n('放弃未保存的修改？'),
                text: i18n('当前表单还有未保存的内容。'),
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: i18n('放弃修改'),
                cancelButtonText: i18n('继续编辑'),
                reverseButtons: true,
                focusCancel: true,
                allowOutsideClick: false,
                allowEscapeKey: false
            }).then(function (answer) { return answer.isConfirmed === true || answer.value === true; });
        } else {
            result = Promise.resolve(window.confirm(i18n('当前表单还有未保存的内容，确定放弃修改吗？')));
        }
        entry.confirmPromise = result.then(function (confirmed) {
            entry.confirming = false;
            entry.confirmPromise = null;
            syncModalState();
            return confirmed;
        }, function () {
            entry.confirming = false;
            entry.confirmPromise = null;
            syncModalState();
            return false;
        });
        return entry.confirmPromise;
    }

    function requestPopupClose(entry, options) {
        options = options || {};
        if (!entry || entry.closing) return false;
        confirmDiscard(entry).then(function (confirmed) {
            if (!confirmed || entry.closing) {
                if (!confirmed) focusEntry(entry);
                return;
            }
            entry.discarded = true;
            if (options.historyWasPopped) entry.closedByHistory = true;
            window.layer.close(entry.index);
        });
        return true;
    }

    function requestSheetClose(entry, options) {
        options = options || {};
        if (!entry || entry.closing) return false;
        if (options.force) {
            entry.forceClose = true;
            entry.discarded = true;
            return finalize(entry, options);
        }
        confirmDiscard(entry).then(function (confirmed) {
            if (!confirmed || entry.closing) {
                if (!confirmed) focusEntry(entry);
                return;
            }
            entry.discarded = true;
            finalize(entry, options);
        });
        return true;
    }

    function closeTop(options) {
        options = options || {};
        if (!options.force && closeTransientInput()) return true;
        var entry = topEntry();
        if (!entry) return false;
        if (entry.kind === 'popup') {
            if (options.force) {
                entry.forceClose = true;
                entry.silentHistory = !!options.silentHistory;
                window.layer.close(entry.index);
            } else {
                requestPopupClose(entry, options);
            }
            return true;
        }
        return requestSheetClose(entry, options);
    }

    function historyDepth() {
        return allEntries(false).filter(function (entry) { return entry.historyPushed; }).length;
    }

    function dismissAllThen(action) {
        if (navigationPending) return;
        navigationPending = true;
        var entry = topEntry();
        var dirtyEntry = allEntries(false).slice().sort(function (left, right) { return right.order - left.order; }).find(entryIsDirty);
        // A temporary action Sheet may sit above a dirty form. Confirm the
        // actual form before closing the complete stack, while keeping focus on
        // the visible top layer if the user cancels.
        confirmDiscard(dirtyEntry || entry).then(function (confirmed) {
            if (!confirmed) {
                navigationPending = false;
                focusEntry(entry);
                return;
            }
            var depth = historyDepth();
            allEntries(false).forEach(function (item) { item.discarded = true; item.forceClose = true; });
            Promise.resolve(api.closeAll({silentHistory: true, preserveHistory: true})).then(function () {
                rewindHistory(depth, function () {
                    navigationPending = false;
                    action();
                });
            });
        });
    }

    function runAfterSheetClose(action, event) {
        var entry = topEntry();
        if (!entry) {
            action(event);
            return;
        }
        confirmDiscard(entry).then(function (confirmed) {
            if (!confirmed) return;
            var shouldRewind = entry.historyPushed && historyMatches(entry);
            entry.discarded = true;
            entry.forceClose = true;
            if (entry.kind === 'popup') {
                entry.silentHistory = true;
                window.layer.close(entry.index);
                if (shouldRewind) rewindHistory(1, function () { action(event); });
                else action(event);
            } else {
                finalize(entry, {
                    silentHistory: true,
                    afterClose: function () {
                        if (shouldRewind) rewindHistory(1, function () { action(event); });
                        else action(event);
                    }
                });
            }
        });
    }

    function sheetButton(className, icon, label) {
        var button = api.ui.element('button', 'admin-mobile-round admin-mobile-glass' + (className ? ' ' + className : ''));
        button.type = 'button';
        button.setAttribute('aria-label', label);
        button.appendChild(icon ? api.iconNode(icon) : document.createTextNode(label));
        return button;
    }

    /** Other buttons at the top right share one capsule: [{icon, label, run(sheet, event), menu, danger, disabled}] */
    function actionPill(actions, handle) {
        var pill = api.ui.element('span', 'admin-mobile-pill admin-mobile-glass');
        actions.forEach(function (action) {
            var button = api.ui.element('button', '', api.iconNode(action.icon || 'more', '', action.label));
            button.type = 'button';
            button.setAttribute('aria-label', action.label || i18n('更多操作'));
            button.disabled = !!action.disabled;
            if (action.menu) button.setAttribute('aria-haspopup', 'menu');
            button.addEventListener('click', function (event) {
                var menu = typeof action.menu === 'function' ? action.menu(handle) : action.menu;
                if (Array.isArray(menu)) api.openActions({id: 'sheet-menu', actions: menu, anchor: button});
                else if (typeof action.run === 'function') action.run(handle, event);
            });
            pill.appendChild(button);
        });
        return pill;
    }

    /** The tinted button at the top right: a tick for "done", or a short word */
    function primaryButton(primary, handle) {
        var button = sheetButton('is-primary' + (primary.danger ? ' is-danger' : '') + (primary.icon === false ? ' is-text' : ''), primary.icon === false ? '' : primary.icon || 'check', primary.label || i18n('完成'));
        button.disabled = !!primary.disabled;
        button.addEventListener('click', function (event) {
            if (button.getAttribute('aria-busy') !== 'true') primary.run(handle, event);
        });
        return button;
    }

    function sheetMarkup(options, id, titleId) {
        var overlay = document.createElement('section');
        overlay.className = ['admin-mobile-overlay', options.page ? 'admin-mobile-overlay--page' : (options.fullScreen ? 'admin-mobile-overlay--task' : ''), options.hero ? 'has-hero' : '', options.className || ''].filter(Boolean).join(' ');
        overlay.setAttribute('data-admin-mobile-overlay', id);
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', titleId);
        overlay.setAttribute('tabindex', '-1');

        var title = api.ui.element('strong', '', options.title ? api.ui.known(String(options.title)) : i18n('操作'));
        title.id = titleId;
        var heading = api.ui.element('div', '', [title, options.subtitle ? api.ui.element('small', '', api.ui.known(String(options.subtitle))) : null]);
        if (options.headerContent) {
            heading.textContent = '';
            renderContent(heading, options.headerContent);
            var customTitle = heading.querySelector('[data-admin-mobile-overlay-title], strong');
            if (customTitle) customTitle.id = titleId;
        }
        var close = options.page ? sheetButton('', 'back', i18n('返回')) : sheetButton('', 'close', i18n('关闭'));
        close.setAttribute('data-admin-mobile-overlay-close', '');
        if (!options.page) overlay.appendChild(api.ui.element('div', 'admin-mobile-overlay__handle'));
        overlay.appendChild(api.ui.element('header', 'admin-mobile-overlay__head', [close, heading]));
        var body = api.ui.element('div', 'admin-mobile-overlay__body');
        renderContent(body, options.content);
        overlay.appendChild(body);
        var footer = api.ui.element('footer', 'admin-mobile-overlay__foot');
        footer.hidden = !options.footer;
        if (options.footer) renderContent(footer, options.footer);
        overlay.appendChild(footer);
        return overlay;
    }

    /** The header grows with a taller custom heading, and the content starts below it */
    function fitHeader(overlay) {
        var heading = overlay.querySelector('.admin-mobile-overlay__head > div');
        if (heading && heading.offsetHeight > 48 && !overlay.classList.contains('admin-mobile-overlay--page')) overlay.style.setProperty('--head', heading.offsetHeight + 28 + 'px');
    }

    /**
     * {id, title, subtitle, content, footer, headerContent, fullScreen, className, shadeClose, guardUnsaved, onClose,
     *  primary: {label, icon, run(sheet), danger, disabled}, actions: [{icon, label, run(sheet) | menu}], menu, present(overlay)}
     * page: true pushes a full page in from the right with a back button. hero: true: the content opens with its own large
     * heading, so the title in the bar waits until that has scrolled away
     */
    function openSheet(options) {
        if (!api.isEnabled() || !ensure()) return false;
        if (typeof options === 'string') options = {id: options};
        options = options || {};
        var existing = stack.find(function (entry) { return entry.id === options.id && !entry.closing; });
        var replaceHistory = !!(existing && historyMatches(existing));
        if (existing) finalize(existing, {silentHistory: true});
        var id = options.id || ('sheet-' + (++token));
        var overlayToken = 'admin-mobile-' + Date.now() + '-' + (++token);
        var overlay = sheetMarkup(options, id, overlayToken + '-title');
        var previousFocus = document.activeElement;
        host.appendChild(overlay);
        overlay.focus({preventScroll: true});
        var entry = {
            id: id,
            kind: 'sheet',
            menu: !!options.menu,
            page: !!options.page,
            token: overlayToken,
            order: ++token,
            element: overlay,
            focus: previousFocus,
            onClose: options.onClose,
            shadeClose: options.shadeClose !== false,
            fullScreen: !!options.fullScreen,
            guardUnsaved: options.guardUnsaved === true,
            baseline: null,
            touched: false,
            cleanups: []
        };
        var handle = {
            handled: true,
            id: id,
            element: overlay,
            close: function () { return requestSheetClose(entry); },
            commit: function () { entry.discarded = true; return finalize(entry); }
        };
        var trail = [];
        if (options.actions && options.actions.length) trail.push(actionPill(options.actions, handle));
        if (options.primary && typeof options.primary.run === 'function') {
            handle.primary = primaryButton(options.primary, handle);
            trail.push(handle.primary);
        }
        if (trail.length) overlay.querySelector('.admin-mobile-overlay__head').appendChild(api.ui.element('div', 'admin-mobile-overlay__trail', trail));
        fitHeader(overlay);
        stack.push(entry);
        entry.cleanups.push(api.motion.watchScroll(overlay, overlay.querySelector('.admin-mobile-overlay__body'), options.hero ? 96 : 0));
        if (!entry.menu && !options.page) {
            entry.stopDragging = api.motion.dragToDismiss(overlay, {
                header: '.admin-mobile-overlay__handle, .admin-mobile-overlay__head',
                body: '.admin-mobile-overlay__body',
                enabled: function () { return !entry.closing && topEntry() === entry; },
                before: closeTransientInput,
                dirty: function () { return entryIsDirty(entry); },
                close: function () { requestSheetClose(entry); }
            });
            entry.cleanups.push(function () { entry.stopDragging.unbind(); entry.stopDragging = null; });
        }
        settleTaps(entry);
        setupDirtyTracking(entry);
        syncModalState();
        if (typeof options.present === 'function') options.present(overlay);
        entry.frame = window.requestAnimationFrame(function () {
            if (document.contains(overlay)) overlay.classList.add('is-open');
        });
        entry.cleanups.push(function () { window.cancelAnimationFrame(entry.frame); });
        pushHistory(entry, replaceHistory);
        focusEntry(entry);
        api.emit('admin:mobile:overlayopen', {id: id, element: overlay});
        return handle;
    }

    /* Form dialogs live in layer windows; popup.js builds them and reports here */

    function popupEntry(properties) {
        return Object.assign({
            index: null,
            kind: 'popup',
            token: 'admin-mobile-popup-' + Date.now() + '-' + (++token),
            order: ++token,
            element: null,
            focus: document.activeElement,
            guardUnsaved: false,
            baseline: null,
            touched: false,
            closedByHistory: false,
            silentHistory: false,
            cleanups: []
        }, properties);
    }

    function popupOpened(entry, element, index) {
        entry.element = element;
        entry.index = index;
        popupStack.push(entry);
        syncModalState();
        pushHistory(entry, false);
        settleTaps(entry);
        setupDirtyTracking(entry);
        focusEntry(entry);
    }

    function popupClosed(entry, afterHistory) {
        var wasTop = topEntry() === entry;
        entry.closing = true;
        var index = popupStack.indexOf(entry);
        if (index >= 0) popupStack.splice(index, 1);
        cleanupEntry(entry);
        if (!entry.closedByHistory && !entry.silentHistory && historyMatches(entry)) {
            ignoreNextPopstate();
            window.history.back();
        }
        if (typeof afterHistory === 'function') afterHistory();
        syncModalState();
        restoreFocus(entry, wasTop);
    }

    function handleClick(event) {
        var close = event.target.closest('[data-admin-mobile-overlay-close]');
        if (close) {
            event.preventDefault();
            closeTop();
            return;
        }
        if (event.target === backdrop) {
            var entry = topEntry();
            if (entry && entry.kind === 'sheet' && entry.shadeClose) closeTop();
        }
    }

    function handleNavigationClick(event) {
        if (event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        var link = event.target.closest && event.target.closest('a[href]');
        var entry = topEntry();
        if (!link || !entry || !entry.element || !entry.element.contains(link)) return;
        if (link.hasAttribute('download') || link.target === '_blank' || link.hasAttribute('data-admin-mobile-logout') || link.closest('.layui-layer-btn, .layui-layer-setwin')) return;
        var raw = link.getAttribute('href') || '';
        if (!raw || raw.charAt(0) === '#' || /^javascript:/i.test(raw)) return;
        var url;
        try { url = new URL(link.href, window.location.href); } catch (error) { return; }
        event.preventDefault();
        event.stopImmediatePropagation();
        dismissAllThen(function () {
            if (url.origin === window.location.origin && typeof api.navigate === 'function') api.navigate(url.pathname + url.search + url.hash);
            else window.location.href = url.href;
        });
    }

    function handleFocusIn(event) {
        if (editable(event.target)) lastEditableFocus = event.target;
    }

    function handleKey(event) {
        if (document.querySelector('.swal2-container.swal2-backdrop-show, .swal2-container.swal2-shown')) return;
        var entry = topEntry();
        if (!entry) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            closeTop();
            return;
        }
        if (event.key !== 'Tab' || !entry.element) return;
        if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.layui-laydate, .layui-treeSelect-body, .select2-container--open, xm-select > .xm-body')) return;
        var items = focusables(entry.element);
        if (!items.length) {
            event.preventDefault();
            focusEntry(entry);
            return;
        }
        var first = items[0], last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || !entry.element.contains(document.activeElement))) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !entry.element.contains(document.activeElement))) {
            event.preventDefault();
            first.focus();
        }
    }

    function handlePopstate(event) {
        if (consumeIgnoredPopstate()) return;
        var entry = topEntry();
        if (!entry) return;
        if (entry.confirming) {
            restorePoppedHistory(entry);
            return;
        }
        if (entry.kind === 'popup') {
            if (entryIsDirty(entry)) {
                restorePoppedHistory(entry);
                requestPopupClose(entry);
            } else {
                entry.closedByHistory = true;
                entry.forceClose = true;
                window.layer.close(entry.index);
            }
            return;
        }
        if (entryIsDirty(entry)) {
            restorePoppedHistory(entry);
            requestSheetClose(entry);
        } else {
            // The browser already slid the page away under the finger
            finalize(entry, {silentHistory: true, instant: !!(event && event.hasUAVisualTransition)});
        }
    }

    function handleBeforeUnload(event) {
        var entry = topEntry();
        if (!entryIsDirty(entry)) return;
        event.preventDefault();
        event.returnValue = '';
    }

    api.openSheet = openSheet;
    api.dismissAllThen = dismissAllThen;
    api.closeTop = closeTop;
    api.closeAll = function (options) {
        options = options || {};
        var silent = options.silentHistory !== false;
        var pending = [];
        var closingSheetTokens = stack.map(function (entry) { return entry.token; });
        var closingPopupTokens = popupStack.map(function (entry) { return entry.token; });
        if (window.history.state && window.history.state.adminMobileOverlay && closingSheetTokens.indexOf(window.history.state.adminMobileOverlay) < 0) {
            closingSheetTokens.push(window.history.state.adminMobileOverlay);
        }
        if (window.history.state && window.history.state.adminMobilePopup && closingPopupTokens.indexOf(window.history.state.adminMobilePopup) < 0) {
            closingPopupTokens.push(window.history.state.adminMobilePopup);
        }
        popupStack.slice().reverse().forEach(function (popup) {
            if (popup.closing) {
                if (silent) popup.silentHistory = true;
                return;
            }
            popup.forceClose = true;
            popup.discarded = true;
            popup.silentHistory = silent;
            popup.closing = true;
            window.layer.close(popup.index);
        });
        stack.slice().reverse().forEach(function (entry) {
            entry.forceClose = true;
            entry.discarded = true;
            finalize(entry, {silentHistory: silent});
            if (entry.closePromise) pending.push(entry.closePromise);
        });
        syncModalState();
        var completion = Promise.all(pending);
        if (silent && !options.preserveHistory) {
            completion.then(function () {
                if (!window.history.state) return;
                var state = Object.assign({}, window.history.state);
                var changed = false;
                if (closingSheetTokens.indexOf(state.adminMobileOverlay) >= 0) {
                    delete state.adminMobileOverlay;
                    changed = true;
                }
                if (closingPopupTokens.indexOf(state.adminMobilePopup) >= 0) {
                    delete state.adminMobilePopup;
                    changed = true;
                }
                if (changed) window.history.replaceState(state, '', window.location.href);
            });
        }
        return completion;
    };
    api.overlay = {
        hasOpenEntries: function () { return allEntries(false).length > 0; },
        historyDepth: historyDepth,
        settled: settled,
        closeTransientInput: closeTransientInput,
        runAfterClose: runAfterSheetClose,
        popup: {entry: popupEntry, opened: popupOpened, closed: popupClosed, requestClose: requestPopupClose},
        mount: function () {
            if (!ensure() || mounted) return;
            mounted = true;
            document.addEventListener('keydown', handleKey);
            document.addEventListener('focusin', handleFocusIn, true);
            document.addEventListener('click', handleNavigationClick, true);
            window.addEventListener('popstate', handlePopstate);
            window.addEventListener('beforeunload', handleBeforeUnload);
            rootElement.addEventListener('click', handleClick);
        },
        closeAll: api.closeAll,
        unmount: function () {
            var completion = api.closeAll({silentHistory: true});
            if (!mounted) return;
            mounted = false;
            document.removeEventListener('keydown', handleKey);
            document.removeEventListener('focusin', handleFocusIn, true);
            document.removeEventListener('click', handleNavigationClick, true);
            window.removeEventListener('popstate', handlePopstate);
            window.removeEventListener('beforeunload', handleBeforeUnload);
            if (rootElement) rootElement.removeEventListener('click', handleClick);
            Promise.resolve(completion).then(function () {
                Array.from(inertRecords.keys()).forEach(function (element) { setManagedInert(element, false); });
                if (host) host.style.removeProperty('z-index');
                if (backdrop) backdrop.style.removeProperty('z-index');
            });
        }
    };
}(window, document));
