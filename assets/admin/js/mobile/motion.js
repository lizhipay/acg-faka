(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;
    var DRAG = '--admin-mobile-overlay-drag-y';
    // Areas with a vertical gesture of their own
    var KEEPS_TOUCH = 'input[type="range"], select, canvas, iframe, .CodeMirror, .ace_editor, .cropper-container, .layui-laydate, .ztree, [data-admin-mobile-keep-touch]';

    function reduced() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function milliseconds(value) {
        value = String(value || '').trim();
        if (!value) return 0;
        if (value.slice(-2) === 'ms') return parseFloat(value) || 0;
        if (value.slice(-1) === 's') return (parseFloat(value) || 0) * 1000;
        return parseFloat(value) || 0;
    }

    function transitionTime(element) {
        if (!element || reduced()) return 0;
        var style = window.getComputedStyle(element);
        var durations = String(style.transitionDuration || '0s').split(',');
        var delays = String(style.transitionDelay || '0s').split(',');
        var count = Math.max(durations.length, delays.length);
        var maximum = 0;
        for (var index = 0; index < count; index++) {
            maximum = Math.max(maximum, milliseconds(durations[index % durations.length]) + milliseconds(delays[index % delays.length]));
        }
        return maximum;
    }

    /** How long to wait for transitionend before going on without it */
    function fallbackDelay(element) {
        if (reduced()) return 0;
        var duration = transitionTime(element);
        return duration > 0 ? Math.min(1200, duration + 80) : 32;
    }

    function now() {
        return window.performance && typeof window.performance.now === 'function' ? window.performance.now() : Date.now();
    }

    function scrolledInside(target, boundary) {
        var node = target;
        while (node && node !== boundary.parentNode) {
            if (node.scrollTop > 1) return true;
            node = node.parentElement;
        }
        return false;
    }

    /**
     * Swipe down to put a sheet away. The header always drags; the content drags only from its very top, so scrolling stays native.
     * options: {header, body, enabled(), before(), dirty(), close()} - header and body are selectors inside the element.
     * Returns stop(keepOffset).
     */
    function dragToDismiss(element, options) {
        var gesture = null;
        var touch = null;
        var settleTimer = 0;
        var settleListener = null;

        function clearSettle(removeOffset) {
            window.clearTimeout(settleTimer);
            settleTimer = 0;
            if (settleListener) element.removeEventListener('transitionend', settleListener);
            settleListener = null;
            element.classList.remove('is-settling');
            if (removeOffset) element.style.removeProperty(DRAG);
        }

        function settle() {
            clearSettle(false);
            element.classList.remove('is-dragging');
            element.classList.add('is-settling');
            element.style.setProperty(DRAG, '0px');
            settleListener = function (event) {
                if (event && (event.target !== element || (event.propertyName && event.propertyName !== 'transform'))) return;
                clearSettle(true);
            };
            element.addEventListener('transitionend', settleListener);
            settleTimer = window.setTimeout(settleListener, fallbackDelay(element));
        }

        function release(pointerId) {
            try {
                if (element.hasPointerCapture && element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
            } catch (error) {}
        }

        function stop(keepOffset) {
            if (gesture && gesture.pointerId !== null) release(gesture.pointerId);
            gesture = null;
            touch = null;
            clearSettle(!keepOffset);
            element.classList.remove('is-dragging');
            if (!keepOffset) element.style.removeProperty(DRAG);
        }

        function begin(y, pointerId) {
            var time = now();
            clearSettle(true);
            gesture = {pointerId: pointerId, startY: y, lastY: y, startTime: time, lastTime: time, offset: 0, velocity: 0};
            element.classList.add('is-dragging');
            element.style.setProperty(DRAG, '0px');
        }

        function move(y) {
            var time = now();
            var offset = Math.max(0, y - gesture.startY);
            var sample = (y - gesture.lastY) / Math.max(1, time - gesture.lastTime);
            gesture.velocity = Math.max(-3, Math.min(3, gesture.velocity * .55 + sample * .45));
            gesture.lastY = y;
            gesture.lastTime = time;
            gesture.offset = offset;
            element.style.setProperty(DRAG, Math.round(offset * 100) / 100 + 'px');
        }

        function finish(y, cancelled) {
            var current = gesture;
            var time = now();
            var offset = Math.max(0, y - current.startY);
            var average = offset / Math.max(1, time - current.startTime);
            var idle = Math.max(0, time - current.lastTime);
            var recent = current.velocity * Math.max(0, Math.min(1, 1 - Math.max(0, idle - 80) / 160));
            if (y < current.lastY - 3) recent = Math.min(0, recent);
            var velocity = Math.max(recent, average);
            var height = element.getBoundingClientRect().height || window.innerHeight;
            var threshold = Math.min(180, Math.max(88, height * .22));
            gesture = null;
            if (!cancelled && (offset >= threshold || (offset >= 18 && velocity >= .65))) {
                if (options.dirty && options.dirty()) settle();
                else {
                    element.style.setProperty(DRAG, Math.round(offset * 100) / 100 + 'px');
                    element.classList.remove('is-dragging');
                    element.classList.add('is-dismissed');
                }
                options.close();
            } else if (offset < 1) stop(false);
            else settle();
        }

        function ready() {
            return !gesture && !element.classList.contains('is-settling') && (!options.enabled || options.enabled());
        }

        function pointerDown(event) {
            if (event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0) || !ready()) return;
            var target = event.target;
            if (!target || !target.closest(options.header)) return;
            if (target.closest('button, a, input, select, textarea, [contenteditable="true"], [role="button"], [role="tab"]')) return;
            if (options.before && options.before()) return;
            begin(event.clientY, event.pointerId);
            try { element.setPointerCapture(event.pointerId); } catch (error) {}
            if (event.cancelable) event.preventDefault();
        }

        function pointerMove(event) {
            if (!gesture || event.pointerId !== gesture.pointerId) return;
            move(event.clientY);
            if (event.cancelable) event.preventDefault();
        }

        function pointerEnd(event, cancelled) {
            if (!gesture || event.pointerId !== gesture.pointerId) return;
            release(event.pointerId);
            if (event.cancelable) event.preventDefault();
            finish(typeof event.clientY === 'number' ? event.clientY : gesture.lastY, cancelled);
        }

        function pointerUp(event) { pointerEnd(event, false); }
        function pointerCancel(event) { pointerEnd(event, true); }

        function touchStart(event) {
            touch = null;
            if (event.touches.length !== 1 || !ready()) return;
            var target = event.target;
            if (!target.closest || !target.closest(options.body) || target.closest(options.header) || target.closest(KEEPS_TOUCH)) return;
            if (document.documentElement.hasAttribute('data-admin-mobile-keyboard-open') || scrolledInside(target, element)) return;
            touch = {x: event.touches[0].clientX, y: event.touches[0].clientY};
        }

        function touchMove(event) {
            if (gesture && gesture.pointerId === null) {
                if (event.touches.length !== 1) return;
                if (event.cancelable) event.preventDefault();
                move(event.touches[0].clientY);
                return;
            }
            if (!touch) return;
            var across = event.touches[0].clientX - touch.x;
            var down = event.touches[0].clientY - touch.y;
            if (event.touches.length !== 1 || !event.cancelable || down < 0 || Math.abs(across) > Math.abs(down)) {
                touch = null;
                return;
            }
            if (!down) return;
            // Taking the first pixels is what keeps the browser from starting its own scroll
            event.preventDefault();
            if (down < 6) return;
            var start = touch.y + 6;
            touch = null;
            begin(start, null);
            move(event.touches[0].clientY);
        }

        function touchEnd(event) {
            touch = null;
            if (!gesture || gesture.pointerId !== null) return;
            if (event.type === 'touchend' && event.cancelable) event.preventDefault();
            finish(gesture.lastY, event.type !== 'touchend');
        }

        if (window.PointerEvent) {
            element.addEventListener('pointerdown', pointerDown);
            element.addEventListener('pointermove', pointerMove);
            element.addEventListener('pointerup', pointerUp);
            element.addEventListener('pointercancel', pointerCancel);
        }
        element.addEventListener('touchstart', touchStart, {passive: true});
        element.addEventListener('touchmove', touchMove, {passive: false});
        element.addEventListener('touchend', touchEnd);
        element.addEventListener('touchcancel', touchEnd);
        stop.unbind = function () {
            stop(false);
            element.removeEventListener('pointerdown', pointerDown);
            element.removeEventListener('pointermove', pointerMove);
            element.removeEventListener('pointerup', pointerUp);
            element.removeEventListener('pointercancel', pointerCancel);
            element.removeEventListener('touchstart', touchStart);
            element.removeEventListener('touchmove', touchMove);
            element.removeEventListener('touchend', touchEnd);
            element.removeEventListener('touchcancel', touchEnd);
        };
        return stop;
    }

    /** The header strip of a sheet appears once its content has moved under it; is-past once a large heading of that height is gone */
    function watchScroll(element, scroller, heading) {
        if (!scroller) return function () {};
        var sync = function () {
            element.classList.toggle('is-scrolled', scroller.scrollTop > 6);
            if (heading) element.classList.toggle('is-past', scroller.scrollTop > heading);
        };
        scroller.addEventListener('scroll', sync, {passive: true});
        sync();
        return function () { scroller.removeEventListener('scroll', sync); };
    }

    api.motion = {reduced: reduced, fallbackDelay: fallbackDelay, dragToDismiss: dragToDismiss, watchScroll: watchScroll};
}(window, document));
