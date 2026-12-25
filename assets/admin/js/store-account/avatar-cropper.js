/* AvatarCropper — reusable avatar cropper.
   Pick (click / drag-drop / paste) → validate → decode with EXIF orientation → pan / zoom / rotate inside a
   circular mask (the crop square is always fully covered) → export a square image (WebP, JPEG fallback).

   const cropper = new AvatarCropper({output: 512, maxOutputBytes: 1 << 20, notice, onChange, onAdjust, onError});
   host.append(cropper.element); cropper.pick(); const {dataUrl} = await cropper.export();
   While a host works with the result: cropper.lock(true); cropper.setStatus(text); cropper.setTone('review' | 'warn' | '').
   Styles: assets/admin/css/avatar-cropper.css */
(function (window, document) {
    'use strict';

    if (window.AvatarCropper) return;

    const i18n = typeof window.i18n === 'function' ? window.i18n : text => text;
    const MB = 1024 * 1024;
    const DEFAULTS = {
        output: 512,
        maxInputBytes: 15 * MB,
        maxOutputBytes: MB,
        minSide: 128,
        maxWorkingSide: 4096,
        maxZoom: 8,
        previews: [96, 48, 28],
        background: '#ffffff',
        notice: '',
        onChange: null,
        onAdjust: null,
        onError: null
    };
    const KIND = {png: 'PNG', jpeg: 'JPEG', webp: 'WebP', gif: 'GIF'};

    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat().forEach(child => {
            if (child === null || child === undefined || child === false) return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    // The admin's phone interface draws its own icons.
    const phone = () => window.AdminMobile && typeof window.AdminMobile.isEnabled === 'function' && window.AdminMobile.isEnabled() ? window.AdminMobile : null;
    const icon = (name, phoneName) => phone() ? phone().iconNode(phoneName || name) : h('span', {class: 'material-icons-outlined', 'aria-hidden': 'true', text: name});
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let seq = 0;

    /* ---------- file checks ---------- */

    const sniff = bytes => {
        const ascii = (start, length) => String.fromCharCode(...bytes.slice(start, start + length));
        if (bytes[0] === 0x89 && ascii(1, 3) === 'PNG') return 'png';
        if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'jpeg';
        if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
        if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'gif';
        if (ascii(4, 4) === 'ftyp') {
            const brand = ascii(8, 4);
            if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return 'heic';
            if (/^(avif|avis)$/.test(brand)) return 'avif';
        }
        return '';
    };
    const headBytes = file => new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result));
        reader.onerror = () => resolve(new Uint8Array(0));
        reader.readAsArrayBuffer(file.slice(0, 32));
    });
    const formatBytes = bytes => bytes >= MB ? (bytes / MB).toFixed(1).replace(/\.0$/, '') + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';

    /* ---------- decoding ---------- */

    const decodeWithImage = file => new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve({source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url)});
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('decode'));
        };
        img.src = url;
    });
    const decode = async file => {
        if (typeof window.createImageBitmap === 'function') {
            try {
                const bitmap = await window.createImageBitmap(file, {imageOrientation: 'from-image'});
                return {source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close && bitmap.close()};
            } catch (error) {
                // older engines reject the options bag; <img> applies EXIF orientation by default
            }
        }
        return decodeWithImage(file);
    };
    // Keep the working copy at most maxSide on its long edge so huge photos stay fast and memory-safe.
    const workingCopy = (decoded, maxSide) => {
        const longest = Math.max(decoded.width, decoded.height);
        if (longest <= maxSide) return decoded;
        const ratio = maxSide / longest;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(decoded.width * ratio));
        canvas.height = Math.max(1, Math.round(decoded.height * ratio));
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
        decoded.release();
        return {source: canvas, width: canvas.width, height: canvas.height, release: () => {
            canvas.width = 0;
            canvas.height = 0;
        }};
    };

    class AvatarCropper {
        constructor(options) {
            this.options = Object.assign({}, DEFAULTS, options || {});
            this.id = 'ac-' + (++seq);
            this.image = null;            // {source, width, height, release}
            this.imageSeq = 0;
            this.kind = '';
            this.rot = 0;                 // quarter turns clockwise
            this.zoom = 1;                // 1 = cover the crop square
            this.nx = 0;                  // image centre offset, in crop diameters
            this.ny = 0;
            this.size = 0;                // stage CSS px
            this.dpr = 1;
            this.frame = 0;
            this.pointers = new Map();
            this.gesture = null;
            this.locked = false;
            this.destroyed = false;
            this.build();
            this.bind();
            this.element.avatarCropper = this;
        }

        /* ---------- DOM ---------- */

        build() {
            const o = this.options;
            const hintId = this.id + '-hint';
            this.input = h('input', {type: 'file', class: 'ac__file', accept: 'image/png,image/jpeg,image/webp,image/gif,.heic,.heif', tabindex: '-1', 'aria-hidden': 'true'});
            this.canvas = h('canvas', {class: 'ac__canvas', 'aria-hidden': 'true'});
            this.drop = h('button', {type: 'button', class: 'ac__drop'},
                h('span', {class: 'ac__drop-icon'}, icon('add_photo_alternate')),
                h('span', {class: 'ac__drop-title', text: i18n('选择图片')}),
                h('span', {class: 'ac__drop-sub', text: i18n('也可以把图片拖到这里，或直接粘贴')}),
                h('span', {class: 'ac__drop-meta', text: i18n('PNG、JPEG、WebP 或 GIF，不超过 15 MB')}));
            this.busy = h('div', {class: 'ac__busy', 'aria-hidden': 'true'}, h('span', {class: 'ac__spinner'}));
            this.stage = h('div', {
                class: 'ac__stage',
                tabindex: '-1',
                role: 'application',
                'aria-roledescription': i18n('裁剪区域'),
                'aria-label': i18n('头像裁剪区域'),
                'aria-describedby': hintId
            }, this.canvas, h('div', {class: 'ac__mask', 'aria-hidden': 'true'}), h('div', {class: 'ac__ring', 'aria-hidden': 'true'}), this.drop, this.busy);

            this.error = h('div', {class: 'ac__error', role: 'alert', hidden: true});
            const tool = (name, label, handler) => {
                const node = h('button', {type: 'button', class: 'ac__tool', 'aria-label': label, title: label, disabled: true}, icon(name, name === 'restart_alt' ? 'undo' : ''));
                node.addEventListener('click', handler);
                return node;
            };
            this.zoomOut = tool('remove', i18n('缩小'), () => this.zoomBy(1 / 1.25));
            this.zoomIn = tool('add', i18n('放大'), () => this.zoomBy(1.25));
            this.rotateBtn = tool('rotate_right', i18n('向右旋转 90°'), () => this.rotate());
            this.resetBtn = tool('restart_alt', i18n('还原'), () => this.resetView(true));
            this.replaceBtn = tool('photo_library', i18n('换一张图片'), () => this.pick());
            this.slider = h('input', {type: 'range', class: 'ac__slider', min: '0', max: '1000', step: '1', value: '0', 'aria-label': i18n('缩放'), disabled: true});
            this.controls = h('div', {class: 'ac__controls'},
                h('div', {class: 'ac__zoom'}, this.zoomOut, this.slider, this.zoomIn),
                h('div', {class: 'ac__tools'}, this.rotateBtn, this.resetBtn, this.replaceBtn));

            this.previewCanvases = o.previews.map(size => h('canvas', {class: 'ac__preview', width: size, height: size, style: `width:${size}px;height:${size}px`}));
            this.previews = h('div', {class: 'ac__previews', 'aria-hidden': 'true'},
                h('span', {class: 'ac__previews-label', text: i18n('预览')}),
                h('div', {class: 'ac__previews-row'}, this.previewCanvases.map(canvas => h('span', {class: 'ac__preview-wrap'}, canvas))));
            this.hint = h('p', {class: 'ac__hint', id: hintId},
                h('span', {class: 'ac__hint-pointer', text: phone() ? i18n('拖动调整位置，双指缩放。') : i18n('拖动调整位置，滚轮或双指缩放。')}),
                h('span', {class: 'ac__hint-keys', text: i18n('键盘：方向键移动，+ / − 缩放，R 旋转，0 还原。')}),
                o.notice ? h('span', {class: 'ac__hint-note', text: o.notice}) : null);
            this.statusText = h('span', {class: 'ac__status-text'});
            this.status = h('p', {class: 'ac__status', hidden: true}, h('span', {class: 'ac__status-dot', 'aria-hidden': 'true'}), this.statusText);
            this.element = h('div', {class: 'ac', 'data-state': 'empty'},
                h('div', {class: 'ac__layout'},
                    h('div', {class: 'ac__main'}, this.stage, this.controls),
                    h('div', {class: 'ac__side'}, this.previews),
                    h('div', {class: 'ac__foot'}, this.hint, this.status),
                    this.error),
                this.input);
        }

        bind() {
            this.drop.addEventListener('click', () => this.pick());
            this.input.addEventListener('change', () => {
                const file = this.input.files && this.input.files[0];
                this.input.value = '';
                if (file) this.load(file);
            });

            const prevent = event => {
                if (!this.hasFiles(event) || this.locked) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
                this.element.classList.add('is-dragover');
            };
            this.element.addEventListener('dragenter', prevent);
            this.element.addEventListener('dragover', prevent);
            this.element.addEventListener('dragleave', event => {
                if (!this.element.contains(event.relatedTarget)) this.element.classList.remove('is-dragover');
            });
            this.element.addEventListener('drop', event => {
                this.element.classList.remove('is-dragover');
                if (!this.hasFiles(event)) return;
                if (this.locked) {
                    event.preventDefault();
                    return;
                }
                event.preventDefault();
                const file = event.dataTransfer.files[0];
                if (file) this.load(file);
            });

            this.onPaste = event => {
                if (this.locked || !this.element.isConnected || this.element.offsetParent === null) return;
                const items = event.clipboardData ? Array.from(event.clipboardData.items || []) : [];
                const item = items.find(entry => entry.kind === 'file' && /^image\//.test(entry.type));
                const file = item ? item.getAsFile() : (event.clipboardData && event.clipboardData.files[0]);
                if (!file) return;
                event.preventDefault();
                this.load(file);
            };
            document.addEventListener('paste', this.onPaste);

            this.stage.addEventListener('pointerdown', event => this.onPointerDown(event));
            this.stage.addEventListener('pointermove', event => this.onPointerMove(event));
            this.stage.addEventListener('pointerup', event => this.onPointerUp(event));
            this.stage.addEventListener('pointercancel', event => this.onPointerUp(event));
            this.stage.addEventListener('wheel', event => this.onWheel(event), {passive: false});
            this.stage.addEventListener('dblclick', event => {
                if (!this.image || this.locked) return;
                const point = this.localPoint(event);
                this.zoomTo(this.zoom < 1.9 ? 2 : 1, point);
            });
            this.stage.addEventListener('keydown', event => this.onKey(event));
            this.slider.addEventListener('input', () => {
                const zoom = Math.pow(this.options.maxZoom, Number(this.slider.value) / 1000);
                this.zoomTo(zoom, null, true);
            });

            if (typeof window.ResizeObserver === 'function') {
                this.observer = new ResizeObserver(() => this.measure());
                this.observer.observe(this.stage);
            } else {
                this.onResize = () => this.measure();
                window.addEventListener('resize', this.onResize);
            }
        }

        hasFiles(event) {
            return !!(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files'));
        }

        /* ---------- public API ---------- */

        pick() {
            if (!this.locked) this.input.click();
        }

        hasImage() {
            return !!this.image;
        }

        async load(file) {
            const o = this.options;
            if (this.locked) return false;
            this.showError('');
            if (!file || typeof file.size !== 'number') return false;
            if (file.size > o.maxInputBytes) {
                return this.fail(i18n('图片太大了，请选择 15 MB 以内的图片') + '（' + formatBytes(file.size) + '）');
            }
            const kind = sniff(await headBytes(file));
            if (kind === 'heic') {
                return this.fail(i18n('这是 HEIC 格式的照片，浏览器无法直接读取。请在相册里把它导出为 JPEG，或截图后再上传。'));
            }
            if (!KIND[kind]) {
                return this.fail(i18n('只支持 PNG、JPEG、WebP 或 GIF 图片'));
            }
            this.setState('loading');
            let decoded;
            try {
                decoded = await decode(file);
            } catch (error) {
                this.setState(this.image ? 'ready' : 'empty');
                return this.fail(i18n('这张图片无法读取，可能已经损坏，请换一张试试'));
            }
            if (this.destroyed) {
                decoded.release();
                return false;
            }
            if (Math.min(decoded.width, decoded.height) < o.minSide) {
                decoded.release();
                this.setState(this.image ? 'ready' : 'empty');
                return this.fail(i18n('图片太小了，宽和高至少需要 128 像素'));
            }
            if (this.image) this.image.release();
            this.image = workingCopy(decoded, o.maxWorkingSide);
            this.imageSeq++;
            this.kind = kind;
            this.resetView(false);
            this.setState('ready');
            this.measure();
            if (typeof this.stage.focus === 'function') this.stage.focus({preventScroll: true});
            this.changed();
            return true;
        }

        /** Square crop at options.output px: {blob, dataUrl, type, size} */
        async export() {
            if (!this.image) throw new Error('empty');
            const o = this.options;
            const canvas = this.render(o.output);
            let quality = .9;
            let blob = await this.toBlob(canvas, 'image/webp', quality);
            let type = 'image/webp';
            if (!blob || blob.type !== 'image/webp') {
                type = 'image/jpeg';
                quality = .92;
                blob = await this.toBlob(canvas, type, quality);
            }
            while (blob && blob.size > o.maxOutputBytes && quality > .45) {
                quality -= .12;
                blob = await this.toBlob(canvas, type, quality);
            }
            if (!blob || blob.size > o.maxOutputBytes) throw new Error('too-large');
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(new Error('read'));
                reader.readAsDataURL(blob);
            });
            return {blob, dataUrl, type, size: blob.size};
        }

        clear() {
            if (this.image) this.image.release();
            this.image = null;
            this.setState('empty');
            this.showError('');
            this.draw();
            this.changed();
        }

        /** Freezes every input (pick, drop, paste, pan, zoom, tools) while the host works with the export. */
        lock(value) {
            this.locked = !!value;
            this.element.classList.toggle('is-locked', this.locked);
            if (this.locked) {
                this.pointers.clear();
                this.gesture = null;
                this.element.classList.remove('is-dragging', 'is-dragover');
            }
            this.setState(this.element.getAttribute('data-state') || 'empty');
        }

        /** A short line shown in place of the hint (e.g. while the host is waiting on a review). */
        setStatus(text) {
            this.statusText.textContent = text || '';
            this.status.hidden = !text;
            this.element.classList.toggle('has-status', !!text);
        }

        /** Ring accent: 'review' (sweeping), 'warn' (amber) or '' */
        setTone(tone) {
            if (tone) this.element.setAttribute('data-tone', tone);
            else this.element.removeAttribute('data-tone');
        }

        /** Identifies the current image + crop, so a host can tell whether anything changed since an export. */
        signature() {
            if (!this.image) return '';
            return [this.imageSeq, this.rot, this.zoom.toFixed(4), this.nx.toFixed(4), this.ny.toFixed(4)].join(':');
        }

        destroy() {
            this.destroyed = true;
            cancelAnimationFrame(this.frame);
            document.removeEventListener('paste', this.onPaste);
            if (this.observer) this.observer.disconnect();
            if (this.onResize) window.removeEventListener('resize', this.onResize);
            if (this.image) this.image.release();
            this.image = null;
            this.element.remove();
        }

        /* ---------- state ---------- */

        setState(name) {
            this.element.setAttribute('data-state', name);
            const ready = name === 'ready' && !this.locked;
            [this.zoomOut, this.zoomIn, this.rotateBtn, this.resetBtn, this.replaceBtn, this.slider].forEach(node => {
                node.disabled = !ready;
            });
            this.stage.tabIndex = ready ? 0 : -1;
            this.drop.hidden = name !== 'empty';
            this.drop.tabIndex = name === 'empty' ? 0 : -1;
            this.drop.disabled = this.locked;
        }

        changed() {
            if (typeof this.options.onChange === 'function') this.options.onChange({ready: !!this.image});
        }

        fail(text) {
            this.showError(text);
            if (typeof this.options.onError === 'function') this.options.onError(text);
            return false;
        }

        showError(text) {
            this.error.textContent = text || '';
            this.error.hidden = !text;
        }

        /* ---------- geometry ---------- */

        dims() {
            const w = this.image.width;
            const hgt = this.image.height;
            return this.rot % 2 ? {w: hgt, h: w} : {w: w, h: hgt};
        }

        // Crop circle diameter in stage px (a thin margin keeps the ring visible).
        diameter() {
            return Math.max(1, this.size - 2 * Math.round(this.size * .07));
        }

        coverScale(diameter) {
            const d = this.dims();
            return diameter / Math.min(d.w, d.h);
        }

        clampOffsets() {
            const d = this.dims();
            const base = Math.min(d.w, d.h);
            const limitX = Math.max(0, (d.w / base * this.zoom - 1) / 2);
            const limitY = Math.max(0, (d.h / base * this.zoom - 1) / 2);
            this.nx = clamp(this.nx, -limitX, limitX);
            this.ny = clamp(this.ny, -limitY, limitY);
        }

        resetView(redraw) {
            this.rot = 0;
            this.zoom = 1;
            this.nx = 0;
            this.ny = 0;
            this.syncSlider();
            if (redraw) this.schedule();
        }

        localPoint(event) {
            const rect = this.stage.getBoundingClientRect();
            return {x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2};
        }

        /** Zoom keeping `point` (stage px from the centre) fixed under the cursor. */
        zoomTo(zoom, point, fromSlider) {
            if (!this.image) return;
            const next = clamp(zoom, 1, this.options.maxZoom);
            const D = this.diameter();
            const p = point || {x: 0, y: 0};
            const ratio = next / this.zoom;
            const ox = this.nx * D;
            const oy = this.ny * D;
            this.nx = (p.x - (p.x - ox) * ratio) / D;
            this.ny = (p.y - (p.y - oy) * ratio) / D;
            this.zoom = next;
            this.clampOffsets();
            if (!fromSlider) this.syncSlider();
            else {
                this.slider.setAttribute('aria-valuetext', Math.round(this.zoom * 100) + '%');
                if (phone()) this.slider.style.setProperty('--ac-fill', Number(this.slider.value) / 10 + '%');
            }
            this.schedule();
        }

        zoomBy(factor, point) {
            this.zoomTo(this.zoom * factor, point);
        }

        panBy(dx, dy) {
            const D = this.diameter();
            this.nx += dx / D;
            this.ny += dy / D;
            this.clampOffsets();
            this.schedule();
        }

        rotate() {
            if (!this.image) return;
            const nx = this.nx;
            this.nx = -this.ny;
            this.ny = nx;
            this.rot = (this.rot + 1) % 4;
            this.clampOffsets();
            this.schedule();
        }

        syncSlider() {
            const value = Math.round(Math.log(this.zoom) / Math.log(this.options.maxZoom) * 1000);
            this.slider.value = String(clamp(value, 0, 1000));
            this.slider.setAttribute('aria-valuetext', Math.round(this.zoom * 100) + '%');
            this.slider.style.setProperty('--ac-fill', (clamp(value, 0, 1000) / 10) + '%');
        }

        /* ---------- input ---------- */

        onPointerDown(event) {
            if (!this.image || this.locked || (event.pointerType === 'mouse' && event.button !== 0)) return;
            if (event.target.closest('.ac__drop')) return;
            event.preventDefault();
            this.stage.setPointerCapture(event.pointerId);
            this.pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
            this.startGesture();
            this.element.classList.add('is-dragging');
            if (document.activeElement !== this.stage) this.stage.focus({preventScroll: true});
        }

        startGesture() {
            const points = Array.from(this.pointers.values());
            if (points.length >= 2) {
                const [a, b] = points;
                this.gesture = {
                    type: 'pinch',
                    dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
                    mid: {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}
                };
            } else if (points.length === 1) {
                this.gesture = {type: 'pan', last: {x: points[0].x, y: points[0].y}};
            } else {
                this.gesture = null;
            }
        }

        onPointerMove(event) {
            if (!this.pointers.has(event.pointerId) || !this.gesture) return;
            this.pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
            const points = Array.from(this.pointers.values());
            if (this.gesture.type === 'pan' && points.length === 1) {
                const p = points[0];
                this.panBy(p.x - this.gesture.last.x, p.y - this.gesture.last.y);
                this.gesture.last = {x: p.x, y: p.y};
            } else if (this.gesture.type === 'pinch' && points.length >= 2) {
                const [a, b] = points;
                const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
                const mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
                const rect = this.stage.getBoundingClientRect();
                const focal = {x: mid.x - rect.left - rect.width / 2, y: mid.y - rect.top - rect.height / 2};
                this.panBy(mid.x - this.gesture.mid.x, mid.y - this.gesture.mid.y);
                this.zoomTo(this.zoom * dist / this.gesture.dist, focal);
                this.gesture.dist = dist;
                this.gesture.mid = mid;
            }
        }

        onPointerUp(event) {
            if (!this.pointers.has(event.pointerId)) return;
            this.pointers.delete(event.pointerId);
            if (this.stage.hasPointerCapture && this.stage.hasPointerCapture(event.pointerId)) this.stage.releasePointerCapture(event.pointerId);
            this.startGesture();
            if (!this.pointers.size) this.element.classList.remove('is-dragging');
        }

        onWheel(event) {
            if (!this.image) return;
            event.preventDefault();
            if (this.locked) return;
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1;
            const delta = event.deltaY * unit;
            const factor = Math.exp(-delta * (event.ctrlKey ? .01 : .0018));
            this.zoomBy(factor, this.localPoint(event));
        }

        onKey(event) {
            if (!this.image || this.locked || event.target !== this.stage) return;
            const step = event.shiftKey ? 32 : 8;
            const map = {
                ArrowLeft: () => this.panBy(-step, 0),
                ArrowRight: () => this.panBy(step, 0),
                ArrowUp: () => this.panBy(0, -step),
                ArrowDown: () => this.panBy(0, step),
                '+': () => this.zoomBy(1.15),
                '=': () => this.zoomBy(1.15),
                '-': () => this.zoomBy(1 / 1.15),
                '_': () => this.zoomBy(1 / 1.15),
                '0': () => this.resetView(true),
                r: () => this.rotate(),
                R: () => this.rotate()
            };
            const action = map[event.key];
            if (!action || event.metaKey || event.ctrlKey || event.altKey) return;
            event.preventDefault();
            action();
        }

        /* ---------- drawing ---------- */

        measure() {
            const size = Math.round(this.stage.clientWidth);
            const dpr = Math.min(3, window.devicePixelRatio || 1);
            if (!size) return;
            if (size !== this.size || dpr !== this.dpr) {
                this.size = size;
                this.dpr = dpr;
                this.canvas.width = Math.round(size * dpr);
                this.canvas.height = Math.round(size * dpr);
                this.stage.style.setProperty('--ac-radius', (this.diameter() / 2) + 'px');
                this.stage.style.setProperty('--ac-inset', ((size - this.diameter()) / 2) + 'px');
            }
            this.draw();
        }

        schedule() {
            if (this.frame) return;
            this.frame = requestAnimationFrame(() => {
                this.frame = 0;
                this.draw();
                if (typeof this.options.onAdjust === 'function') this.options.onAdjust();
            });
        }

        // Paints the image into ctx so that the crop square (diameter D, centred) maps onto `target` px.
        paint(ctx, target, D) {
            const img = this.image;
            const k = target / D;
            const s = this.coverScale(D) * this.zoom * k;
            ctx.save();
            ctx.translate(target / 2 + this.nx * D * k, target / 2 + this.ny * D * k);
            ctx.rotate(this.rot * Math.PI / 2);
            ctx.scale(s, s);
            ctx.fillStyle = this.options.background;
            ctx.fillRect(-img.width / 2, -img.height / 2, img.width, img.height);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img.source, -img.width / 2, -img.height / 2);
            ctx.restore();
        }

        draw() {
            if (!this.size) return;
            const ctx = this.canvas.getContext('2d');
            const px = this.canvas.width;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, px, px);
            if (!this.image) {
                this.previewCanvases.forEach(canvas => canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height));
                return;
            }
            const D = this.diameter();
            // stage: the crop square maps to D * dpr device px, centred
            ctx.save();
            ctx.translate((px - D * this.dpr) / 2, (px - D * this.dpr) / 2);
            this.paint(ctx, D * this.dpr, D);
            ctx.restore();
            this.previewCanvases.forEach((canvas, index) => {
                const size = this.options.previews[index];
                const device = Math.round(size * this.dpr);
                if (canvas.width !== device) {
                    canvas.width = device;
                    canvas.height = device;
                }
                const pctx = canvas.getContext('2d');
                pctx.setTransform(1, 0, 0, 1, 0, 0);
                pctx.clearRect(0, 0, device, device);
                this.paint(pctx, device, D);
            });
        }

        // Large downscales go through 2× steps so the result stays crisp (no aliasing on photos).
        render(output) {
            const D = this.diameter();
            const factor = this.coverScale(D) * this.zoom * (output / D);
            let size = output;
            while (factor * (size / output) < .5 && size * 2 <= 4096) size *= 2;
            let canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = this.options.background;
            ctx.fillRect(0, 0, size, size);
            this.paint(ctx, size, D);
            while (size > output) {
                const next = Math.max(output, Math.round(size / 2));
                const step = document.createElement('canvas');
                step.width = next;
                step.height = next;
                const sctx = step.getContext('2d');
                sctx.imageSmoothingEnabled = true;
                sctx.imageSmoothingQuality = 'high';
                sctx.drawImage(canvas, 0, 0, next, next);
                canvas.width = 0;
                canvas = step;
                size = next;
            }
            return canvas;
        }

        toBlob(canvas, type, quality) {
            return new Promise(resolve => {
                try {
                    canvas.toBlob(blob => resolve(blob), type, quality);
                } catch (error) {
                    resolve(null);
                }
            });
        }
    }

    AvatarCropper.reducedMotion = reducedMotion;
    window.AvatarCropper = AvatarCropper;
})(window, document);
