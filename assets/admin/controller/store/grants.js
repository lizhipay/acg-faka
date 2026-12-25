!function () {
    'use strict';
    /* 开发者中心「授权与私有」：把自己的插件手动授权给某个商店用户、查看与撤销授权记录、切换私有模式。
       用户名和备注走 base64 通道（$_POST 的全局清洗会改掉尖括号、引号，WAF 也会拦带 SQL 字样的文字）。
       手机的页面和表单由 js/mobile/developer.js 画（opts.phone），请求、检查和状态仍在这里。
       pjax 每次进开发者中心都会重新执行本文件；developer.js 离开页面时调用 close()。 */

    const previous = window.StoreGrants;
    if (previous && typeof previous.close === 'function') {
        try {
            previous.close();
        } catch (error) {
            // 旧弹窗收不干净也不能挡住新实例
        }
    }

    const STYLE_ID = 'store-grants-style';
    const API = '/admin/api/app/';
    const PAGE_LIMIT = 10;
    const NAME_MAX = 64;
    //商店那边备注上限 128 字
    const NOTE_MAX = 128;

    const hasComponent = name => typeof component !== 'undefined' && component && typeof component[name] === 'function';
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
    const inlineHtml = value => hasComponent('sanitizeInlineHtml') ? component.sanitizeInlineHtml(value) : escapeHtml(value);
    const plainText = value => hasComponent('plainInlineText') ? component.plainInlineText(value) : String(value ?? '').replace(/<[^>]*>/g, '');
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    const count = value => Math.max(0, Math.trunc(Number(value) || 0));
    //一行文字：去控制字符、去首尾空白；字数按字符算，和服务端一致
    const cleanLine = value => String(value ?? '').replace(/[\x00-\x1F\x7F-\x9F]/g, '').trim();
    const textLength = value => Array.from(value).length;
    const toBase64 = text => {
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000));
        }
        return window.btoa(binary);
    };
    const today = () => {
        const now = new Date();
        const pad = number => String(number).padStart(2, '0');
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    };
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
    const httpUrl = value => {
        if (!value) return '';
        try {
            const url = new URL(String(value), window.location.origin);
            return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };
    const pluginIcon = value => {
        const box = h('span', {class: 'sg-plugin__icon'});
        const url = httpUrl(value);
        if (!url) {
            box.append(mi('extension'));
            return box;
        }
        const img = h('img', {src: url, alt: '', loading: 'lazy', decoding: 'async'});
        img.addEventListener('error', () => img.replaceWith(mi('extension')), {once: true});
        box.append(img);
        return box;
    };
    const notify = (type, text) => {
        if (text && typeof message !== 'undefined' && message && typeof message[type] === 'function') message[type](text);
    };
    const request = (action, data) => new Promise((resolve, reject) => {
        if (typeof util === 'undefined' || !util || typeof util.post !== 'function') {
            reject({code: -1, msg: ''});
            return;
        }
        util.post({
            url: API + action,
            data: data || {},
            loader: false,
            done: res => resolve({msg: res && res.msg, data: res && res.data && typeof res.data === 'object' ? res.data : {}}),
            error: res => reject({code: Number(res && res.code) || 0, msg: plainText(res && res.msg)}),
            fail: () => reject({code: -1, msg: ''})
        });
    });
    //确认框：开发者中心统一的确认框（dialog.js）；没加载到时退回后台 message.ask 同款的 SweetAlert。文字一律先转义，换行照原样显示
    const ask = (text, title, confirmText, extra) => new Promise(resolve => {
        const dialog = window.StoreDialog;
        if (dialog && typeof dialog.confirm === 'function') {
            dialog.confirm(Object.assign({title: title, text: text, confirmText: confirmText}, extra || {})).then(resolve, () => resolve(false));
            return;
        }
        if (typeof Swal === 'undefined' || !Swal || typeof Swal.fire !== 'function') {
            resolve(window.confirm(text));
            return;
        }
        Swal.fire({
            title: title,
            html: `<div style="text-align:left;line-height:1.75;white-space:pre-line">${escapeHtml(text)}</div>`,
            icon: 'warning',
            showCancelButton: true,
            cancelButtonText: i18n('取消'),
            confirmButtonText: confirmText
        }).then(result => resolve(Boolean(result && result.value)), () => resolve(false));
    });

    let current = null;

    const close = () => {
        if (!current) return;
        const active = current;
        current = null;
        active.alive = false;
        if (active.view) active.view.close();
        else if (typeof layer !== 'undefined' && active.index) layer.close(active.index);
    };

    const open = (row, options) => {
        const opts = options || {};
        const pluginId = count(row && row.id);
        const phone = opts.phone && typeof opts.phone.grants === 'function' ? opts.phone : null;
        if (!pluginId || !phone && !hasComponent('popup')) return;
        close();
        ensureStyle();
        const social = opts.social || null;
        const known = social && typeof social.info === 'function' ? social.info(pluginId) : null;
        const state = {
            alive: true,
            index: 0,
            private: known && typeof known.private === 'boolean' ? known.private : (typeof row.private === 'boolean' ? row.private : null),
            grants: known ? count(known.grants) : 0,
            page: 0,
            hasMore: false,
            loading: false,
            busy: {grant: false, toggle: false, revoke: false},
            ids: new Set(),
            //手机：已载入的记录、总数和载入失败的原因
            view: null,
            records: [],
            total: 0,
            error: ''
        };
        current = state;
        const report = patch => {
            if (social && typeof social.update === 'function') social.update(pluginId, patch);
        };

        /* ---- 私有模式 ---- */
        const toggle = h('button', {type: 'button', class: 'sg-switch', role: 'switch', 'aria-checked': 'false', 'aria-labelledby': 'sg-private-title'},
            h('span', {class: 'sg-switch__thumb', 'aria-hidden': 'true'}));
        const privateNow = h('span', {class: 'sg-private__now'});
        const paintPrivate = () => {
            toggle.setAttribute('aria-checked', String(state.private === true));
            toggle.classList.toggle('is-on', state.private === true);
            privateNow.textContent = state.private === true ? i18n('目前：私有') : (state.private === false ? i18n('目前：公开') : '');
        };
        const switchPrivate = async () => {
            if (state.busy.toggle) return;
            const next = state.private !== true;
            //免费的、专业版／企业版能免费用的插件，一设私有，没有授权纪录的已装站点就会失效：先讲清楚
            const risky = next && (Number(row.price) <= 0 || [1, 2].includes(Number(row.group)));
            if (risky && !(await ask(i18n('设为私有后，只有你手动授权或买过的人能看到、安装与验证；目前没有授权记录但已安装的站点，下次验证时会失效。'), i18n('设为私有'), i18n('确认设为私有'), {icon: 'lock', tone: 'warning', plugin: row}))) return;
            if (!state.alive) return;
            state.busy.toggle = true;
            toggle.setAttribute('aria-busy', 'true');
            try {
                const res = await request('developerPrivateSet', {plugin_id: pluginId, value: next ? 1 : 0});
                //弹窗在请求途中被关掉也要告诉用户结果、更新列表上的私有标记
                state.private = typeof res.data.private === 'boolean' ? res.data.private : next;
                report({private: state.private});
                notify('success', plainText(res.msg) || (state.private ? i18n('已设为私有') : i18n('已取消私有')));
                if (!state.alive) return;
                paintPrivate();
            } catch (error) {
                if (state.alive) notify('error', error.msg || i18n('没有切换成功，请稍后重试'));
            } finally {
                state.busy.toggle = false;
                toggle.removeAttribute('aria-busy');
            }
        };
        toggle.addEventListener('click', switchPrivate);
        const privateSection = h('section', {class: 'sg-section sg-private'},
            h('div', {class: 'sg-private__text'},
                h('h4', {class: 'sg-title', id: 'sg-private-title'}, mi('lock'), i18n('私有模式')),
                h('p', {class: 'sg-hint', text: i18n('开启后不在应用商店上架，只有你手动授权或买过的人能在「已订阅」里看到、安装。')}),
                privateNow),
            toggle);

        /* ---- 授权给用户 ---- */
        const username = h('input', {type: 'text', class: 'sg-input', id: 'sg-username', maxlength: NAME_MAX, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
            placeholder: i18n('对方在应用商店的用户名')});
        //lay-ignore：弹窗是 layui 表单，不让它把单选框换成自己的样式（换了以后 change 事件不会触发）
        const foreverRadio = h('input', {type: 'radio', name: 'sg-expire', value: 'forever', checked: true, 'lay-ignore': true});
        const dateRadio = h('input', {type: 'radio', name: 'sg-expire', value: 'date', 'lay-ignore': true});
        const dateInput = h('input', {type: 'date', class: 'sg-input sg-date', min: today(), disabled: true, 'aria-label': i18n('到期日期')});
        const syncExpire = () => {
            dateInput.disabled = !dateRadio.checked;
            if (dateRadio.checked && !dateInput.value) dateInput.focus();
        };
        foreverRadio.addEventListener('change', syncExpire);
        dateRadio.addEventListener('change', syncExpire);
        const note = h('input', {type: 'text', class: 'sg-input', id: 'sg-note', maxlength: NOTE_MAX, autocomplete: 'off', placeholder: i18n('选填，例如对方的站点或用途')});
        const submit = h('button', {type: 'button', class: 'sg-btn sg-btn--primary'}, mi('person_add'), h('span', {text: i18n('确认授权')}));
        //弹窗外层已经是一个 form，这里不能再套 form：回车和按钮各自处理
        const form = h('div', {class: 'sg-section sg-form', role: 'group', 'aria-labelledby': 'sg-grant-title'},
            h('h4', {class: 'sg-title', id: 'sg-grant-title'}, mi('key'), i18n('授权给用户')),
            h('label', {class: 'sg-field', for: 'sg-username'}, h('span', {class: 'sg-label', text: i18n('用户名')}), username),
            h('div', {class: 'sg-field', role: 'radiogroup', 'aria-label': i18n('授权期限')},
                h('span', {class: 'sg-label', text: i18n('期限')}),
                h('div', {class: 'sg-expire'},
                    h('label', {class: 'sg-choice'}, foreverRadio, h('span', {text: i18n('永久')})),
                    h('label', {class: 'sg-choice'}, dateRadio, h('span', {text: i18n('到期日')})),
                    dateInput)),
            h('label', {class: 'sg-field', for: 'sg-note'}, h('span', {class: 'sg-label', text: i18n('备注')}), note),
            h('div', {class: 'sg-actions'}, submit));
        //手机把错误放在那一列下面，电脑用提示条
        const reject = (input, text) => {
            if (state.view) {
                state.view.reject(input === note ? 'note' : (input === dateInput ? 'date' : 'username'), text);
                return;
            }
            notify('error', text);
            input.focus();
        };
        const setSending = on => {
            state.busy.grant = on;
            submit.disabled = on;
            if (state.view) state.view.busy(on);
        };
        const sendGrant = async confirm => {
            const name = cleanLine(username.value);
            const memo = cleanLine(note.value);
            if (!name) {
                reject(username, i18n('请输入用户名'));
                return;
            }
            if (/\s/.test(name) || textLength(name) > NAME_MAX) {
                reject(username, i18n('用户名格式不正确'));
                return;
            }
            if (textLength(memo) > NOTE_MAX) {
                reject(note, i18n('备注最多 128 个字'));
                return;
            }
            const expire = dateRadio.checked ? dateInput.value : '';
            if (dateRadio.checked && !/^\d{4}-\d{2}-\d{2}$/.test(expire)) {
                reject(dateInput, i18n('请选择到期日期'));
                return;
            }
            setSending(true);
            try {
                const res = await request('developerGrant', {
                    plugin_id: pluginId,
                    username_b64: toBase64(name),
                    note_b64: toBase64(memo),
                    expire_date: expire,
                    confirm: confirm ? 1 : 0
                });
                state.grants += 1;
                report({grants: state.grants});
                notify('success', fill(i18n('已授权给 {name}'), {name: name}));
                if (!state.alive) return;
                username.value = '';
                note.value = '';
                if (state.view) state.view.sent();
                loadPage(1);
            } catch (error) {
                if (!state.alive) return;
                //对方已经有这个插件的授权：问一下要不要再给一份（装在另一台服务器）
                if (error.code === 409 && !confirm) {
                    setSending(false);
                    const again = await ask(`${error.msg || i18n('对方已经拥有这个插件的授权')}\n${i18n('要再给一份吗？对方可以装在另一台服务器上。')}`, i18n('对方已有授权'), i18n('再给一份（另一台服务器）'), {icon: 'library_add', plugin: row});
                    if (again && state.alive) await sendGrant(true);
                    return;
                }
                notify('error', error.msg || i18n('授权没有成功，请稍后重试'));
            } finally {
                if (state.alive && state.busy.grant) setSending(false);
            }
        };
        submit.addEventListener('click', () => {
            if (!state.busy.grant) sendGrant(false);
        });
        [username, note].forEach(input => input.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            if (!state.busy.grant) sendGrant(false);
        }));

        /* ---- 授权记录 ---- */
        const totalBadge = h('span', {class: 'sg-count'});
        const list = h('ol', {class: 'sg-list', 'aria-live': 'polite'});
        const foot = h('div', {class: 'sg-foot'});
        const listSection = h('section', {class: 'sg-section sg-records'},
            h('h4', {class: 'sg-title'}, mi('group'), i18n('授权记录'), totalBadge),
            list, foot);
        const expiryChip = grant => {
            if (!grant.expire_date) return h('span', {class: 'sg-chip', text: i18n('永久')});
            if (grant.expire_date < today()) return h('span', {class: 'sg-chip sg-chip--expired', text: fill(i18n('已于 {date} 到期'), {date: grant.expire_date})});
            return h('span', {class: 'sg-chip', text: fill(i18n('到期 {date}'), {date: grant.expire_date})});
        };
        //对方那边的授权：还在不在、有没有绑到服务器（IP 商店已打码）
        const licenseLine = license => {
            if (!license) return null;
            if (!license.exists) return h('div', {class: 'sg-item__license is-gone'}, mi('link_off'), h('span', {text: i18n('授权已不存在')}));
            if (!license.bound) return h('div', {class: 'sg-item__license'}, mi('hourglass_empty'), h('span', {text: i18n('尚未绑定到对方的服务器')}));
            return h('div', {class: 'sg-item__license is-bound'}, mi('dns'), h('span', {text: license.server_ip ? fill(i18n('已绑定服务器 {ip}'), {ip: license.server_ip}) : i18n('已绑定服务器')}));
        };
        const askRevoke = grant => ask(fill(i18n('撤销后，{name} 将立即失去使用权。'), {name: grant.username || '-'}), i18n('撤销授权'), i18n('确认撤销'), {icon: 'person_remove', danger: true, plugin: row});
        const sendRevoke = async grant => {
            const res = await request('developerGrantRevoke', {grant_id: grant.id});
            if (!grant.expire_date || grant.expire_date >= today()) {
                state.grants = Math.max(0, state.grants - 1);
                report({grants: state.grants});
            }
            return plainText(res.msg) || i18n('已撤销授权');
        };
        const renderGrant = grant => {
            const revoked = Number(grant.status) === 2;
            const meta = [
                grant.note,
                grant.create_date ? fill(i18n('授权于 {date}'), {date: grant.create_date.slice(0, 10)}) : '',
                revoked && grant.revoke_date ? fill(i18n('撤销于 {date}'), {date: grant.revoke_date.slice(0, 10)}) : ''
            ].filter(Boolean).join(' · ');
            const status = revoked
                ? h('span', {class: 'sg-chip sg-chip--revoked', text: i18n('已撤销')})
                : h('span', {class: 'sg-chip sg-chip--active', text: i18n('有效')});
            const revoke = revoked ? null : h('button', {type: 'button', class: 'sg-btn sg-btn--ghost sg-revoke'}, h('span', {text: i18n('撤销')}));
            const item = h('li', {class: 'sg-item' + (revoked ? ' is-revoked' : ''), 'data-grant': grant.id},
                h('div', {class: 'sg-item__main'},
                    h('div', {class: 'sg-item__who'}, h('strong', {class: 'sg-item__name', text: grant.username || '-'}), status, revoked ? null : expiryChip(grant)),
                    meta ? h('div', {class: 'sg-item__meta', text: meta}) : null,
                    revoked ? null : licenseLine(grant.license)),
                revoke);
            if (revoke) {
                revoke.addEventListener('click', async () => {
                    if (!(await askRevoke(grant)) || !state.alive) return;
                    revoke.disabled = true;
                    try {
                        const done = await sendRevoke(grant);
                        if (!state.alive) {
                            notify('success', done);
                            return;
                        }
                        //记录还在，只是变成「已撤销」；焦点交给下一条的撤销按钮
                        const replaced = renderGrant(Object.assign({}, grant, {status: 2, revoke_date: today()}));
                        item.replaceWith(replaced);
                        let next = replaced.nextElementSibling;
                        while (next && !next.querySelector('.sg-revoke')) next = next.nextElementSibling;
                        (next ? next.querySelector('.sg-revoke') : username).focus({preventScroll: true});
                        notify('success', done);
                    } catch (error) {
                        if (!state.alive) return;
                        revoke.disabled = false;
                        notify('error', error.msg || i18n('没有撤销成功，请稍后重试'));
                    }
                });
            }
            return item;
        };
        const paintFoot = error => {
            state.error = error || '';
            if (state.view) return;
            if (error) {
                const retry = h('button', {type: 'button', class: 'sg-btn sg-btn--ghost'}, mi('refresh'), h('span', {text: i18n('重试')}));
                retry.addEventListener('click', () => loadPage(state.page < 1 ? 1 : state.page + 1));
                foot.replaceChildren(h('div', {class: 'sg-state sg-state--error'}, h('span', {text: error}), retry));
                return;
            }
            if (!list.childElementCount) {
                foot.replaceChildren(h('div', {class: 'sg-state'},
                    h('strong', {text: i18n('还没有授权记录')}),
                    h('span', {text: i18n('授权后，对方在应用商店的「已订阅」里就能看到这个插件。')})));
                return;
            }
            if (state.hasMore) {
                const more = h('button', {type: 'button', class: 'sg-btn sg-btn--ghost sg-more'}, h('span', {text: i18n('加载更多')}));
                more.addEventListener('click', () => loadPage(state.page + 1));
                foot.replaceChildren(more);
                return;
            }
            foot.replaceChildren();
        };
        const loadPage = async page => {
            if (state.loading && page !== 1) return;
            state.loading = true;
            if (page === 1) {
                state.ids.clear();
                state.records = [];
                list.replaceChildren();
            }
            state.error = '';
            if (state.view) state.view.paint();
            foot.replaceChildren(h('div', {class: 'sg-state sg-state--loading', role: 'status'}, h('span', {class: 'sg-spinner', 'aria-hidden': 'true'}), h('span', {text: i18n('正在加载')})));
            try {
                const res = await request('developerGrants', {plugin_id: pluginId, page: page, limit: PAGE_LIMIT});
                if (!state.alive) return;
                const rows = Array.isArray(res.data.list) ? res.data.list : [];
                rows.forEach(grant => {
                    if (!grant || !count(grant.id) || state.ids.has(grant.id)) return;
                    state.ids.add(grant.id);
                    state.records.push(grant);
                    if (!state.view) list.append(renderGrant(grant));
                });
                state.page = page;
                state.hasMore = Boolean(res.data.has_more) && rows.length > 0;
                state.total = count(res.data.total);
                totalBadge.textContent = String(state.total);
                //商店顺带给了插件当前是否私有时，以它为准
                if (typeof res.data.private === 'boolean' && res.data.private !== state.private) {
                    state.private = res.data.private;
                    paintPrivate();
                }
                paintFoot();
            } catch (error) {
                if (state.alive) paintFoot(error.msg || i18n('授权记录加载失败'));
            } finally {
                state.loading = false;
                if (state.alive && state.view) state.view.paint();
            }
        };

        if (phone) {
            const closed = () => {
                state.alive = false;
                if (current === state) current = null;
            };
            state.view = phone.grants({
                row: row,
                limits: {name: NAME_MAX, note: NOTE_MAX},
                today: today,
                state: () => ({hidden: state.private, records: state.records, total: state.total, page: state.page, more: state.hasMore, loading: state.loading, error: state.error}),
                toggle: switchPrivate,
                load: loadPage,
                send: values => {
                    if (state.busy.grant) return;
                    username.value = values.username;
                    note.value = values.note;
                    foreverRadio.checked = values.forever;
                    dateRadio.checked = !values.forever;
                    dateInput.value = values.date;
                    sendGrant(false);
                },
                revoke: async grant => {
                    if (state.busy.revoke || !(await askRevoke(grant)) || !state.alive) return false;
                    state.busy.revoke = true;
                    try {
                        notify('success', await sendRevoke(grant));
                        //记录还在，只是变成「已撤销」
                        Object.assign(grant, {status: 2, revoke_date: today()});
                        if (state.alive) state.view.paint();
                        return true;
                    } catch (error) {
                        if (state.alive) notify('error', error.msg || i18n('没有撤销成功，请稍后重试'));
                        return false;
                    } finally {
                        state.busy.revoke = false;
                    }
                },
                closed: closed
            });
            loadPage(1);
            return;
        }

        //插件名放在内容顶部：标题保持简短，手机底部面板的标题栏才不会被挤到关闭按钮底下
        const pluginName = h('span', {class: 'sg-plugin__name'});
        pluginName.innerHTML = inlineHtml(row.plugin_name || ''); // 已过滤的商店富文本
        const pluginLine = h('div', {class: 'sg-plugin'}, pluginIcon(row.icon), pluginName);
        //有统一弹窗外观时插件放在标题区（手机放在内容最上面），这里就不再重复
        const decorated = Boolean(window.StoreDialog && typeof window.StoreDialog.decorate === 'function');
        const body = h('div', {class: 'sg'}, decorated ? null : pluginLine, privateSection, form, listSection);
        paintPrivate();
        //用后台统一的弹窗：电脑上自适应高度、居中，手机上自动变成底部面板
        component.popup({
            tab: [{
                name: `${typeof util !== 'undefined' && util && typeof util.icon === 'function' ? util.icon('fa-duotone fa-regular fa-user-plus') : ''} ${i18n('授权与私有')}`,
                form: [{
                    title: false,
                    name: 'store_grants',
                    type: 'custom',
                    complete: (form, dom) => {
                        const host = dom && dom[0] ? dom[0] : null;
                        if (host) host.append(body);
                    }
                }]
            }],
            autoPosition: true,
            adaptiveHeight: true,
            maxmin: false,
            width: '600px',
            renderComplete: (unique, index) => {
                state.index = index;
                if (!state.alive) return;
                if (decorated) window.StoreDialog.decorate(index, {unique: unique, icon: 'key', title: i18n('授权与私有'), plugin: row, size: 'md', focus: false});
                username.focus();
                loadPage(1);
            },
            end: () => {
                state.alive = false;
                if (current === state) current = null;
            }
        });
    };

    //样式跟着本文件的 ?rev= 一起更新：内容变了就换掉旧的（pjax 换页不会重载 <head>）
    function ensureStyle() {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    }

    const CSS = `
.sg{--sg-text:var(--md-on-surface,rgba(0,0,0,.87));--sg-muted:var(--md-on-surface-med,rgba(0,0,0,.6));--sg-line:var(--md-divider,rgba(0,0,0,.12));
 --sg-primary:var(--md-primary,#1976d2);--sg-on-primary:var(--md-on-primary,#fff);--sg-ok:var(--md-success,#2e7d32);--sg-danger:var(--md-error,#d32f2f);
 --sg-soft:color-mix(in srgb,var(--sg-text) 5%,transparent);display:grid;gap:0;padding:4px 22px 18px;color:var(--sg-text);font-size:13.5px;line-height:1.6}
.sg *{box-sizing:border-box}
.sg-plugin{display:flex;align-items:center;gap:10px;padding:12px 0 4px;min-width:0}
.sg-plugin__icon{position:relative;flex:none;display:grid;place-items:center;width:34px;height:34px;overflow:hidden;border-radius:10px;
 background:color-mix(in srgb,var(--sg-text) 6%,transparent);color:var(--sg-muted)}
.sg-plugin__icon img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.sg-plugin__icon .material-icons-outlined{font-size:18px}
.sg-plugin__name{min-width:0;font-size:15px;font-weight:720;line-height:1.35;overflow-wrap:anywhere;text-spacing-trim:trim-start}
.sg-section{padding:16px 0;border-top:1px solid var(--sg-line)}
.sg-section:first-child,.sg-plugin+.sg-section{border-top:0}
.sg-title{display:flex;align-items:center;gap:6px;margin:0 0 10px;font-size:14.5px;font-weight:720;color:var(--sg-text)}
.sg-title .material-icons-outlined{font-size:18px;color:var(--sg-muted)}
.sg-hint{margin:0;color:var(--sg-muted);font-size:12.5px}
.sg-private{display:flex;align-items:flex-start;gap:16px}
.sg-private__text{flex:1;min-width:0}
.sg-private .sg-title{margin-bottom:4px}
.sg-private__now{display:block;margin-top:4px;font-size:12px;font-weight:650;color:var(--sg-muted)}
.sg-private__now:empty{display:none}
.sg-switch{position:relative;flex:none;width:44px;height:26px;margin-top:2px;padding:0;border:0;border-radius:999px;background:color-mix(in srgb,var(--sg-text) 22%,transparent);cursor:pointer;
 transition:background-color .18s ease}
.sg-switch__thumb{position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.3);transition:transform .18s cubic-bezier(.2,.8,.2,1)}
.sg-switch.is-on{background:var(--sg-primary)}
.sg-switch.is-on .sg-switch__thumb{transform:translateX(18px)}
.sg-switch[aria-busy="true"]{opacity:.6;cursor:progress}
.sg-switch:focus-visible,.sg-btn:focus-visible,.sg-choice input:focus-visible{outline:2px solid var(--sg-primary);outline-offset:2px}
.sg-form{display:grid;gap:12px}
.sg-form .sg-title{margin:0}
.sg-field{display:grid;grid-template-columns:72px minmax(0,1fr);align-items:center;gap:10px;margin:0}
.sg-label{color:var(--sg-muted);font-size:13px}
.sg-input{width:100%;height:38px;padding:0 12px;border:1px solid var(--sg-line);border-radius:10px;background:transparent;color:var(--sg-text);font:inherit;outline:none;
 transition:border-color .15s ease,box-shadow .15s ease}
.sg-input:focus{border-color:var(--sg-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--sg-primary) 15%,transparent)}
.sg-input:disabled{opacity:.5}
.sg-expire{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
.sg-choice{display:inline-flex;align-items:center;gap:6px;margin:0;cursor:pointer;font-size:13px}
.sg-choice input{margin:0;accent-color:var(--sg-primary)}
.sg-date{width:auto;min-width:160px;flex:1 1 160px}
.sg-actions{display:flex;justify-content:flex-end}
.sg-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 16px;border:0;border-radius:999px;font:650 13px/1 var(--md-font,inherit);cursor:pointer;
 transition:filter .15s ease,background-color .15s ease}
.sg-btn .material-icons-outlined{font-size:18px}
.sg-btn:disabled{opacity:.55;cursor:default}
.sg-btn--primary{background:var(--sg-primary);color:var(--sg-on-primary)}
.sg-btn--primary:hover:not(:disabled){filter:brightness(1.07)}
.sg-btn--ghost{background:transparent;color:var(--sg-muted);box-shadow:inset 0 0 0 1px var(--sg-line)}
.sg-btn--ghost:hover:not(:disabled){color:var(--sg-text);background:var(--sg-soft)}
.sg-count{margin-left:2px;padding:0 7px;border-radius:999px;background:var(--sg-soft);color:var(--sg-muted);font-size:12px;font-weight:650;font-variant-numeric:tabular-nums}
.sg-count:empty{display:none}
.sg-list{display:grid;gap:8px;margin:0;padding:0;list-style:none}
.sg-item{display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--sg-line);border-radius:12px}
.sg-item__main{flex:1;min-width:0}
.sg-item__who{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}
.sg-item__name{font-weight:700;overflow-wrap:anywhere}
.sg-item__meta{margin-top:2px;color:var(--sg-muted);font-size:12px;overflow-wrap:anywhere}
.sg-chip{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;background:var(--sg-soft);color:var(--sg-muted);font-size:11.5px;font-weight:650;white-space:nowrap;font-variant-numeric:tabular-nums}
.sg-chip--active{color:var(--sg-ok);background:color-mix(in srgb,var(--sg-ok) 11%,transparent)}
.sg-chip--expired,.sg-chip--revoked{color:var(--sg-danger);background:color-mix(in srgb,var(--sg-danger) 9%,transparent)}
.sg-item.is-revoked{background:color-mix(in srgb,var(--sg-text) 3%,transparent)}
.sg-item.is-revoked .sg-item__name{color:var(--sg-muted)}
.sg-item__license{display:flex;align-items:center;gap:4px;margin-top:4px;color:var(--sg-muted);font-size:12px}
.sg-item__license .material-icons-outlined{font-size:15px}
.sg-item__license.is-bound{color:var(--sg-ok)}
.sg-item__license.is-gone{color:var(--sg-danger)}
.sg-revoke{height:30px;padding:0 12px;flex:none}
.sg-revoke:hover:not(:disabled){color:var(--sg-danger);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sg-danger) 40%,transparent)}
.sg-foot{margin-top:10px}
.sg-foot:empty{display:none}
.sg-more{width:100%}
.sg-state{display:grid;justify-items:center;gap:4px;padding:18px 8px;color:var(--sg-muted);font-size:12.5px;text-align:center}
.sg-state strong{color:var(--sg-text);font-size:13.5px}
.sg-state--loading{display:flex;justify-content:center;align-items:center;gap:8px}
.sg-state--error{display:flex;justify-content:center;align-items:center;gap:10px;color:var(--sg-danger)}
.sg-spinner{width:16px;height:16px;border-radius:50%;border:2px solid color-mix(in srgb,var(--sg-text) 14%,transparent);border-top-color:var(--sg-primary);animation:sg-spin .8s linear infinite}
@keyframes sg-spin{to{transform:rotate(360deg)}}
@media (max-width:560px){.sg{padding:4px 16px 16px}.sg-field{grid-template-columns:minmax(0,1fr);gap:6px}}
@media (prefers-reduced-motion:reduce){.sg-switch,.sg-switch__thumb{transition:none}.sg-spinner{animation:none}}
/* 统一弹窗外观（dialog.js）里：外层已有边距，分区间距、输入框和按钮跟其它弹窗对齐 */
.layui-layer.sd:not(.sd--mobile) .sg{padding:0 0 4px}
.layui-layer.sd .sg-section{padding:18px 0}
.layui-layer.sd .sg-section:first-child{padding-top:0}
.layui-layer.sd .sg-title{font-size:14px}
.layui-layer.sd .sg-input{height:40px;border-radius:12px}
.layui-layer.sd .sg-btn{height:38px;padding:0 18px}
.layui-layer.sd .sg-btn--primary{box-shadow:0 10px 20px -12px color-mix(in srgb,var(--sg-primary) 80%,transparent)}
.layui-layer.sd .sg-revoke{height:32px;padding:0 14px}
.layui-layer.sd .sg-item{padding:12px 14px;border-radius:14px}
`;

    window.StoreGrants = {open: open, close: close};
}();
