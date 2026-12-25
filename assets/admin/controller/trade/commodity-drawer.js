/**
 * 商品详情抽屉（商品管理）：单击商品行从右侧滑出；手机版是整页推入的详情页。
 * 外壳与组件来自 RecordDrawer（assets/admin/js/record-drawer/）；编辑、克隆、加卡、平台下架、删除这些弹窗
 * 仍由 commodity.js 提供（create(deps) 传进来），这里只负责把一件商品的资料、痕迹和操作摆出来。
 */
window.CommodityDrawer = (function () {
    'use strict';

    const STYLE_HREF = '/assets/admin/css/record-drawer-commodity.css';
    const STYLE_REV = 'rdc-6';
    const DETAIL_URL = '/admin/api/commodity/detail';
    const LIST_URL = '/admin/api/commodity/detailList';
    const TAG_COLORS = ['red', 'orange', 'green', 'cyan', 'blue', 'purple', 'pink', 'gray'];

    const ui = () => window.RecordDrawer.ui;
    const onPhone = () => window.RecordDrawer.isMobile();
    const h = (...args) => ui().h(...args);
    const num = value => {
        const n = Number(value);
        return Number.isFinite(n) ? n : 0;
    };
    const yes = value => Number(value) === 1;
    const fill = (template, values) => Object.keys(values).reduce((text, key) => text.split('{' + key + '}').join(String(values[key])), template);
    const safeUrl = value => /^https?:\/\/[^\s]+$/i.test(String(value || '').trim()) ? String(value).trim() : '';

    function ensureStyle() {
        if (document.querySelector('link[data-record-drawer-commodity-style]')) return;
        const query = (typeof util !== 'undefined' && util.assetQuery) ? util.assetQuery + '&' : '';
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = `${STYLE_HREF}?${query}rev=${STYLE_REV}`;
        link.setAttribute('data-record-drawer-commodity-style', '');
        // The drawer's own rules have the last word, whichever sheet was asked for first
        const base = document.querySelector('link[data-record-drawer-style]');
        if (base) base.before(link);
        else document.head.appendChild(link);
    }

    //商品名、分类名里允许站长写 HTML（列表里按 HTML 显示），抽屉里一律只取文字
    const plainCache = new Map();

    function plain(value) {
        const raw = String(value ?? '');
        if (!/[<&]/.test(raw)) return raw.replace(/\s+/g, ' ').trim();
        if (!plainCache.has(raw)) {
            let text;
            try {
                text = new DOMParser().parseFromString(raw, 'text/html').body.textContent || '';
            } catch (error) {
                text = raw.replace(/<[^>]*>/g, '');
            }
            if (plainCache.size > 400) plainCache.clear();
            plainCache.set(raw, text.replace(/\s+/g, ' ').trim());
        }
        return plainCache.get(raw);
    }

    function request(url, data) {
        return new Promise((resolve, reject) => {
            util.post({
                url: url,
                data: data,
                loader: false,
                done: res => resolve((res && res.data) || {}),
                error: res => reject({msg: (res && res.msg) || i18n('加载失败')}),
                fail: () => reject({msg: i18n('网络错误，请稍后重试')})
            });
        });
    }

    function copy(value, label) {
        const text = String(value ?? '').trim();
        if (!text) return;
        const done = () => message.success(label + i18n('已复制'));
        const failed = () => message.error(label + i18n('复制失败'));
        if (typeof util !== 'undefined' && typeof util.copyTextToClipboard === 'function') util.copyTextToClipboard(text, done, failed);
        else if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, failed);
        else failed();
    }

    function copyButton(value, label) {
        if (ui().blank(value) || onPhone()) return null;
        return h('button', {
            type: 'button', class: 'md-rd-copy', title: i18n('复制') + label, 'aria-label': i18n('复制') + label,
            on: {click: event => { event.stopPropagation(); copy(value, label); }}
        }, ui().icon('copy'));
    }

    //按钮点下去到请求结束这段时间不能再点（抽屉刷新后整块会重画）
    function busy(event, promise) {
        const button = event && event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null;
        if (button) button.disabled = true;
        Promise.resolve(promise).catch(() => null).then(() => {
            if (button && button.isConnected) button.disabled = false;
        });
    }

    const muted = value => h('span', {class: 'md-rd-muted'}, value);
    const mono = value => h('span', {class: 'md-rdc-mono'}, String(value ?? ''));
    const onOff = (value, onText = i18n(onPhone() ? '已开启' : '开启'), offText = i18n(onPhone() ? '未开启' : '关闭')) => yes(value) ? h('span', {class: 'md-rdc-on'}, onText) : muted(offText);
    const count = value => fill(i18n('{n} 笔'), {n: ui().number(num(value))});
    const shortDate = value => String(value || '').slice(5, 10);

    function copyable(value, label) {
        if (ui().blank(value)) return muted(ui().DASH);
        return h('span', {class: 'md-rdc-copyable', 'data-copy': String(value)}, mono(value), copyButton(value, label));
    }

    function pathNode(names) {
        return h('span', {class: 'md-rdc-path'}, names.map((name, index) => [
            index ? h('span', {class: 'md-rdc-path__sep', 'aria-hidden': 'true'}, '›') : null,
            h('span', null, name)
        ]));
    }

    //订单页认 ?commodity=ID，打开时已按这件商品筛好
    const ordersHref = id => '/admin/order/index?commodity=' + encodeURIComponent(String(id));

    function linkHint(link) {
        try {
            const url = new URL(link);
            return url.host + url.pathname;
        } catch (error) {
            return link;
        }
    }

    /* ---------- 数据整理 ---------- */

    function model(data) {
        const c = (data && data.commodity) || {};
        const stats = (data && data.stats) || {};
        const stock = stats.stock || {};
        const shared = Number(c.shared_id) > 0;
        //自动货源托管（AutoDock）的商品库存在上游，不按本地卡密算
        const managed = !shared && Number(c.dock_g_id) > 0;
        const path = (Array.isArray(c.category_path) ? c.category_path : [])
            .map(item => plain(item && typeof item === 'object' ? item.name : item))
            .filter(Boolean);
        if (!path.length && c.category && c.category.name) path.push(plain(c.category.name));
        const link = safeUrl(c.share_url);
        const promote = safeUrl(c.promote_url);
        return {
            data: data || {},
            c: c,
            stats: stats,
            id: c.id,
            name: plain(c.name) || ('#' + c.id),
            path: path,
            owner: c.owner && typeof c.owner === 'object' && Number(c.owner.id) > 0 ? c.owner : null,
            shared: shared,
            managed: managed,
            sharedName: shared && c.shared ? plain(c.shared.name) : '',
            cardDelivery: Number(c.delivery_way) === 0 && !shared && !managed,
            listed: Number(c.status) === 1,
            banned: Number(c.ban) === 1,
            recommended: Number(c.recommend) === 1,
            link: link,
            promoteLink: promote && promote !== link ? promote : '',
            unsold: num(stock.unsold ?? c.card_count),
            locked: num(stock.locked),
            sold: num(stock.sold ?? c.card_success_count),
            skus: Array.isArray(stock.by_sku) ? stock.by_sku : [],
            sales: stats.sales || {},
            orders: stats.orders || {},
            coupons: stats.coupons || {},
            tickets: num(stats.tickets)
        };
    }

    const period = (v, key) => v.sales[key] || {};

    //售罄 / 库存不足：装了库存预警插件就按它设的预警量，否则看本周的成交笔数是否已经追上剩余库存
    function stockLevel(v) {
        if (!v.cardDelivery) return '';
        if (v.unsold <= 0) return 'out';
        const threshold = num(v.c.warningNum);
        const week = num(period(v, 'week').count);
        if (threshold > 0 ? v.unsold < threshold : week > 0 && week >= v.unsold) return 'low';
        return '';
    }

    function skuLabel(sku) {
        if (!sku || typeof sku !== 'object') return '';
        return Object.keys(sku).map(key => `${key}: ${sku[key]}`).join(' / ');
    }

    //库里的时间是服务器本地时间（东八区），与 RecordDrawer.ui 的相对时间同一个口径
    function serverTime(value) {
        const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
        if (!match) return null;
        const [year, month, day, hour, minute, second] = match.slice(1).map(part => Number(part || 0));
        return Date.UTC(year, month - 1, day, hour - 8, minute, second);
    }

    function seckillState(c) {
        if (!yes(c.seckill_status)) return '';
        const now = Date.now();
        const start = serverTime(c.seckill_start_time);
        const end = serverTime(c.seckill_end_time);
        if (start !== null && now < start) return 'pending';
        if (end !== null && now > end) return 'ended';
        return 'live';
    }

    /* ---------- 操作 ---------- */

    //去掉被隐藏的项目，分隔线不放在开头、结尾，也不连着两条
    function tidy(items) {
        const out = [];
        items.filter(item => item && !item.hidden).forEach(item => {
            if (item.divider && (!out.length || out[out.length - 1].divider)) return;
            out.push(item);
        });
        while (out.length && out[out.length - 1].divider) out.pop();
        return out;
    }

    function buildActions(ctx, v, deps) {
        const id = v.id;
        const after = () => ctx.refresh();
        const update = (field, value, done) => event => busy(event, deps.update(id, field, value).then(() => {
            message.success(done);
            after();
        }));
        return {
            edit: {label: i18n('编辑商品'), icon: 'pen-to-square', mdIcon: 'edit', tone: 'primary', run: () => deps.edit(id, after)},
            toggle: v.listed
                ? {label: i18n('下架'), icon: 'down-to-bracket', mdIcon: 'unpublished', tone: 'neutral', run: update('status', 0, i18n('已下架'))}
                : {
                    label: i18n('上架'), icon: 'up-from-bracket', mdIcon: 'publish', tone: 'neutral', disabled: v.banned,
                    title: v.banned ? i18n('平台下架中，解除后才能上架') : '', run: update('status', 1, i18n('已上架'))
                },
            recommend: v.recommended
                ? {label: i18n('取消推荐'), icon: 'thumbs-down', mdIcon: 'thumb_down', tone: 'neutral', run: update('recommend', 0, i18n('已取消推荐'))}
                : {label: i18n('推荐'), icon: 'thumbs-up', mdIcon: 'thumb_up', tone: 'neutral', run: update('recommend', 1, i18n('已推荐'))},
            cards: {label: i18n('添加卡密'), icon: 'key', mdIcon: 'vpn_key', tone: 'neutral', hidden: !v.cardDelivery, run: () => deps.uploadCard(id, after)},
            clone: {label: i18n('克隆商品'), icon: 'copy', mdIcon: 'content_copy', run: () => deps.clone(id, after)},
            ban: {label: i18n('平台下架'), icon: 'ban', mdIcon: 'block', tone: 'danger', hidden: !v.owner || v.banned, run: () => deps.ban(id, after)},
            unban: {label: i18n('解除平台下架'), icon: 'lock-open', mdIcon: 'lock_open', hidden: !v.banned, run: () => deps.unban(id, after)},
            remove: {label: i18n('删除商品'), icon: 'trash-can', mdIcon: 'delete', tone: 'danger', run: () => deps.remove(id, v.name, () => ctx.close())}
        };
    }

    /* ---------- 头部、提醒、数据格、快捷 ---------- */

    function hero(v) {
        const c = v.c;
        const original = String(c.cover || '');
        const avatar = ui().avatar({src: String(c.cover_thumb || c.cover || ''), text: v.name, shape: 'rounded', size: 'xl', iconName: 'image'});
        const media = original
            ? h('button', {
                type: 'button', class: 'md-rdc-cover', title: i18n('查看大图'), 'aria-label': i18n('查看大图'),
                on: {click: () => component.previewImage(original)}
            }, avatar)
            : avatar;
        const chip = ui().chip;
        const chips = [
            v.banned ? chip(i18n('平台下架'), 'danger', {iconName: 'ban'})
                : (v.listed ? chip(i18n('已上架'), 'success') : chip(i18n('已下架'), 'neutral')),
            v.recommended ? chip(i18n('已推荐'), 'neutral', {iconName: 'thumbs-up'}) : null,
            v.shared ? chip(v.sharedName || i18n('对接商品'), 'neutral', {iconName: 'link', title: i18n('对接平台')}) : null,
            v.managed ? chip(i18n('货源托管'), 'neutral', {iconName: 'link'}) : null,
            chip(Number(c.delivery_way) === 0 ? i18n('自动发货') : i18n('手动发货'), 'neutral'),
            v.owner ? null : chip(i18n('主站'), 'neutral'),
            yes(c.seckill_status) ? chip(i18n('秒杀'), 'neutral', {iconName: 'stopwatch'}) : null,
            yes(c.draft_status) ? chip(i18n('卡密预选'), 'neutral') : null,
            yes(c.only_user) ? chip(i18n('仅会员'), 'neutral') : null,
            yes(c.inventory_hidden) ? chip(i18n('隐藏库存'), 'neutral') : null,
            yes(c.hide) ? chip(i18n('已隐藏'), 'neutral') : null
        ];
        const meta = [
            v.owner ? {icon: 'store', node: h('a', {class: 'md-rd-link', href: '/admin/user/index?view=' + Number(v.owner.id), title: i18n('打开商家的会员详情')}, i18n('商家') + ' ' + plain(v.owner.username))} : null,
            v.path.length ? {icon: 'folder', node: pathNode(v.path)} : null,
            c.create_time ? {icon: 'clock', minor: true, node: h('span', {title: String(c.create_time)}, fill(i18n('创建于 {time}'), {time: ui().relative(c.create_time)}))} : null,
            {icon: 'arrow-up-arrow-down', text: fill(i18n('排序 {n}'), {n: num(c.sort)}), minor: true}
        ];
        return ui().hero({media: media, title: v.name, amount: ui().formatMoney(c.price), chips: chips, meta: meta});
    }

    function alerts(v, act, extra = []) {
        const c = v.c;
        const list = [];
        const alert = ui().alert;
        if (v.banned) {
            list.push(alert({
                tone: 'danger', iconName: 'ban', title: i18n('已被平台下架'),
                text: c.ban_reason ? fill(i18n('原因：{reason}'), {reason: plain(c.ban_reason)}) : '',
                action: Object.assign({}, act.unban, {label: i18n('解除')})
            }));
        } else if (!v.listed) {
            list.push(alert({tone: 'warning', iconName: 'circle-pause', title: i18n('商品已下架'), action: act.toggle}));
        }
        //库存只出一条：售罄 > 库存不足 > 部分规格缺货（缺货的规格并进同一条里说）
        const level = stockLevel(v);
        const outOfSku = v.cardDelivery ? num(c.sku_out_count) : 0;
        const skuNames = (Array.isArray(c.sku_out) ? c.sku_out : []).slice(0, 3)
            .map(combo => [combo && combo.race, skuLabel(combo && combo.sku)].filter(Boolean).join(' / '))
            .filter(Boolean);
        const names = skuNames.join(i18n('、')) + (outOfSku > skuNames.length && skuNames.length ? '…' : '');
        const skuTitle = fill(i18n('{n} 个规格缺货'), {n: outOfSku});
        if (level === 'out') {
            list.push(alert({tone: 'warning', iconName: 'box-open', title: i18n('库存已售罄'), action: act.cards}));
        } else if (level === 'low') {
            const week = num(period(v, 'week').count);
            const left = week > 0 ? fill(i18n('剩余 {n} 张，本周售出 {w} 笔'), {n: v.unsold, w: week}) : fill(i18n('剩余 {n} 张'), {n: v.unsold});
            const extra = outOfSku > 0 ? i18n('；') + skuTitle + (names ? i18n('：') + names : '') : '';
            list.push(alert({tone: 'warning', iconName: 'boxes-stacked', title: i18n('库存不足'), text: left + extra, action: act.cards}));
        } else if (outOfSku > 0) {
            list.push(alert({tone: 'warning', iconName: 'layer-group', title: skuTitle, text: names, action: act.cards}));
        }
        const cost = num(c.factory_price);
        if (cost > 0 && (num(c.price) < cost || num(c.user_price) < cost)) {
            list.push(alert({
                tone: 'warning', iconName: 'circle-exclamation',
                title: num(c.price) < cost ? i18n('零售价低于成本价') : i18n('会员价低于成本价'),
                text: fill(i18n('成本价 {cost}，零售价 {price}，会员价 {member}'), {cost: ui().formatMoney(cost), price: ui().formatMoney(c.price), member: ui().formatMoney(c.user_price)})
            }));
        }
        const seckill = seckillState(c);
        if (seckill === 'pending' || seckill === 'ended') {
            list.push(alert({
                tone: 'info', iconName: 'stopwatch', title: seckill === 'pending' ? i18n('秒杀未开始') : i18n('秒杀已结束'),
                text: fill(i18n('{start} 至 {end}'), {start: String(c.seckill_start_time || '').slice(0, 16), end: String(c.seckill_end_time || '').slice(0, 16)})
            }));
        }
        if (yes(c.hide) && v.listed) {
            list.push(alert({tone: 'info', iconName: 'eye-slash', title: i18n('商品已隐藏')}));
        }
        extra.forEach(item => list.push(alert(item)));
        return list.length ? ui().alerts(list) : null;
    }

    function statTiles(v, view) {
        const today = period(v, 'today');
        const yesterday = period(v, 'yesterday');
        const week = period(v, 'week');
        const month = period(v, 'month');
        const total = period(v, 'total');
        const refunded = num(v.sales.refunded);
        const level = stockLevel(v);
        let stock;
        if (v.shared || v.managed) {
            stock = {label: i18n('库存'), value: muted(ui().DASH), sub: v.shared ? i18n('由对接平台供货') : i18n('自动货源托管')};
        } else if (v.cardDelivery) {
            stock = {
                label: i18n('库存'), value: ui().number(v.unsold),
                sub: fill(i18n('锁定 {locked} · 已售 {sold}'), {locked: ui().number(v.locked), sold: ui().number(v.sold)}),
                tone: level === 'out' && !onPhone() ? 'danger' : (level ? 'warning' : ''), run: () => view.showTab('stock')
            };
        } else {
            stock = {label: i18n('库存'), value: ui().number(num(v.c.stock)), sub: i18n('虚拟库存')};
        }
        const toSales = () => view.showTab('sales');
        return ui().stats([
            stock,
            {
                label: i18n('今日销售'), value: ui().money(today.amount, {strong: true}),
                sub: count(today.count) + ' · ' + fill(i18n('昨日 {amount}'), {amount: ui().formatMoney(yesterday.amount)}), run: toSales
            },
            {
                label: i18n('本月销售'), value: ui().money(month.amount, {strong: true}),
                sub: count(month.count) + ' · ' + fill(i18n('本周 {amount}'), {amount: ui().formatMoney(week.amount)}), run: toSales
            },
            {
                label: i18n('累计销售'), value: ui().money(total.amount, {strong: true}),
                sub: count(total.count) + (refunded > 0 ? ' · ' + fill(i18n('退款 {n} 笔'), {n: refunded}) : ''), run: toSales
            }
        ]);
    }

    //快捷功能里的复制：格内显示「已复制」
    function copyItem(label, value, extra) {
        return Object.assign({label: label, copy: String(value)}, extra);
    }

    //商品资料卡：贴给客户、同事或工单的纯文字摘要（不含成本价）
    function productCard(v) {
        const c = v.c;
        const line = parts => parts.filter(Boolean).join(' · ');
        const stock = v.shared || v.managed ? '' : `${i18n('库存')}：${ui().number(v.cardDelivery ? v.unsold : num(c.stock))}`;
        return [
            `${i18n('商品')}：${v.name}（#${v.id}）`,
            v.path.length ? `${i18n('分类')}：${v.path.join(' › ')}` : '',
            line([`${i18n('零售价')}：${ui().formatMoney(c.price)}`, `${i18n('会员价')}：${ui().formatMoney(c.user_price)}`]),
            line([stock, `${i18n('累计销售')}：${fill(i18n('{n} 笔'), {n: ui().number(num(period(v, 'total').count))})}`, v.listed && !v.banned ? '' : i18n('已下架')]),
            v.link ? `${i18n('链接')}：${v.link}` : ''
        ].filter(Boolean).join('\n');
    }

    //快捷功能只放抽屉别处没有的事：链接与二维码、资料卡、同分类商品、对接（订单、优惠券、工单在分页签，卡密在库存分页签，商家在头部）
    function shortcuts(v, deps, ctx, extra = []) {
        const c = v.c;
        const categoryId = Number(c.category_id) || Number(c.category && c.category.id) || 0;
        const offline = !v.listed || v.banned;
        const items = [
            v.link ? copyItem(i18n('商品链接'), v.link, {value: linkHint(v.link), title: v.link, icon: 'link'}) : null,
            v.link ? {label: i18n('前台查看'), value: offline ? i18n('未上架') : '', valueTone: 'muted', icon: 'globe', href: v.link, external: true} : null,
            v.promoteLink ? copyItem(i18n('推广链接'), v.promoteLink, {value: linkHint(v.promoteLink), title: v.promoteLink, icon: 'share-nodes'}) : null,
            v.link && hasQrcode() ? {label: i18n('商品二维码'), icon: 'qrcode', run: () => showQrcode(v)} : null,
            copyItem(i18n('商品资料卡'), productCard(v), {value: ctx.mobile ? '' : `${v.name} · #${v.id}`, title: i18n('复制为文字摘要'), icon: 'id-card'}),
            categoryId && typeof deps.filterCategory === 'function' ? {
                label: i18n('同分类商品'), value: v.path.length ? v.path[v.path.length - 1] : '', icon: 'folder-tree',
                run: () => {
                    ctx.close();
                    deps.filterCategory(categoryId);
                }
            } : null,
            yes(c.api_status) && c.code ? copyItem(i18n('对接代码'), c.code, {value: String(c.code), icon: 'code'}) : null,
            v.shared ? {label: i18n('对接平台'), value: v.sharedName || ui().DASH, icon: 'link', href: '/admin/store/index'} : null
        ];
        return ui().section({title: ctx.mobile ? '' : i18n('快捷功能'), body: ui().quick(items.concat(extra))});
    }

    /* ---------- 商品二维码 ---------- */

    const hasQrcode = () => typeof window.jQuery === 'function' && typeof window.jQuery.fn.qrcode === 'function' && typeof window.layer !== 'undefined';

    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));

    function showQrcode(v) {
        if (!hasQrcode() || !v.link) return;
        //先画好码（白底黑码，深色模式下也能直接扫），弹窗打开时内容的高度就是定的，不会被裁掉
        const holder = document.createElement('div');
        window.jQuery(holder).qrcode({render: 'canvas', width: 480, height: 480, text: v.link, background: '#ffffff', foreground: '#111111'});
        const canvas = holder.querySelector('canvas');
        if (!canvas) return;
        //下载的图四周留白（扫码需要静区），印出来贴在深色背景上也扫得到
        const download = () => {
            const margin = Math.round(canvas.width / 10);
            const out = document.createElement('canvas');
            out.width = canvas.width + margin * 2;
            out.height = canvas.height + margin * 2;
            const g = out.getContext('2d');
            g.fillStyle = '#ffffff';
            g.fillRect(0, 0, out.width, out.height);
            g.drawImage(canvas, margin, margin);
            const a = document.createElement('a');
            a.href = out.toDataURL('image/png');
            a.download = `item-${v.id}.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
        };
        const content = '<div class="md-rdc-qr">'
            + `<div class="md-rdc-qr__code"><img src="${canvas.toDataURL('image/png')}" width="200" height="200" alt="${escapeHtml(i18n('商品二维码'))}"></div>`
            + `<strong class="md-rdc-qr__name">${escapeHtml(v.name)}</strong>`
            + `<span class="md-rdc-qr__link">${escapeHtml(linkHint(v.link))}</span>`
            + '</div>';
        if (onPhone()) {
            window.AdminMobile.openSheet({
                id: 'commodity-qrcode', title: i18n('商品二维码'), content: content, className: 'admin-mobile-overlay--qr',
                actions: [
                    {icon: 'link', label: i18n('复制链接'), run: () => copy(v.link, i18n('商品链接'))},
                    {icon: 'download', label: i18n('下载图片'), run: download}
                ]
            });
            return;
        }
        layer.open({
            type: 1,
            title: i18n('商品二维码'),
            area: ['340px', 'auto'],
            offset: 'auto',
            anim: 0,
            shadeClose: true,
            skin: 'md-rdc-qr-layer',
            content: content,
            btn: [i18n('下载图片'), i18n('复制链接')],
            yes: () => {
                download();
                return false;
            },
            btn2: () => {
                copy(v.link, i18n('商品链接'));
                return false;
            }
        });
    }

    /* ---------- 分页签：概览 ---------- */

    function rangeText(min, max) {
        const lo = num(min);
        const hi = num(max);
        if (lo > 0 && hi > 0) return fill(i18n('{min} – {max} 件'), {min: lo, max: hi});
        if (lo > 0) return fill(i18n('至少 {n} 件'), {n: lo});
        if (hi > 0) return fill(i18n('最多 {n} 件'), {n: hi});
        return muted(i18n('不限'));
    }

    function premiumText(c) {
        const type = Number(c.shared_premium_type);
        if (type === 2) return i18n('加价模板');
        if (type === 1) return fill(i18n('加价 {n}%'), {n: num(c.shared_premium)});
        return num(c.shared_premium) > 0 ? fill(i18n('加价 {amount}'), {amount: ui().formatMoney(c.shared_premium)}) : muted(i18n('不加价'));
    }

    function tagChips(c) {
        let tags = [];
        try {
            tags = typeof c.tags === 'string' ? JSON.parse(c.tags || '[]') : (c.tags || []);
        } catch (error) {
            tags = [];
        }
        const list = (Array.isArray(tags) ? tags : []).map(tag => ({text: plain(tag && (tag.text ?? tag.name)), color: String(tag && (tag.color ?? tag.value) || '')})).filter(tag => tag.text);
        if (!list.length) return null;
        if (onPhone()) return list.map(tag => tag.text).join('、');
        return h('span', {class: 'md-rdc-tags'}, list.map(tag => h('span', {class: ['md-rdc-tag', TAG_COLORS.includes(tag.color) && `is-${tag.color}`]}, tag.text)));
    }

    function overviewPane(v, extra = []) {
        const c = v.c;
        const kv = ui().kv;
        const section = ui().section;
        const money = ui().money;
        const contact = [i18n('任意'), i18n('手机'), i18n('邮箱'), 'QQ'][Number(c.contact_type)] || ui().DASH;
        const deliveryOrder = [i18n('旧卡先发'), i18n('随机发卡'), i18n('新卡先发')][Number(c.delivery_auto_mode)] || ui().DASH;
        const seckill = seckillState(c);
        const syncFlags = [
            yes(c.shared_sync) ? i18n('信息') : null,
            yes(c.shared_amount_sync) ? i18n('价格') : null,
            yes(c.inventory_sync) ? i18n('库存') : null,
            yes(c.shared_config_sync) ? i18n('配置') : null,
            yes(c.shared_leave_message_sync) ? i18n('发货留言') : null
        ].filter(Boolean);
        const promoteRatio = c.promote_ratio === null || c.promote_ratio === undefined || String(c.promote_ratio) === ''
            ? muted(i18n('跟随全站'))
            : `${num(c.promote_ratio)}%`;
        const tags = tagChips(c);
        const description = plain(c.description_text ?? c.description);
        return [
            section({
                title: i18n('价格'),
                body: kv([
                    [i18n('零售价'), money(c.price, {strong: true})],
                    [i18n('会员价'), money(c.user_price)],
                    [i18n('成本价'), num(c.factory_price) > 0 ? money(c.factory_price) : muted(i18n('未设置'))],
                    [i18n('推广分成'), promoteRatio],
                    yes(c.draft_status) ? [i18n('预选加价'), money(c.draft_premium)] : null,
                    v.shared ? [i18n('对接加价'), premiumText(c)] : null
                ], {cols: 3})
            }),
            section({
                title: i18n('购买规则'),
                body: kv([
                    [i18n('单次购买'), rangeText(c.minimum, c.maximum)],
                    [i18n('会员限购'), num(c.purchase_count) > 0 ? fill(i18n('{n} 件'), {n: num(c.purchase_count)}) : muted(i18n('不限'))],
                    [i18n('仅限会员'), onOff(c.only_user)],
                    [i18n('优惠券'), onOff(c.coupon, i18n('可用'), i18n('不可用'))],
                    [i18n('会员折扣'), yes(c.level_disable) ? muted(i18n('已禁用')) : h('span', {class: 'md-rdc-on'}, i18n('可用'))],
                    [i18n('查询密码'), onOff(c.password_status)],
                    seckill ? [i18n('限时秒杀'), fill(i18n('{start} 至 {end}'), {start: String(c.seckill_start_time || '').slice(0, 16) || ui().DASH, end: String(c.seckill_end_time || '').slice(0, 16) || ui().DASH}), {wide: true}] : null
                ], {cols: 3})
            }),
            section({
                title: i18n('发货'),
                body: kv([
                    [i18n('发货方式'), v.shared ? i18n('对接发货') : (v.managed ? i18n('自动货源托管') : (v.cardDelivery ? i18n('自动发货') : i18n('手动发货')))],
                    v.cardDelivery ? [i18n('出库顺序'), deliveryOrder] : null,
                    Number(c.delivery_way) === 1 && !v.shared ? [i18n('付款即发货'), onOff(c.delivery_auto)] : null,
                    Number(c.delivery_way) === 1 && !v.shared ? [i18n('虚拟库存'), ui().number(num(c.stock))] : null,
                    [i18n('联系方式'), contact],
                    [i18n('邮件发送'), onOff(c.send_email)],
                    c.leave_message ? [i18n('发货留言'), h('span', {class: 'md-rdc-clamp'}, plain(c.leave_message)), {wide: true}] : null
                ], {cols: 3})
            }),
            section({
                title: i18n('对接'),
                body: kv([
                    [i18n('API 对接'), onOff(c.api_status)],
                    yes(c.api_status) ? [i18n('对接代码'), copyable(c.code, i18n('对接代码'))] : null,
                    v.shared ? [i18n('对接平台'), v.sharedName || ui().DASH] : null,
                    v.shared ? [i18n('上游代码'), copyable(c.shared_code, i18n('上游代码'))] : null,
                    v.shared ? [i18n('远端同步'), syncFlags.length ? syncFlags.join(' · ') : onOff(0)] : null
                ], {cols: 3})
            }),
            section({
                title: i18n('展示'),
                body: kv([
                    [i18n('首页推荐'), onOff(c.recommend)],
                    [i18n('隐藏库存'), onOff(c.inventory_hidden)],
                    [i18n('隐藏商品'), onOff(c.hide)],
                    v.owner ? null : [i18n('分站销售'), yes(c.substation_disable) ? muted(i18n('禁止')) : h('span', {class: 'md-rdc-on'}, i18n('允许'))],
                    [i18n('分站上架'), fill(i18n('{n} 个'), {n: ui().number(num(v.stats.substations))})],
                    [i18n('排序'), ui().number(num(c.sort))],
                    tags ? [i18n('商品标签'), tags, {wide: true}] : null
                ], {cols: 3})
            }),
            section({
                title: i18n('商品介绍'),
                body: description ? h('p', {class: 'md-rdc-desc'}, description) : muted(i18n('未填写'))
            }),
            section({
                title: i18n('记录'),
                body: kv([
                    [i18n('商品ID'), copyable(v.id, i18n('商品ID'))],
                    [i18n('创建时间'), ui().time(c.create_time)],
                    [i18n('商家'), v.owner ? h('a', {class: 'md-rd-link', href: '/admin/user/index?view=' + Number(v.owner.id)}, plain(v.owner.username)) : i18n('主站')]
                ], {cols: 3})
            })
        ].concat(extra.map(make => make())).filter(Boolean);
    }

    /* ---------- 分页签：库存 ---------- */

    //三段按数量分宽度（flex-grow），段与段之间留 2px 缝
    function stockBar(unsold, locked, sold, large) {
        return h('span', {
            class: ['md-rdc-bar', large && 'is-lg'], role: 'img',
            'aria-label': fill(i18n('未售 {unsold}，锁定 {locked}，已售 {sold}'), {unsold, locked, sold})
        }, [['unsold', unsold], ['locked', locked], ['sold', sold]]
            .filter(([, value]) => value > 0)
            .map(([key, value]) => h('span', {class: `md-rdc-bar__seg is-${key}`, style: `flex-grow:${value}`})));
    }

    const cardsHref = v => '/admin/card/index?commodity=' + encodeURIComponent(String(v.id)) + '&cname=' + encodeURIComponent(v.name.slice(0, 64));

    function stockPane(v, act) {
        const figure = (label, value, tone) => h('div', {class: `md-rdc-figure is-${tone}`},
            h('span', {class: 'md-rdc-figure__label'}, h('i', {class: 'md-rdc-dot', 'aria-hidden': 'true'}), label),
            h('strong', {class: 'md-rdc-figure__value'}, ui().number(value)));
        const summary = h('div', {class: 'md-rdc-stock'},
            h('div', {class: 'md-rdc-stock__figures'},
                figure(i18n('未售'), v.unsold, 'unsold'),
                figure(i18n('锁定'), v.locked, 'locked'),
                figure(i18n('已售'), v.sold, 'sold')),
            stockBar(v.unsold, v.locked, v.sold, true));
        const add = ui().button(Object.assign({}, act.cards, {tone: 'tonal'}), 'md-rd-btn--sm');
        const out = [ui().section({title: i18n('卡密库存'), extra: add, body: summary})];
        const skus = v.skus.filter(item => item && typeof item === 'object');
        if (skus.length > 1 || (skus.length === 1 && (skus[0].label || skuLabel(skus[0].sku)))) {
            out.push(ui().section({
                title: i18n('按规格'),
                body: ui().rows(skus, item => {
                    const unsold = num(item.unsold);
                    const locked = num(item.locked);
                    const sold = num(item.sold);
                    if (onPhone()) return {
                        title: plain(item.label) || skuLabel(item.sku) || i18n('默认'),
                        value: ui().number(unsold),
                        brief: [fill(i18n('锁定 {locked} · 已售 {sold}'), {locked: ui().number(locked), sold: ui().number(sold)})],
                        state: unsold === 0 ? ui().chip(i18n('缺货'), 'warning') : i18n('未售'),
                        words: [stockBar(unsold, locked, sold)]
                    };
                    return {
                        title: plain(item.label) || skuLabel(item.sku) || i18n('默认'),
                        titleExtra: unsold === 0 ? ui().chip(i18n('缺货'), 'danger') : null,
                        sub: stockBar(unsold, locked, sold),
                        value: h('span', {class: 'md-rdc-count'}, h('small', null, i18n('未售')), ui().number(unsold)),
                        valueSub: fill(i18n('锁定 {locked} · 已售 {sold}'), {locked: ui().number(locked), sold: ui().number(sold)}),
                        tone: unsold === 0 ? 'muted' : ''
                    };
                })
            }));
        }
        out.push(ui().footLink(fill(i18n('在卡密管理中查看全部 {n} 张'), {n: ui().number(v.unsold + v.locked + v.sold)}), cardsHref(v)));
        return out;
    }

    /* ---------- 分页签：销售 ---------- */

    function trendChart(trend) {
        const days = trend.slice(-14).map(day => ({date: String(day && day.date || ''), count: num(day && day.count), amount: num(day && day.amount)}));
        if (!days.length) return {readout: null, body: ui().empty({iconName: 'chart-column', title: i18n('暂无销售数据')})};
        const byAmount = days.some(day => day.amount > 0);
        const values = days.map(day => byAmount ? day.amount : day.count);
        const max = Math.max(0, ...values);
        const readout = h('span', {class: 'md-rdc-readout', 'aria-live': 'polite'});
        const show = day => readout.replaceChildren(h('b', null, shortDate(day.date)), ' ', count(day.count), ' · ', ui().formatMoney(day.amount));
        const chart = h('div', {
            class: 'md-rd-trend md-rdc-trend', role: 'img',
            'aria-label': fill(i18n('近 14 天共 {n} 笔，{amount}'), {n: days.reduce((sum, day) => sum + day.count, 0), amount: ui().formatMoney(days.reduce((sum, day) => sum + day.amount, 0))})
        }, days.map((day, index) => {
            const bar = h('span', {
                class: ['md-rd-trend__bar', index === days.length - 1 && 'is-today'],
                style: `height:${max > 0 ? (values[index] / max * 100).toFixed(2) : 0}%`,
                title: `${shortDate(day.date)} · ${count(day.count)} · ${ui().formatMoney(day.amount)}`
            });
            bar.addEventListener('pointerenter', () => show(day));
            return bar;
        }));
        //鼠标移开回到今天；手指点过的那天留着，松手后还看得到
        chart.addEventListener('pointerleave', event => {
            if (event.pointerType === 'mouse') show(days[days.length - 1]);
        });
        show(days[days.length - 1]);
        const axis = h('div', {class: 'md-rd-trend__axis'}, h('span', null, shortDate(days[0].date)), h('span', null, i18n('今天')));
        return {readout: readout, body: h('div', {class: 'md-rdc-chart'}, chart, axis)};
    }

    function salesPane(v) {
        const chart = trendChart(Array.isArray(v.data.trend) ? v.data.trend : []);
        const cell = key => {
            const p = period(v, key);
            return h('span', {class: 'md-rdc-amount'}, ui().money(p.amount, {strong: true}), h('small', null, count(p.count)));
        };
        const orders = v.orders;
        return [
            ui().section({title: i18n('近 14 天'), extra: chart.readout, body: chart.body}),
            ui().section({
                title: i18n('销售额'),
                body: ui().kv([
                    [i18n('今日'), cell('today')],
                    [i18n('昨日'), cell('yesterday')],
                    [i18n('本周'), cell('week')],
                    [i18n('本月'), cell('month')],
                    [i18n('累计'), cell('total')],
                    [i18n('已退款'), count(v.sales.refunded)]
                ], {cols: 3})
            }),
            ui().section({
                title: i18n('订单'),
                body: ui().kv([
                    [i18n('全部订单'), count(orders.all)],
                    [i18n('已支付'), count(orders.paid)],
                    [i18n('未支付'), count(orders.unpaid)]
                ], {cols: 3})
            })
        ];
    }

    /* ---------- 分页签：订单、优惠券、工单 ---------- */

    function listLoader(id, type) {
        return (page, limit) => request(LIST_URL, {id: id, type: type, page: page, limit: limit});
    }

    function orderRow(order) {
        const chip = ui().chip;
        const buyer = order.owner && typeof order.owner === 'object' && Number(order.owner.id) > 0 ? order.owner : null;
        const paid = Number(order.status) === 1;
        const refunded = Number(order.refund_status) === 1;
        const waiting = paid && !refunded && Number(order.delivery_status) !== 1;
        const name = buyer ? plain(buyer.username) : '';
        //游客单把买家留的联系方式当名字；会员单的 contact 是系统生成的随机串，不显示
        const contact = !buyer && order.contact ? plain(order.contact) : '';
        const spec = [order.race ? plain(order.race) : '', skuLabel(order.sku)].filter(Boolean).join(' / ');
        return {
            leading: buyer || onPhone()
                ? ui().avatar({src: String(buyer && buyer.avatar || ''), text: name, size: 'md', iconName: 'user'})
                : h('span', {class: 'md-rd-row__icon md-rdc-guest'}, ui().icon('user')),
            title: buyer ? name : (contact || i18n('游客')),
            titleExtra: [
                buyer ? null : chip(i18n('游客'), 'neutral'),
                !paid ? chip(i18n('未支付'), 'neutral') : (refunded ? chip(i18n('已退款'), 'warning') : (waiting ? chip(i18n('待发货'), 'info') : null))
            ],
            sub: mono(order.trade_no || ''),
            meta: [
                order.pay && order.pay.name ? plain(order.pay.name) : null,
                spec || null,
                num(order.card_num) > 1 ? fill(i18n('数量 {n}'), {n: num(order.card_num)}) : null
            ],
            value: ui().money(order.amount),
            valueSub: ui().time(order.pay_time || order.create_time, {relative: true}),
            brief: [buyer ? null : i18n('游客'), order.pay && order.pay.name ? plain(order.pay.name) : null, spec || null, num(order.card_num) > 1 ? `× ${num(order.card_num)}` : null],
            state: !paid ? i18n('未支付') : (refunded ? chip(i18n('已退款'), 'warning') : (waiting ? chip(i18n('待发货'), 'warning') : i18n('已发货'))),
            when: order.pay_time || order.create_time,
            tone: paid && !refunded ? '' : 'muted',
            href: buyer ? '/admin/user/index?view=' + Number(buyer.id) : null
        };
    }

    function couponRow(coupon) {
        const status = Number(coupon.status);
        const labels = [i18n('可用'), i18n('已失效'), i18n('已锁定')];
        const tones = ['success', 'neutral', 'danger'];
        const money = num(coupon.money);
        const face = Number(coupon.mode) === 1
            ? fill(i18n('{n} 折'), {n: Math.round((1 - money) * 1000) / 100, off: Math.round(money * 1000) / 10})
            : ui().formatMoney(money);
        return {
            leading: h('span', {class: ['md-rd-row__icon', status === 0 && 'is-success', status === 2 && 'is-danger']}, ui().icon('ticket')),
            title: mono(coupon.code || ui().DASH),
            titleExtra: ui().chip(labels[status] || ui().DASH, tones[status] || 'neutral'),
            sub: fill(i18n('已用 {used} 次 · 剩余 {left} 次'), {used: num(coupon.use_life), left: num(coupon.life)}),
            meta: [
                coupon.expire_time ? fill(i18n('{time} 到期'), {time: String(coupon.expire_time).slice(0, 10)}) : i18n('长期有效'),
                coupon.race ? plain(coupon.race) : null,
                coupon.note ? plain(coupon.note) : null
            ],
            value: face,
            valueSub: ui().time(coupon.create_time, {relative: true}),
            brief: [fill(i18n('已用 {used} 次 · 剩余 {left} 次'), {used: num(coupon.use_life), left: num(coupon.life)})],
            state: status === 2 ? ui().chip(labels[status], 'warning') : labels[status],
            when: coupon.create_time,
            words: [
                coupon.expire_time ? fill(i18n('{time} 到期'), {time: String(coupon.expire_time).slice(0, 10)}) : i18n('长期有效'),
                coupon.race ? plain(coupon.race) : null,
                coupon.note ? plain(coupon.note) : null
            ],
            tone: status === 0 ? '' : 'muted'
        };
    }

    function ticketRow(ticket) {
        const status = Number(ticket.status);
        const labels = [i18n('待客服'), i18n('等待用户'), i18n('已解决'), i18n('已关闭')];
        const tones = ['warning', 'primary', 'success', 'neutral'];
        const unread = num(ticket.manage_unread);
        const user = ticket.user && typeof ticket.user === 'object' && Number(ticket.user.id) > 0 ? ticket.user : null;
        return {
            leading: h('span', {class: ['md-rd-row__icon', ['is-warning', 'is-primary', 'is-success', ''][status]]}, ui().icon('comment')),
            title: plain(ticket.title) || String(ticket.ticket_no || ''),
            titleExtra: [ui().chip(labels[status] || ui().DASH, tones[status] || 'neutral'), unread > 0 ? ui().chip(fill(i18n('{n} 条未读'), {n: unread}), 'danger') : null],
            sub: mono(ticket.ticket_no || ''),
            meta: [user ? plain(user.username) : null, [i18n('售前咨询'), i18n('售后支持')][Number(ticket.type)] || null],
            value: onPhone() ? undefined : ui().time(ticket.last_message_time || ticket.create_time, {relative: true}),
            brief: [user ? plain(user.username) : null, [i18n('售前咨询'), i18n('售后支持')][Number(ticket.type)] || null],
            state: status === 0 ? ui().chip(labels[0], 'warning') : labels[status],
            when: ticket.last_message_time || ticket.create_time,
            unread: unread,
            tone: status >= 2 ? 'muted' : '',
            href: user ? '/admin/user/index?view=' + Number(user.id) : null
        };
    }

    function listPane(v, {type, rows, total, map, empty, more}) {
        return [
            ui().rows(rows, map, {total: total, limit: 10, empty: empty, load: listLoader(v.id, type)}),
            rows.length && more ? ui().footLink(more.label, more.href) : null
        ];
    }

    /* ---------- 组装 ---------- */

    function render(ctx, data, deps) {
        const v = model(data);
        const view = {showTab: () => false};
        const act = buildActions(ctx, v, deps);
        const mobile = ctx.mobile;
        if (!mobile) ensureStyle();
        //插件扩充（Hook::HACK_RECORD_DRAWER）：按钮进「更多」（克隆之后、平台下架与删除之前），其余并进提醒、快捷功能、概览与分页
        const ext = window.RecordDrawer.extensions
            ? window.RecordDrawer.extensions.resolve('commodity', ctx, data, {openTab: value => view.showTab(value)})
            : {actions: [], quick: [], alerts: [], sections: [], tabs: []};
        const extActions = ext.actions.length ? [{divider: true}].concat(ext.actions) : [];

        ctx.setTitle(h('span', null, v.name));
        ctx.setSubtitle(h('span', {class: 'md-rdc-sub'}, h('span', {class: 'md-rdc-id'}, '#' + v.id), v.path.length ? ' · ' + v.path.join(' › ') : ''));
        const adminLink = window.location.origin + window.location.pathname + '?view=' + encodeURIComponent(String(v.id));
        const copyLink = {label: i18n('复制后台链接'), icon: 'link', run: () => copy(adminLink, i18n('后台链接'))};
        ctx.setTools(h('button', {
            type: 'button', class: 'md-rd__icon-btn', title: copyLink.label, 'aria-label': copyLink.label, on: {click: copyLink.run}
        }, ui().icon('link')));

        const primary = [act.edit, act.toggle, act.recommend, act.cards];
        const rest = tidy([act.clone, mobile ? copyLink : null, ...extActions, {divider: true}, act.unban, act.ban, {divider: true}, act.remove]);
        ctx.setMenu(mobile ? rest : tidy([...primary, {divider: true}, ...rest]));
        const bar = ui().actions(primary, rest);

        const items = [
            {value: 'overview', label: i18n('概览')},
            {value: 'stock', label: i18n('库存'), hidden: !v.cardDelivery},
            {value: 'sales', label: i18n('销售')},
            {value: 'orders', label: i18n('订单'), count: num(v.orders.all)},
            {value: 'coupons', label: i18n('优惠券'), count: num(v.coupons.count)},
            {value: 'tickets', label: i18n('工单'), count: v.tickets}
        ];
        ext.tabs.forEach(item => items.push({value: item.value, label: item.label, count: item.count}));
        const visible = items.filter(item => !item.hidden).map(item => item.value);
        const initial = visible.includes(ctx.memory.tab) ? ctx.memory.tab : 'overview';
        const orders = Array.isArray(data.orders) ? data.orders : [];
        const coupons = Array.isArray(data.coupons) ? data.coupons : [];
        const tickets = Array.isArray(data.tickets) ? data.tickets : [];
        const panes = {
            overview: () => overviewPane(v, ext.sections),
            stock: () => stockPane(v, act),
            sales: () => salesPane(v),
            orders: () => listPane(v, {
                type: 'orders', rows: orders, total: num(v.orders.all), map: orderRow,
                empty: {iconName: 'receipt', title: i18n('暂无订单')},
                more: {label: fill(i18n('在订单管理中查看全部 {n} 笔'), {n: ui().number(num(v.orders.all))}), href: ordersHref(v.id)}
            }),
            coupons: () => listPane(v, {
                type: 'coupons', rows: coupons, total: num(v.coupons.count), map: couponRow,
                empty: {iconName: 'ticket', title: i18n('暂无优惠券')},
                more: {label: fill(i18n('在优惠券管理中查看全部 {n} 张'), {n: ui().number(num(v.coupons.count))}), href: '/admin/coupon/index?commodity=' + encodeURIComponent(String(v.id)) + '&cname=' + encodeURIComponent(v.name.slice(0, 64))}
            }),
            tickets: () => listPane(v, {
                type: 'tickets', rows: tickets, total: v.tickets, map: ticketRow,
                empty: {iconName: 'comment', title: i18n('暂无工单')},
                more: null
            })
        };
        ext.tabs.forEach(item => {
            panes[item.value] = item.pane;
        });
        const paneFor = (key, entering) => h('div', {class: ['md-rd-pane', entering && 'is-entering'], role: 'tabpanel', 'data-pane': key}, panes[key]());
        let pane = paneFor(initial, false);
        const tabs = ui().tabs(items, {
            value: initial,
            label: i18n('商品详情'),
            onChange: key => {
                ctx.memory.tab = key;
                const next = paneFor(key, true);
                pane.replaceWith(next);
                pane = next;
            }
        });
        //数据格、「查看订单」跳到对应分页签：切过去，并把分页签滚到顶上
        view.showTab = key => {
            if (!visible.includes(key)) return false;
            tabs.set(key, true);
            if (mobile) {
                ctx.reveal(tabs.el);
                return true;
            }
            const body = ctx.body;
            const top = pane.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - tabs.el.offsetHeight - 6;
            const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            body.scrollTo({top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth'});
            return true;
        };

        ctx.body.append(...[
            hero(v),
            bar,
            alerts(v, act, ext.alerts),
            statTiles(v, view),
            shortcuts(v, deps, ctx, ext.quick),
            tabs.el,
            pane,
            mobile ? ui().dangerZone([act.ban, act.remove]) : null
        ].filter(Boolean));
    }

    function create(deps) {
        const drawer = window.RecordDrawer.create({
            key: 'commodity',
            title: i18n('商品详情'),
            load: id => request(DETAIL_URL, {id: id}),
            render: (ctx, data) => render(ctx, data, deps),
            rowId: row => row && row.id,
            rows: () => deps.rows()
        });
        // The page asks again once its list has loaded, which only the desktop needs to wait for
        if (onPhone()) drawer.openFromUrl();
        else ensureStyle();
        return drawer;
    }

    return {create: create};
})();
