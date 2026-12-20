!function () {
    'use strict';
    /* Emoji picker for the app-store comment composer (loaded before social.js).
       Desktop: a popover above the composer. Phone sheet: an in-flow panel under the composer that takes the
       keyboard's place, like chat apps. Emoji are plain text; the caller inserts them and enforces the length limit. */

    const previous = window.StoreEmoji;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // a stale instance must not block the new one
        }
    }

    const STYLE_ID = 'store-emoji-style';
    const STYLE_REV = 'emoji-1';
    const RECENT_KEY = 'acg_store_emoji_recent';
    const RECENT_MAX = 24;
    //Base characters that render as text unless followed by VS16
    const TEXT_DEFAULT = new Set(Array.from('✌☝✍❤❣🖐🖥⌨🛠⚙⚠▶✔'));
    const withPresentation = value => {
        const chars = Array.from(value);
        return chars.length === 1 && TEXT_DEFAULT.has(chars[0]) ? value + '\uFE0F' : value;
    };
    const list = text => text.trim().split(/\s+/).map(withPresentation);
    //Literal i18n calls only: the string extractor does not follow variables
    const GROUPS = [
        {key: 'recent', icon: 'schedule', label: () => i18n('最近使用'), items: null},
        {key: 'smileys', icon: 'sentiment_satisfied_alt', label: () => i18n('笑脸'), items: list(`
            😀 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😝 🤗 🤭 🤫 🤔 🤨 😐 😑 😶 😏 😒
            🙄 😬 😌 😔 😪 😴 😷 🤯 🥳 😎 🤓 🧐 😕 😮 😲 😳 🥺 😰 😢 😭 😱 😩 🥱 😤 😡 🤡 👻 🤖 💩 🙈 🐶`)},
        {key: 'gestures', icon: 'thumb_up_off_alt', label: () => i18n('手势'), items: list(`
            👍 👎 👏 🙌 🙏 🤝 👌 ✌ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝ ✋ 👋 🖐 💪 👊 ✊ 🤛 🤜 👐 🤲 ✍ 👀 🧠`)},
        {key: 'hearts', icon: 'favorite_border', label: () => i18n('爱心'), items: list(`
            ❤ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣ 💕 💞 💓 💗 💖 💘 💝 💟 💋 😻 🌹 💐 🥀`)},
        {key: 'party', icon: 'celebration', label: () => i18n('庆祝'), items: list(`
            🎉 🎊 🎈 🎁 🎀 🎂 🍰 🧧 🏮 🎆 ✨ 🌟 ⭐ 🏆 🥇 🥈 🥉 🏅 👑 💎 🍻 🥂 🍾 🎯 🎵 🎶 🌈`)},
        {key: 'objects', icon: 'emoji_objects', label: () => i18n('物品'), items: list(`
            💻 🖥 ⌨ 📱 🔋 🔌 💡 📷 🎮 🧩 📦 📧 📝 📌 📎 🔖 📚 📊 📈 📉 🔑 🔒 🛠 🔧 ⚙ 🧰
            🧪 🐛 🛒 💰 💳 ⏰ ⏳ ☕ 🍵 🍉 🍋 🍺 🚀`)},
        {key: 'symbols', icon: 'emoji_symbols', label: () => i18n('符号'), items: list(`
            ✅ ✔ ❌ ⭕ ❗ ❓ 💯 🆗 🆕 🆙 🆒 🔝 🔥 ⚡ 💥 💢 💤 💬 💭 ⚠ 🚫 ⛔ 🔴 🟢 🔵 ⚪ ⚫
            ➕ ➖ 🔁 🔄 ▶ 🔔 📣 🔗`)}
    ];
    const KNOWN = new Set(GROUPS.filter(group => group.items).flatMap(group => group.items));

    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    const mi = name => h('span', {class: 'material-icons-outlined', 'aria-hidden': 'true', text: name});
    const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* ---------- recently used (only emoji from the curated set are kept) ---------- */

    const readRecent = () => {
        try {
            const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) || '[]');
            return Array.isArray(raw) ? raw.filter(item => typeof item === 'string' && KNOWN.has(item)).slice(0, RECENT_MAX) : [];
        } catch (error) {
            return [];
        }
    };
    const pushRecent = emoji => {
        if (!KNOWN.has(emoji)) return;
        const next = [emoji].concat(readRecent().filter(item => item !== emoji)).slice(0, RECENT_MAX);
        try {
            window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
        } catch (error) {
            // private mode or full storage: recents just do not persist
        }
    };

    /* ---------- picker ---------- */

    let seq = 0;
    const open = new Set();

    class Picker {
        /**
         * options: {host: Element (positioned container), anchor: Element (toggle button),
         *           sheet: () => bool, onPick: emoji => bool, onClose: (reason, hadFocus) => void}
         */
        constructor(options) {
            this.options = options || {};
            this.id = 'se-' + (++seq);
            this.group = readRecent().length ? 'recent' : 'smileys';
            this.alive = true;
            this.build();
        }

        build() {
            this.tabs = GROUPS.map(group => {
                const tab = h('button', {
                    type: 'button', role: 'tab', class: 'se-tab', id: `${this.id}-tab-${group.key}`,
                    'aria-controls': `${this.id}-panel`, 'aria-label': group.label(), title: group.label(), 'data-group': group.key
                }, mi(group.icon));
                tab.addEventListener('click', () => this.show(group.key, false));
                return tab;
            });
            this.tablist = h('div', {class: 'se-tabs', role: 'tablist', 'aria-label': i18n('表情分类')}, this.tabs);
            this.tablist.addEventListener('keydown', event => this.onTabKey(event));
            this.label = h('div', {class: 'se-label', id: `${this.id}-label`});
            this.grid = h('div', {class: 'se-grid', role: 'group', 'aria-labelledby': `${this.id}-label`});
            this.grid.addEventListener('keydown', event => this.onGridKey(event));
            this.grid.addEventListener('click', event => {
                const cell = event.target.closest('.se-cell');
                if (cell && this.grid.contains(cell)) this.pick(cell);
            });
            //Mouse picks keep the caret in the text box (desktop); on the phone sheet the keyboard stays down
            this.grid.addEventListener('mousedown', event => {
                if (event.target.closest('.se-cell')) event.preventDefault();
            });
            this.tablist.addEventListener('mousedown', event => {
                if (!this.isSheet() && event.target.closest('.se-tab')) event.preventDefault();
            });
            this.empty = h('div', {class: 'se-empty', hidden: true}, mi('schedule'), h('span', {text: i18n('还没有用过的表情')}));
            this.scroll = h('div', {class: 'se-scroll', id: `${this.id}-panel`, role: 'tabpanel'}, this.label, this.grid, this.empty);
            this.node = h('div', {class: 'se', role: 'dialog', 'aria-label': i18n('表情'), 'data-mode': this.isSheet() ? 'sheet' : 'pop'},
                h('div', {class: 'se-card'}, this.tablist, this.scroll));
            this.onOutside = event => {
                if (!this.alive) return;
                const target = event.target;
                if (this.node.contains(target) || (this.options.anchor && this.options.anchor.contains(target))) return;
                this.close('outside');
            };
        }

        isSheet() {
            return typeof this.options.sheet === 'function' ? Boolean(this.options.sheet()) : false;
        }

        isOpen() {
            return Boolean(this.node.isConnected && !this.node.classList.contains('is-closing'));
        }

        /** focusGrid: opened from the keyboard, so focus moves into the grid */
        open(focusGrid) {
            if (!this.alive) return;
            window.clearTimeout(this.leaving);
            this.node.classList.remove('is-closing', 'is-in');
            this.node.setAttribute('data-mode', this.isSheet() ? 'sheet' : 'pop');
            if (!this.node.isConnected) (this.options.host || document.body).append(this.node);
            if (this.group === 'recent' && !readRecent().length) this.group = 'smileys';
            this.show(this.group, false);
            this.syncAnchor(true);
            open.add(this);
            document.addEventListener('pointerdown', this.onOutside, true);
            window.requestAnimationFrame(() => this.node.classList.add('is-in'));
            window.setTimeout(() => this.alive && this.node.classList.add('is-in'), 40);
            if (focusGrid) this.focusCell(this.cells()[0] || this.currentTab());
        }

        close(reason) {
            if (!this.node.isConnected || this.node.classList.contains('is-closing')) return;
            const hadFocus = this.node.contains(document.activeElement);
            document.removeEventListener('pointerdown', this.onOutside, true);
            open.delete(this);
            this.syncAnchor(false);
            this.node.classList.remove('is-in');
            this.node.classList.add('is-closing');
            const done = () => {
                this.node.classList.remove('is-closing');
                this.node.remove();
            };
            if (reason === 'destroy' || reducedMotion()) done();
            else this.leaving = window.setTimeout(done, 140);
            if (typeof this.options.onClose === 'function') this.options.onClose(reason || 'close', hadFocus);
        }

        toggle(focusGrid) {
            if (this.isOpen()) this.close('toggle');
            else this.open(focusGrid);
        }

        syncAnchor(expanded) {
            const anchor = this.options.anchor;
            if (!anchor) return;
            anchor.setAttribute('aria-expanded', expanded ? 'true' : 'false');
            anchor.setAttribute('aria-controls', this.id + '-panel');
        }

        destroy() {
            this.close('destroy');
            this.alive = false;
        }

        currentTab() {
            return this.tabs.find(tab => tab.getAttribute('data-group') === this.group) || this.tabs[0];
        }

        cells() {
            return Array.from(this.grid.querySelectorAll('.se-cell'));
        }

        show(key, focusTab) {
            const group = GROUPS.find(item => item.key === key) || GROUPS[1];
            this.group = group.key;
            this.tabs.forEach(tab => {
                const on = tab.getAttribute('data-group') === group.key;
                tab.setAttribute('aria-selected', on ? 'true' : 'false');
                tab.tabIndex = on ? 0 : -1;
            });
            this.scroll.setAttribute('aria-labelledby', `${this.id}-tab-${group.key}`);
            this.label.textContent = group.label();
            const items = group.items || readRecent();
            this.grid.replaceChildren(...items.map((emoji, index) => h('button', {
                type: 'button', class: 'se-cell', tabindex: index === 0 ? '0' : '-1', 'data-e': emoji
            }, emoji)));
            this.grid.hidden = !items.length;
            this.empty.hidden = items.length > 0;
            this.scroll.scrollTop = 0;
            if (focusTab) this.currentTab().focus({preventScroll: true});
        }

        pick(cell) {
            const emoji = cell.getAttribute('data-e') || '';
            if (!emoji) return;
            this.cells().forEach(item => {
                item.tabIndex = item === cell ? 0 : -1;
            });
            const ok = typeof this.options.onPick === 'function' ? this.options.onPick(emoji) !== false : true;
            if (!ok) {
                cell.classList.remove('is-refused');
                void cell.offsetWidth;
                cell.classList.add('is-refused');
                return;
            }
            //The recent tab is not reshuffled under the pointer; it reorders the next time it is shown
            pushRecent(emoji);
            if (!reducedMotion()) {
                cell.classList.remove('is-picked');
                void cell.offsetWidth;
                cell.classList.add('is-picked');
            }
        }

        focusCell(cell) {
            if (!cell) return;
            if (cell.classList.contains('se-cell')) {
                this.cells().forEach(item => {
                    item.tabIndex = item === cell ? 0 : -1;
                });
            }
            cell.focus({preventScroll: true});
            if (cell.classList.contains('se-cell')) cell.scrollIntoView({block: 'nearest'});
        }

        onTabKey(event) {
            const index = this.tabs.indexOf(document.activeElement);
            if (index < 0) return;
            let next = -1;
            if (event.key === 'ArrowRight') next = (index + 1) % this.tabs.length;
            else if (event.key === 'ArrowLeft') next = (index - 1 + this.tabs.length) % this.tabs.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = this.tabs.length - 1;
            else if (event.key === 'ArrowDown') {
                event.preventDefault();
                this.focusCell(this.cells()[0]);
                return;
            } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                this.close('escape');
                return;
            }
            if (next < 0) return;
            event.preventDefault();
            this.show(this.tabs[next].getAttribute('data-group'), true);
        }

        onGridKey(event) {
            const cells = this.cells();
            const index = cells.indexOf(document.activeElement);
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                this.close('escape');
                return;
            }
            if (index < 0) return;
            const top = cells[0].offsetTop;
            const columns = Math.max(1, cells.filter(cell => cell.offsetTop === top).length);
            let next = -1;
            if (event.key === 'ArrowRight') next = Math.min(cells.length - 1, index + 1);
            else if (event.key === 'ArrowLeft') next = Math.max(0, index - 1);
            else if (event.key === 'ArrowDown') next = index + columns < cells.length ? index + columns : index;
            else if (event.key === 'ArrowUp') {
                if (index - columns < 0) {
                    event.preventDefault();
                    this.currentTab().focus({preventScroll: true});
                    return;
                }
                next = index - columns;
            } else if (event.key === 'Home') next = event.ctrlKey ? 0 : index - (index % columns);
            else if (event.key === 'End') next = event.ctrlKey ? cells.length - 1 : Math.min(cells.length - 1, index - (index % columns) + columns - 1);
            else if (event.key === 'PageDown') next = Math.min(cells.length - 1, index + columns * 4);
            else if (event.key === 'PageUp') next = Math.max(0, index - columns * 4);
            if (next < 0) return;
            event.preventDefault();
            this.focusCell(cells[next]);
        }
    }

    const CSS = `
.se{--se-font:"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif;z-index:6;color:var(--ss-text);font-family:var(--md-font,inherit)}
.se[data-mode="pop"]{position:absolute;left:12px;bottom:calc(100% - 4px);width:min(352px,calc(100% - 24px));transform-origin:24px 100%;
 opacity:0;transform:translateY(6px) scale(.98);transition:opacity .16s ease,transform .18s var(--ss-ease,ease)}
.se[data-mode="pop"].is-in{opacity:1;transform:none}
.se[data-mode="pop"].is-closing{opacity:0;transform:translateY(4px) scale(.985);transition-duration:.12s}
.se[data-mode="pop"] .se-card{display:flex;flex-direction:column;height:332px;overflow:hidden;background:var(--ss-surface);
 border:1px solid color-mix(in srgb,var(--ss-text) 10%,transparent);border-radius:18px;
 box-shadow:0 2px 6px rgba(15,23,42,.06),0 22px 48px -18px rgba(15,23,42,.38)}
:root[data-theme="dark"] .se[data-mode="pop"] .se-card{box-shadow:0 22px 48px -16px rgba(0,0,0,.75);border-color:color-mix(in srgb,var(--ss-text) 13%,transparent)}
.se[data-mode="sheet"]{position:relative;margin:8px -16px 0;opacity:0;transition:opacity .16s ease}
.se[data-mode="sheet"].is-in{opacity:1}
.se[data-mode="sheet"].is-closing{display:none}
.se[data-mode="sheet"] .se-card{display:flex;flex-direction:column;height:264px;border-top:1px solid var(--ss-line)}
.se-tabs{flex:none;display:flex;gap:2px;padding:6px 8px 0;border-bottom:1px solid var(--ss-line)}
.se-tab{position:relative;flex:1;display:grid;place-items:center;height:40px;min-width:0;padding:0;border:0;border-radius:10px 10px 0 0;background:transparent;
 color:var(--ss-faint);cursor:pointer;transition:color .15s ease,background-color .15s ease}
.se-tab .material-icons-outlined{font-size:20px}
.se-tab:hover{color:var(--ss-text);background:var(--ss-hover)}
.se-tab[aria-selected="true"]{color:var(--ss-primary)}
.se-tab[aria-selected="true"]::after{content:"";position:absolute;left:28%;right:28%;bottom:-1px;height:2px;border-radius:2px;background:currentColor}
.se-tab:focus-visible,.se-cell:focus-visible{outline:2px solid var(--ss-primary);outline-offset:-2px}
.se-scroll{position:relative;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:2px 12px 12px;scrollbar-width:thin}
.se-label{position:sticky;top:0;z-index:1;margin:0 -12px;padding:8px 14px 4px;font-size:11.5px;font-weight:650;letter-spacing:.02em;color:var(--ss-muted);
 background:linear-gradient(var(--ss-surface) 75%,color-mix(in srgb,var(--ss-surface) 0%,transparent))}
.se-grid{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:0}
.se-grid[hidden]{display:none}
.se[data-mode="sheet"] .se-grid{grid-template-columns:repeat(auto-fill,minmax(42px,1fr))}
.se-cell{display:grid;place-items:center;aspect-ratio:1;min-width:38px;min-height:38px;max-height:44px;padding:0;border:0;border-radius:10px;background:transparent;
 font:400 23px/1 var(--se-font);cursor:pointer;-webkit-user-select:none;user-select:none;transition:background-color .12s ease,transform .12s ease}
.se-cell:hover{background:var(--ss-hover);transform:scale(1.12)}
.se-cell:active{transform:scale(.94)}
.se-cell.is-picked{animation:se-pop .22s var(--ss-spring,ease)}
.se-cell.is-refused{animation:se-no .3s var(--ss-ease,ease)}
@keyframes se-pop{0%{transform:scale(1)}45%{transform:scale(1.28)}100%{transform:scale(1)}}
@keyframes se-no{0%,100%{transform:none}25%{transform:translateX(-3px)}60%{transform:translateX(3px)}}
.se-empty{display:grid;justify-items:center;gap:6px;padding:52px 12px 24px;font-size:12.5px;color:var(--ss-faint)}
.se-empty[hidden]{display:none}
.se-empty .material-icons-outlined{font-size:26px}
@media (hover:none){.se-cell:hover{transform:none;background:transparent}}
@media (prefers-reduced-motion:reduce){.se,.se-cell,.se-tab{transition:none!important;animation:none!important}.se[data-mode="pop"]{transform:none}}
`;

    const ensureStyle = () => {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.setAttribute('data-rev', STYLE_REV);
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    };

    window.StoreEmoji = {
        version: STYLE_REV,
        create: options => {
            ensureStyle();
            return new Picker(options);
        },
        ensureStyle: ensureStyle,
        dispose: () => Array.from(open).forEach(picker => picker.destroy())
    };
}();
