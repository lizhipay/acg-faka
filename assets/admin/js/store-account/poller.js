/* Unread store notices: one poller across tabs (localStorage lock + BroadcastChannel), visible tabs only,
   silent backoff on failure. Talks to the store page through `acg:store-unread` and the shared channel. */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.poller) return;

    const {state, count, clean, httpUrl, emit} = SA;
    const KEY_LAST = 'acg-store-notices:last';
    const KEY_LOCK = 'acg-store-notices:lock';
    const CHANNEL = 'acg-store-notices';
    const EVENT = 'acg:store-unread';
    const INTERVAL = 90 * 1000;
    const STALE = 30 * 1000;
    const LOCK_TTL = 25 * 1000;
    const MAX_BACKOFF = 15 * 60 * 1000;
    const LIMIT = 5;
    const TAB = Math.random().toString(36).slice(2) + Date.now().toString(36);

    let channel = null;
    let timer = 0;
    let inflight = null;
    let failures = 0;
    let started = false;
    let dispatching = false;
    state.countAt = 0;

    const storage = (() => {
        try {
            const probe = '__sa_probe__';
            window.localStorage.setItem(probe, '1');
            window.localStorage.removeItem(probe);
            return window.localStorage;
        } catch (error) {
            return null;
        }
    })();
    const read = key => {
        if (!storage) return null;
        try {
            const value = JSON.parse(storage.getItem(key) || 'null');
            return value && typeof value === 'object' ? value : null;
        } catch (error) {
            return null;
        }
    };
    const write = (key, value) => {
        if (!storage) return;
        try {
            storage.setItem(key, JSON.stringify(value));
        } catch (error) {
            // quota or privacy mode: this tab simply polls on its own
        }
    };

    /* ---------- notice rows ---------- */

    const sanitizeNotice = row => {
        if (!row || typeof row !== 'object') return null;
        const id = count(row.id);
        const type = count(row.type);
        if (!id || ![1, 2, 3].includes(type)) return null;
        const plugin = row.plugin && typeof row.plugin === 'object' ? row.plugin : {};
        const actor = row.actor && typeof row.actor === 'object' ? row.actor : {};
        return {
            id: id,
            type: type,
            plugin: {id: count(plugin.id), name: clean(String(plugin.name || '').replace(/<[^>]*>/g, ''), 80), icon: httpUrl(plugin.icon)},
            threadId: count(row.thread_id),
            commentId: count(row.comment_id),
            actor: {
                name: clean(actor.name, 32),
                role: [0, 1, 2].includes(Number(actor.role)) ? Number(actor.role) : 0,
                hue: count(actor.hue) % 360,
                avatar: httpUrl(actor.avatar)
            },
            summary: clean(row.summary, 200),
            read: row.is_read === true,
            date: String(row.create_date || '')
        };
    };
    const sanitizeList = list => (Array.isArray(list) ? list : []).map(sanitizeNotice).filter(item => item && !item.read).slice(0, LIMIT);
    // Rows travel between tabs in the API's own shape so every tab sanitizes them the same way.
    const raw = item => ({
        id: item.id, type: item.type,
        plugin: {id: item.plugin.id, name: item.plugin.name, icon: item.plugin.icon},
        thread_id: item.threadId, comment_id: item.commentId,
        actor: {name: item.actor.name, role: item.actor.role, hue: item.actor.hue, avatar: item.actor.avatar},
        summary: item.summary, is_read: false, create_date: item.date
    });

    /* ---------- state ---------- */

    // The list is "complete" when it holds every unread notice we can show (up to LIMIT).
    const listMatches = () => state.notices.length === Math.min(state.unread, LIMIT);

    const setUnread = (value, source) => {
        const unread = count(value);
        const previous = state.unread;
        state.unread = unread;
        if (unread === 0) {
            state.notices = [];
            state.noticesStale = false;
        } else if (unread !== previous || !listMatches()) {
            state.noticesStale = true;
        }
        if (unread !== previous || source === 'service') emit('unread', {unread: unread, previous: previous, source: source});
        return unread !== previous;
    };

    const ADOPT_MAX_AGE = 10 * 60 * 1000;
    const ours = snapshot => !!snapshot && typeof snapshot === 'object' && !!state.account && Number(snapshot.uid) === state.account.id;

    /** snapshot: {uid, at, unread, list|null, listAt} */
    const applySnapshot = (snapshot, source) => {
        if (!ours(snapshot)) return;
        const previous = state.unread;
        state.countAt = Math.max(state.countAt, Number(snapshot.at) || 0);
        state.unread = count(snapshot.unread);
        if (Array.isArray(snapshot.list)) {
            state.notices = sanitizeList(snapshot.list);
            state.noticesAt = Number(snapshot.listAt) || Number(snapshot.at) || Date.now();
            state.noticesError = false;
            state.noticesStale = !listMatches();
        } else {
            state.noticesStale = state.unread > 0;
            if (state.unread === 0) state.notices = [];
        }
        if (state.unread !== previous) emit('unread', {unread: state.unread, previous: previous, source: source});
        emit('notices', {source: source});
    };

    const snapshotNow = () => ({
        uid: state.account ? state.account.id : 0,
        at: state.countAt,
        unread: state.unread,
        list: state.noticesStale ? null : state.notices.map(raw),
        listAt: state.noticesAt
    });
    const persist = () => write(KEY_LAST, snapshotNow());

    const broadcast = message => {
        if (!channel) return;
        try {
            channel.postMessage(message);
        } catch (error) {
            // a closed channel is not worth surfacing
        }
    };
    const announce = () => {
        dispatching = true;
        try {
            window.dispatchEvent(new CustomEvent(EVENT, {detail: {unread: state.unread}}));
        } finally {
            dispatching = false;
        }
        broadcast({type: 'unread', unread: state.unread});
        broadcast({type: 'snapshot', snapshot: snapshotNow()});
    };

    /* ---------- cross-tab lock ---------- */

    // localStorage has no atomic compare-and-set: write our id, wait a beat, and only proceed if it is still ours
    // (two tabs claiming at the same moment both see the later writer and only that one polls).
    const claim = () => new Promise(resolve => {
        if (!storage) {
            resolve(true);
            return;
        }
        const lock = read(KEY_LOCK);
        if (lock && Number(lock.until) > Date.now() && lock.id !== TAB) {
            resolve(false);
            return;
        }
        write(KEY_LOCK, {id: TAB, until: Date.now() + LOCK_TTL});
        window.setTimeout(() => {
            const check = read(KEY_LOCK);
            resolve(!!check && check.id === TAB);
        }, 40 + Math.floor(Math.random() * 80));
    });
    const release = backoffUntil => {
        if (!storage) return;
        const lock = read(KEY_LOCK);
        const foreign = lock && lock.id !== TAB && lock.id !== 'backoff' && Number(lock.until) > Date.now();
        if (foreign) return;
        if (backoffUntil) write(KEY_LOCK, {id: 'backoff', until: backoffUntil});
        else storage.removeItem(KEY_LOCK);
    };
    const blockedUntil = () => {
        const lock = read(KEY_LOCK);
        return lock && Number(lock.until) > Date.now() ? Number(lock.until) : 0;
    };
    const backoff = () => Math.min(MAX_BACKOFF, INTERVAL * Math.pow(2, Math.max(0, failures - 1)));

    /* ---------- fetching ---------- */

    const request = () => {
        const before = state.unread;
        return SA.request('socialNotices', {unread: 1, limit: LIMIT, page: 1}).then(data => {
            failures = 0;
            state.available = true;
            const now = Date.now();
            const snapshot = {uid: state.account ? state.account.id : 0, at: now, unread: count(data.unread), list: sanitizeList(data.list).map(raw), listAt: now};
            release();
            applySnapshot(snapshot, 'poll');
            persist();
            broadcast({type: 'snapshot', snapshot: snapshotNow()});
            if (state.unread !== before) {
                dispatching = true;
                try {
                    window.dispatchEvent(new CustomEvent(EVENT, {detail: {unread: state.unread}}));
                } finally {
                    dispatching = false;
                }
                broadcast({type: 'unread', unread: state.unread});
            }
            return true;
        }, error => {
            failures++;
            release(Date.now() + backoff());
            state.noticesError = true;
            if (error && Number(error.code) === 503) state.available = false;
            emit('notices', {source: 'error'});
            return false;
        });
    };

    /** user: true when the person opened the popover (skips the backoff, never double-polls with another tab). */
    const fetchNow = user => {
        if (inflight) return inflight;
        if (!state.account) return Promise.resolve(false);
        inflight = claim().then(owned => {
            if (!owned) {
                const lock = read(KEY_LOCK);
                if (!user || !lock || lock.id !== 'backoff') return false;
            }
            return request();
        }).finally(() => {
            inflight = null;
            schedule();
        });
        return inflight;
    };

    const lastAt = () => {
        const last = read(KEY_LAST);
        return Math.max(state.countAt || 0, ours(last) ? Number(last.at) || 0 : 0);
    };
    const due = () => Math.max(lastAt() + (failures ? backoff() : INTERVAL), blockedUntil()) - Date.now();

    function schedule() {
        window.clearTimeout(timer);
        if (!started || document.hidden) return;
        const wait = Math.max(1500, due()) + Math.floor(Math.random() * 2500);
        timer = window.setTimeout(tick, Math.min(wait, MAX_BACKOFF));
    }

    function tick() {
        if (document.hidden) return;
        if (due() <= 0) fetchNow(false);
        else schedule();
    }

    const adoptShared = () => {
        const last = read(KEY_LAST);
        if (ours(last) && Number(last.at) > state.countAt) applySnapshot(last, 'storage');
    };

    const onVisibility = () => {
        if (document.hidden) {
            window.clearTimeout(timer);
            return;
        }
        adoptShared();
        if (blockedUntil() <= Date.now() && Date.now() - lastAt() > STALE) fetchNow(false);
        else schedule();
    };

    /* ---------- signals from the store page and other tabs ---------- */

    const onUnreadEvent = event => {
        if (dispatching) return;
        const detail = event && event.detail;
        if (!detail || detail.unread === undefined || detail.unread === null) return;
        state.countAt = Date.now();
        if (setUnread(detail.unread, 'event')) {
            persist();
            emit('notices', {source: 'event'});
        }
    };

    const onChannel = event => {
        const data = event && event.data;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'snapshot' && data.snapshot) {
            applySnapshot(data.snapshot, 'channel');
        } else if (data.type === 'unread' && data.unread !== undefined) {
            state.countAt = Date.now();
            if (setUnread(data.unread, 'channel')) emit('notices', {source: 'channel'});
        }
    };

    const onStorage = event => {
        if (channel || event.key !== KEY_LAST || !event.newValue) return;
        try {
            applySnapshot(JSON.parse(event.newValue), 'storage');
        } catch (error) {
            // ignore malformed values
        }
    };

    /** Called once the header has a store account. `unread` is /service's count (null on stores that do not send it). */
    const start = unread => {
        const last = read(KEY_LAST);
        if (ours(last) && Date.now() - (Number(last.at) || 0) < ADOPT_MAX_AGE) applySnapshot(last, 'storage');
        if (unread !== null && unread !== undefined) {
            state.countAt = Date.now();
            setUnread(unread, 'service');
            persist();
        }
        if (!started) {
            started = true;
            if (typeof window.BroadcastChannel === 'function') {
                try {
                    channel = new window.BroadcastChannel(CHANNEL);
                    channel.addEventListener('message', onChannel);
                } catch (error) {
                    channel = null;
                }
            }
            window.addEventListener(EVENT, onUnreadEvent);
            window.addEventListener('storage', onStorage);
            document.addEventListener('visibilitychange', onVisibility);
        }
        if (!document.hidden && Date.now() - lastAt() > STALE && blockedUntil() <= Date.now()) fetchNow(false);
        else schedule();
    };

    /** Optimistic local update after a notice is opened from the header. */
    const markRead = ids => {
        const set = new Set(ids.map(count).filter(Boolean));
        if (!set.size) return Promise.resolve();
        state.notices = state.notices.filter(item => !set.has(item.id));
        state.countAt = Date.now();
        setUnread(Math.max(0, state.unread - set.size), 'local');
        persist();
        emit('notices', {source: 'local'});
        announce();
        return SA.request('socialNoticeRead', {ids: Array.from(set).join(',')}).then(data => {
            if (data && data.unread !== undefined && count(data.unread) !== state.unread) {
                setUnread(data.unread, 'server');
                persist();
                emit('notices', {source: 'server'});
                announce();
            }
        }, () => {
            // keep the optimistic state; the next poll corrects it
        });
    };

    SA.poller = {
        start,
        refresh: () => fetchNow(true),
        markRead,
        needsRefresh: () => state.noticesError
            || Date.now() - lastAt() > STALE
            || (state.unread > 0 && (state.noticesStale || Date.now() - state.noticesAt > STALE)),
        limit: LIMIT
    };
})(window, document);
