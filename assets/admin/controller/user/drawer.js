/**
 * 会员详情抽屉（会员管理）：单击会员行打开，手机版是整页推入的详情页。头部资料、常用操作、提醒、数据格、快捷功能，
 * 分页签列出订单、账单、充值、提现、下级、推广、工单、消息、店铺、安全（站长）等全部追溯记录，列表可原地加载更多。
 * 数据来自 /admin/api/user/detail 与 /admin/api/user/detailList；操作沿用会员管理页原有的弹窗与接口（由 index.js 传入）。
 */
window.MemberDrawer = window.MemberDrawer || {};
(function (MD) {
    'use strict';

    const CASH_CARD = {0: '支付宝', 1: '微信', 2: '钱包余额', 3: 'USDT(TRC20)'};
    const CASH_TYPE = {0: '自动结算', 1: '手动提交'};
    const CASH_STATUS = {0: ['等待处理', 'warning'], 1: ['成功', 'success'], 2: ['失败', 'danger'], 3: ['冻结期', 'info']};
    const TICKET_STATUS = {0: ['待客服', 'warning'], 1: ['等待用户', 'primary'], 2: ['已解决', 'success'], 3: ['已关闭', 'neutral']};
    const TICKET_TYPE = {0: '售前咨询', 1: '售后支持'};
    const SETTLEMENT = {0: '支付宝', 1: '微信'};

    const post = (url, data) => new Promise((resolve, reject) => {
        util.post({
            url: url,
            data: data,
            loader: false,
            done: res => resolve(res && res.data),
            error: res => reject(res || {}),
            fail: () => reject({msg: i18n('网络异常，请稍后再试')})
        });
    });

    function safeHost(value) {
        const host = String(value || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
        return /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host) ? host : '';
    }

    function safeHttpUrl(value) {
        const raw = String(value || '').trim();
        if (!raw) return '';
        try {
            const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw);
            return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
        } catch (error) {
            return '';
        }
    }

    function orderStatus(order, ui) {
        if (Number(order.refund_status) === 1) return ui.chip(i18n('已退款'), 'warning', {iconName: 'rotate-left'});
        if (Number(order.status) !== 1) return ui.chip(i18n('未支付'), 'neutral');
        return Number(order.delivery_status) === 1
            ? ui.chip(i18n('已发货'), 'success')
            : ui.chip(i18n('待发货'), window.RecordDrawer.isMobile() ? 'warning' : 'info');
    }

    /**
     * @param {object} deps
     *   table: 会员表格（Table 实例）
     *   actions: {balance(u), coin(u), edit(u), log(u), setStatus(u, status), remove(u), group(u), wechatQr(value, id), sameIp(ip)}
     *   logLabels / logTones: 安全日志类型的文字与色调（与 index.js 一致）
     */
    MD.create = function (deps) {
        const RD = window.RecordDrawer;
        const ui = RD.ui;
        const h = ui.h;
        // Looked up at each call: on the phone RecordDrawer.ui draws its own icons
        const icon = (...args) => ui.icon(...args);
        let pendingTab = null;
        let drawer = null;

        const listLoader = (id, type) => (page, limit) => post('/admin/api/user/detailList', {id: id, type: type, page: page, limit: limit});

        function memberLink(id) {
            return window.location.pathname + '?view=' + encodeURIComponent(id);
        }

        function compose(u) {
            const userId = Number(u.id) || 0;
            if (!userId) return;
            component.popup({
                submit: (data, index) => {
                    const title = String(data.title || '').trim();
                    const content = String(data.content || '').trim();
                    const jumpUrl = String(data.jump_url || '').trim();
                    if (!title || !content) {
                        message.warning(i18n('请填写标题和内容'));
                        return;
                    }
                    //与消息管理页同一套规则（服务端也会再校验）
                    if (Array.from(title).length > 100) {
                        message.warning(i18n('消息标题不能超过 100 个字'));
                        return;
                    }
                    if (jumpUrl && (/[\\\u0000-\u001f\u007f]/.test(jumpUrl) || jumpUrl.startsWith('//') || !(jumpUrl.startsWith('/') || /^https?:\/\//i.test(jumpUrl)))) {
                        message.warning(i18n('跳转地址只支持站内 / 开头地址或 HTTP(S) 地址'));
                        return;
                    }
                    //纯文字转成段落：先转义，再按空行分段、单个换行变 <br>
                    const escaped = content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                    const html = escaped.split(/\n{2,}/).map(part => `<p>${part.replace(/\n/g, '<br>')}</p>`).join('');
                    util.post({
                        url: '/admin/api/message/save',
                        data: {title: title, content: html, jump_url: jumpUrl, audience_type: 2, user_id: userId, send_email: String(data.send_email) === '1' ? 1 : 0},
                        done: res => {
                            layer.close(index);
                            message.success(res && res.msg ? res.msg : i18n('消息发送成功'));
                            drawer && drawer.refresh();
                        }
                    });
                },
                tab: [{
                    name: `<i class="fa-duotone fa-regular fa-envelope"></i> ${i18n('发站内信')}`,
                    form: [
                        {title: '接收会员', name: 'receiver', type: 'custom', complete: (form, dom) => dom.empty().append($('<div class="md-rd-compose-to"></div>').text(`${u.username || ''} · UID ${userId}`))},
                        {title: '标题', name: 'title', type: 'input', placeholder: '会员在消息中心看到的标题'},
                        {title: '内容', name: 'content', type: 'textarea', placeholder: '空一行分段', height: 160},
                        {title: '跳转链接', name: 'jump_url', type: 'input', placeholder: '选填，例如 /user/order'},
                        {title: '同时发邮件', name: 'send_email', type: 'switch', text: '发送', default: 0}
                    ]
                }],
                autoPosition: true,
                height: 'auto',
                width: '560px',
                maxmin: false,
                confirmText: i18n('发送')
            });
        }

        function resetPassword(u) {
            component.popup({
                submit: (data, index) => {
                    const password = String(data.password || '');
                    if (password.length < 6) {
                        message.warning(i18n('新密码至少 6 位'));
                        return;
                    }
                    util.post('/admin/api/user/save', {id: u.id, password: password}, () => {
                        layer.close(index);
                        message.success(i18n('登录密码已重置'));
                        drawer && drawer.refresh();
                    });
                },
                tab: [{
                    name: `<i class="fa-duotone fa-regular fa-key"></i> ${i18n('重置登录密码')}`,
                    form: [
                        {title: '新密码', name: 'password', type: 'password', placeholder: '至少 6 位，提交后立即生效', complete: form => {
                            $('.' + form.unique + ' input[name="password"]').attr({autocomplete: 'new-password', autocapitalize: 'none', spellcheck: 'false'});
                        }}
                    ]
                }],
                autoPosition: true,
                height: 'auto',
                width: '420px',
                maxmin: false,
                confirmText: i18n('确认重置')
            });
        }

        function revokeSessions(u) {
            const revoke = () => post('/admin/api/user/revokeSessions', {id: u.id}).then(data => {
                const count = Number(data && data.count) || 0;
                message.success(count > 0 ? i18n('已让 {n} 个设备下线').replace('{n}', count) : i18n('该会员当前没有在线的设备'));
                drawer && drawer.refresh();
            }).catch(error => message.error((error && error.msg) || i18n('操作失败')));
            if (RD.isMobile()) {
                window.AdminMobile.ask({
                    title: i18n('让「{name}」下线？').replace('{name}', () => u.username || '#' + u.id),
                    text: i18n('所有设备都要重新登录。'),
                    action: i18n('强制下线'),
                    danger: true
                }, revoke);
                return;
            }
            ui.confirm(i18n('该会员所有设备上的登录都会立即失效，需要重新登录。确定吗？'), i18n('强制下线'), i18n('强制下线')).then(ok => ok && revoke());
        }

        function closeShop(u) {
            const shop = (u.business && u.business.shop_name) || u.username;
            const close = () => util.post('/admin/api/user/shopClosed', {id: u.id}, () => {
                message.success(i18n('店铺已关闭'));
                deps.refreshAll();
            });
            if (RD.isMobile()) {
                window.AdminMobile.ask({
                    title: i18n('关闭「{name}」？').replace('{name}', () => shop),
                    text: i18n('商户等级取消，店铺设置一并删除。'),
                    action: i18n('关闭店铺'),
                    danger: true
                }, close);
                return;
            }
            ui.confirm(i18n('将关闭店铺「{name}」并取消该会员的商户等级，店铺设置会被删除。确定吗？').replace('{name}', shop), i18n('关闭店铺'), i18n('关闭店铺')).then(ok => ok && close());
        }

        function buildActions(u, owner) {
            const ownerOnly = owner ? null : i18n('仅站长可用');
            const a = deps.actions;
            const enabled = Number(u.status) === 1;
            const primary = [
                {label: i18n('余额充值'), icon: 'wallet', mdIcon: 'account_balance_wallet', tone: 'primary', run: () => a.balance(u), disabled: !owner, title: ownerOnly},
                {label: i18n('硬币操作'), icon: 'coins', mdIcon: 'toll', tone: 'neutral', run: () => a.coin(u), disabled: !owner, title: ownerOnly},
                {label: i18n('编辑资料'), icon: 'user-pen', mdIcon: 'edit', tone: 'neutral', run: () => a.edit(u), disabled: !owner, title: ownerOnly},
                {label: i18n('发站内信'), icon: 'envelope', mdIcon: 'mail', tone: 'neutral', run: () => compose(u)}
            ];
            const statusAction = enabled
                ? {label: i18n('禁用会员'), icon: 'ban', mdIcon: 'block', tone: 'danger', run: () => a.setStatus(u, 0), disabled: !owner}
                : {label: i18n('启用会员'), icon: 'circle-check', mdIcon: 'check_circle', run: () => a.setStatus(u, 1), disabled: !owner};
            const more = [
                {label: i18n('修改会员等级'), icon: 'ranking-star', mdIcon: 'military_tech', run: () => a.group(u), disabled: !owner},
                {label: i18n('重置登录密码'), icon: 'key', mdIcon: 'password', run: () => resetPassword(u), disabled: !owner},
                {label: i18n('强制下线'), icon: 'right-from-bracket', mdIcon: 'logout', run: () => revokeSessions(u), hidden: !owner},
                {label: i18n('关闭店铺'), icon: 'store-slash', mdIcon: 'storefront', tone: 'danger', run: () => closeShop(u), hidden: !(owner && u.business)},
                {divider: true},
                statusAction,
                {label: i18n('删除会员'), icon: 'trash-can', mdIcon: 'delete', tone: 'danger', run: () => a.remove(u), disabled: !owner}
            ];
            return {primary, more, statusAction, removal: more[more.length - 1]};
        }

        function heroBlock(u, s, owner, mobile) {
            const chips = [
                Number(u.status) === 1 ? ui.chip(i18n('正常'), 'success', {iconName: 'circle-check'}) : ui.chip(i18n('已禁用'), 'danger', {iconName: 'ban'}),
                u.group && u.group.name ? ui.chip(u.group.name, 'neutral', {iconName: 'crown', title: i18n('会员等级')}) : null,
                u.business_level && u.business_level.name ? ui.chip(u.business_level.name, 'neutral', {iconName: 'store', title: i18n('商户等级')}) : null,
                owner && u.security && u.security.totp ? ui.chip(i18n('两步验证'), 'neutral', {iconName: 'shield-check'}) : null,
                owner && u.security && Number(u.security.passkeys) > 0 ? ui.chip(i18n('通行密钥') + ' ' + u.security.passkeys, 'neutral', {iconName: 'fingerprint'}) : null
            ];
            const meta = [
                mobile ? {text: 'UID ' + u.id} : null,
                {icon: 'clock', text: u.login_time ? i18n('最近登录') + ' ' + ui.relative(u.login_time) : i18n('从未登录')},
                u.login_ip ? {icon: 'network-wired', text: u.login_ip, minor: true} : null,
                u.parent ? {icon: 'user-tie', node: h('button', {type: 'button', class: 'md-rd-link', title: i18n('打开上级会员'), on: {click: () => drawer.open(u.parent.id)}}, i18n('上级') + ' ' + (u.parent.username || ('#' + u.parent.id)))} : null
            ];
            return ui.hero({
                media: ui.avatar({src: u.avatar, text: u.username, size: 'xl'}),
                title: u.username || ('#' + u.id),
                titleExtra: ui.copyButton(u.username, i18n('用户名')),
                amount: ui.formatMoney(u.balance),
                chips: chips,
                meta: meta
            });
        }

        function alertsBlock(u, s, data, owner, openTab, extra = []) {
            const list = [];
            if (Number(u.status) !== 1) {
                list.push(ui.alert({tone: 'danger', iconName: 'ban', title: i18n('会员已禁用'),
                    action: owner ? {label: i18n('启用'), icon: 'circle-check', run: () => deps.actions.setStatus(u, 1)} : null}));
            }
            const pendingCash = Number(s.cash && s.cash.pending) || 0;
            if (pendingCash > 0) {
                list.push(ui.alert({tone: 'warning', iconName: 'money-bill-transfer', title: i18n('{n} 笔提现待处理').replace('{n}', pendingCash),
                    text: s.cash && s.cash.pending_amount !== undefined ? ui.formatMoney(s.cash.pending_amount) : '',
                    action: {label: i18n('处理'), icon: 'arrow-right', href: `/admin/cash/index?user=${u.id}&uname=${encodeURIComponent(String(u.username || '').slice(0, 64))}`}}));
            }
            const openTickets = Number(s.tickets && s.tickets.open) || 0;
            if (openTickets > 0) {
                list.push(ui.alert({tone: 'info', iconName: 'headset', title: i18n('{n} 个工单未结束').replace('{n}', openTickets),
                    action: {label: i18n('查看'), icon: 'arrow-right', run: () => openTab('tickets')}}));
            }
            const weekAgo = Date.now() - 7 * 86400000;
            const loginActions = ['login', 'login_fail', 'login_passkey'];
            const risky = owner && Array.isArray(data.logs) ? data.logs.find(log => Number(log.risk) === 1 && loginActions.includes(log.action) && ((ui.parseTime(log.create_time) || {getTime: () => 0}).getTime()) >= weekAgo) : null;
            if (risky) {
                list.push(ui.alert({tone: 'warning', iconName: 'shield-exclamation', title: i18n('7 天内有高风险登录'),
                    text: [risky.create_ip, ui.relative(risky.create_time)].filter(Boolean).join(' · '),
                    action: {label: i18n('查看'), icon: 'arrow-right', run: () => openTab('security')}}));
            }
            extra.forEach(alert => list.push(ui.alert(alert)));
            return list.length ? ui.alerts(list) : null;
        }

        function statsBlock(u, s, openTab, mobile) {
            const orders = s.orders || {};
            const recharge = s.recharge || {};
            const shop = s.shop;
            return ui.stats([
                mobile
                    ? {label: i18n('硬币'), value: ui.number(u.coin), sub: i18n('累计') + ' ' + ui.number(u.total_coin), run: () => openTab('bills')}
                    : {label: i18n('余额'), value: ui.money(u.balance), sub: i18n('硬币') + ' ' + ui.number(u.coin), run: () => openTab('bills')},
                {label: i18n('累计消费'), value: ui.money(orders.amount), sub: i18n('{n} 笔已付订单').replace('{n}', ui.number(orders.count || 0)), run: () => openTab('orders')},
                {label: i18n('累计充值'), value: ui.money(recharge.amount), sub: i18n('元气') + ' ' + ui.number(u.recharge), run: () => openTab('recharges')},
                shop
                    ? {label: i18n('店铺交易'), value: ui.money(shop.amount), sub: i18n('今日') + ' ' + ui.formatMoney(shop.today), run: () => openTab('shop')}
                    : {label: i18n('下级会员'), value: ui.number(s.downline || 0), sub: i18n('推广订单') + ' ' + ui.number((s.promote && s.promote.count) || 0), run: () => openTab('downline')}
            ]);
        }

        //会员资料卡：发给客服、同事或贴进工单的纯文字摘要
        function profileCard(u, s) {
            const line = parts => parts.filter(Boolean).join(' · ');
            return [
                line([`${i18n('会员')}：${u.username || '-'}（UID ${u.id}）`, u.nicename ? `${i18n('真实姓名')}：${u.nicename}` : null]),
                line([u.group && u.group.name ? `${i18n('会员等级')}：${u.group.name}` : null, u.business_level && u.business_level.name ? `${i18n('商户等级')}：${u.business_level.name}` : null, Number(u.status) === 1 ? null : i18n('已禁用')]),
                line([`${i18n('余额')}：${ui.formatMoney(u.balance)}`, `${i18n('硬币')}：${ui.number(u.coin)}`, `${i18n('元气')}：${ui.number(u.recharge)}`]),
                line([`${i18n('累计消费')}：${ui.formatMoney(s.orders && s.orders.amount)}`, `${i18n('累计充值')}：${ui.formatMoney(s.recharge && s.recharge.amount)}`]),
                line([u.email ? `${i18n('邮箱')}：${u.email}` : null, u.phone ? `${i18n('手机号')}：${u.phone}` : null, u.qq ? `QQ：${u.qq}` : null]),
                line([u.create_time ? `${i18n('注册时间')}：${u.create_time}` : null, u.login_time ? `${i18n('最近登录')}：${u.login_time}${u.login_ip ? '（' + u.login_ip + '）' : ''}` : null])
            ].filter(Boolean).join('\n');
        }

        //快捷功能只放抽屉别处没有的事：联系、追溯、复制、外部链接（操作在按钮与「更多」，记录在分页签里）
        function quickBlock(u, s, owner, ctx, extra = []) {
            const host = safeHost((u.business && (u.business.topdomain || u.business.subdomain)) || '');
            const sameIp = Number(s.same_ip) || 0;
            const promote = String(u.promote_url || '');
            return ui.section({
                title: ctx.mobile ? '' : i18n('快捷功能'),
                body: ui.quick([
                    u.login_ip ? {
                        label: i18n('同 IP 会员'), icon: 'network-wired',
                        title: i18n('最近登录 IP') + ' ' + u.login_ip,
                        value: sameIp > 0 ? i18n('{n} 位').replace('{n}', sameIp >= 100 ? '99+' : sameIp) + ' · ' + u.login_ip : i18n('无') + ' · ' + u.login_ip,
                        valueTone: sameIp > 0 ? 'strong' : 'muted',
                        disabled: sameIp === 0,
                        run: () => {
                            ctx.close();
                            deps.actions.sameIp(u.login_ip);
                        }
                    } : null,
                    promote ? {label: i18n('推广链接'), icon: 'link', value: promote.replace(/^https?:\/\//, ''), title: promote, copy: promote} : null,
                    {label: i18n('会员资料卡'), icon: 'id-card', value: ctx.mobile ? '' : `${u.username || '#' + u.id} · UID ${u.id}`, title: i18n('复制为文字摘要'), copy: profileCard(u, s)},
                    u.email ? {label: i18n('发邮件'), icon: 'envelope', value: u.email, href: 'mailto:' + u.email} : null,
                    u.phone && ctx.mobile ? {label: i18n('打电话'), icon: 'phone', value: u.phone, href: 'tel:' + u.phone} : null,
                    host ? {label: i18n('访问店铺'), icon: 'store', value: host, href: 'https://' + host, external: true} : null
                ].concat(extra))
            });
        }

        function overviewPane(u, s, owner, extra = []) {
            const a = deps.actions;
            const parent = u.parent
                ? h('button', {type: 'button', class: 'md-rd-link', on: {click: () => drawer.open(u.parent.id)}}, u.parent.username || ('#' + u.parent.id), h('span', {class: 'md-rd-muted'}, ' · UID ' + u.parent.id))
                : null;
            const sections = [
                ui.section({
                    title: i18n('基本资料'),
                    body: ui.kv([
                        [i18n('用户名'), u.username, {copy: u.username}],
                        ['UID', String(u.id), {copy: String(u.id)}],
                        [i18n('邮箱'), u.email, {copy: u.email}],
                        [i18n('手机号'), u.phone, {copy: u.phone}],
                        ['QQ', u.qq, {copy: u.qq}],
                        [i18n('真实姓名'), u.nicename],
                        [i18n('会员等级'), u.group && u.group.name],
                        [i18n('商户等级'), (u.business_level && u.business_level.name) || i18n('未开通')],
                        [i18n('上级会员'), parent || i18n('无')],
                        [i18n('元气'), ui.number(u.recharge)],
                        [i18n('当前硬币'), ui.number(u.coin)],
                        [i18n('累计硬币'), ui.number(u.total_coin)]
                    ])
                })
            ];
            const hasPayout = !ui.blank(u.alipay) || !ui.blank(u.wechat) || !ui.blank(u.wallet_address);
            if (hasPayout) {
                sections.push(ui.section({
                    title: i18n('收款信息'),
                    body: ui.kv([
                        [i18n('结算方式'), SETTLEMENT[u.settlement] !== undefined ? i18n(SETTLEMENT[u.settlement]) : null],
                        [i18n('支付宝'), u.alipay, {copy: u.alipay}],
                        [i18n('微信收款码'), ui.blank(u.wechat) ? null : h('button', {type: 'button', class: 'md-rd-link', on: {click: () => a.wechatQr(u.wechat, u.id)}}, icon('qrcode'), ' ', i18n('查看收款码'))],
                        ['USDT(TRC20)', u.wallet_address, {copy: u.wallet_address, mono: true, wide: true}]
                    ])
                }));
            }
            sections.push(ui.section({
                title: i18n('登录记录'),
                body: ui.kv([
                    [i18n('注册时间'), u.create_time ? h('span', null, ui.time(u.create_time), h('span', {class: 'md-rd-muted'}, ` · ${ui.relative(u.create_time)}`)) : null],
                    [i18n('最近登录'), u.login_time ? h('span', null, ui.time(u.login_time), h('span', {class: 'md-rd-muted'}, ` · ${ui.relative(u.login_time)}`)) : i18n('从未登录')],
                    [i18n('最近登录 IP'), u.login_ip, {copy: u.login_ip, mono: true}],
                    [i18n('上次登录'), u.last_login_time ? ui.time(u.last_login_time) : null],
                    [i18n('上次登录 IP'), u.last_login_ip, {copy: u.last_login_ip, mono: true}]
                ])
            }));
            if (owner && u.security) {
                const yes = value => value ? ui.chip(i18n('已开启'), 'success') : ui.chip(i18n('未开启'), 'neutral');
                sections.push(ui.section({
                    title: i18n('账户安全'),
                    body: ui.kv([
                        [i18n('两步验证'), yes(u.security.totp)],
                        [i18n('资金验证'), yes(u.security.fund_2fa)],
                        [i18n('通行密钥'), i18n('{n} 个').replace('{n}', ui.number(u.security.passkeys || 0))],
                        [i18n('在线设备'), i18n('{n} 个').replace('{n}', ui.number(u.security.sessions || 0))]
                    ])
                }));
            }
            extra.forEach(make => sections.push(make()));
            return sections.filter(Boolean);
        }

        function orderRow(o, {withBuyer = false} = {}) {
            const commodity = o.commodity || {};
            const buyer = o.owner;
            return {
                leading: ui.avatar({src: commodity.cover_thumb || commodity.cover, text: commodity.name || '#', shape: 'rounded', iconName: 'box'}),
                title: commodity.name || i18n('商品已删除'),
                sub: [o.trade_no, o.pay && o.pay.name, withBuyer ? (buyer ? buyer.username : i18n('访客')) : null].filter(Boolean).join(' · '),
                meta: [ui.time(o.create_time, {short: true}), Number(o.card_num) > 1 ? `× ${o.card_num}` : null],
                value: ui.money(o.amount, {strong: true}),
                valueSub: orderStatus(o, ui),
                brief: [withBuyer ? (buyer ? buyer.username : i18n('访客')) : (o.pay && o.pay.name), Number(o.card_num) > 1 ? `× ${o.card_num}` : null],
                state: orderStatus(o, ui),
                when: o.create_time,
                href: '/admin/order/index?trade_no=' + encodeURIComponent(o.trade_no || '')
            };
        }

        function billRow(b) {
            const income = Number(b.type) === 1;
            const coin = Number(b.currency) === 1;
            const amount = Number(b.amount) || 0;
            const value = coin
                ? h('span', {class: ['md-rd-money', income ? 'is-success' : 'is-danger']}, `${income ? '+' : '−'}${ui.number(Math.abs(amount))} ${i18n('硬币')}`)
                : h('span', {class: ['md-rd-money', income ? 'is-success' : 'is-danger']}, `${income ? '+' : '−'}${ui.formatMoney(Math.abs(amount))}`);
            return {
                leading: h('span', {class: `md-rd-row__icon ${income ? 'is-success' : 'is-danger'}`}, icon(income ? 'arrow-down-left' : 'arrow-up-right')),
                title: b.log || (income ? i18n('收入') : i18n('支出')),
                sub: ui.time(b.create_time, {short: true}),
                value: value,
                valueSub: (coin ? i18n('硬币余额') + ' ' + ui.number(b.balance) : i18n('余额') + ' ' + ui.formatMoney(b.balance)),
                brief: [coin ? i18n('硬币余额') + ' ' + ui.number(b.balance) : i18n('余额') + ' ' + ui.formatMoney(b.balance)],
                when: b.create_time
            };
        }

        function rechargeRow(r) {
            const paid = Number(r.status) === 1;
            return {
                leading: r.pay && r.pay.icon ? ui.avatar({src: r.pay.icon, text: r.pay.name, shape: 'rounded', size: 'md'}) : h('span', {class: 'md-rd-row__icon is-success'}, icon('wallet')),
                title: r.trade_no,
                sub: [r.pay && r.pay.name, ui.time(r.pay_time || r.create_time, {short: true}).textContent].filter(Boolean).join(' · '),
                value: ui.money(r.amount, {strong: paid}),
                valueSub: paid ? ui.chip(i18n('已支付'), 'success') : ui.chip(i18n('未支付'), 'neutral'),
                brief: [r.pay && r.pay.name],
                state: paid ? i18n('已支付') : i18n('未支付'),
                when: r.pay_time || r.create_time,
                tone: paid ? '' : 'muted'
            };
        }

        function cashRow(c) {
            const [statusLabel, statusTone] = CASH_STATUS[c.status] || [String(c.status), 'neutral'];
            if (RD.isMobile()) return {
                title: CASH_CARD[c.card] !== undefined ? i18n(CASH_CARD[c.card]) : ui.DASH,
                value: ui.money(c.amount),
                brief: [CASH_TYPE[c.type] !== undefined ? i18n(CASH_TYPE[c.type]) : null, Number(c.cost) > 0 ? i18n('手续费') + ' ' + ui.formatMoney(c.cost) : null],
                state: ui.chip(i18n(statusLabel), statusTone),
                when: c.create_time,
                words: [c.arrive_time ? i18n('到账时间') + ' ' + String(c.arrive_time).slice(0, 16) : null, c.message]
            };
            return {
                leading: h('span', {class: 'md-rd-row__icon is-warning'}, icon('money-bill-transfer')),
                title: ui.money(c.amount, {strong: true}),
                sub: [CASH_CARD[c.card] !== undefined ? i18n(CASH_CARD[c.card]) : null, CASH_TYPE[c.type] !== undefined ? i18n(CASH_TYPE[c.type]) : null, Number(c.cost) > 0 ? i18n('手续费') + ' ' + ui.formatMoney(c.cost) : null].filter(Boolean).join(' · '),
                meta: [ui.time(c.create_time, {short: true}), c.message ? String(c.message) : null],
                valueSub: ui.chip(i18n(statusLabel), statusTone),
                value: c.arrive_time ? h('span', {class: 'md-rd-muted', title: i18n('到账时间')}, String(c.arrive_time).slice(0, 16)) : undefined
            };
        }

        function userRow(m) {
            return {
                leading: ui.avatar({src: m.avatar, text: m.username}),
                title: m.username || ('#' + m.id),
                sub: `UID ${m.id} · ${i18n('注册')} ${String(m.create_time || '').slice(0, 10)}`,
                value: h('span', {class: 'md-rd-muted'}, i18n('元气') + ' ' + ui.number(m.recharge)),
                valueSub: Number(m.status) === 1 ? null : ui.chip(i18n('已禁用'), 'danger'),
                brief: ['UID ' + m.id, i18n('元气') + ' ' + ui.number(m.recharge)],
                state: Number(m.status) === 1 ? null : ui.chip(i18n('已禁用'), 'danger'),
                when: m.create_time,
                onClick: () => drawer.open(m.id)
            };
        }

        function ticketRow(t) {
            const [label, tone] = TICKET_STATUS[t.status] || [String(t.status), 'neutral'];
            return {
                leading: h('span', {class: 'md-rd-row__icon is-primary'}, icon('headset')),
                title: t.title || t.ticket_no,
                titleExtra: Number(t.manage_unread) > 0 ? ui.chip(i18n('新回复'), 'danger') : null,
                sub: [t.ticket_no, TICKET_TYPE[t.type] !== undefined ? i18n(TICKET_TYPE[t.type]) : null].filter(Boolean).join(' · '),
                meta: [t.last_message_time ? i18n('最后动态') + ' ' + ui.relative(t.last_message_time) : ui.time(t.create_time, {short: true})],
                valueSub: ui.chip(i18n(label), tone),
                brief: [TICKET_TYPE[t.type] !== undefined ? i18n(TICKET_TYPE[t.type]) : null, t.ticket_no],
                state: ui.chip(i18n(label), tone),
                when: t.last_message_time || t.create_time,
                unread: t.manage_unread,
                href: `/admin/ticket/index?user=${t.user_id || ''}`
            };
        }

        function messageRow(msg) {
            return {
                leading: h('span', {class: `md-rd-row__icon ${msg.read_time ? '' : 'is-primary'}`}, icon(msg.read_time ? 'envelope-open' : 'envelope')),
                title: msg.title,
                sub: ui.time(msg.create_time, {short: true}),
                valueSub: msg.read_time ? ui.chip(i18n('已读'), 'neutral') : ui.chip(i18n('未读'), 'primary'),
                brief: [msg.read_time ? i18n('已读') : i18n('未读')],
                when: msg.create_time
            };
        }

        function commodityRow(c) {
            return {
                leading: ui.avatar({src: c.cover_thumb || c.cover, text: c.name, shape: 'rounded', iconName: 'box'}),
                title: c.name,
                sub: `ID ${c.id} · ${String(c.create_time || '').slice(0, 10)}`,
                value: ui.money(c.price),
                valueSub: Number(c.status) === 1 ? ui.chip(i18n('已上架'), 'success') : ui.chip(i18n('已下架'), 'neutral'),
                brief: ['ID ' + c.id],
                state: Number(c.status) === 1 ? i18n('已上架') : i18n('已下架'),
                when: c.create_time,
                href: '/admin/commodity/index?view=' + encodeURIComponent(c.id)
            };
        }

        function logRow(log) {
            const labels = deps.logLabels || {};
            const tones = deps.logTones || {};
            const toneMap = {success: 'success', danger: 'danger', warning: 'warning', primary: 'primary'};
            const title = i18n(labels[log.action] || log.action || '-');
            return {
                leading: h('span', {class: `md-rd-row__icon is-${toneMap[tones[log.action]] || 'primary'}`}, icon('shield-halved')),
                title: title,
                titleExtra: Number(log.risk) === 1 ? ui.chip(i18n('风险较高'), 'danger') : null,
                sub: [log.content, log.create_ip].filter(Boolean).join(' · '),
                meta: [ui.time(log.create_time, {short: true}), log.ua ? String(log.ua).slice(0, 80) : null],
                brief: [log.create_ip],
                state: Number(log.risk) === 1 ? ui.chip(i18n('风险较高'), 'danger') : null,
                when: log.create_time,
                words: [log.content === title ? null : log.content]
            };
        }

        function sessionRow(sess) {
            return {
                leading: h('span', {class: 'md-rd-row__icon is-info'}, icon(/mobile|android|ios|phone/i.test(String(sess.device_type || sess.device_name || '')) ? 'mobile-screen' : 'desktop')),
                title: sess.device_name || sess.device_type || i18n('未知设备'),
                sub: [sess.last_ip || sess.login_ip, i18n('登录于') + ' ' + String(sess.created_time || '').slice(0, 16)].filter(Boolean).join(' · '),
                value: h('span', {class: 'md-rd-muted'}, sess.last_seen_time ? ui.relative(sess.last_seen_time) : '')
            };
        }

        function shopPane(u, s, data, id, totals) {
            const b = u.business || {};
            const shop = s.shop || {};
            const sub = safeHost(b.subdomain);
            const top = safeHost(b.topdomain);
            const service = safeHttpUrl(b.service_url);
            const linkTo = (host) => host ? h('a', {href: 'https://' + host, target: '_blank', rel: 'noopener noreferrer'}, host) : null;
            return [
                ui.stats([
                    {label: i18n('今日交易'), value: ui.money(shop.today)},
                    {label: i18n('本月交易'), value: ui.money(shop.month)},
                    {label: i18n('累计交易'), value: ui.money(shop.amount), sub: i18n('{n} 笔订单').replace('{n}', ui.number(shop.orders || 0))},
                    {label: i18n('店铺商品'), value: ui.number(shop.commodities || 0)}
                ]),
                ui.section({
                    title: i18n('店铺资料'),
                    body: ui.kv([
                        [i18n('店铺名称'), b.shop_name, {copy: b.shop_name}],
                        [i18n('商户等级'), u.business_level && u.business_level.name],
                        [i18n('子域名'), linkTo(sub) || b.subdomain],
                        [i18n('绑定域名'), linkTo(top) || b.topdomain],
                        [i18n('浏览器标题'), b.title],
                        [i18n('客服 QQ'), b.service_qq, {copy: b.service_qq}],
                        [i18n('客服链接'), service ? h('a', {href: service, target: '_blank', rel: 'noopener noreferrer'}, service) : b.service_url, {wide: true}],
                        [i18n('主站商品'), Number(b.master_display) === 1 ? i18n('显示') : i18n('隐藏')],
                        [i18n('全店加价'), Number(b.premium) > 0 ? b.premium + '%' : i18n('不加价')],
                        [i18n('开店时间'), b.create_time ? ui.time(b.create_time) : null],
                        [i18n('店铺公告'), b.notice, {wide: true}]
                    ])
                }),
                ui.section({
                    title: i18n('店铺订单'),
                    body: [ui.rows(data.shop_orders, o => orderRow(o, {withBuyer: true}), {
                        total: totals.shopOrders, load: listLoader(id, 'shop_orders'),
                        empty: {iconName: 'receipt', title: i18n('暂无店铺订单')}
                    }), totals.shopOrders > 0 ? ui.footLink(i18n('在订单管理中查看店铺全部订单'), `/admin/order/index?merchant=${id}`) : null]
                }),
                ui.section({
                    title: i18n('店铺商品'),
                    body: ui.rows(data.commodities, commodityRow, {
                        total: shop.commodities, load: listLoader(id, 'commodities'),
                        empty: {iconName: 'box-open', title: i18n('暂无店铺商品')}
                    })
                })
            ];
        }

        function lazyPane(id, type, map, emptyOptions, intro = null) {
            const host = h('div', null, ui.skeleton());
            post('/admin/api/user/detailList', {id: id, type: type, page: 1, limit: 10}).then(result => {
                host.replaceChildren(...[intro, ui.rows(result && result.list, map, {
                    total: result && result.total, load: listLoader(id, type), empty: emptyOptions
                })].filter(Boolean));
            }).catch(error => host.replaceChildren(ui.error((error && error.msg) || i18n('加载失败'), () => host.replaceWith(lazyPane(id, type, map, emptyOptions, intro)))));
            return host;
        }

        function render(ctx, data) {
            const u = data.user || {};
            const s = data.stats || {};
            const owner = data.owner === true;
            const id = u.id;
            const mobile = ctx.mobile;

            ctx.setTitle(h('span', null, u.username || ('#' + id)));
            ctx.setSubtitle(`UID ${id} · ${i18n('注册于')} ${String(u.create_time || '').slice(0, 10) || ui.DASH}`);
            const copyLink = {label: i18n('复制会员链接'), icon: 'link', run: () => ui.copyText(window.location.origin + memberLink(id), i18n('会员链接'))};
            ctx.setTools(h('button', {
                type: 'button', class: 'md-rd__icon-btn', title: copyLink.label, 'aria-label': copyLink.label, on: {click: copyLink.run}
            }, icon('link')));

            //插件扩充（Hook::HACK_RECORD_DRAWER）：按钮进「更多」，其余并进提醒、快捷功能、概览与分页
            let tabsApi = null;
            const ext = RD.extensions ? RD.extensions.resolve('user', ctx, data, {openTab: value => !!(tabsApi && tabsApi.set(value, true))}) : null;
            const built = buildActions(u, owner);
            const {primary, statusAction} = built;
            const more = RD.extensions && ext ? RD.extensions.mergeActions(built.more, ext.actions) : built.more;
            //清单总数：接口给了 total（含未付款等全部记录）就用它，否则退回已付款笔数
            const pick = (value, fallback) => Number.isFinite(Number(value)) && value !== null && value !== undefined ? Number(value) : fallback;
            const totals = {
                orders: pick(s.orders && s.orders.total, (Number(s.orders && s.orders.count) || 0) + (Number(s.unpaid) || 0)),
                recharges: pick(s.recharge && s.recharge.total, Number(s.recharge && s.recharge.count) || 0),
                shopOrders: pick(s.shop && s.shop.total, Number(s.shop && s.shop.orders) || 0),
                promote: pick(s.promote && s.promote.total, Number(s.promote && s.promote.count) || 0)
            };
            ctx.setMenu(mobile ? [copyLink].concat(more) : primary.concat(more));

            const uname = encodeURIComponent(String(u.username || '').slice(0, 64));
            const withFoot = (list, total, label, href) => [list, Number(total) > 0 ? ui.footLink(label.replace('{n}', ui.number(total)), href) : null];
            const panes = {
                overview: () => overviewPane(u, s, owner, ext ? ext.sections : []),
                orders: () => withFoot(ui.rows(data.orders, o => orderRow(o), {
                    total: totals.orders, load: listLoader(id, 'orders'),
                    empty: {iconName: 'receipt', title: i18n('暂无订单')}
                }), totals.orders, i18n('在订单管理中查看全部 {n} 笔'), `/admin/order/index?owner=${id}`),
                bills: () => withFoot(ui.rows(data.bills, billRow, {total: s.bills, load: listLoader(id, 'bills'), empty: {iconName: 'file-invoice', title: i18n('暂无账单')}}),
                    s.bills, i18n('在账单管理中查看全部 {n} 条'), `/admin/user/bill?user=${id}&uname=${uname}`),
                recharges: () => withFoot(ui.rows(data.recharges, rechargeRow, {
                    total: totals.recharges, load: listLoader(id, 'recharges'),
                    empty: {iconName: 'wallet', title: i18n('暂无充值记录')}
                }), totals.recharges, i18n('在充值订单中查看全部 {n} 笔'), `/admin/recharge/order?user=${id}&uname=${uname}`),
                cashes: () => withFoot(ui.rows(data.cashes, cashRow, {total: s.cash && s.cash.count, load: listLoader(id, 'cashes'), empty: {iconName: 'money-bill-transfer', title: i18n('暂无提现记录')}}),
                    s.cash && s.cash.count, i18n('在提现管理中查看全部 {n} 笔'), `/admin/cash/index?user=${id}&uname=${uname}`),
                downline: () => withFoot(ui.rows(data.downline, userRow, {total: s.downline, load: listLoader(id, 'downline'), empty: {iconName: 'sitemap', title: i18n('暂无下级会员')}}),
                    s.downline, i18n('在会员列表中查看全部 {n} 位下级'), `/admin/user/index?pid=${id}&uname=${uname}`),
                promote: () => lazyPane(id, 'promote_orders', o => orderRow(o, {withBuyer: true}), {iconName: 'bullhorn', title: i18n('暂无推广订单')},
                    ui.stats([
                        {label: i18n('推广订单'), value: ui.number((s.promote && s.promote.count) || 0)},
                        {label: i18n('推广收益'), value: ui.money(s.promote && s.promote.amount)}
                    ])),
                tickets: () => withFoot(ui.rows(data.tickets, ticketRow, {total: s.tickets && s.tickets.count, load: listLoader(id, 'tickets'), empty: {iconName: 'headset', title: i18n('暂无工单')}}),
                    s.tickets && s.tickets.count, i18n('在工单管理中查看全部 {n} 个'), `/admin/ticket/index?user=${id}&uname=${uname}`),
                messages: () => ui.rows(data.messages, messageRow, {total: s.messages && s.messages.count, load: listLoader(id, 'messages'), empty: {iconName: 'envelope', title: i18n('暂无站内信')}}),
                shop: () => shopPane(u, s, data, id, totals),
                security: () => [
                    ui.section({
                        title: i18n('在线设备'),
                        extra: ui.button({label: i18n('强制下线'), icon: 'right-from-bracket', tone: 'danger', run: () => revokeSessions(u)}, 'md-rd-btn--sm'),
                        body: ui.rows(data.sessions, sessionRow, {empty: {iconName: 'laptop-mobile', title: i18n('暂无在线设备')}})
                    }),
                    ui.section({
                        title: i18n('通行密钥'),
                        body: ui.rows(data.passkeys, key => ({
                            leading: h('span', {class: 'md-rd-row__icon is-info'}, icon('fingerprint')),
                            title: key.name || i18n('未命名的通行密钥'),
                            sub: [i18n('添加于') + ' ' + String(key.created_time || '').slice(0, 10), key.last_used_ip].filter(Boolean).join(' · '),
                            value: h('span', {class: 'md-rd-muted'}, key.last_used_time ? i18n('上次使用') + ' ' + ui.relative(key.last_used_time) : i18n('从未使用'))
                        }), {empty: {iconName: 'fingerprint', title: i18n('暂无通行密钥')}})
                    }),
                    ui.section({
                        title: i18n('对接 IP 白名单'),
                        body: ui.rows(data.ip_whitelist, entry => ({
                            leading: h('span', {class: 'md-rd-row__icon is-primary'}, icon('shield-check')),
                            title: h('span', {class: 'md-rd-mono'}, entry.ip),
                            sub: entry.note || (i18n('添加于') + ' ' + String(entry.create_time || '').slice(0, 10)),
                            value: h('span', {class: 'md-rd-muted'}, entry.last_used_time ? i18n('上次使用') + ' ' + ui.relative(entry.last_used_time) : i18n('从未使用'))
                        }), {empty: {iconName: 'shield-check', title: i18n('未设置对接白名单'), text: i18n('对接下单不限来源 IP')}})
                    }),
                    ui.section({
                        title: i18n('安全日志'),
                        extra: ui.button({label: i18n('完整记录'), icon: 'up-right-and-down-left-from-center', tone: 'neutral', run: () => deps.actions.log(u)}, 'md-rd-btn--sm'),
                        body: ui.rows(data.logs, logRow, {total: s.logs, load: listLoader(id, 'logs'), empty: {iconName: 'shield-halved', title: i18n('暂无安全日志')}})
                    })
                ]
            };

            const tabItems = [
                {value: 'overview', label: i18n('概览')},
                {value: 'orders', label: i18n('订单'), count: totals.orders},
                {value: 'bills', label: i18n('账单'), count: s.bills},
                {value: 'recharges', label: i18n('充值'), count: totals.recharges},
                {value: 'cashes', label: i18n('提现'), count: s.cash && s.cash.count},
                {value: 'downline', label: i18n('下级'), count: s.downline},
                {value: 'promote', label: i18n('推广'), count: s.promote && s.promote.count, hidden: !(s.promote && Number(s.promote.count) > 0)},
                {value: 'tickets', label: i18n('工单'), count: s.tickets && s.tickets.count},
                {value: 'messages', label: i18n('消息'), count: s.messages && s.messages.count},
                {value: 'shop', label: i18n('店铺'), hidden: !u.business},
                {value: 'security', label: i18n('安全'), hidden: !owner}
            ];
            if (ext) {
                ext.tabs.forEach(item => {
                    tabItems.push({value: item.value, label: item.label, count: item.count});
                    panes[item.value] = item.pane;
                });
            }
            const available = tabItems.filter(item => !item.hidden).map(item => item.value);
            let tab = pendingTab && available.includes(pendingTab) ? pendingTab : (available.includes(ctx.memory.tab) ? ctx.memory.tab : 'overview');
            pendingTab = null;
            const paneHost = h('div', {class: 'md-rd-pane', role: 'tabpanel'});
            const showPane = value => {
                ctx.memory.tab = value;
                const content = panes[value]();
                paneHost.className = 'md-rd-pane is-entering';
                paneHost.replaceChildren(...[].concat(content).filter(Boolean));
            };
            const tabs = ui.tabs(tabItems, {value: tab, label: i18n('会员资料分页'), onChange: showPane});
            tabsApi = tabs;
            const openTab = value => {
                tabs.set(value, true);
                if (mobile) ctx.reveal(tabs.el);
            };

            const blocks = [
                heroBlock(u, s, owner, mobile),
                ui.actions(primary, more),
                alertsBlock(u, s, data, owner, openTab, ext ? ext.alerts : []),
                statsBlock(u, s, openTab, mobile),
                quickBlock(u, s, owner, ctx, ext ? ext.quick : []),
                tabs.el,
                paneHost,
                mobile ? ui.dangerZone([statusAction, built.removal]) : null
            ];
            ctx.body.replaceChildren(...blocks.filter(Boolean));
            showPane(tab);
        }

        drawer = RD.create({
            key: 'user',
            title: i18n('会员详情'),
            load: id => post('/admin/api/user/detail', {id: id}),
            render: render,
            rowId: row => row && row.id,
            rows: () => (deps.table && typeof deps.table.getRows === 'function' ? deps.table.getRows() : [])
        });
        //「商户信息」里的「详细」直接打开店铺分页
        drawer.openTab = (id, tabName) => {
            pendingTab = tabName;
            drawer.open(id);
        };
        return drawer;
    };
})(window.MemberDrawer);
