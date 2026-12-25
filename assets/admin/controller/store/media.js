!function () {
    'use strict';
    /* Comment images for the app store (loaded before social.js).
       - prepare(): magic-byte check, decode (EXIF orientation), downscale, re-encode WebP/JPEG under 2 MB
       - Tray: the composer's attachment row (upload right away, progress, retry, remove, max 4)
       - gallery(): images inside a comment; lightbox(): full-screen viewer with zoom and swipe
       Nothing is uploaded that the person did not pick, paste or drop. Server strings only reach the DOM as text or
       as attributes; image URLs must be absolute http(s) without credentials. */

    const previous = window.StoreMedia;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // a stale instance must not block the new one
        }
    }

    const STYLE_ID = 'store-media-style';
    const STYLE_REV = 'media-1';
    const UPLOAD_URL = '/admin/api/app/socialUpload';
    const MAX_IMAGES = 4;
    const MAX_SIDE = 2560;
    const MAX_PIXELS = 6500000;
    //商店每张最多收 1.2 MB（解码后）：截图压成 WebP 通常只有几百 KB，限小一点送审和转发都快
    const MAX_BYTES = 1200000;
    const MIN_SIDE = 32;
    const INPUT_MAX_BYTES = 40 * 1024 * 1024;
    const INPUT_MAX_PIXELS = 60000000;
    const PARALLEL = 2;
    const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp';

    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else if (key === 'html') node.innerHTML = value; // static icons only
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    const phone = () => (window.AdminMobile && AdminMobile.isEnabled() ? AdminMobile : null);
    const mi = (name, cls) => (phone()
        ? phone().iconNode(name, cls)
        : h('span', {class: 'material-icons-outlined' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', text: name}));
    const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const int = value => Math.max(0, Math.trunc(Number(value) || 0));
    const notify = (type, text) => {
        if (text && typeof message !== 'undefined' && message && typeof message[type] === 'function') message[type](text);
    };
    const imageUrl = value => {
        if (typeof value !== 'string' || !value || value.length > 2048) return '';
        try {
            const url = new URL(value);
            return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };
    const RING = '<svg viewBox="0 0 36 36" aria-hidden="true" focusable="false"><circle class="sm-ring__track" cx="18" cy="18" r="15"/><circle class="sm-ring__bar" cx="18" cy="18" r="15" pathLength="100"/></svg>';

    /** Images a comment carries: sanitized again here, at most four. */
    const normalizeImages = value => (Array.isArray(value) ? value : []).map(item => {
        const url = imageUrl(item && item.url);
        const id = int(item && item.id);
        if (!url || !id) return null;
        return {id: id, url: url, width: clamp(int(item.width), 0, 8192), height: clamp(int(item.height), 0, 8192), pending: item.pending === true, removable: item.removable === true};
    }).filter(Boolean).slice(0, MAX_IMAGES);

    /* ---------- file checks ---------- */

    const sniff = bytes => {
        const ascii = (start, length) => String.fromCharCode(...bytes.slice(start, start + length));
        if (bytes.length < 12) return '';
        if (bytes[0] === 0x89 && ascii(1, 3) === 'PNG') return 'png';
        if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'jpeg';
        if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
        if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'gif';
        if (ascii(0, 2) === 'BM') return 'bmp';
        if (ascii(4, 4) === 'ftyp') {
            const brand = ascii(8, 4);
            if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return 'heic';
            if (/^(avif|avis)$/.test(brand)) return 'avif';
        }
        return '';
    };
    const readHead = (file, length) => new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result));
        reader.onerror = () => resolve(new Uint8Array(0));
        reader.readAsArrayBuffer(file.slice(0, length));
    });
    // Pixel size from the header, so a giant image is refused before it is decoded
    const headerSize = (bytes, kind) => {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        try {
            if (kind === 'png') return {width: view.getUint32(16), height: view.getUint32(20)};
            if (kind === 'gif') return {width: view.getUint16(6, true), height: view.getUint16(8, true)};
            if (kind === 'bmp') return {width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true))};
            if (kind === 'webp') {
                const chunk = String.fromCharCode(...bytes.slice(12, 16));
                if (chunk === 'VP8X') return {width: 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16), height: 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16)};
                if (chunk === 'VP8L') {
                    const b = view.getUint32(21, true);
                    return {width: 1 + (b & 0x3FFF), height: 1 + ((b >> 14) & 0x3FFF)};
                }
                if (chunk === 'VP8 ') return {width: view.getUint16(26, true) & 0x3FFF, height: view.getUint16(28, true) & 0x3FFF};
            }
            if (kind === 'jpeg') {
                let offset = 2;
                while (offset + 9 < bytes.length) {
                    if (bytes[offset] !== 0xFF) {
                        offset++;
                        continue;
                    }
                    const marker = bytes[offset + 1];
                    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
                        return {width: view.getUint16(offset + 7), height: view.getUint16(offset + 5)};
                    }
                    if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
                        offset += 2;
                        continue;
                    }
                    offset += 2 + view.getUint16(offset + 2);
                }
            }
        } catch (error) {
            return null;
        }
        return null;
    };

    class PrepareError extends Error {
        constructor(text) {
            super(text);
            this.userText = text;
        }
    }

    /* ---------- decode, resize, encode ---------- */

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
                // engines without the options bag: <img> applies EXIF orientation by default
            }
        }
        return decodeWithImage(file);
    };
    const toBlob = (canvas, type, quality) => new Promise(resolve => {
        try {
            canvas.toBlob(blob => resolve(blob), type, quality);
        } catch (error) {
            resolve(null);
        }
    });
    const readDataUrl = blob => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('read'));
        reader.readAsDataURL(blob);
    });
    const fitSize = (width, height, scale) => {
        let ratio = Math.min(1, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
        ratio *= scale;
        return {width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio))};
    };
    const draw = (decoded, size, opaque) => {
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d', {alpha: !opaque});
        if (opaque) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, size.width, size.height);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(decoded.source, 0, 0, size.width, size.height);
        return canvas;
    };
    const release = canvas => {
        canvas.width = 0;
        canvas.height = 0;
    };

    /** File → {blob, dataUrl, width, height, type}; throws PrepareError with a message for the person. */
    const prepare = async file => {
        if (!file || typeof file.size !== 'number') throw new PrepareError(i18n('无法读取这个文件'));
        if (file.size > INPUT_MAX_BYTES) throw new PrepareError(i18n('图片太大了，请换一张小一点的'));
        const head = await readHead(file, 65536);
        const kind = sniff(head);
        if (kind === 'heic') throw new PrepareError(i18n('暂不支持 HEIC 图片，请先转成 JPG 或 PNG'));
        if (!['png', 'jpeg', 'webp', 'gif', 'bmp'].includes(kind)) throw new PrepareError(i18n('只能添加 PNG、JPG、WebP、GIF 或 BMP 图片'));
        const declared = headerSize(head, kind);
        if (declared && declared.width * declared.height > INPUT_MAX_PIXELS) throw new PrepareError(i18n('图片尺寸太大了，请换一张小一点的'));
        let decoded;
        try {
            decoded = await decode(file);
        } catch (error) {
            throw new PrepareError(i18n('这张图片打不开，可能已损坏'));
        }
        try {
            const {width, height} = decoded;
            if (!width || !height) throw new PrepareError(i18n('这张图片打不开，可能已损坏'));
            if (Math.min(width, height) < MIN_SIDE) throw new PrepareError(i18n('图片太小了，至少要 32×32 像素'));
            for (let attempt = 0; attempt < 4; attempt++) {
                const size = fitSize(width, height, Math.pow(0.8, attempt));
                if (Math.min(size.width, size.height) < MIN_SIDE) break;
                let canvas = draw(decoded, size, false);
                let type = 'image/webp';
                let quality = .86;
                let blob = await toBlob(canvas, type, quality);
                if (!blob || blob.type !== 'image/webp') {
                    //Safari cannot encode WebP: JPEG on white, since JPEG has no transparency
                    release(canvas);
                    canvas = draw(decoded, size, true);
                    type = 'image/jpeg';
                    quality = .88;
                    blob = await toBlob(canvas, type, quality);
                }
                while (blob && blob.size > MAX_BYTES && quality > .5) {
                    quality = Math.round((quality - .12) * 100) / 100;
                    blob = await toBlob(canvas, type, quality);
                }
                release(canvas);
                if (blob && blob.size <= MAX_BYTES) {
                    return {blob: blob, dataUrl: await readDataUrl(blob), width: size.width, height: size.height, type: type};
                }
            }
            throw new PrepareError(i18n('这张图片压缩后仍然太大，请裁剪后再试'));
        } finally {
            decoded.release();
        }
    };

    /* ---------- upload (jQuery so the admin's request conventions apply; XHR for progress) ---------- */

    const upload = (dataUrl, onProgress) => {
        let xhr = null;
        let aborted = false;
        const promise = new Promise((resolve, reject) => {
            if (typeof $ === 'undefined' || typeof $.ajax !== 'function') {
                reject({msg: i18n('网络异常，请稍后重试')});
                return;
            }
            $.ajax({
                type: 'post',
                url: UPLOAD_URL,
                data: {image: dataUrl},
                timeout: 60000,
                xhr: () => {
                    xhr = $.ajaxSettings.xhr();
                    if (xhr.upload && typeof onProgress === 'function') {
                        xhr.upload.addEventListener('progress', event => {
                            if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
                        });
                    }
                    return xhr;
                },
                success: res => {
                    const data = res && res.data && typeof res.data === 'object' ? res.data : null;
                    if (!res || res.code !== 200) {
                        reject({msg: String((res && res.msg) || '') || i18n('上传失败')});
                        return;
                    }
                    const id = int(data && data.id);
                    const url = imageUrl(data && data.url);
                    if (!id || !url) {
                        reject({msg: i18n('上传失败')});
                        return;
                    }
                    resolve({id: id, url: url, width: int(data.width), height: int(data.height)});
                },
                error: (request, status) => {
                    if (aborted || status === 'abort') {
                        reject({aborted: true});
                        return;
                    }
                    const failure = typeof util !== 'undefined' && util && typeof util.httpFailure === 'function' ? util.httpFailure(request) : null;
                    reject({msg: status === 'timeout' ? i18n('上传超时，请重试') : String((failure && failure.msg) || i18n('网络异常，请稍后重试'))});
                }
            });
        });
        return {
            promise: promise,
            abort: () => {
                aborted = true;
                if (xhr) xhr.abort();
            }
        };
    };

    /** Image files from a paste: files first, then file items (screenshots arrive either way). */
    const clipboardFiles = data => {
        if (!data) return [];
        const files = Array.from(data.files || []);
        if (files.length) return files;
        return Array.from(data.items || []).filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
    };
    const hasFiles = event => Boolean(event && event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files'));

    /* ---------- composer tray ---------- */

    let keySeq = 0;

    class Tray {
        /** options: {onChange(), announce(text), preview(items, index, opener)} */
        constructor(options) {
            ensureStyle();
            this.options = options || {};
            this.items = [];
            this.running = 0;
            this.alive = true;
            this.list = h('ul', {class: 'sm-tray', hidden: true, 'aria-label': i18n('已添加的图片')});
            this.list.addEventListener('click', event => this.onClick(event));
            this.list.addEventListener('keydown', event => this.onKey(event));
            this.node = this.list;
            this.input = h('input', {type: 'file', accept: ACCEPT, multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true'});
            this.input.addEventListener('change', () => {
                const files = Array.from(this.input.files || []);
                this.input.value = '';
                if (files.length) this.add(files, 'pick');
            });
        }

        pick() {
            if (!this.alive) return;
            if (this.remaining() <= 0) {
                notify('warning', fill(i18n('每条评论最多 {count} 张图片'), {count: MAX_IMAGES}));
                return;
            }
            this.input.click();
        }

        remaining() {
            return MAX_IMAGES - this.items.length;
        }

        state() {
            const count = status => this.items.filter(item => item.status === status).length;
            const done = count('done');
            const failed = count('error');
            const pending = this.items.length - done - failed;
            return {total: this.items.length, done: done, failed: failed, pending: pending, usable: done + pending};
        }

        ids() {
            return this.items.filter(item => item.status === 'done' && item.remote).map(item => item.remote.id);
        }

        changed() {
            this.list.hidden = this.items.length === 0;
            if (typeof this.options.onChange === 'function') this.options.onChange(this.state());
        }

        say(text) {
            if (text && typeof this.options.announce === 'function') this.options.announce(text);
        }

        /** Unsupported files never get a tile: a type and magic-byte check runs first */
        async add(files) {
            if (!this.alive) return 0;
            const all = Array.from(files || []).filter(file => file && typeof file.size === 'number');
            if (!all.length) return 0;
            const checked = await Promise.all(all.map(async file => {
                if (file.type && !/^image\//i.test(file.type)) return {file: file, kind: 'other'};
                return {file: file, kind: sniff(await readHead(file, 32))};
            }));
            if (!this.alive) return 0;
            const images = checked.filter(entry => ['png', 'jpeg', 'webp', 'gif', 'bmp'].includes(entry.kind)).map(entry => entry.file);
            const rejected = checked.filter(entry => !images.includes(entry.file));
            if (rejected.some(entry => entry.kind === 'heic')) notify('warning', i18n('暂不支持 HEIC 图片，请先转成 JPG 或 PNG'));
            else if (rejected.length) notify('warning', i18n('只能添加 PNG、JPG、WebP、GIF 或 BMP 图片'));
            if (!images.length) return 0;
            const room = this.remaining();
            if (room <= 0) {
                notify('warning', fill(i18n('每条评论最多 {count} 张图片'), {count: MAX_IMAGES}));
                return 0;
            }
            const taken = images.slice(0, room);
            if (images.length > room) {
                notify('warning', fill(i18n('每条评论最多 {count} 张图片，多出的 {extra} 张没有添加'), {count: MAX_IMAGES, extra: images.length - room}));
            }
            taken.forEach(file => {
                const item = {key: 'k' + (++keySeq), file: file, status: 'prep', progress: 0, blobUrl: '', prepared: null, remote: null, error: '', job: null, node: null};
                this.items.push(item);
                this.list.append(this.renderItem(item));
                this.process(item);
            });
            this.renumber();
            this.changed();
            this.say(fill(i18n('已添加 {count} 张图片'), {count: taken.length}));
            return taken.length;
        }

        async process(item) {
            try {
                const prepared = await prepare(item.file);
                if (!this.alive || !this.items.includes(item)) return;
                item.prepared = prepared;
                item.file = null;
                item.blobUrl = URL.createObjectURL(prepared.blob);
                item.status = 'queued';
                this.paint(item);
                this.pump();
            } catch (error) {
                if (!this.alive || !this.items.includes(item)) return;
                this.fail(item, (error && error.userText) || i18n('这张图片打不开，可能已损坏'), false);
            }
        }

        pump() {
            while (this.running < PARALLEL) {
                const next = this.items.find(item => item.status === 'queued');
                if (!next) return;
                this.send(next);
            }
        }

        send(item) {
            this.running++;
            item.status = 'up';
            item.progress = 0;
            item.error = '';
            this.paint(item);
            this.changed();
            const job = upload(item.prepared.dataUrl, ratio => {
                item.progress = ratio;
                this.paintProgress(item);
            });
            item.job = job;
            job.promise.then(remote => {
                if (!this.alive || !this.items.includes(item)) return;
                item.remote = remote;
                item.status = 'done';
                item.retryable = false;
                item.job = null;
                this.paint(item);
            }, error => {
                item.job = null;
                if (!this.alive || !this.items.includes(item) || (error && error.aborted)) return;
                this.fail(item, (error && error.msg) || i18n('上传失败'), true);
            }).finally(() => {
                this.running = Math.max(0, this.running - 1);
                if (!this.alive) return;
                this.changed();
                this.pump();
            });
        }

        fail(item, text, retryable) {
            item.status = 'error';
            item.error = text;
            item.retryable = retryable && Boolean(item.prepared);
            this.paint(item);
            this.changed();
            notify('error', text);
        }

        retry(item) {
            if (!item || item.status !== 'error' || !item.retryable) return;
            item.status = 'queued';
            this.paint(item);
            this.changed();
            this.pump();
        }

        remove(item, focusNext) {
            const index = this.items.indexOf(item);
            if (index < 0) return;
            if (item.job) item.job.abort();
            this.items.splice(index, 1);
            if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
            const node = item.node;
            //An uploaded image that will not be posted is dropped on the store right away; it expires in a day anyway
            if (item.remote && typeof this.options.discard === 'function') this.options.discard(item.remote.id);
            item.prepared = null;
            item.remote = null;
            if (node) node.remove();
            this.renumber();
            this.changed();
            this.say(i18n('已移除图片'));
            if (focusNext) {
                const next = this.items[Math.min(index, this.items.length - 1)];
                if (next && next.node) next.node.querySelector('.sm-thumb__btn').focus({preventScroll: true});
                else if (typeof this.options.focusOut === 'function') this.options.focusOut();
            }
        }

        reset() {
            this.items.slice().forEach(item => {
                if (item.job) item.job.abort();
                if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
            });
            this.items = [];
            this.list.replaceChildren();
            this.changed();
        }

        /** Uploaded images survive closing the drawer (as remote URLs); everything else is let go */
        snapshot() {
            return this.items.filter(item => item.status === 'done' && item.remote).map(item => Object.assign({}, item.remote));
        }

        restore(images) {
            normalizeImages(images).forEach(remote => {
                if (this.remaining() <= 0) return;
                const item = {key: 'k' + (++keySeq), file: null, status: 'done', progress: 1, blobUrl: '', prepared: null, remote: remote, error: '', job: null, node: null};
                this.items.push(item);
                this.list.append(this.renderItem(item));
            });
            this.renumber();
            this.changed();
        }

        /** The store said the uploads expired: offer a fresh upload of what is still in memory */
        invalidate() {
            this.items.forEach(item => {
                if (item.status !== 'done') return;
                item.remote = null;
                item.status = 'error';
                item.error = i18n('图片已失效，请重新上传');
                item.retryable = Boolean(item.prepared);
                this.paint(item);
            });
            this.changed();
        }

        destroy() {
            this.alive = false;
            this.items.forEach(item => {
                if (item.job) item.job.abort();
                if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
            });
            this.items = [];
        }

        renderItem(item) {
            const img = h('img', {class: 'sm-thumb__img', alt: '', decoding: 'async', draggable: 'false', referrerpolicy: 'no-referrer'});
            const button = h('button', {type: 'button', class: 'sm-thumb__btn', 'data-key': item.key},
                img,
                h('span', {class: 'sm-thumb__veil', 'aria-hidden': 'true'},
                    h('span', {class: 'sm-ring', html: RING}),
                    mi('refresh', 'sm-thumb__retry'),
                    mi('error_outline', 'sm-thumb__bad')));
            const remove = h('button', {type: 'button', class: 'sm-thumb__x', 'data-remove': item.key}, mi('close'));
            item.node = h('li', {class: 'sm-thumb', 'data-key': item.key}, button, remove);
            this.paint(item);
            return item.node;
        }

        renumber() {
            this.items.forEach((item, index) => {
                item.index = index + 1;
                if (item.node) this.paint(item);
            });
        }

        paint(item) {
            const node = item.node;
            if (!node) return;
            const button = node.querySelector('.sm-thumb__btn');
            const img = node.querySelector('.sm-thumb__img');
            const src = item.blobUrl || (item.remote && item.remote.url) || '';
            if (src && img.getAttribute('src') !== src) img.src = src;
            node.className = 'sm-thumb is-' + item.status + (src ? ' has-img' : '') + (item.retryable ? ' can-retry' : '');
            const n = item.index || 1;
            let label = fill(i18n('第 {n} 张图片'), {n: n});
            if (item.status === 'prep' || item.status === 'queued') label += ' · ' + i18n('正在处理');
            else if (item.status === 'up') label += ' · ' + fill(i18n('正在上传 {percent}%'), {percent: Math.round(item.progress * 100)});
            else if (item.status === 'error') label += ' · ' + item.error + (item.retryable ? ' · ' + i18n('点按重试') : '');
            button.setAttribute('aria-label', label);
            button.title = item.status === 'error' ? item.error : '';
            button.setAttribute('aria-disabled', item.status === 'done' || (item.status === 'error' && item.retryable) ? 'false' : 'true');
            node.querySelector('.sm-thumb__x').setAttribute('aria-label', fill(i18n('移除第 {n} 张图片'), {n: n}));
            this.paintProgress(item);
        }

        paintProgress(item) {
            if (!item.node) return;
            //No byte count yet, or all bytes sent and the store is still answering: the ring turns instead of filling
            const ratio = item.status === 'up' ? clamp(item.progress, 0, 1) : 0;
            item.node.style.setProperty('--p', String(Math.round(ratio * 100)));
            item.node.classList.toggle('is-waiting', item.status === 'up' && (ratio <= .01 || ratio >= .999));
        }

        find(key) {
            return this.items.find(item => item.key === key) || null;
        }

        onClick(event) {
            const removeButton = event.target.closest('[data-remove]');
            if (removeButton) {
                const item = this.find(removeButton.getAttribute('data-remove'));
                const keyboard = event.detail === 0;
                this.remove(item, keyboard || document.activeElement === removeButton);
                return;
            }
            const button = event.target.closest('.sm-thumb__btn');
            if (!button) return;
            const item = this.find(button.getAttribute('data-key'));
            if (!item) return;
            if (item.status === 'error') {
                this.retry(item);
                return;
            }
            if (item.status !== 'done' || typeof this.options.preview !== 'function') return;
            const shown = this.items.filter(entry => entry.status === 'done');
            this.options.preview(shown.map(entry => ({
                id: entry.remote ? entry.remote.id : 0,
                url: entry.blobUrl || entry.remote.url,
                width: entry.prepared ? entry.prepared.width : (entry.remote ? entry.remote.width : 0),
                height: entry.prepared ? entry.prepared.height : (entry.remote ? entry.remote.height : 0),
                local: true
            })), shown.indexOf(item), button);
        }

        onKey(event) {
            const button = event.target.closest('.sm-thumb__btn');
            if (!button) return;
            const item = this.find(button.getAttribute('data-key'));
            if (!item) return;
            if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                this.remove(item, true);
                return;
            }
            const step = event.key === 'ArrowRight' ? 1 : (event.key === 'ArrowLeft' ? -1 : 0);
            if (!step) return;
            const next = this.items[this.items.indexOf(item) + step];
            if (next && next.node) {
                event.preventDefault();
                next.node.querySelector('.sm-thumb__btn').focus({preventScroll: true});
            }
        }
    }

    /* ---------- images inside a comment ---------- */

    //One image keeps its shape within limits (very tall screenshots show their top); 2–4 become square tiles
    const singleBox = (image, max) => {
        const w = image.width > 0 ? image.width : max;
        const h0 = image.height > 0 ? image.height : max;
        const ratio = clamp(w / h0, .5, 2.4);
        let width = Math.min(max, w);
        let height = width / ratio;
        if (height > max) {
            height = max;
            width = height * ratio;
        }
        if (height < 72) {
            height = Math.min(max, 72);
            width = Math.min(max, height * ratio);
        }
        return {width: Math.round(width), height: Math.round(height), tall: w / h0 < .5};
    };

    /**
     * images: [{id,url,width,height,pending,removable}]; options: {compact, onRemove: image => Promise, fallback: () => Element}
     * Whether an image can be removed is the store's call (removable), never guessed here.
     */
    const gallery = (rawImages, options) => {
        ensureStyle();
        const opts = options || {};
        const images = normalizeImages(rawImages);
        if (!images.length) return null;
        const single = images.length === 1;
        const max = opts.compact ? 220 : 280;
        const node = h('div', {class: 'sm-gal' + (single ? ' sm-gal--one' : ' sm-gal--grid') + (opts.compact ? ' sm-gal--compact' : ''), role: 'group', 'aria-label': fill(i18n('{count} 张图片'), {count: images.length})});
        if (!single) node.style.setProperty('--sm-gal', max + 'px');
        images.forEach((image, index) => {
            const label = images.length > 1
                ? fill(i18n('查看图片 {n}/{total}'), {n: index + 1, total: images.length}) + (image.pending ? ' · ' + i18n('审核中') : '')
                : i18n('查看图片') + (image.pending ? ' · ' + i18n('审核中') : '');
            const img = h('img', {class: 'sm-tile__img', alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false'});
            const tile = h('button', {type: 'button', class: 'sm-tile is-loading' + (image.pending ? ' is-pending' : ''), 'aria-label': label, 'data-index': index},
                img,
                h('span', {class: 'sm-tile__broken', 'aria-hidden': 'true'}, mi('broken_image'), single ? h('span', {text: i18n('图片加载失败')}) : null),
                image.pending ? h('span', {class: 'sm-tile__veil', 'aria-hidden': 'true'}, h('span', {class: 'sm-tile__tag'}, mi('hourglass_top'), i18n('审核中'))) : null);
            if (single) {
                const box = singleBox(image, max);
                img.width = box.width;
                img.height = box.height;
                tile.style.setProperty('--sm-w', box.width + 'px');
                tile.style.setProperty('--sm-ar', `${box.width} / ${box.height}`);
                if (box.tall) tile.classList.add('is-tall');
            }
            img.addEventListener('load', () => tile.classList.remove('is-loading'), {once: true});
            img.addEventListener('error', () => {
                tile.classList.remove('is-loading');
                tile.classList.add('is-broken');
            }, {once: true});
            img.src = image.url;
            if (img.complete && img.naturalWidth > 0) tile.classList.remove('is-loading');
            node.append(tile);
        });
        node.addEventListener('click', event => {
            const tile = event.target.closest('.sm-tile');
            if (!tile || !node.contains(tile)) return;
            lightbox({
                items: images.map(image => Object.assign({}, image, {removable: image.removable && typeof opts.onRemove === 'function'})),
                index: int(tile.getAttribute('data-index')),
                opener: tile,
                onRemove: opts.onRemove,
                fallback: opts.fallback
            });
        });
        return node;
    };

    /* ---------- lightbox ---------- */

    const lb = {root: null, sheet: null};

    const lightbox = options => {
        ensureStyle();
        closeLightbox(true);
        const opts = options || {};
        const items = (opts.items || []).filter(item => item && item.url && (item.local || imageUrl(item.url)));
        if (!items.length) return;
        const state = {
            items: items, index: clamp(int(opts.index), 0, items.length - 1), opener: opts.opener || document.activeElement,
            fallback: typeof opts.fallback === 'function' ? opts.fallback : null,
            scale: 1, tx: 0, ty: 0, pointers: new Map(), gesture: null, lastTap: 0, busy: false, token: 0
        };
        const titleId = 'sm-lb-' + Math.random().toString(36).slice(2, 8);
        const img = h('img', {class: 'sm-lb__img', alt: '', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false'});
        const spinner = h('span', {class: 'sm-lb__spin', 'aria-hidden': 'true'});
        const broken = h('div', {class: 'sm-lb__broken', hidden: true}, mi('broken_image'), h('span', {text: i18n('图片加载失败')}));
        const frame = h('div', {class: 'sm-lb__frame'}, img);
        const stage = h('div', {class: 'sm-lb__stage'}, frame, spinner, broken);
        const counter = h('span', {class: 'sm-lb__count', id: titleId, 'aria-live': 'polite'});
        const tag = h('span', {class: 'sm-lb__tag', hidden: true}, mi('hourglass_top'), h('span', {text: i18n('审核中，其他人暂时看不到')}));
        const zoomButton = h('button', {type: 'button', class: 'sm-lb__btn', 'data-lb': 'zoom'}, mi('zoom_in'));
        const removeButton = h('button', {type: 'button', class: 'sm-lb__btn', 'data-lb': 'remove', 'aria-label': i18n('移除图片'), title: i18n('移除图片'), hidden: true}, mi('delete_outline'));
        const closeButton = h('button', {type: 'button', class: 'sm-lb__btn', 'data-lb': 'close', 'aria-label': i18n('关闭'), title: i18n('关闭')}, mi('close'));
        const prev = h('button', {type: 'button', class: 'sm-lb__nav sm-lb__nav--prev', 'aria-label': i18n('上一张'), title: i18n('上一张')}, mi('chevron_left'));
        const next = h('button', {type: 'button', class: 'sm-lb__nav sm-lb__nav--next', 'aria-label': i18n('下一张'), title: i18n('下一张')}, mi('chevron_right'));
        const confirmText = h('span', {class: 'sm-lb__confirm-text', text: i18n('移除这张图片？移除后其他人将看不到它')});
        const confirmCancel = h('button', {type: 'button', class: 'sm-lb__pill', text: i18n('取消')});
        const confirmOk = h('button', {type: 'button', class: 'sm-lb__pill sm-lb__pill--danger', text: i18n('移除')});
        const confirm = h('div', {class: 'sm-lb__confirm', role: 'alertdialog', 'aria-label': i18n('移除图片'), hidden: true}, confirmText, h('span', {class: 'sm-lb__confirm-acts'}, confirmCancel, confirmOk));
        const bar = h('div', {class: 'sm-lb__bar'}, counter, tag, h('span', {class: 'sm-lb__gap'}), zoomButton, removeButton, closeButton);
        const root = h('div', {class: 'sm-lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': i18n('图片预览'), tabindex: '-1'},
            h('div', {class: 'sm-lb__backdrop'}), stage, bar, prev, next, confirm);
        lb.root = root;
        lb.state = state;

        const many = () => state.items.length > 1;
        const current = () => state.items[state.index];
        const fitScale = () => {
            const natural = img.naturalWidth || 0;
            const shown = img.offsetWidth || 0;
            return natural && shown ? natural / shown : 1;
        };
        const maxScale = () => clamp(Math.max(2.5, fitScale() * 1.5), 2.5, 6);
        const bounds = scale => {
            const rect = stage.getBoundingClientRect();
            const w = img.offsetWidth * scale;
            const hh = img.offsetHeight * scale;
            return {x: Math.max(0, (w - rect.width) / 2), y: Math.max(0, (hh - rect.height) / 2)};
        };
        const apply = animate => {
            const limit = bounds(state.scale);
            state.tx = clamp(state.tx, -limit.x, limit.x);
            state.ty = clamp(state.ty, -limit.y, limit.y);
            frame.classList.toggle('is-animating', Boolean(animate) && !reducedMotion());
            frame.style.transform = `translate3d(${state.tx}px,${state.ty}px,0) scale(${state.scale})`;
            root.classList.toggle('is-zoomed', state.scale > 1.01);
            const zoomed = state.scale > 1.01;
            zoomButton.replaceChildren(mi(zoomed ? 'zoom_out' : 'zoom_in'));
            zoomButton.setAttribute('aria-label', zoomed ? i18n('缩小') : i18n('放大'));
            zoomButton.title = zoomed ? i18n('缩小') : i18n('放大');
        };
        //Zoom so the point under (cx, cy) stays put
        const zoomTo = (scale, cx, cy, animate) => {
            const target = clamp(scale, 1, maxScale());
            const rect = stage.getBoundingClientRect();
            const px = (cx === undefined ? rect.left + rect.width / 2 : cx) - (rect.left + rect.width / 2);
            const py = (cy === undefined ? rect.top + rect.height / 2 : cy) - (rect.top + rect.height / 2);
            const k = target / state.scale;
            state.tx = px - (px - state.tx) * k;
            state.ty = py - (py - state.ty) * k;
            state.scale = target;
            if (target <= 1.001) {
                state.scale = 1;
                state.tx = 0;
                state.ty = 0;
            }
            apply(animate);
        };
        const resetZoom = () => {
            state.scale = 1;
            state.tx = 0;
            state.ty = 0;
            apply(false);
        };

        const show = (index, direction) => {
            state.index = (index + state.items.length) % state.items.length;
            const item = current();
            const token = ++state.token;
            resetZoom();
            root.classList.add('is-loading');
            broken.hidden = true;
            img.hidden = false;
            frame.classList.remove('is-in-left', 'is-in-right');
            if (direction && !reducedMotion()) {
                void frame.offsetWidth;
                frame.classList.add(direction > 0 ? 'is-in-right' : 'is-in-left');
            }
            img.onload = () => {
                if (token !== state.token) return;
                root.classList.remove('is-loading');
            };
            img.onerror = () => {
                if (token !== state.token) return;
                root.classList.remove('is-loading');
                img.hidden = true;
                broken.hidden = false;
            };
            img.alt = many() ? fill(i18n('第 {n} 张图片'), {n: state.index + 1}) : i18n('图片');
            if (item.width && item.height) {
                img.width = item.width;
                img.height = item.height;
            } else {
                img.removeAttribute('width');
                img.removeAttribute('height');
            }
            img.src = item.url;
            if (img.complete && img.naturalWidth > 0) root.classList.remove('is-loading');
            counter.textContent = many() ? `${state.index + 1} / ${state.items.length}` : '';
            counter.hidden = !many();
            tag.hidden = !item.pending;
            removeButton.hidden = !item.removable;
            prev.hidden = !many();
            next.hidden = !many();
            hideConfirm(false);
            //Neighbours load quietly so swiping does not wait
            if (many()) {
                [state.index + 1, state.index - 1].forEach(at => {
                    const neighbour = state.items[(at + state.items.length) % state.items.length];
                    if (neighbour && !neighbour.local) {
                        const preload = new Image();
                        preload.referrerPolicy = 'no-referrer';
                        preload.decoding = 'async';
                        preload.src = neighbour.url;
                    }
                });
            }
        };
        const go = step => {
            if (!many()) return;
            show(state.index + step, step);
        };

        const focusables = () => Array.from(root.querySelectorAll('button')).filter(button => !button.hidden && !button.disabled && button.getClientRects().length > 0);
        const onKey = event => {
            if (!lb.root) return;
            if (event.key === 'Tab') {
                const list = focusables();
                if (!list.length) return;
                const first = list[0];
                const last = list[list.length - 1];
                if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement) || document.activeElement === root)) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) {
                    event.preventDefault();
                    first.focus();
                }
                return;
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (!confirm.hidden) hideConfirm(true);
                else if (state.scale > 1.01) zoomTo(1, undefined, undefined, true);
                else closeLightbox();
                return;
            }
            if (!confirm.hidden) return;
            if (event.target.closest && event.target.closest('button') && (event.key === 'Enter' || event.key === ' ')) return;
            if (event.key === 'ArrowRight') {
                event.preventDefault();
                go(1);
            } else if (event.key === 'ArrowLeft') {
                event.preventDefault();
                go(-1);
            } else if (event.key === '+' || event.key === '=') {
                event.preventDefault();
                zoomTo(state.scale * 1.5, undefined, undefined, true);
            } else if (event.key === '-' || event.key === '_') {
                event.preventDefault();
                zoomTo(state.scale / 1.5, undefined, undefined, true);
            } else if (event.key === '0') {
                event.preventDefault();
                zoomTo(1, undefined, undefined, true);
            }
        };
        const onFocusIn = event => {
            if (lb.root && !root.contains(event.target)) closeButton.focus({preventScroll: true});
        };

        const showConfirm = () => {
            confirm.hidden = false;
            root.classList.add('is-confirming');
            confirmOk.focus({preventScroll: true});
        };
        function hideConfirm(focusBack) {
            if (confirm.hidden) return;
            confirm.hidden = true;
            root.classList.remove('is-confirming');
            confirmOk.disabled = false;
            if (focusBack && !removeButton.hidden) removeButton.focus({preventScroll: true});
        }
        const doRemove = async () => {
            const item = current();
            if (!item || state.busy || typeof opts.onRemove !== 'function') return;
            state.busy = true;
            confirmOk.disabled = true;
            confirmOk.classList.add('is-busy');
            try {
                await opts.onRemove(item);
                if (!lb.root || lb.root !== root) return;
                state.items.splice(state.index, 1);
                hideConfirm(false);
                if (!state.items.length) {
                    closeLightbox();
                    return;
                }
                show(Math.min(state.index, state.items.length - 1), 0);
                closeButton.focus({preventScroll: true});
            } catch (error) {
                confirmOk.disabled = false;
                notify('error', (error && error.msg) || i18n('网络异常，请稍后重试'));
            } finally {
                state.busy = false;
                confirmOk.classList.remove('is-busy');
            }
        };

        /* pointer gestures: pinch, pan when zoomed, swipe when not, double tap */
        const pointerList = () => Array.from(state.pointers.values());
        const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
        stage.addEventListener('pointerdown', event => {
            if (event.button !== 0 && event.pointerType === 'mouse') return;
            if (event.target.closest('button')) return;
            try {
                stage.setPointerCapture(event.pointerId);
            } catch (error) {
                // the pointer may already be gone
            }
            state.pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
            const list = pointerList();
            if (list.length === 2) {
                state.gesture = {type: 'pinch', start: distance(list[0], list[1]), scale: state.scale,
                    cx: (list[0].x + list[1].x) / 2, cy: (list[0].y + list[1].y) / 2};
            } else if (list.length === 1) {
                state.gesture = {type: state.scale > 1.01 ? 'pan' : 'swipe', x: event.clientX, y: event.clientY, tx: state.tx, ty: state.ty, t: performance.now(), moved: false,
                    onImage: event.target === img};
            }
            frame.classList.remove('is-animating');
        });
        stage.addEventListener('pointermove', event => {
            if (!state.pointers.has(event.pointerId) || !state.gesture) return;
            state.pointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
            const g = state.gesture;
            if (g.type === 'pinch') {
                const list = pointerList();
                if (list.length < 2) return;
                const target = clamp(g.scale * distance(list[0], list[1]) / Math.max(1, g.start), 1, maxScale());
                zoomTo(target, g.cx, g.cy, false);
                return;
            }
            const dx = event.clientX - g.x;
            const dy = event.clientY - g.y;
            if (Math.abs(dx) + Math.abs(dy) > 4) g.moved = true;
            if (g.type === 'pan') {
                state.tx = g.tx + dx;
                state.ty = g.ty + dy;
                apply(false);
            } else if (g.type === 'swipe' && many() && !reducedMotion()) {
                const edge = (state.index === 0 && dx > 0) || (state.index === state.items.length - 1 && dx < 0);
                frame.style.transform = `translate3d(${edge ? dx * .35 : dx}px,0,0)`;
            }
        });
        const endPointer = event => {
            if (!state.pointers.has(event.pointerId)) return;
            state.pointers.delete(event.pointerId);
            const g = state.gesture;
            if (!g) return;
            if (g.type === 'pinch') {
                if (state.pointers.size === 1) {
                    const rest = pointerList()[0];
                    state.gesture = {type: state.scale > 1.01 ? 'pan' : 'swipe', x: rest.x, y: rest.y, tx: state.tx, ty: state.ty, t: performance.now(), moved: true};
                } else {
                    state.gesture = null;
                }
                return;
            }
            state.gesture = null;
            const dx = event.clientX - g.x;
            if (g.type === 'swipe') {
                const velocity = Math.abs(dx) / Math.max(1, performance.now() - g.t);
                if (many() && g.moved && (Math.abs(dx) > 60 || (Math.abs(dx) > 24 && velocity > .45))) {
                    go(dx < 0 ? 1 : -1);
                    return;
                }
                apply(true);
            }
            //Double tap / double click toggles zoom at that point; one tap on the dark area closes
            if (!g.moved && event.type === 'pointerup') {
                const now = performance.now();
                const near = state.tapAt && Math.hypot(event.clientX - state.tapAt.x, event.clientY - state.tapAt.y) < 32;
                if (now - state.lastTap < 300 && near) {
                    state.lastTap = 0;
                    if (state.scale > 1.01) zoomTo(1, undefined, undefined, true);
                    else zoomTo(Math.max(2, Math.min(maxScale(), fitScale())), event.clientX, event.clientY, true);
                    return;
                }
                state.lastTap = now;
                state.tapAt = {x: event.clientX, y: event.clientY};
                if (!g.onImage && state.scale <= 1.01) {
                    if (event.pointerType === 'mouse') {
                        closeLightbox();
                        return;
                    }
                    window.setTimeout(() => {
                        if (state.lastTap === now && lb.root === root) closeLightbox();
                    }, 300);
                }
            }
        };
        stage.addEventListener('pointerup', endPointer);
        stage.addEventListener('pointercancel', endPointer);
        stage.addEventListener('wheel', event => {
            event.preventDefault();
            const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
            zoomTo(state.scale * Math.exp(-delta * (event.ctrlKey ? .01 : .0025)), event.clientX, event.clientY, false);
        }, {passive: false});
        root.addEventListener('wheel', event => event.preventDefault(), {passive: false});
        root.addEventListener('touchmove', event => event.preventDefault(), {passive: false});

        zoomButton.addEventListener('click', () => {
            if (state.scale > 1.01) zoomTo(1, undefined, undefined, true);
            else zoomTo(Math.max(2, Math.min(maxScale(), fitScale())), undefined, undefined, true);
        });
        closeButton.addEventListener('click', () => closeLightbox());
        prev.addEventListener('click', () => go(-1));
        next.addEventListener('click', () => go(1));
        removeButton.addEventListener('click', () => showConfirm());
        confirmCancel.addEventListener('click', () => hideConfirm(true));
        confirmOk.addEventListener('click', () => doRemove());
        root.querySelector('.sm-lb__backdrop').addEventListener('click', () => closeLightbox());
        const onResize = () => resetZoom();

        lb.cleanup = () => {
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('focusin', onFocusIn);
            window.removeEventListener('resize', onResize);
        };
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('focusin', onFocusIn);
        window.addEventListener('resize', onResize);
        //On the phone the viewer is a page of its own, so the back gesture closes it and nothing else
        if (phone()) {
            lb.sheet = phone().openSheet({
                id: 'store-photo', title: i18n('图片预览'), fullScreen: true, className: 'admin-mobile-overlay--photo', content: root,
                onClose: () => {
                    if (lb.root === root) closeLightbox(true);
                }
            });
        } else {
            document.body.appendChild(root);
        }
        show(state.index, 0);
        window.requestAnimationFrame(() => root.classList.add('is-open'));
        window.setTimeout(() => lb.root === root && root.classList.add('is-open'), 40);
        closeButton.focus({preventScroll: true});
    };

    function closeLightbox(immediate) {
        const root = lb.root;
        if (!root) return;
        const {state, sheet} = lb;
        if (lb.cleanup) lb.cleanup();
        lb.root = null;
        lb.state = null;
        lb.cleanup = null;
        lb.sheet = null;
        root.classList.remove('is-open');
        root.classList.add('is-closing');
        if (immediate || reducedMotion()) root.remove();
        else window.setTimeout(() => root.remove(), 180);
        if (sheet) sheet.commit();
        if (immediate || !state) return;
        //The tile that opened the viewer may be gone (image removed): fall back to a nearby control
        let target = state.opener && state.opener.isConnected ? state.opener : null;
        if (!target && state.fallback) {
            try {
                target = state.fallback();
            } catch (error) {
                target = null;
            }
        }
        if (target && typeof target.focus === 'function') target.focus({preventScroll: true});
    }

    const CSS = `
.sm-tray{display:flex;flex-wrap:wrap;gap:8px;flex:1 0 100%;order:-1;margin:4px 0 6px -8px;padding:0;list-style:none}
.sm-tray[hidden]{display:none}
.sm-thumb{position:relative;flex:none;width:64px;height:64px}
.sm-thumb__btn{position:relative;display:block;width:100%;height:100%;padding:0;overflow:hidden;border:0;border-radius:14px;background:color-mix(in srgb,var(--ss-text) 8%,var(--ss-surface));
 cursor:zoom-in;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ss-text) 8%,transparent)}
.sm-thumb__btn:focus-visible{outline:2px solid var(--ss-primary);outline-offset:2px}
.sm-thumb__img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .16s ease}
.sm-thumb.has-img .sm-thumb__img{opacity:1}
.sm-thumb:not(.has-img) .sm-thumb__btn{background:linear-gradient(90deg,var(--ss-soft) 0%,color-mix(in srgb,var(--ss-text) 10%,var(--ss-surface)) 50%,var(--ss-soft) 100%);
 background-size:200% 100%;animation:sm-shimmer 1.2s linear infinite}
.sm-thumb__btn::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ss-text) 9%,transparent);pointer-events:none}
.sm-thumb__veil{position:absolute;inset:0;display:grid;place-items:center;border-radius:inherit;background:rgba(10,14,22,.46);opacity:0;transition:opacity .16s ease}
.sm-thumb.is-up .sm-thumb__veil,.sm-thumb.is-queued .sm-thumb__veil,.sm-thumb.is-error .sm-thumb__veil{opacity:1}
.sm-thumb.is-error .sm-thumb__veil{background:color-mix(in srgb,var(--ss-danger) 58%,rgba(10,14,22,.5))}
.sm-thumb.is-up .sm-thumb__btn,.sm-thumb.is-queued .sm-thumb__btn,.sm-thumb.is-prep .sm-thumb__btn{cursor:progress}
.sm-thumb.is-error.can-retry .sm-thumb__btn{cursor:pointer}
.sm-thumb.is-error:not(.can-retry) .sm-thumb__btn{cursor:default}
.sm-ring{display:none;width:28px;height:28px;color:#fff}
.sm-ring svg{display:block;width:100%;height:100%;transform:rotate(-90deg)}
.sm-ring__track{fill:none;stroke:rgba(255,255,255,.32);stroke-width:3.2}
.sm-ring__bar{fill:none;stroke:#fff;stroke-width:3.2;stroke-linecap:round;stroke-dasharray:100;stroke-dashoffset:calc(100 - var(--p,0));transition:stroke-dashoffset .2s linear}
.sm-thumb.is-up .sm-ring,.sm-thumb.is-queued .sm-ring{display:block}
.sm-thumb.is-queued .sm-ring__bar{stroke-dasharray:22 78;stroke-dashoffset:0}
.sm-thumb.is-queued .sm-ring svg,.sm-thumb.is-waiting .sm-ring svg{animation:sm-spin .9s linear infinite}
.sm-thumb.is-waiting .sm-ring__bar{stroke-dasharray:26 74;stroke-dashoffset:0;transition:none}
.sm-thumb__retry,.sm-thumb__bad{display:none;font-size:24px;color:#fff}
.sm-thumb.is-error.can-retry .sm-thumb__retry{display:block}
.sm-thumb.is-error:not(.can-retry) .sm-thumb__bad{display:block}
.sm-thumb__x{position:absolute;top:4px;right:4px;z-index:1;display:grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:50%;
 background:rgba(14,17,23,.6);color:#fff;cursor:pointer;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
 box-shadow:0 0 0 1px rgba(255,255,255,.16);transition:background-color .12s ease,transform .12s ease}
.sm-thumb__x::before{content:"";position:absolute;inset:-10px;border-radius:50%}
.sm-thumb__x .material-icons-outlined{font-size:14px}
.sm-thumb__x:hover{background:rgba(14,17,23,.82);transform:scale(1.06)}
.sm-thumb__x:focus-visible{outline:2px solid var(--ss-primary);outline-offset:1px}

.sm-gal{margin-top:8px;max-width:100%}
.sm-gal--grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;width:min(var(--sm-gal,280px),100%)}
.sm-tile{position:relative;display:block;width:100%;padding:0;overflow:hidden;border:0;border-radius:12px;background:var(--ss-soft);cursor:zoom-in;
 aspect-ratio:1;isolation:isolate}
.sm-gal--one .sm-tile{width:min(var(--sm-w,280px),100%);aspect-ratio:var(--sm-ar,1);border-radius:14px}
.sm-gal--compact.sm-gal--one .sm-tile{border-radius:12px}
.sm-gal--grid .sm-tile{border-radius:6px}
.sm-gal--grid .sm-tile:nth-child(1){border-top-left-radius:14px}
.sm-gal--grid .sm-tile:nth-child(2){border-top-right-radius:14px}
.sm-gal--grid .sm-tile:nth-last-child(1):nth-child(odd){border-bottom-left-radius:14px}
.sm-gal--grid .sm-tile:nth-last-child(1):nth-child(even){border-bottom-right-radius:14px}
.sm-gal--grid .sm-tile:nth-last-child(2):nth-child(odd){border-bottom-left-radius:14px}
.sm-gal--grid .sm-tile:nth-last-child(1):nth-child(odd){border-bottom-right-radius:14px}
.sm-gal--grid .sm-tile:nth-child(2):nth-last-child(2){border-bottom-right-radius:14px}
.sm-tile::after{content:"";position:absolute;inset:0;z-index:3;border-radius:inherit;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ss-text) 8%,transparent);pointer-events:none}
.sm-tile:focus-visible{outline:2px solid var(--ss-primary);outline-offset:2px}
.sm-tile__img{position:absolute;inset:0;display:block;width:100%;height:100%;max-width:none;object-fit:cover;object-position:center;transition:opacity .18s ease,transform .3s var(--ss-ease,ease)}
.sm-tile.is-tall .sm-tile__img{object-position:center top}
.sm-tile.is-loading{background:linear-gradient(90deg,var(--ss-soft) 0%,color-mix(in srgb,var(--ss-text) 9%,var(--ss-surface)) 50%,var(--ss-soft) 100%);
 background-size:200% 100%;animation:sm-shimmer 1.3s linear infinite}
.sm-tile.is-loading .sm-tile__img{opacity:0}
.sm-tile:hover:not(.is-broken) .sm-tile__img{transform:scale(1.025)}
.sm-tile__broken{position:absolute;inset:0;z-index:1;display:none;place-content:center;justify-items:center;gap:4px;padding:8px;font-size:12px;color:var(--ss-faint);text-align:center}
.sm-tile__broken .material-icons-outlined{font-size:26px}
.sm-tile.is-broken{cursor:default}
.sm-tile.is-broken .sm-tile__img{display:none}
.sm-tile.is-broken .sm-tile__broken{display:grid}
.sm-tile__veil{position:absolute;inset:0;z-index:2;display:grid;place-items:center;
 background:color-mix(in srgb,var(--ss-surface) 34%,transparent);-webkit-backdrop-filter:blur(7px) saturate(.9);backdrop-filter:blur(7px) saturate(.9)}
.sm-tile__tag{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 10px 0 8px;border-radius:999px;font-size:12px;font-weight:650;line-height:1;
 color:var(--ss-text);background:color-mix(in srgb,var(--ss-surface) 80%,transparent);box-shadow:0 1px 3px rgba(15,23,42,.14)}
.sm-tile__tag .material-icons-outlined{font-size:14px;color:var(--ss-warn)}
.sm-gal--grid .sm-tile__tag{height:22px;padding:0 8px 0 6px;font-size:11px}

.sm-lb{position:fixed;inset:0;z-index:12650;display:block;color:#fff;font:14px/1.5 var(--md-font,system-ui,sans-serif);-webkit-font-smoothing:antialiased;
 outline:0;touch-action:none;-webkit-user-select:none;user-select:none}
.sm-lb *,.sm-lb *::before,.sm-lb *::after{box-sizing:border-box}
.sm-lb__backdrop{position:absolute;inset:0;background:rgba(9,11,16,.9);-webkit-backdrop-filter:blur(12px) saturate(.8);backdrop-filter:blur(12px) saturate(.8);opacity:0;transition:opacity .18s ease}
.sm-lb.is-open .sm-lb__backdrop{opacity:1}
.sm-lb__stage{position:absolute;inset:60px 72px 28px;opacity:0;transform:scale(.97);transition:opacity .18s ease,transform .2s cubic-bezier(.2,.8,.2,1)}
.sm-lb.is-open .sm-lb__stage{opacity:1;transform:none}
.sm-lb__frame{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;will-change:transform}
.sm-lb__frame.is-animating{transition:transform .2s cubic-bezier(.2,.8,.2,1)}
.sm-lb__frame.is-in-right{animation:sm-in-right .2s cubic-bezier(.2,.8,.2,1)}
.sm-lb__frame.is-in-left{animation:sm-in-left .2s cubic-bezier(.2,.8,.2,1)}
@keyframes sm-in-right{from{opacity:.2;translate:28px 0}to{opacity:1;translate:0 0}}
@keyframes sm-in-left{from{opacity:.2;translate:-28px 0}to{opacity:1;translate:0 0}}
.sm-lb__img{display:block;flex:none;width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain;border-radius:4px;pointer-events:auto;cursor:default;
 box-shadow:0 18px 60px -20px rgba(0,0,0,.6);transition:opacity .16s ease}
.sm-lb.is-zoomed .sm-lb__img{cursor:grab}
.sm-lb.is-loading .sm-lb__img{opacity:0}
.sm-lb__spin{position:absolute;top:50%;left:50%;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:2.5px solid rgba(255,255,255,.2);
 border-top-color:#fff;opacity:0;animation:sm-spin .8s linear infinite;transition:opacity .15s ease .12s;pointer-events:none}
.sm-lb.is-loading .sm-lb__spin{opacity:1}
.sm-lb__broken{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:8px;color:rgba(255,255,255,.66);font-size:13px;pointer-events:none}
.sm-lb__broken[hidden]{display:none}
.sm-lb__broken .material-icons-outlined{font-size:40px}
.sm-lb__bar{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;gap:6px;height:60px;padding:0 10px 0 20px;
 padding-top:env(safe-area-inset-top);box-sizing:content-box;background:linear-gradient(rgba(9,11,16,.55),transparent);opacity:0;transition:opacity .18s ease}
.sm-lb.is-open .sm-lb__bar{opacity:1}
.sm-lb__count{font-size:14px;font-weight:650;letter-spacing:.02em;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.92)}
.sm-lb__count[hidden]{display:none}
.sm-lb__tag{display:inline-flex;align-items:center;gap:5px;height:26px;margin-left:6px;padding:0 11px 0 9px;border-radius:999px;font-size:12.5px;font-weight:600;
 color:#fff;background:rgba(255,255,255,.14);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.sm-lb__tag[hidden]{display:none}
.sm-lb__tag .material-icons-outlined{font-size:15px;color:#ffc861}
.sm-lb__gap{flex:1}
.sm-lb__btn,.sm-lb__nav{display:grid;place-items:center;flex:none;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:transparent;color:rgba(255,255,255,.9);
 cursor:pointer;transition:background-color .15s ease,color .15s ease,opacity .15s ease}
.sm-lb__btn[hidden],.sm-lb__nav[hidden]{display:none}
.sm-lb__btn:hover,.sm-lb__nav:hover{background:rgba(255,255,255,.12);color:#fff}
.sm-lb__btn .material-icons-outlined{font-size:24px}
.sm-lb__btn:focus-visible,.sm-lb__nav:focus-visible,.sm-lb__pill:focus-visible{outline:2px solid #fff;outline-offset:2px}
.sm-lb__nav{position:absolute;top:50%;width:48px;height:48px;margin-top:-24px;background:rgba(255,255,255,.1);opacity:0}
.sm-lb.is-open .sm-lb__nav{opacity:1}
.sm-lb__nav .material-icons-outlined{font-size:30px}
.sm-lb__nav--prev{left:14px}.sm-lb__nav--next{right:14px}
.sm-lb.is-zoomed .sm-lb__nav{opacity:0;pointer-events:none}
.sm-lb__confirm{position:absolute;left:50%;bottom:calc(24px + env(safe-area-inset-bottom));display:flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:10px 14px;
 width:max-content;max-width:calc(100% - 32px);padding:10px 10px 10px 18px;border-radius:18px;transform:translateX(-50%);
 background:rgba(30,33,40,.94);box-shadow:0 16px 40px -12px rgba(0,0,0,.6),inset 0 0 0 1px rgba(255,255,255,.08);font-size:13.5px;line-height:1.5}
.sm-lb__confirm[hidden]{display:none}
.sm-lb__confirm-text{color:rgba(255,255,255,.92)}
.sm-lb__confirm-acts{display:inline-flex;gap:8px}
.sm-lb__pill{height:36px;padding:0 16px;border:0;border-radius:999px;background:rgba(255,255,255,.12);color:#fff;font:650 13px/1 inherit;cursor:pointer;transition:background-color .15s ease,opacity .15s ease}
.sm-lb__pill:hover{background:rgba(255,255,255,.2)}
.sm-lb__pill--danger{background:#e5484d}.sm-lb__pill--danger:hover{background:#ef5a5f}
.sm-lb__pill:disabled{opacity:.55;cursor:default}
.sm-lb__pill.is-busy{opacity:.7}
.sm-lb.is-closing{pointer-events:none}
.sm-lb.is-closing .sm-lb__stage{opacity:0;transform:scale(.98)}
@media (max-width:640px){
 .sm-lb__stage{inset:calc(56px + env(safe-area-inset-top)) 0 calc(16px + env(safe-area-inset-bottom))}
 .sm-lb__bar{height:56px;padding:0 4px 0 16px}
 .sm-lb__nav{display:none}
 .sm-lb__img{border-radius:0}
}
@media (hover:none){.sm-lb__nav{display:none}.sm-tile:hover:not(.is-broken) .sm-tile__img{transform:none}}
@keyframes sm-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}
@keyframes sm-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){
 .sm-thumb *,.sm-tile,.sm-tile *,.sm-lb,.sm-lb *{animation:none!important;transition:none!important}
 .sm-lb__stage{transform:none!important}
 .sm-thumb.is-queued .sm-ring svg,.sm-thumb.is-waiting .sm-ring svg,.sm-lb__spin{animation:sm-spin 1.6s linear infinite!important}
}
`;

    function ensureStyle() {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.setAttribute('data-rev', STYLE_REV);
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    }

    const onPjax = () => closeLightbox(true);
    if (typeof $ !== 'undefined') $(document).off('pjax:beforeReplace.storeMedia').on('pjax:beforeReplace.storeMedia', onPjax);

    window.StoreMedia = {
        version: STYLE_REV,
        MAX_IMAGES: MAX_IMAGES,
        ACCEPT: ACCEPT,
        Tray: Tray,
        prepare: prepare,
        sniff: sniff,
        gallery: gallery,
        normalizeImages: normalizeImages,
        lightbox: lightbox,
        closeLightbox: () => closeLightbox(),
        lightboxOpen: () => Boolean(lb.root),
        isLightbox: node => Boolean(lb.root && node && lb.root.contains(node)),
        clipboardFiles: clipboardFiles,
        hasFiles: hasFiles,
        ensureStyle: ensureStyle,
        dispose: () => {
            closeLightbox(true);
            if (typeof $ !== 'undefined') $(document).off('pjax:beforeReplace.storeMedia');
        }
    };
}();
