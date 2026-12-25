(function (window, document) {
    'use strict';

    // Dressing for dialogs other code opens: alerts from SweetAlert and windows from layer. Their behaviour stays theirs.
    var api = window.AdminMobile;
    if (!api) return;
    var observer = null;
    var DESTRUCTIVE = /删除|刪除|清空|清理|清除|卸载|解除安裝|退出|登出|放弃|放棄|移除|封禁|封鎖|注销|註銷|销毁|銷毀|解绑|解綁|作废|作廢|驳回|駁回|重置|重設|停用|撤销|撤銷|踢出|delete|remove|clear|clean|uninstall|sign out|log ?out|discard|ban\b|revoke|reject|reset|destroy|disable|削除|消去|クリア|アンインストール|ログアウト|サインアウト|破棄|禁止|解除|却下|リセット|無効/i;

    // The little faces some messages of the shop come with
    var FACE = /\s*[(（](?=[^()（）]*[＾∀ᴗω◡])[`´＾^｡•ᴗ･ω∀◡✿;\s-]{3,}[)）]_?\s*/g;

    function shown(node) {
        return !!node && node.style.display !== 'none';
    }

    function faceless(text) {
        return String(text == null ? '' : text).replace(FACE, ' ').trim();
    }

    function dropFaces(root) {
        var walker = root && document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker && walker.nextNode()) {
            if (walker.currentNode.nodeValue.search(FACE) >= 0) walker.currentNode.nodeValue = faceless(walker.currentNode.nodeValue);
        }
    }

    function dressAlert(container) {
        var popup = container.querySelector('.swal2-popup');
        if (!popup || popup.classList.contains('swal2-toast')) return;
        var buttons = Array.from(popup.querySelectorAll('.swal2-actions .swal2-styled')).filter(shown);
        var confirm = popup.querySelector('.swal2-confirm');
        var cancel = popup.querySelector('.swal2-cancel');
        var count = buttons.length;
        // SweetAlert's own captions, left when the caller named none
        if (confirm && confirm.textContent === 'OK') confirm.textContent = i18n('确定');
        if (cancel && cancel.textContent === 'Cancel') cancel.textContent = i18n('取消');
        // Two short answers sit side by side; as soon as one of them needs a second line they stack
        popup.setAttribute('data-buttons', String(count));
        if (count === 2 && buttons.some(function (button) { return button.scrollWidth > button.clientWidth + 1 || button.offsetHeight > 52; })) popup.setAttribute('data-buttons', '3');
        // A heading that only says what kind of message it is says nothing: the message itself takes its place
        var title = popup.querySelector('.swal2-title');
        var text = popup.querySelector('.swal2-html-container');
        dropFaces(title);
        dropFaces(text);
        popup.classList.toggle('is-plain', !!title && shown(text) && ['成功', '操作被阻断', '安全警告'].some(function (caption) { return title.textContent.trim() === i18n(caption); }));
        var danger = !!title && title.textContent.trim() === i18n('危险操作');
        popup.classList.toggle('is-destructive', !!confirm && shown(cancel) && (danger || DESTRUCTIVE.test(confirm.textContent || '')));
        // Blank lines pull a short message apart, one break between two lines is enough
        if (text) text.querySelectorAll('br').forEach(function (line) {
            var next = line.nextSibling;
            while (next && next.nodeType === 3 && !next.nodeValue.trim()) next = next.nextSibling;
            if (next && next.nodeName === 'BR') line.remove();
        });
        popup.querySelectorAll('input.swal2-input').forEach(function (input) {
            if (shown(input) && !input.getAttribute('enterkeyhint')) input.setAttribute('enterkeyhint', 'done');
        });
    }

    function dressLayer(layer) {
        if (layer.dataset.adminMobileDressed || !layer.classList.contains('admin-mobile-layer-popup')) return;
        layer.dataset.adminMobileDressed = 'true';
        var content = layer.querySelector(':scope > .layui-layer-content');
        var close = layer.querySelector(':scope > .layui-layer-setwin .layui-layer-close');
        api.motion.watchScroll(layer, content);
        layer.querySelectorAll(':scope > .layui-layer-btn > a').forEach(function (button) {
            if (button.hasAttribute('role')) return;
            button.setAttribute('role', 'button');
            button.setAttribute('tabindex', '0');
            button.addEventListener('keydown', function (event) {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                button.click();
            });
        });
        if (!close) return;
        if (!close.getAttribute('aria-label')) close.setAttribute('aria-label', i18n('关闭'));
        api.motion.dragToDismiss(layer, {
            header: '.layui-layer-title',
            body: '.layui-layer-content',
            enabled: function () { return api.isEnabled() && !layer.classList.contains('layer-anim-close') && !layer.hasAttribute('inert'); },
            before: function () { return api.overlay.closeTransientInput(); },
            dirty: function () { return layer.hasAttribute('data-admin-mobile-dirty'); },
            close: function () { close.click(); }
        });
    }

    /** Toasts float above the tab bar, or above a panel that leaves room over it */
    function placeToasts(container) {
        if (!container) return;
        var panels = document.querySelectorAll('[data-admin-mobile-overlay]:not(.admin-mobile-overlay--menu), .layui-layer:not(.layui-layer-msg, .layui-layer-loading, .layui-layer-tips, .layer-anim-close)');
        // The offset leaves out the transform of a panel that is still sliding in
        var top = panels.length ? panels[panels.length - 1].offsetTop : 0;
        if (top > 120) container.style.setProperty('bottom', window.innerHeight - top + 10 + 'px', 'important');
        else container.style.removeProperty('bottom');
    }

    function inspect(node) {
        if (node.nodeType !== 1) return;
        if (node.id === 'toast-container') {
            node.dataset.shown = Date.now();
            placeToasts(node);
        }
        if (node.classList.contains('swal2-container')) dressAlert(node);
        else if (node.classList.contains('layui-layer-msg')) {
            dropFaces(node);
            placeToasts(node);
        }
        else if (node.classList.contains('layui-layer')) dressLayer(node);
    }

    /** Layer drops its shade at once; a copy fades out while the window slides away */
    function fadeShade(node) {
        if (node.nodeType !== 1 || !node.classList.contains('layui-layer-shade') || api.motion.reduced()) return;
        var copy = api.ui.element('div', 'admin-mobile-shade-out');
        copy.style.zIndex = node.style.zIndex;
        document.body.appendChild(copy);
        window.setTimeout(function () { copy.remove(); }, 260);
    }

    /** What a toast says on a phone; elsewhere the message as it came */
    api.toastText = function (text) { return api.isMounted() ? faceless(text) : text; };

    /** Success needs no answer, so it passes by as a toast. Returns false for anything that does not fit in one */
    api.toast = function (html) {
        if (!api.isMounted() || typeof toastr === 'undefined') return false;
        var template = document.createElement('template');
        template.innerHTML = String(html == null ? '' : html);
        var text = faceless(template.content.textContent).replace(/\s+/g, ' ');
        var width = Array.from(text).reduce(function (sum, letter) { return sum + (letter.charCodeAt(0) > 0x2e80 ? 15 : 8); }, 0);
        // Two lines at most, and a partly failed job is worth stopping for
        if (!text || width > 580 || /失败|失敗|fail|error|エラー/i.test(text) || template.content.querySelector('a, button, input, img')) return false;
        toastr.options = {timeOut: 2000, extendedTimeOut: 1000, newestOnTop: true, preventDuplicates: true};
        toastr.success(message.escape(text));
        return true;
    };

    // A toast that came with the panel moves out of its way, an older one is done
    document.addEventListener('admin:mobile:overlayopen', function () {
        var container = document.getElementById('toast-container');
        if (container && Date.now() - (container.dataset.shown || Date.now()) > 600) toastr.remove();
        else placeToasts(container);
    });

    api.dialogs = {
        dress: inspect,
        mount: function () {
            if (observer || !window.MutationObserver) return;
            observer = new MutationObserver(function (records) {
                records.forEach(function (record) {
                    record.addedNodes.forEach(inspect);
                    record.removedNodes.forEach(fadeShade);
                });
            });
            observer.observe(document.body, {childList: true});
            Array.from(document.body.children).forEach(inspect);
        },
        unmount: function () {
            if (observer) observer.disconnect();
            observer = null;
        }
    };
}(window, document));
