class Loading {
    static _overlay = null;
    static _inlineHost = null; // 当前内联宿主
    static _inlineEl = null;   // 当前内联loader
    static _progress = null;   // 顶部进度条状态

    /**
     * 显示加载动画
     * overlay 模式下遮罩立刻生效，挡住重复点击；雾层与转圈由 CSS 延迟（--chahuo-ring-delay）才显形，快请求不会闪一下
     * @param {Object} opts
     *  - inline: 选择器或元素，将 loader 内联插入到该元素中；不传则使用全屏遮罩
     *  - size: 直径（number|css，默认 50 或使用 CSS 变量）
     *  - color: 颜色（默认 #25b09b）
     *  - border: 圈线粗细（number|css，默认 4）
     *  - overlayAlpha: 遮罩透明度（0~1），仅 overlay 模式有效
     */
    static show(opts = {}) {
        const { inline, size, color, border, overlayAlpha } = opts;

        if (inline) {
            const host = (typeof inline === 'string') ? document.querySelector(inline) : inline;
            if (!host) {
                console.warn('[Loading] inline 宿主未找到：', inline);
                return;
            }
            // 清理旧的 inline
            this._cleanupInline();
            this._inlineHost = host;

            // 宿主加内联容器（避免影响原布局）
            const wrap = document.createElement('span');
            wrap.className = 'chahuo-ring-inline';
            const ring = document.createElement('span');
            ring.className = 'chahuo-ring';
            wrap.appendChild(ring);
            host.appendChild(wrap);
            this._inlineEl = wrap;

            // 样式覆写
            if (size != null) ring.style.setProperty('--chahuo-ring-size', typeof size === 'number' ? size + 'px' : String(size));
            if (color) ring.style.setProperty('--chahuo-ring-color', color);
            if (border != null) ring.style.setProperty('--chahuo-ring-border', typeof border === 'number' ? border + 'px' : String(border));

            return;
        }

        // overlay 模式
        this._ensureOverlay();
        const ov = this._overlay;
        ov.setAttribute('mask-hidden', 'false');

        // 样式覆写（作用于 overlay 内的 ring）
        const ring = ov.querySelector('.chahuo-ring');
        if (size != null) ring.style.setProperty('--chahuo-ring-size', typeof size === 'number' ? size + 'px' : String(size));
        if (color) ring.style.setProperty('--chahuo-ring-color', color);
        if (border != null) ring.style.setProperty('--chahuo-ring-border', typeof border === 'number' ? border + 'px' : String(border));
        if (typeof overlayAlpha === 'number') ov.style.setProperty('--chahuo-ring-overlay', `rgba(0,0,0,${overlayAlpha})`);
    }

    /** 隐藏（同时清理 overlay 与 inline） */
    static hide() {
        if (this._overlay) this._overlay.setAttribute('mask-hidden', 'true');
        this._cleanupInline();
    }

    /**
     * 顶部细进度条（无刷新换页用）：不挡操作，超过 delay 毫秒还没结束才出现，先快后慢地往前走
     * @param {number} delay
     */
    static progressStart(delay = 250) {
        const p = this._ensureProgress();
        if (p.timer || (p.visible && !p.leaving)) {
            return;
        }
        if (p.leaving) {
            this._progressRun(this._progressScale());
            return;
        }
        p.timer = window.setTimeout(() => {
            p.timer = 0;
            this._progressRun(0);
        }, Math.max(0, delay));
    }

    /** 进度条走完并淡出；还没出现就直接取消，什么都不显示 */
    static progressDone() {
        const p = this._progress;
        if (!p) {
            return;
        }
        if (p.timer) {
            window.clearTimeout(p.timer);
            p.timer = 0;
        }
        if (!p.visible || p.leaving) {
            return;
        }
        p.leaving = true;
        const el = p.el;
        const from = this._progressScale();
        this._progressCancel();
        if (this._reducedMotion() || typeof el.animate !== 'function') {
            p.anims = [this._animate(el, [{opacity: 1}, {opacity: 0}], {duration: 160, fill: 'forwards'})];
        } else {
            p.anims = [
                this._animate(el, [{transform: `scaleX(${from})`}, {transform: 'scaleX(1)'}], {duration: 200, easing: 'cubic-bezier(.2, 0, 0, 1)', fill: 'forwards'}),
                this._animate(el, [{opacity: 1}, {opacity: 0}], {duration: 220, delay: 140, easing: 'linear', fill: 'forwards'})
            ];
        }
        const last = p.anims[p.anims.length - 1];
        const finish = () => {
            if (!p.leaving) {
                return;
            }
            this._progressCancel();
            p.visible = false;
            p.leaving = false;
            el.hidden = true;
        };
        if (last && last.finished) {
            last.finished.then(finish, () => {});
        } else {
            window.setTimeout(finish, 400);
        }
    }

    /* ============ 内部 ============ */
    static _ensureOverlay() {
        if (this._overlay) return;
        const ov = document.createElement('div');
        ov.className = 'chahuo-ring-overlay';
        ov.setAttribute('mask-hidden', 'true');

        const ring = document.createElement('span');
        ring.className = 'chahuo-ring';

        ov.appendChild(ring);
        document.body.appendChild(ov);
        this._overlay = ov;
    }

    static _cleanupInline() {
        if (this._inlineEl && this._inlineEl.parentNode) {
            this._inlineEl.parentNode.removeChild(this._inlineEl);
        }
        this._inlineEl = null;
        this._inlineHost = null;
    }

    static _ensureProgress() {
        if (this._progress && this._progress.el.isConnected) {
            return this._progress;
        }
        const el = document.createElement('div');
        el.className = 'chahuo-progress';
        el.setAttribute('aria-hidden', 'true');
        el.hidden = true;
        document.body.appendChild(el);
        this._progress = {el: el, timer: 0, visible: false, leaving: false, anims: []};
        return this._progress;
    }

    static _progressRun(from) {
        const p = this._progress;
        const el = p.el;
        this._progressCancel();
        p.visible = true;
        p.leaving = false;
        el.hidden = false;
        if (this._reducedMotion() || typeof el.animate !== 'function') {
            // 减少动效：整条静止显示，只做透明度
            el.style.transform = 'none';
            p.anims = [this._animate(el, [{opacity: 0}, {opacity: 1}], {duration: 160, fill: 'forwards'})];
            return;
        }
        el.style.transform = '';
        // 越往后越慢，永远停在 92% 之前，等 progressDone() 收尾
        p.anims = [
            this._animate(el, [{opacity: from > 0 ? 1 : 0}, {opacity: 1}], {duration: 160, fill: 'forwards'}),
            this._animate(el, [
                {transform: `scaleX(${from})`},
                {transform: `scaleX(${Math.max(from, .3)})`, offset: .04},
                {transform: `scaleX(${Math.max(from, .62)})`, offset: .25},
                {transform: `scaleX(${Math.max(from, .82)})`, offset: .6},
                {transform: `scaleX(${Math.max(from, .92)})`}
            ], {duration: 12000, easing: 'cubic-bezier(.3, .6, .4, 1)', fill: 'forwards'})
        ];
    }

    static _progressScale() {
        const p = this._progress;
        if (!p || !p.el) return 0;
        try {
            const m = window.getComputedStyle(p.el).transform;
            if (!m || m === 'none') return p.visible ? 1 : 0;
            const v = m.match(/^matrix\(([^,]+),/);
            return v ? Math.min(1, Math.max(0, parseFloat(v[1]) || 0)) : 0;
        } catch (e) {
            return 0;
        }
    }

    static _progressCancel() {
        const p = this._progress;
        if (!p) return;
        p.anims.forEach(anim => {
            try {
                anim && anim.cancel();
            } catch (e) {
                // already gone
            }
        });
        p.anims = [];
    }

    static _animate(el, frames, options) {
        try {
            return el.animate(frames, options);
        } catch (e) {
            return null;
        }
    }

    static _reducedMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
}
