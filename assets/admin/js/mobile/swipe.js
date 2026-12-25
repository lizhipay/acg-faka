(function (window, document) {
    'use strict';

    // Rows that slide aside to show their actions, and the same actions as a menu after a long press.
    // A row offers them through row.__swipe = {actions: function () [{label, icon, tone, run}], menu: function () [...], title}
    var api = window.AdminMobile;
    if (!api) return;
    var ROW = '.admin-mobile-data-card';
    var BUTTON = 62;
    var GAP = 8;
    var EDGE = 10;
    var SLOP = 8;
    var HOLD = 450;
    var STRETCH = 64;
    var gesture = null;
    var opened = null;
    var muted = false;
    var muteTimer = 0;

    /** The tap that ends a gesture must not also open the row underneath */
    function mute(duration) {
        window.clearTimeout(muteTimer);
        muted = true;
        muteTimer = window.setTimeout(function () { muted = false; }, duration);
    }

    function selecting(row) {
        var host = row.closest('.admin-mobile-card-list');
        return !!host && (host.classList.contains('is-selecting') || host.classList.contains('is-sorting'));
    }

    function build(row) {
        var content = row.querySelector(':scope > header');
        var actions = row.__swipe && typeof row.__swipe.actions === 'function' ? row.__swipe.actions() : [];
        if (!content || !actions.length) return null;
        var state = {row: row, content: content, offset: 0, width: actions.length * BUTTON + (actions.length - 1) * GAP + EDGE * 2, timer: 0};
        var tray = api.ui.element('span', 'admin-mobile-swipe', actions.map(function (action) {
            var button = api.ui.element('button', action.tone ? 'is-' + action.tone : '', api.iconNode(action.icon, '', action.label));
            button.type = 'button';
            button.setAttribute('aria-label', action.label);
            button.addEventListener('click', function (event) {
                event.stopPropagation();
                settle(state, 0);
                action.run(event);
            });
            return button;
        }));
        content.appendChild(tray);
        state.tray = tray;
        return state;
    }

    function paint(state, offset) {
        state.offset = offset;
        state.content.style.setProperty('--swipe', Math.round(offset * 100) / 100 + 'px');
        state.content.style.setProperty('--reveal', Math.max(0, Math.min(1, -offset / state.width)).toFixed(3));
    }

    function dispose(state) {
        window.clearTimeout(state.timer);
        state.row.classList.remove('is-swiped', 'is-settling');
        state.content.style.removeProperty('--swipe');
        state.content.style.removeProperty('--reveal');
        state.tray.remove();
    }

    function settle(state, offset, instant) {
        window.clearTimeout(state.timer);
        if (offset) opened = state;
        else if (opened === state) opened = null;
        if (instant || api.motion.reduced()) {
            if (offset) paint(state, offset);
            else dispose(state);
            return;
        }
        state.row.classList.add('is-settling');
        paint(state, offset);
        state.timer = window.setTimeout(function () {
            if (offset) state.row.classList.remove('is-settling');
            else dispose(state);
        }, 440);
    }

    function close(instant) {
        if (gesture && gesture.state && gesture.state !== opened) settle(gesture.state, 0, instant);
        if (gesture) window.clearTimeout(gesture.hold);
        gesture = null;
        if (opened) settle(opened, 0, instant);
    }

    function openMenu(row) {
        var source = row.__swipe;
        var actions = source && typeof source.menu === 'function' ? source.menu() : [];
        if (!actions.length || !api.openActions) return false;
        close(false);
        api.openActions({id: 'row-actions', title: source.title, actions: actions, anchor: row});
        return true;
    }

    function pointerDown(event) {
        if (gesture) window.clearTimeout(gesture.hold);
        gesture = null;
        if (!api.isEnabled() || event.isPrimary === false || !event.target.closest) return;
        var row = event.target.closest(ROW);
        if (opened) {
            if (event.target.closest('.admin-mobile-swipe')) return;
            if (row !== opened.row) {
                if (event.target.closest('.admin-mobile-card-list')) mute(420);
                close(false);
                return;
            }
        }
        if (!row || !row.__swipe || event.pointerType === 'mouse' || selecting(row) || event.target.closest('input:not(.admin-mobile-switch), select, textarea')) return;
        var touch = gesture = {
            row: row,
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            state: opened,
            base: opened ? opened.offset : 0,
            locked: false,
            lastX: event.clientX,
            lastTime: event.timeStamp,
            velocity: 0,
            hold: 0
        };
        if (!opened && !event.target.closest('.admin-mobile-switch')) touch.hold = window.setTimeout(function () {
            if (gesture !== touch) return;
            gesture = {row: row, id: touch.id, held: true};
            mute(60000);
            if (openMenu(row) && navigator.vibrate) navigator.vibrate(8);
        }, HOLD);
    }

    function pointerMove(event) {
        if (!gesture || event.pointerId !== gesture.id || gesture.held) return;
        var across = event.clientX - gesture.x;
        var down = event.clientY - gesture.y;
        if (!gesture.locked) {
            if (Math.abs(across) < SLOP && Math.abs(down) < SLOP) return;
            window.clearTimeout(gesture.hold);
            if (Math.abs(down) >= Math.abs(across) || (across > 0 && !gesture.base)) {
                gesture = null;
                return;
            }
            gesture.state = gesture.state || build(gesture.row);
            if (!gesture.state) {
                gesture = null;
                return;
            }
            gesture.locked = true;
            gesture.x += across > 0 ? SLOP : -SLOP;
            across = event.clientX - gesture.x;
            window.clearTimeout(gesture.state.timer);
            gesture.row.classList.remove('is-settling');
            gesture.row.classList.add('is-swiped');
            try { gesture.row.setPointerCapture(event.pointerId); } catch (error) {}
        }
        var elapsed = Math.max(1, event.timeStamp - gesture.lastTime);
        gesture.velocity = gesture.velocity * .4 + (event.clientX - gesture.lastX) / elapsed * .6;
        gesture.lastX = event.clientX;
        gesture.lastTime = event.timeStamp;
        var width = gesture.state.width;
        var offset = Math.min(0, gesture.base + across);
        // Past the last button the row gets heavier instead of stopping dead
        if (offset < -width) offset = -width - STRETCH * (1 - 1 / ((-width - offset) * .55 / STRETCH + 1));
        paint(gesture.state, offset);
    }

    function pointerEnd(event) {
        if (!gesture || event.pointerId !== gesture.id) return;
        var ended = gesture;
        gesture = null;
        window.clearTimeout(ended.hold);
        if (ended.held) {
            mute(350);
            return;
        }
        if (!ended.locked) {
            if (ended.base) {
                mute(350);
                settle(ended.state, 0);
            }
            return;
        }
        // Short drags still end in a tap on some phones
        mute(120);
        var state = ended.state;
        var speed = event.timeStamp - ended.lastTime > 90 ? 0 : ended.velocity;
        var open = event.type === 'pointercancel' ? !!ended.base : (speed < -.35 || (speed < .35 && state.offset < -state.width / 2));
        settle(state, open ? -state.width : 0);
    }

    function click(event) {
        if (!muted || event.isTrusted === false) return;
        muted = false;
        window.clearTimeout(muteTimer);
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    function contextMenu(event) {
        var row = event.target.closest && event.target.closest(ROW);
        if (!row || !row.__swipe || !api.isEnabled() || selecting(row)) return;
        event.preventDefault();
        if (event.pointerType === 'mouse' || (event.pointerType === undefined && event.button === 2 && !gesture)) openMenu(row);
    }

    function scrolled(event) {
        if (opened && (event.target === document || event.target.contains(opened.row))) close(false);
    }

    document.addEventListener('pointerdown', pointerDown, {passive: true});
    document.addEventListener('pointermove', pointerMove, {passive: true});
    document.addEventListener('pointerup', pointerEnd, {passive: true});
    document.addEventListener('pointercancel', pointerEnd, {passive: true});
    document.addEventListener('contextmenu', contextMenu);
    document.addEventListener('scroll', scrolled, {passive: true, capture: true});
    window.addEventListener('click', click, true);

    api.swipe = {
        /** Puts the open row back; instant skips the animation, for a list about to be redrawn */
        close: close,
        /** A row that gets new content or leaves the list */
        release: function (row) {
            if (gesture && gesture.row === row) {
                window.clearTimeout(gesture.hold);
                if (gesture.state && gesture.state !== opened) dispose(gesture.state);
                gesture = null;
            }
            if (opened && opened.row === row) {
                dispose(opened);
                opened = null;
            }
        }
    };
}(window, document));
