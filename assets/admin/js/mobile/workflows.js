(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;

    function profile(role, options) {
        return Object.assign({
            role: role,
            navigation: true,
            pageActions: false,
            forms: false,
            charts: false,
            table: false,
            longTask: false
        }, options || {});
    }

    /*
     * Every named recipe workflow has an explicit profile. Profiles only arrange
     * existing controls and callbacks; business requests remain owned by the
     * page controller and the shared Table/Form components.
     */
    var WORKFLOW_PROFILES = Object.freeze({
        'authentication': profile('authentication', {navigation: false, pageActions: true, forms: true}),
        'dashboard': profile('analytics-dashboard', {navigation: false, charts: true}),
        'user-management': profile('member-operations', {table: true}),
        'ticket-management': profile('ticket-operations', {table: true, longTask: true}),
        'message-management': profile('message-operations', {table: true}),
        'group-management': profile('group-operations', {table: true}),
        'cash-review': profile('cash-review', {table: true, longTask: true}),
        'category-management': profile('category-operations', {table: true}),
        'commodity-management': profile('catalog-operations', {table: true, longTask: true}),
        'card-inventory': profile('inventory-operations', {table: true, longTask: true}),
        'order-management': profile('order-operations', {table: true, longTask: true}),
        'settings-form': profile('configuration-task', {pageActions: true, forms: true}),
        'document-navigation': profile('document-navigation', {pageActions: true}),
        'personal-settings': profile('personal-settings', {pageActions: true, forms: true, longTask: true}),
        'plugin-management': profile('plugin-operations', {table: true, longTask: true}),
        'payment-management': profile('payment-operations', {table: true, longTask: true}),
        'payment-plugin-management': profile('payment-plugin-operations', {table: true, longTask: true}),
        'file-management': profile('file-operations', {table: true, longTask: true}),
        'manager-management': profile('manager-operations', {table: true}),
        'application-store': profile('store-connection-operations', {table: true, longTask: true}),
        'owned-applications': profile('owned-application-operations', {table: true, longTask: true}),
        'developer-applications': profile('developer-application-operations', {table: true, longTask: true}),
        'supply-market': profile('supply-market-operations', {table: true, longTask: true}),
        'supply-market-form': profile('supply-market-publishing', {pageActions: true, forms: true, longTask: true}),
        'third-dock-site': profile('third-dock-site-operations', {table: true, longTask: true}),
        'third-dock-category': profile('third-dock-category-operations', {table: true, longTask: true}),
        'third-dock-product': profile('third-dock-product-operations', {table: true, longTask: true}),
        'third-dock-rule': profile('third-dock-rule-operations', {table: true, longTask: true})
    });

    var PAGE_TYPE_PROFILES = Object.freeze({
        'auth': profile('authentication', {navigation: false, pageActions: true, forms: true}),
        'dashboard': profile('analytics-dashboard', {navigation: false, charts: true}),
        'settings': profile('configuration-task', {pageActions: true, forms: true}),
        'document': profile('document-navigation', {pageActions: true}),
        'form': profile('form-task', {pageActions: true, forms: true, longTask: true}),
        'list': profile('record-list', {table: true}),
        'segmented-list': profile('segmented-record-list', {table: true}),
        'tree-list': profile('tree-record-list', {table: true}),
        'catalog-list': profile('catalog-record-list', {table: true}),
        'inventory-list': profile('inventory-record-list', {table: true}),
        'order-list': profile('order-record-list', {table: true, longTask: true}),
        'media-list': profile('media-record-list', {table: true, longTask: true}),
        'audit-list': profile('audit-record-list', {table: true}),
        'store-list': profile('store-record-list', {table: true, longTask: true}),
        'mapping-list': profile('mapping-record-list', {table: true, longTask: true})
    });

    var ACTION = /保存|储存|儲存|提交|确认修改|發佈|发布|添加|新增|新建|创建|建立|测试|測試|上传|上傳|设置|設定|配置|同步|安装|安裝|卸载|解除安裝|更新|升级|升級|导入|匯入|导出|匯出|下载|下載|刷新|重新整理|生成|產生|绑定|綁定|解绑|解綁|启用|啟用|停用|停止|禁用|删除|刪除|移除|驳回|駁回|拒绝|拒絕|清理|清空|注销|註銷|退出|登出|结算|結算|迁移|遷移|采集|採集|拉取|重试|重試|重建|开始|開始|执行|執行|处理|處理|审核|審核|接入|克隆|扫描|掃描|追加|作成|同期|送信|実行|処理|削除|停止|更新|\b(?:save|submit|add|new|create|test|upload|publish|settings?|configure|sync|install|uninstall|update|upgrade|import|export|download|refresh|reload|generate|bind|unbind|enable|disable|clear|clean|delete|remove|reject|stop|log ?out|retry|rebuild|start|run|process|scan)\b/i;
    var SAVE = /保存|储存|儲存|提交|发布|發佈|\b(?:save|submit|publish)\b/i;
    var BUSY = /处理中|處理中|正在|加载中|載入中|同步中|上传中|上傳中|提交中|安装中|安裝中|更新中|请稍候|請稍候|処理中|\b(?:processing|loading|syncing|uploading|installing|updating)\b/i;
    var DANGER = /删除|刪除|移除|清理|清空|卸载|解除安裝|解绑|解綁|驳回|駁回|拒绝|拒絕|禁用|停用|停止|注销|註銷|退出|登出|削除|クリア|無効|解除|\b(?:delete|remove|clear|clean|uninstall|unbind|reject|disable|stop|log ?out)\b/i;
    var RUN = /立即|执行|執行|运行|運行|开始|開始|実行|\b(?:run|start)\b/i;
    // Glyphs that say as much as their label. Other actions keep their word while it is short
    var CLEAR_ICONS = ['plus', 'gear', 'upload', 'download', 'filter', 'search'];
    var BUTTONS = 'button, input[type="button"], input[type="submit"], a[href][class*="btn"], [role="button"], label';
    // Parts of a page whose buttons only make sense where they are
    var LOCAL = /(?:^|[-_])(?:note|notice|alert|tips?|empty|pager|pagination|tabs?|tablist|seg(?:s|ment|mented)?|filters?|search|banner|chips?|menu|dropdown)(?:$|[-_])/i;
    var MARKED_LOCAL = '[data-admin-mobile-action-placement="inline"], [data-admin-mobile-native-action-bar], [data-admin-mobile-local-actions]';
    var LOCAL_PARTS = MARKED_LOCAL + ', table, li, .bootstrap-table, .row, .form-group, .input-group, .layui-form-item, [role="tablist"], .admin-mobile-shell, .admin-mobile-heading, .admin-mobile-view, .layui-layer, .modal';
    var TAB_BARS = '.nav-tabs, .nav-pills, [role="tablist"], .layui-tab-title';
    var TABS = '.nav-tabs .nav-link, .nav-tabs button, .nav-pills [role="tab"], [role="tablist"] [role="tab"], .layui-tab-title > li';
    var SELECTED = /(?:^|\s)(?:active|on|current|selected|layui-this|is-(?:active|on|current|selected)|[\w-]+--(?:active|on|current|selected))(?:\s|$)/;
    var PAGE_HISTORY_GUARD_KEY = 'adminMobilePageGuard';
    var activeSession = null;

    function safeName(value) {
        return String(value || 'generic').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'generic';
    }

    function plainText(value) {
        var template = document.createElement('template');
        template.innerHTML = value == null ? '' : String(value);
        return (template.content.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function wide(text) {
        return Array.from(text).reduce(function (total, character) { return total + (character.charCodeAt(0) > 255 ? 2 : 1); }, 0);
    }

    function labelOf(control) {
        if (control.matches('label')) {
            var row = control.closest('.row, .form-group');
            var name = row && row.querySelector('.col-form-label, [data-field-label]');
            name = name && plainText(name.textContent).replace(/[：:]$/, '');
            return name || plainText(control.getAttribute('aria-label') || control.getAttribute('title')) || i18n('上传文件');
        }
        var clone = control.cloneNode(true);
        clone.querySelectorAll('i, svg, .material-icons, .material-icons-outlined, [aria-hidden="true"], [hidden], [class*="badge"]').forEach(function (node) { node.remove(); });
        return plainText(clone.textContent || control.value || control.getAttribute('aria-label') || control.getAttribute('data-title') || control.getAttribute('title'));
    }

    function visible(control) {
        if (!control.isConnected || control.closest('[hidden]')) return false;
        return control.getClientRects().length > 0 && window.getComputedStyle(control).visibility !== 'hidden';
    }

    function isDisabled(control) {
        return control.disabled === true || control.getAttribute('aria-disabled') === 'true' || control.classList.contains('disabled');
    }

    function isBusy(control) {
        return control.getAttribute('aria-busy') === 'true' || !!control.querySelector('.fa-spin, .spinner-border, .spinner-grow') || BUSY.test(labelOf(control));
    }

    function isSelected(node) {
        return SELECTED.test(node.className) || /^(?:page|true|location)$/.test(node.getAttribute('aria-current') || '') || ['aria-selected', 'aria-pressed', 'aria-checked'].some(function (name) { return node.getAttribute(name) === 'true'; });
    }

    function behaviorFor(recipe) {
        if (recipe && recipe.workflow && WORKFLOW_PROFILES[recipe.workflow]) return WORKFLOW_PROFILES[recipe.workflow];
        return PAGE_TYPE_PROFILES[(recipe && recipe.pageType) || ''] || profile('generic-page', {pageActions: true});
    }

    function pageRoot() {
        return document.getElementById('pjax-container') || document.getElementById('app') || document.querySelector('main') || document.body;
    }

    function addCleanup(session, cleanup, pageOnly) {
        (pageOnly ? session.pageCleanups : session.cleanups).push(cleanup);
        return cleanup;
    }

    function bind(session, target, type, handler, options, pageOnly) {
        if (!target || !target.addEventListener) return;
        target.addEventListener(type, handler, options);
        addCleanup(session, function () { target.removeEventListener(type, handler, options); }, pageOnly);
    }

    function rememberAttribute(session, node, name, value) {
        if (!node) return;
        var existing = session.marks.find(function (mark) { return mark.node === node && mark.type === 'attribute' && mark.name === name; });
        if (!existing) {
            existing = {node: node, type: 'attribute', name: name, had: node.hasAttribute(name), value: node.getAttribute(name)};
            session.marks.push(existing);
        }
        if (value === null || value === undefined) node.removeAttribute(name); else node.setAttribute(name, String(value));
    }

    function rememberClass(session, node, name) {
        if (!node || node.classList.contains(name)) return;
        node.classList.add(name);
        session.marks.push({node: node, type: 'class', name: name});
    }

    function restoreMarks(session) {
        session.marks.splice(0).reverse().forEach(function (mark) {
            if (!mark.node) return;
            if (mark.type === 'class') mark.node.classList.remove(mark.name);
            else if (mark.had) mark.node.setAttribute(mark.name, mark.value);
            else mark.node.removeAttribute(mark.name);
        });
    }

    /** Takes a control or a bar off the page while its function shows elsewhere */
    function conceal(records, node, marker, owner) {
        if (records.some(function (record) { return record.node === node; })) return;
        records.push({node: node, marker: marker, hidden: node.hasAttribute('hidden')});
        node.setAttribute(marker, owner);
        node.setAttribute('hidden', '');
    }

    function reveal(records, keep) {
        records.splice(0).reverse().forEach(function (record) {
            if (record.node === keep) {
                records.push(record);
                return;
            }
            record.node.removeAttribute(record.marker);
            if (!record.hidden) record.node.removeAttribute('hidden');
        });
    }

    /* Unsaved forms */

    function pageGuardForms(session) {
        if (!session || !session.root || !session.behavior || !session.behavior.forms) return [];
        return Array.from(session.root.querySelectorAll('form')).filter(function (form) {
            if (form.closest('[data-admin-mobile-overlay-host], .layui-layer, .modal, .admin-mobile-native-search')) return false;
            return form.id === 'data-form' || form.hasAttribute('data-admin-mobile-guard-unsaved');
        });
    }

    function formRowIsVisible(row) {
        if (!row || !row.isConnected || row.hidden) return false;
        var style = window.getComputedStyle ? window.getComputedStyle(row) : null;
        return !style || (style.display !== 'none' && style.visibility !== 'hidden');
    }

    function formRowLabel(row) {
        var label = row && row.querySelector(':scope > label.col-form-label, :scope > [data-field-label]');
        return plainText(label && label.textContent).replace(/[（(].*$/, '').replace(/[：:]$/, '').trim();
    }

    function formRowControls(row) {
        return Array.from(row.querySelectorAll('input:not([type="hidden"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([type="reset"]), select, textarea'));
    }

    function clearFormFieldError(row) {
        if (row.classList.contains('admin-mobile-field')) api.fields.clearError(row);
        row.classList.remove('admin-mobile-form-field-error');
        row.querySelectorAll('[aria-invalid="true"]').forEach(function (control) { control.removeAttribute('aria-invalid'); });
    }

    function invalidFormField(form, serverMessage) {
        if (!form) return null;
        var rows = Array.from(form.querySelectorAll('.row.mb-6')).filter(formRowIsVisible);
        var messageText = plainText(serverMessage || '').toLowerCase();
        var compactMessage = messageText.replace(/[\s：:()（）_-]+/g, '');
        var matchedByMessage = null;
        var requiredFallback = null;
        for (var index = 0; index < rows.length; index += 1) {
            var row = rows[index];
            var controls = formRowControls(row);
            if (!controls.length) continue;
            var label = formRowLabel(row);
            var compactLabel = label.toLowerCase().replace(/[\s：:()（）_-]+/g, '').replace(/配置$/, '');
            if (messageText && (compactLabel && compactMessage.indexOf(compactLabel) >= 0 || controls.some(function (control) { return control.name && messageText.indexOf(String(control.name).toLowerCase()) >= 0; }))) {
                matchedByMessage = {row: row, control: controls[0], label: label};
            }
            var nativeInvalid = controls.find(function (control) { return control.validity && control.validity.valid === false; });
            if (nativeInvalid) return {row: row, control: nativeInvalid, label: label};
            var labelNode = row.querySelector(':scope > label.col-form-label.required, :scope > [data-field-label].required');
            if (!labelNode) continue;
            var checks = controls.filter(function (control) { return control.type === 'checkbox' || control.type === 'radio'; });
            if (checks.length === controls.length) {
                if (!row.querySelector('.form-switch') && !checks.some(function (control) { return control.checked; })) return {row: row, control: checks[0], label: label};
                continue;
            }
            var values = controls.filter(function (control) { return control.type !== 'checkbox' && control.type !== 'radio'; });
            var blankValue = values.find(function (control) { return String(control.value == null ? '' : control.value).trim() === ''; });
            if (!requiredFallback && blankValue) requiredFallback = {row: row, control: blankValue, label: label};
            var empty = values.find(function (control) {
                if (control.type === 'password' && /保留/.test(control.getAttribute('placeholder') || '')) return false;
                return String(control.value == null ? '' : control.value).trim() === '';
            });
            if (empty) return {row: row, control: empty, label: label};
        }
        return matchedByMessage || (/(?:配置不完整|尚未配置|必填|不能为空)/.test(messageText) ? requiredFallback : null);
    }

    /** The browser checks more than whether something was written */
    function validityMessage(control) {
        var state = control.validity || {};
        if (state.rangeOverflow) return i18n('不能大于 {value}').replace('{value}', control.max);
        if (state.rangeUnderflow) return i18n('不能小于 {value}').replace('{value}', control.min);
        if (state.badInput || state.typeMismatch || state.patternMismatch || state.stepMismatch) return i18n('格式不正确');
        return i18n('不能为空值');
    }

    /** The first value the form cannot be saved with comes into view, with the reason below it */
    function focusFormFieldError(form, serverMessage, announce) {
        if (!form) return true;
        form.querySelectorAll('.admin-mobile-form-field-error').forEach(clearFormFieldError);
        var invalid = invalidFormField(form, serverMessage);
        if (!invalid) return true;
        if (api.settings && typeof api.settings.reveal === 'function') api.settings.reveal(invalid.row);
        invalid.row.classList.add('admin-mobile-form-field-error');
        invalid.control.setAttribute('aria-invalid', 'true');
        if (invalid.row.classList.contains('admin-mobile-field')) api.fields.setError(invalid.row, plainText(serverMessage) || validityMessage(invalid.control));
        else if (announce !== false && window.layer && typeof window.layer.msg === 'function') window.layer.msg(i18n('请检查「') + (invalid.label || i18n('必填项')) + i18n('」'));
        invalid.row.scrollIntoView({block: 'center', behavior: api.motion.reduced() ? 'auto' : 'smooth'});
        window.setTimeout(function () {
            var select2 = invalid.control.nextElementSibling;
            var target = select2 && select2.classList.contains('select2-container') ? select2.querySelector('.select2-selection') : invalid.control;
            if (target && typeof target.focus === 'function') target.focus({preventScroll: true});
        }, 260);
        return false;
    }

    function pageIsDirty(session) {
        if (!session || session.leaveBypass) return false;
        return Array.from(session.formGuards.values()).some(function (guard) { return guard.dirty; });
    }

    function pageHistoryGuardMatches(session, state) {
        state = state === undefined ? window.history.state : state;
        return !!(session && state && state[PAGE_HISTORY_GUARD_KEY] === session.historyGuardToken);
    }

    function pageHistoryGuardState(session, baseState) {
        var state = Object.assign({}, baseState || {});
        state[PAGE_HISTORY_GUARD_KEY] = session.historyGuardToken;
        return state;
    }

    function overlayHistoryIsActive() {
        var overlay = api.overlay;
        return !!(
            overlay && typeof overlay.hasOpenEntries === 'function' && overlay.hasOpenEntries() &&
            window.history && window.history.state &&
            (window.history.state.adminMobileOverlay || window.history.state.adminMobilePopup)
        );
    }

    /** The current history entry belongs to a panel, also while that panel is on its way out */
    function panelHistoryIsCurrent() {
        var state = window.history && window.history.state;
        return !!(state && (state.adminMobileOverlay || state.adminMobilePopup));
    }

    /** Never above the entry of a panel: closing the panel would step over the guard. Its popstate comes back here */
    function armPageHistoryGuard(session) {
        if (
            !session || session !== activeSession || session.suspendHistoryGuard || session.leaveBypass ||
            session.historyGuardActive || session.historyGuardReleasing || !pageIsDirty(session) ||
            !window.history || typeof window.history.pushState !== 'function' || panelHistoryIsCurrent()
        ) return;
        try {
            session.historyGuardUrl = window.location.href;
            api.trail.put(pageHistoryGuardState(session, window.history.state));
            session.historyGuardActive = true;
            session.historyGuardRetired = false;
        } catch (error) { console.error(error); }
    }

    function finishPageHistoryRelease(session) {
        if (!session || !session.historyGuardReleasing) return;
        if (session.historyGuardReleaseTimer) window.clearTimeout(session.historyGuardReleaseTimer);
        session.historyGuardReleaseTimer = 0;
        session.historyGuardReleasing = false;
        session.historyGuardRetired = true;
        var action = session.historyGuardReleaseAction;
        session.historyGuardReleaseAction = null;
        if (typeof action === 'function') {
            try { action(); } catch (error) {
                session.leaveBypass = false;
                console.error(error);
            }
        }
        if (session === activeSession && pageIsDirty(session)) window.setTimeout(function () { armPageHistoryGuard(session); }, 0);
    }

    function releasePageHistoryGuard(session, action) {
        if (!session) {
            if (typeof action === 'function') action();
            return;
        }
        if (typeof action === 'function' && !session.historyGuardReleaseAction) session.historyGuardReleaseAction = action;
        if (session.historyGuardReleasing) return;
        if (!session.historyGuardActive) {
            var immediate = session.historyGuardReleaseAction;
            session.historyGuardReleaseAction = null;
            if (typeof immediate === 'function') immediate();
            return;
        }
        if (!pageHistoryGuardMatches(session)) {
            // An Overlay history entry is above the page sentinel. Let the
            // Overlay close first; its popstate will expose this sentinel.
            if (!action) session.historyGuardPendingRelease = true;
            else if (overlayHistoryIsActive() && typeof api.dismissAllThen === 'function') {
                // Keep the requested action owned by this release. The overlay
                // helper rewinds every live Sheet/Popup entry, then we can
                // retire the page sentinel exactly once before navigating.
                session.historyGuardReleaseAction = null;
                api.dismissAllThen(function () { releasePageHistoryGuard(session, action); });
            }
            else {
                session.historyGuardActive = false;
                var deferred = session.historyGuardReleaseAction;
                session.historyGuardReleaseAction = null;
                if (typeof deferred === 'function') deferred();
            }
            return;
        }
        session.historyGuardActive = false;
        session.historyGuardPendingRelease = false;
        session.historyGuardReleasing = true;
        window.history.back();
        session.historyGuardReleaseTimer = window.setTimeout(function () { finishPageHistoryRelease(session); }, 700);
    }

    function handlePagePopstate(event) {
        var session = activeSession;
        if (!session) return;
        if (session.historyGuardReleasing) {
            finishPageHistoryRelease(session);
            return;
        }
        if (pageHistoryGuardMatches(session, event.state)) {
            if (!session.historyGuardActive && session.historyGuardRetired) {
                window.history.back();
                return;
            }
            if (session.historyGuardPendingRelease && !pageIsDirty(session)) releasePageHistoryGuard(session);
            return;
        }
        if (!session.historyGuardActive) {
            armPageHistoryGuard(session);
            return;
        }
        if (!pageIsDirty(session) || session.leaveBypass) {
            session.historyGuardActive = false;
            return;
        }
        // Back moved from the same-URL sentinel to the real PJAX entry. Put a
        // single sentinel back before asking, so cancel leaves history intact.
        try {
            window.history.pushState(pageHistoryGuardState(session, event.state), '', session.historyGuardUrl || window.location.href);
        } catch (error) { console.error(error); }
        if (session.leavePromise) return;
        confirmPageLeave(session, function () { window.history.back(); });
    }

    function syncPageDirtyUi(session) {
        var dirty = pageIsDirty(session);
        document.documentElement.toggleAttribute('data-admin-mobile-page-dirty', dirty);
        if (session.suspendHistoryGuard) return;
        if (dirty) armPageHistoryGuard(session);
        else releasePageHistoryGuard(session);
    }

    function setPageFormDirty(session, form, dirty, revision) {
        var guard = session && session.formGuards.get(form);
        if (!guard) return;
        if (dirty) guard.revision += 1;
        if (!dirty && revision !== undefined && revision !== null && Number(revision) !== guard.revision) return;
        if (guard.dirty === dirty) return;
        guard.dirty = dirty;
        form.toggleAttribute('data-admin-mobile-form-dirty', dirty);
        syncPageDirtyUi(session);
    }

    function removePageFormGuard(session, form) {
        var guard = session.formGuards.get(form);
        if (!guard) return;
        guard.cleanups.splice(0).forEach(function (cleanup) {
            try { cleanup(); } catch (error) { console.error(error); }
        });
        form.removeAttribute('data-admin-mobile-form-dirty');
        session.formGuards.delete(form);
    }

    function clearPageFormGuards(session) {
        if (!session || !session.formGuards) return;
        Array.from(session.formGuards.keys()).forEach(function (form) { removePageFormGuard(session, form); });
        if (session.leaveResetTimer) window.clearTimeout(session.leaveResetTimer);
        session.leaveResetTimer = 0;
        session.leaveBypass = false;
        session.leavePromise = null;
        syncPageDirtyUi(session);
    }

    function addPageFormGuard(session, form) {
        if (session.formGuards.has(form)) return;
        var guard = {form: form, dirty: false, revision: 0, cleanups: []};
        session.formGuards.set(form, guard);
        var mark = function (event) {
            if (event && event.isTrusted === false) return;
            if (event && event.target && event.target.closest && event.target.closest('table, .bootstrap-table, [data-admin-mobile-table], .admin-mobile-list-toolbar, .admin-mobile-pagination')) return;
            setPageFormDirty(session, form, true);
        };
        ['input', 'change', 'cut', 'paste', 'drop'].forEach(function (type) {
            form.addEventListener(type, mark, true);
            guard.cleanups.push(function () { form.removeEventListener(type, mark, true); });
        });
        var click = function (event) {
            if (event.isTrusted === false) return;
            if (event.target.closest('.layui-form-checkbox, .layui-form-radio, .layui-form-switch')) mark(event);
        };
        form.addEventListener('click', click, true);
        guard.cleanups.push(function () { form.removeEventListener('click', click, true); });
        var validateSave = function (event) {
            if (!event.target.closest('.save-data, [data-admin-mobile-validate-form]')) return;
            if (focusFormFieldError(form)) return;
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        form.addEventListener('click', validateSave, true);
        guard.cleanups.push(function () { form.removeEventListener('click', validateSave, true); });
        var clearInvalid = function (event) {
            var row = event.target && event.target.closest ? event.target.closest('.row.admin-mobile-form-field-error') : null;
            if (row) clearFormFieldError(row);
        };
        form.addEventListener('input', clearInvalid, true);
        form.addEventListener('change', clearInvalid, true);
        guard.cleanups.push(function () { form.removeEventListener('input', clearInvalid, true); form.removeEventListener('change', clearInvalid, true); });
        var reset = function () { window.setTimeout(function () { setPageFormDirty(session, form, false); }, 0); };
        form.addEventListener('reset', reset);
        guard.cleanups.push(function () { form.removeEventListener('reset', reset); });
        if (window.jQuery) {
            var namespace = '.adminMobilePageFormGuard';
            window.jQuery(form).off(namespace).on('select2:select' + namespace + ' select2:unselect' + namespace + ' xm-select' + namespace, mark);
            guard.cleanups.push(function () { window.jQuery(form).off(namespace); });
        }
    }

    function syncPageFormGuards(session) {
        var forms = pageGuardForms(session);
        Array.from(session.formGuards.keys()).forEach(function (form) {
            if (!form.isConnected || forms.indexOf(form) < 0) removePageFormGuard(session, form);
        });
        forms.forEach(function (form) { addPageFormGuard(session, form); });
        syncPageDirtyUi(session);
    }

    function confirmPageLeave(session, action) {
        if (!session || session !== activeSession || session.leaveBypass || !pageIsDirty(session)) {
            if (typeof action === 'function') action();
            return Promise.resolve(true);
        }
        if (session.leavePromise) return session.leavePromise;
        var result;
        if (window.Swal && typeof window.Swal.fire === 'function') {
            result = window.Swal.fire({
                title: i18n('放弃未保存的修改？'),
                text: i18n('当前页面还有未保存的内容。'),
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
            result = Promise.resolve(window.confirm(i18n('当前页面还有未保存的内容，确定放弃修改吗？')));
        }
        session.leavePromise = result.then(function (confirmed) {
            session.leavePromise = null;
            if (!confirmed || session !== activeSession) return false;
            session.leaveBypass = true;
            if (session.leaveResetTimer) window.clearTimeout(session.leaveResetTimer);
            session.leaveResetTimer = window.setTimeout(function () {
                if (session === activeSession) {
                    session.leaveBypass = false;
                    syncPageDirtyUi(session);
                }
                session.leaveResetTimer = 0;
            }, 1800);
            releasePageHistoryGuard(session, action);
            return true;
        }, function () {
            session.leavePromise = null;
            return false;
        });
        return session.leavePromise;
    }

    /* Marks other styles and scripts go by */

    function markSemanticPage(session, recipe, behavior) {
        var root = session.root;
        var pageType = (recipe && recipe.pageType) || 'generic';
        var workflow = (recipe && recipe.workflow) || ('page-type-' + pageType);
        rememberClass(session, root, 'admin-mobile-page');
        rememberClass(session, root, 'admin-mobile-page--' + safeName(pageType));
        rememberClass(session, root, 'admin-mobile-workflow--' + safeName(workflow));
        rememberAttribute(session, root, 'data-admin-mobile-page-id', (recipe && recipe.id) || 'unmatched');
        rememberAttribute(session, root, 'data-admin-mobile-page-type', pageType);
        rememberAttribute(session, root, 'data-admin-mobile-page-workflow', workflow);
        rememberAttribute(session, root, 'data-admin-mobile-workflow-role', behavior.role);
        rememberAttribute(session, root, 'data-admin-mobile-workflow-source', recipe && recipe.workflow ? 'recipe' : 'page-type');
        rememberAttribute(session, root, 'data-admin-mobile-workflow-capabilities', ['navigation', behavior.pageActions && 'actions', behavior.forms && 'forms', behavior.charts && 'charts', behavior.table && 'table', behavior.longTask && 'long-task'].filter(Boolean).join(' '));

        var container = root.querySelector('#kt_content_container') || root;
        rememberClass(session, container, 'admin-mobile-page-content');
        root.querySelectorAll('.card').forEach(function (card, index) {
            var role = card.querySelector('form') ? 'form' : card.querySelector('table[id], .bootstrap-table') ? 'table' : card.querySelector('#statistics, [_echarts_instance_], [data-chart]') ? 'analytics' : card.querySelector('.nav-tabs, [role="tablist"]') ? 'navigation' : 'content';
            rememberClass(session, card, 'admin-mobile-page-card');
            rememberAttribute(session, card, 'data-admin-mobile-card-role', role);
            rememberAttribute(session, card, 'data-admin-mobile-card-index', index + 1);
        });
        if (behavior.forms) {
            root.querySelectorAll('form').forEach(function (form) {
                var fieldCount = form.querySelectorAll('input:not([type="hidden"]), select, textarea, [contenteditable="true"]').length;
                var complex = !!form.querySelector('textarea, input[type="file"], [contenteditable="true"], .CodeMirror, .ace_editor, [data-control="select2"]');
                rememberClass(session, form, 'admin-mobile-task-form');
                rememberAttribute(session, form, 'data-admin-mobile-form-mode', complex || fieldCount > 6 ? 'task' : 'compact');
            });
        }
    }

    /* Tabs inside a page move below its title, unless the title already carries the sibling pages */

    /** A row of tabs inside the content of another tab belongs there */
    function isNested(bar, root) {
        for (var node = bar.parentElement; node && node !== root; node = node.parentElement) {
            if (node.matches('[role="tabpanel"], .tab-pane') || Array.from(node.classList).some(function (name) { return /(?:^|-|__)pane$/.test(name); })) return true;
        }
        return false;
    }

    /** Its own box may be put away by us, and with it a header that holds nothing else or belongs to a list card */
    function isShown(bar) {
        var header = bar.closest('.admin-mobile-table-card > .card-header');
        if (!header && bar.matches('.card-header > [data-admin-mobile-context-source-hidden]:only-child')) header = bar.parentElement;
        return (header || bar).parentElement.getClientRects().length > 0;
    }

    /** The first row of tabs the page itself is divided by */
    function tabSources(session, behavior) {
        if (!behavior.navigation || document.documentElement.hasAttribute('data-admin-mobile-tabs-off') || document.querySelector('#kt_toolbar .md-tabs a[href]')) return [];
        var rows = [];
        session.root.querySelectorAll(TABS).forEach(function (source) {
            var bar = source.closest(TAB_BARS);
            if (!labelOf(source) || source.closest('.admin-mobile-context-tabs, [data-admin-mobile-overlay-host], [data-admin-mobile-local-tabs]')) return;
            var row = rows.find(function (item) { return item.bar === bar; });
            if (!row) rows.push(row = {bar: bar, sources: []});
            row.sources.push(source);
        });
        var first = rows.find(function (row) { return isShown(row.bar) && !isNested(row.bar, session.root); });
        return first ? first.sources.slice(0, 24) : [];
    }

    function sourceIsActive(source) {
        var parent = source.parentElement;
        return isSelected(source) || !!parent && parent.children.length === 1 && isSelected(parent);
    }

    /** What the badge of a tab counts */
    function badgeOf(source) {
        var badge = Array.from(source.querySelectorAll('[class*="badge"]')).find(function (node) { return !node.hidden && !node.classList.contains('d-none') && node.style.display !== 'none'; });
        return badge ? plainText(badge.textContent) : '';
    }

    function contextTab(session, index, label, badge) {
        var tab = api.ui.element('button', 'admin-mobile-context-tab', [label, badge ? api.ui.element('span', 'admin-mobile-num', badge) : null]);
        tab.type = 'button';
        tab.addEventListener('click', function () {
            var source = session.tabs.sources[index];
            if (!source || !source.isConnected) return;
            var href = source.matches('a[href]') ? String(source.getAttribute('href') || '').trim() : '';
            if (href && href.charAt(0) !== '#' && !/^javascript:/i.test(href)) api.navigate(href);
            else source.click();
            schedule(session);
            scheduleChartResize(session, 60);
        });
        return tab;
    }

    function clearContextNavigation(session) {
        reveal(session.tabs.hidden);
        session.tabs.sources = [];
        session.tabs.signature = '';
        var target = session.tabs.target;
        session.tabs.target = null;
        if (!target || !target.hasAttribute('data-admin-mobile-workflow-navigation')) return;
        target.removeAttribute('data-admin-mobile-workflow-navigation');
        target.textContent = '';
        target.hidden = true;
        document.documentElement.removeAttribute('data-admin-mobile-has-tabs');
    }

    function syncContextNavigation(session, behavior) {
        var target = document.querySelector('[data-admin-mobile-context-tabs]');
        var sources = target ? tabSources(session, behavior) : [];
        if (!sources.length) {
            if (session.tabs.target) clearContextNavigation(session);
            return;
        }
        var labels = sources.map(function (source) { return [labelOf(source), badgeOf(source)]; });
        var signature = JSON.stringify(labels);
        session.tabs.sources = sources;
        // Tabs that only change which one is lit stay: a finger may be on them
        if (session.tabs.signature !== signature || target.children.length !== sources.length || !target.hasAttribute('data-admin-mobile-workflow-navigation')) {
            target.textContent = '';
            labels.forEach(function (label, index) { target.appendChild(contextTab(session, index, label[0], label[1])); });
            session.tabs.signature = signature;
        }
        session.tabs.target = target;
        target.setAttribute('data-admin-mobile-workflow-navigation', (session.recipe && session.recipe.id) || 'generic');
        target.hidden = false;
        document.documentElement.setAttribute('data-admin-mobile-has-tabs', '');
        sources.forEach(function (source, index) {
            var active = sourceIsActive(source);
            var tab = target.children[index];
            if (active && !tab.classList.contains('is-active')) centerInBar(target, tab);
            tab.classList.toggle('is-active', active);
            tab.setAttribute('aria-current', active ? 'page' : 'false');
        });
        var shown = sources[0].closest(TAB_BARS);
        reveal(session.tabs.hidden, shown);
        conceal(session.tabs.hidden, shown, 'data-admin-mobile-context-source-hidden', 'tabs');
    }

    /** scrollIntoView would move the page along with the bar */
    function centerInBar(bar, tab) {
        window.requestAnimationFrame(function () {
            if (!tab.isConnected) return;
            var frame = bar.getBoundingClientRect();
            var box = tab.getBoundingClientRect();
            bar.scrollLeft += box.left + box.width / 2 - frame.left - frame.width / 2;
        });
    }

    /* Actions of a page without a list: the row of buttons at its head goes to the app bar. Lists bring their own */

    function hasBusinessTable(root) {
        if (root.querySelector('[data-admin-mobile-table], .bootstrap-table')) return true;
        return Array.from(root.querySelectorAll('table[id]')).some(function (table) { return !!table.id && !table.closest('[data-admin-mobile-overlay-host], .layui-layer, .modal'); });
    }

    function isLocal(control) {
        if (control.matches('label') && !control.querySelector('input[type="file"]')) return true;
        if (control.closest(LOCAL_PARTS)) return true;
        for (var node = control.parentElement, level = 0; node && level < 3 && node.id !== 'kt_content_container'; node = node.parentElement, level += 1) {
            if (String(node.className).split(/\s+/).some(function (name) { return LOCAL.test(name); })) return true;
        }
        return false;
    }

    /** One of several with exactly one lit is a choice, not a command */
    function isChoice(controls) {
        return controls.length > 1 && controls.filter(isSelected).length === 1;
    }

    function describe(control, configured) {
        var label = plainText(configured && configured.label) || labelOf(control);
        return {
            control: control,
            label: label,
            icon: (configured && configured.icon) || '',
            danger: !!(configured && configured.danger) || DANGER.test(label) || /(?:^|[-_\s])danger(?:$|[-_\s])/.test(control.className),
            primary: /(?:^|[-_\s])primary(?:$|[-_\s])/.test(control.className) && !/light-primary/.test(control.className)
        };
    }

    function configuredActions(root, recipe) {
        var found = [];
        ['primary', 'toolbar', 'more'].forEach(function (group) {
            (((recipe || {}).actions || {})[group] || []).forEach(function (configured) {
                if (!configured.selector) return;
                root.querySelectorAll(configured.selector).forEach(function (control) {
                    if (visible(control) && !control.closest(MARKED_LOCAL) && !found.some(function (item) { return item.control === control; })) found.push(describe(control, configured));
                });
            });
        });
        return found;
    }

    function buttonRows(root) {
        var rows = [];
        root.querySelectorAll(BUTTONS).forEach(function (control) {
            if (!visible(control) || isLocal(control) || !labelOf(control)) return;
            var row = rows.find(function (item) { return item.parent === control.parentElement; });
            if (!row) rows.push(row = {parent: control.parentElement, controls: []});
            row.controls.push(control);
        });
        return rows.filter(function (row) {
            var name = row.parent.className;
            // The same buttons under the same kind of parent belong to records
            return !isChoice(row.controls) && !rows.some(function (other) { return other !== row && name && other.parent.className === name && labelOf(other.controls[0]) === labelOf(row.controls[0]); });
        });
    }

    /** {save, main, rest}: a form is saved at the far right, the first command stands beside the menu with the others */
    function collectActions(root, recipe) {
        var configured = configuredActions(root, recipe);
        var rows = buttonRows(root);
        var saves = rows.reduce(function (list, row) { return list.concat(row.controls); }, []).filter(function (control) { return SAVE.test(labelOf(control)); });
        var save = saves.length === 1 ? describe(saves[0]) : null;
        // What only destroys keeps its place next to what it destroys
        var head = rows.find(function (row) {
            return row.controls.indexOf(save && save.control) < 0 && row.controls.some(function (control) { return ACTION.test(labelOf(control)) && !describe(control).danger; });
        });
        var companions = save ? rows.find(function (row) { return row.controls.indexOf(save.control) >= 0; }).controls : [];
        var list = configured.length ? configured : companions.concat(head ? head.controls : []).map(function (control) { return describe(control); });
        list = list.filter(function (action) { return !save || action.control !== save.control; });
        var fits = function (action) { return !action.danger && (wide(action.label) <= 12 || !!iconOf(action)); };
        var main = save ? null : list.find(function (action) { return action.primary && fits(action); }) || list.find(fits) || null;
        return {save: save, main: main, rest: list.filter(function (action) { return action !== main; })};
    }

    function runOriginal(control) {
        if (!control.isConnected || isDisabled(control)) return;
        var file = control.matches('label') && control.querySelector('input[type="file"]');
        (file || control).click();
    }

    function iconOf(action) {
        return api.iconName(action.icon, action.control.innerHTML + action.label) || (RUN.test(action.label) ? 'play' : '');
    }

    function menuOf(actions) {
        return actions.filter(function (action) { return action.control.isConnected; }).sort(function (left, right) { return Number(left.danger) - Number(right.danger); }).map(function (action) {
            var busy = isBusy(action.control);
            return {
                label: action.label,
                icon: iconOf(action),
                danger: action.danger,
                disabled: busy || isDisabled(action.control),
                description: busy ? i18n('当前任务正在处理') : '',
                run: function () { runOriginal(action.control); }
            };
        });
    }

    function barActions(session, actions) {
        var bar = [];
        var usable = function (action) { return !isDisabled(action.control) && !isBusy(action.control); };
        if (actions.main) {
            var icon = iconOf(actions.main);
            var short = wide(actions.main.label) <= (actions.rest.length ? 8 : 12);
            bar.push({
                id: 'workflow-main',
                label: actions.main.label,
                icon: icon,
                text: !icon || short && (!actions.rest.length || CLEAR_ICONS.indexOf(icon) < 0) ? actions.main.label : '',
                disabled: !usable(actions.main),
                run: function () { runOriginal(session.actions.main.control); }
            });
        }
        if (actions.rest.length) bar.push({id: 'workflow-more', icon: 'more', label: i18n('更多操作'), menu: function () { return menuOf(session.actions.rest); }});
        if (actions.save) bar.push({id: 'workflow-save', icon: 'check', label: actions.save.label, primary: true, disabled: !usable(actions.save), run: function () { runOriginal(session.actions.save.control); }});
        return bar;
    }

    /** A strip that held nothing but the buttons goes with them, a save bar even when it also showed a state */
    function concealStrip(session, action) {
        for (var node = action.control.parentElement, level = 0; node && node !== session.root && level < 4 && !/kt_/.test(node.id); node = node.parentElement, level += 1) {
            var floating = action === session.actions.save && /^(?:sticky|fixed)$/.test(window.getComputedStyle(node).position);
            var empty = Array.from(node.childNodes).every(function (child) {
                return child.nodeType === 1 ? child.hidden || !child.getClientRects().length : !String(child.nodeValue || '').trim();
            });
            if (!floating && !empty) return;
            conceal(session.actionSources, node, 'data-admin-mobile-action-source-hidden', 'strip');
        }
    }

    function syncPageActions(session, recipe, behavior) {
        reveal(session.actionSources);
        var own = api.settings && typeof api.settings.isActive === 'function' && api.settings.isActive();
        var possible = behavior.pageActions && !own && !!document.querySelector('[data-admin-mobile-actions]') && !hasBusinessTable(session.root);
        var actions = session.actions = possible ? collectActions(session.root, recipe) : {save: null, main: null, rest: []};
        var bar = barActions(session, actions);
        if (bar.length) api.shell.setActions('workflow', bar, {priority: 5});
        else if (session.hasActions) api.shell.clearActions('workflow');
        session.hasActions = bar.length > 0;
        var moved = [actions.main, actions.save].concat(actions.rest).filter(Boolean);
        moved.forEach(function (action) { conceal(session.actionSources, action.control, 'data-admin-mobile-action-source-hidden', 'bar'); });
        moved.forEach(function (action) { concealStrip(session, action); });
    }

    /* Charts drawn while hidden or in another width */

    function chartElements(root) {
        var selectors = '#statistics, [_echarts_instance_], [data-echarts], [data-chart], .echart, .echarts';
        if (!root || typeof root.querySelectorAll !== 'function') return [];
        return Array.from(root.querySelectorAll(selectors)).filter(function (element, index, list) { return list.indexOf(element) === index; });
    }

    function resizeCharts(session) {
        if (!session.behavior || !session.behavior.charts || !window.echarts || typeof window.echarts.getInstanceByDom !== 'function') return;
        chartElements(session.root).forEach(function (element) {
            if (!element.isConnected || element.clientWidth < 1 || element.clientHeight < 1) return;
            var instance = window.echarts.getInstanceByDom(element);
            if (!instance || (typeof instance.isDisposed === 'function' && instance.isDisposed())) return;
            try { instance.resize({animation: {duration: 0}}); } catch (error) { console.error(error); }
        });
    }

    function scheduleChartResize(session, delay) {
        if (!session || session !== activeSession || !session.behavior || !session.behavior.charts) return;
        var timer = window.setTimeout(function () {
            var index = session.chartTimers.indexOf(timer);
            if (index >= 0) session.chartTimers.splice(index, 1);
            if (session !== activeSession) return;
            if (session.chartFrame) window.cancelAnimationFrame(session.chartFrame);
            session.chartFrame = window.requestAnimationFrame(function () {
                session.chartFrame = 0;
                resizeCharts(session);
            });
        }, delay || 0);
        session.chartTimers.push(timer);
    }

    function syncChartObserver(session) {
        if (session.chartObserver) session.chartObserver.disconnect();
        session.chartObserver = null;
        if (!session.behavior.charts || typeof window.ResizeObserver !== 'function') return;
        session.chartObserver = new ResizeObserver(function () { scheduleChartResize(session, 0); });
        chartElements(session.root).forEach(function (element) { session.chartObserver.observe(element); });
    }

    /* Life of a page */

    function clearPage(session) {
        if (session.pageObserver) session.pageObserver.disconnect();
        if (session.chartObserver) session.chartObserver.disconnect();
        if (session.chartFrame) window.cancelAnimationFrame(session.chartFrame);
        session.chartFrame = 0;
        session.chartTimers.splice(0).forEach(window.clearTimeout);
        session.pageObserver = null;
        session.chartObserver = null;
        session.pageCleanups.splice(0).reverse().forEach(function (cleanup) {
            try { cleanup(); } catch (error) { console.error(error); }
        });
        session.suspendHistoryGuard = true;
        clearPageFormGuards(session);
        session.suspendHistoryGuard = false;
        reveal(session.actionSources);
        if (session.hasActions) api.shell.clearActions('workflow');
        session.hasActions = false;
        clearContextNavigation(session);
        restoreMarks(session);
        session.root = null;
    }

    function observePage(session) {
        if (!session.pageObserver) session.pageObserver = new MutationObserver(function () { schedule(session); });
        session.pageObserver.observe(session.root, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['class', 'style', 'hidden', 'disabled', 'aria-disabled', 'aria-busy', 'aria-selected', 'aria-current', '_echarts_instance_']
        });
    }

    function refreshPage(session) {
        if (session !== activeSession) return;
        if (!api.isEnabled()) {
            if (session.root) clearPage(session);
            return;
        }
        var root = pageRoot();
        if (session.root !== root) {
            clearPage(session);
            session.root = root;
        }
        if (session.pageObserver) session.pageObserver.disconnect();
        var recipe = api.matchRecipe(api.getContext()) || api.getActiveRecipe();
        var behavior = behaviorFor(recipe);
        session.recipe = recipe;
        session.behavior = behavior;
        markSemanticPage(session, recipe, behavior);
        syncPageFormGuards(session);
        syncContextNavigation(session, behavior);
        syncPageActions(session, recipe, behavior);
        syncChartObserver(session);
        observePage(session);
        [0, 120, 360].forEach(function (delay) { scheduleChartResize(session, delay); });
        api.emit('admin:mobile:workflowready', {recipe: recipe, behavior: behavior, root: session.root});
    }

    function schedule(session) {
        if (!session || session !== activeSession || session.refreshFrame) return;
        session.refreshFrame = window.requestAnimationFrame(function () {
            session.refreshFrame = 0;
            refreshPage(session);
        });
    }

    function mount() {
        if (activeSession) unmount();
        var session = activeSession = {
            root: null,
            recipe: null,
            behavior: null,
            marks: [],
            cleanups: [],
            pageCleanups: [],
            actions: {save: null, main: null, rest: []},
            actionSources: [],
            hasActions: false,
            tabs: {sources: [], hidden: [], signature: '', target: null},
            pageObserver: null,
            chartObserver: null,
            refreshFrame: 0,
            chartFrame: 0,
            chartTimers: [],
            formGuards: new Map(),
            leaveBypass: false,
            leavePromise: null,
            leaveResetTimer: 0,
            suspendHistoryGuard: false,
            historyGuardToken: 'admin-mobile-page-' + Date.now() + '-' + Math.random().toString(36).slice(2),
            historyGuardUrl: '',
            historyGuardActive: false,
            historyGuardReleasing: false,
            historyGuardRetired: false,
            historyGuardPendingRelease: false,
            historyGuardReleaseAction: null,
            historyGuardReleaseTimer: 0
        };
        var viewportHandler = function () { scheduleChartResize(session, 0); schedule(session); };
        var tabHandler = function () { schedule(session); scheduleChartResize(session, 60); scheduleChartResize(session, 240); };
        bind(session, window, 'resize', viewportHandler, {passive: true});
        bind(session, window, 'orientationchange', viewportHandler, {passive: true});
        bind(session, document, 'admin:mobile:viewportchange', viewportHandler);
        bind(session, document, 'shown.bs.tab', tabHandler);
        bind(session, document, 'shown.bs.collapse', tabHandler);
        bind(session, document, 'visibilitychange', function () { if (!document.hidden) scheduleChartResize(session, 0); });
        bind(session, document, 'admin:mobile:form-dirty', function (event) {
            var form = event.detail && event.detail.form;
            if (form && session.formGuards.has(form)) setPageFormDirty(session, form, true);
        });
        bind(session, document, 'admin:mobile:form-saved', function (event) {
            var form = event.detail && event.detail.form;
            var revision = event.detail && event.detail.revision;
            if (form && session.formGuards.has(form)) setPageFormDirty(session, form, false, revision);
        });
        bind(session, window, 'beforeunload', function (event) {
            if (!pageIsDirty(session)) return;
            event.preventDefault();
            event.returnValue = '';
        });
        bind(session, window, 'popstate', handlePagePopstate);
        if (window.jQuery) {
            window.jQuery(document)
                .off('.adminMobilePageWorkflows')
                .on('pjax:complete.adminMobilePageWorkflows pjax:end.adminMobilePageWorkflows', function () { schedule(session); })
                .on('pjax:click.adminMobilePageWorkflows', function (event, options) {
                    if (!pageIsDirty(session)) return;
                    event.preventDefault();
                    var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
                    var href = (options && options.url) || (link && link.href);
                    if (href) confirmPageLeave(session, function () { api.navigate(href); });
                })
                .on('shown.bs.tab.adminMobilePageWorkflows shown.bs.collapse.adminMobilePageWorkflows', tabHandler);
            addCleanup(session, function () { window.jQuery(document).off('.adminMobilePageWorkflows'); });
        } else {
            bind(session, document, 'pjax:complete', function () { schedule(session); });
            bind(session, document, 'pjax:end', function () { schedule(session); });
        }
        refreshPage(session);
        schedule(session);
    }

    function unmount() {
        var session = activeSession;
        if (!session) return;
        releasePageHistoryGuard(session);
        activeSession = null;
        if (session.refreshFrame) window.cancelAnimationFrame(session.refreshFrame);
        if (session.chartFrame) window.cancelAnimationFrame(session.chartFrame);
        if (session.historyGuardReleaseTimer) window.clearTimeout(session.historyGuardReleaseTimer);
        session.chartTimers.splice(0).forEach(window.clearTimeout);
        clearPage(session);
        session.cleanups.splice(0).reverse().forEach(function (cleanup) {
            try { cleanup(); } catch (error) { console.error(error); }
        });
    }

    var workflow = {
        id: 'admin-mobile-page-workflows',
        match: function () { return true; },
        mount: mount,
        unmount: unmount,
        onRoute: function () { if (activeSession) schedule(activeSession); },
        onTable: function () { if (activeSession) schedule(activeSession); }
    };

    api.pageWorkflows = {
        profiles: WORKFLOW_PROFILES,
        pageTypes: PAGE_TYPE_PROFILES,
        refresh: function () { if (activeSession) schedule(activeSession); },
        isDirty: function () { return pageIsDirty(activeSession); },
        requestLeave: function (action) { return confirmPageLeave(activeSession, action); },
        markDirty: function (form) { if (activeSession && form) setPageFormDirty(activeSession, form, true); },
        markSaved: function (form, revision) { if (activeSession && form) setPageFormDirty(activeSession, form, false, revision); },
        getRevision: function (form) {
            var guard = activeSession && activeSession.formGuards.get(form);
            return guard ? guard.revision : null;
        },
        isRevisionCurrent: function (form, revision) {
            var guard = activeSession && activeSession.formGuards.get(form);
            return !guard || revision === null || revision === undefined || guard.revision === Number(revision);
        },
        validateForm: function (form) { return focusFormFieldError(form); },
        focusFormError: function (form, message) { return focusFormFieldError(form, message, false); }
    };
    api.registerWorkflow(workflow);
}(window, document));
