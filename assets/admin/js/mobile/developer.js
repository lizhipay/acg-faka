(function (window, document) {
    'use strict';

    // The developer center on a phone: the figures above the list, the page of one app, who may use it, earnings and the AI link.
    // The controllers under controller/store keep the data, the requests and every action; they lend them here.
    var api = window.AdminMobile;
    if (!api || !api.market) return;
    var ui = api.ui;
    var el = ui.element;
    var market = api.market;
    // The status tabs of the list. The last two are updates of an app that stays on sale: there only while there are any
    var TABS = [
        {key: 'all', label: '全部', status: '', review: ''},
        {key: 'live', label: '已上架', status: '1', review: ''},
        {key: 'draft', label: '开发中', status: '0', review: ''},
        {key: 'review', label: '审核中', status: '3', review: ''},
        {key: 'rejected', label: '已驳回', status: '2', review: ''},
        {key: 'update-review', label: '更新审核中', status: '1', review: '1', optional: true},
        {key: 'update-rejected', label: '更新被驳回', status: '1', review: '3', optional: true}
    ];
    var PAYOUTS = {
        pending: {label: '待审核', tone: 'warning'},
        processing: {label: '处理中', tone: 'warning'},
        paid: {label: '已打款', tone: 'success'},
        rejected: {label: '已驳回', tone: 'danger'}
    };
    var center = null;

    /* Words */

    function fill(template, values) {
        return String(template).replace(/\{(\w+)\}/g, function (match, name) { return Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match; });
    }

    function count(value) {
        return Math.max(0, Math.trunc(Number(value) || 0));
    }

    function number(value) {
        return count(value).toLocaleString('en-US');
    }

    function price(row) {
        var amount = Math.max(0, Number(row.price) || 0);
        var digits = Math.abs(amount - Math.round(amount)) < .005 ? 0 : 2;
        return amount ? '¥' + amount.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits}) : i18n('免费');
    }

    /** What a plan changes for the buyer */
    function plan(row) {
        var group = Number(row.group);
        if (!(Number(row.price) > 0) || (group !== 1 && group !== 2)) return '';
        if (Number(row.price) > 9999) return i18n('企业版专享');
        return [group === 1 ? i18n('专业版免费') : '', i18n('企业版免费')].filter(Boolean).join(' · ');
    }

    function version(row) {
        var text = String(row.version == null ? '' : row.version).trim().replace(/^v/i, '');
        return text && text !== '-' ? 'v' + text : '';
    }

    function state(row) {
        var status = Number(row.status);
        var review = Number(row.audit_review_status);
        if (status === 1 && review === 1) return {text: i18n('更新审核中'), tone: 'warning'};
        if (status === 1 && review === 3) return {text: i18n('更新被驳回'), tone: 'danger', rejected: true};
        if (status === 1) return {text: i18n('已上架'), tone: 'success'};
        if (status === 2) return {text: i18n('已驳回'), tone: 'danger', rejected: true};
        return status === 3 ? {text: i18n('审核中'), tone: 'warning'} : {text: i18n('开发中'), tone: 'neutral'};
    }

    /** The one thing an app waits for from its author; nothing while it is being reviewed */
    function step(row) {
        var status = Number(row.status);
        if (status === 1) return {label: i18n('更新'), action: 'operation:2'};
        return status === 0 || status === 2 ? {label: status === 2 ? i18n('重新提交') : i18n('上传'), action: 'operation:1'} : null;
    }

    function social(row) {
        return center && center.source.social && center.source.social.info(row.id) || null;
    }

    function rating(info) {
        return info && count(info.rating_count) ? (Math.round((Number(info.rating) || 0) * 10) / 10).toFixed(1) : '';
    }

    function run(action, row) {
        center.source.table.runAction(action, row, null);
    }

    function tone(name) {
        return name && name !== 'neutral' && name !== 'success' ? 'admin-mobile-tone--' + name : '';
    }

    function button(className, content, action) {
        var node = el('button', className, content);
        node.type = 'button';
        node.addEventListener('click', function () { action(node); });
        return node;
    }

    function wide(label, action, plain) {
        return button('admin-mobile-button admin-mobile-button--wide' + (plain ? '' : ' admin-mobile-button--primary'), label, action);
    }

    function link(node) {
        node.target = '_blank';
        node.rel = 'noopener noreferrer nofollow';
        return node;
    }

    function ghosts(total) {
        var rows = [];
        while (rows.length < total) rows.push(el('div', 'admin-mobile-row is-ghost', [el('i'), el('i')]));
        var node = ui.group({rows: rows});
        node.setAttribute('role', 'status');
        node.setAttribute('aria-label', i18n('加载中'));
        return node;
    }

    function failure(text, retry) {
        return ui.group({rows: ui.empty({icon: 'cloud-off', title: i18n('加载失败'), detail: text, action: {label: i18n('重新加载'), run: retry}})});
    }

    function pushed(options) {
        return api.openSheet(Object.assign({page: true, className: 'admin-mobile-dev-page'}, options));
    }

    /* Above the list */

    function cell(options) {
        var parts = [
            el('small', '', [options.label, options.run ? api.iconNode('next') : null]),
            el('strong', '', options.value),
            el('span', tone(options.tone), options.caption)
        ];
        return options.run ? button('admin-mobile-app__fact', parts, options.run) : el('div', 'admin-mobile-app__fact', parts);
    }

    function earningsCell(money) {
        var info = money.info;
        var active = info && info.active;
        return cell({
            label: i18n('收益'),
            value: info ? money.cny(info.withdrawable) : (money.status === 'error' ? '—' : el('i', 'admin-mobile-ghost')),
            caption: active ? i18n(active.status === 'processing' ? '提现处理中' : '提现待审核') : i18n(money.status === 'error' ? '加载失败' : '可提现'),
            tone: active ? 'warning' : (money.status === 'error' ? 'danger' : ''),
            run: openEarnings
        });
    }

    function aiCell(ai) {
        return cell({
            label: i18n('AI 接入'),
            value: api.iconNode('wand'),
            caption: i18n(!ai.configured ? '未配置' : (ai.enabled ? '运行中' : '已停用')),
            tone: ai.configured && !ai.enabled ? 'warning' : '',
            run: openAi
        });
    }

    function paintStrip() {
        var totals = center.source.social && center.source.social.available() === true ? center.source.social.totals() : null;
        var none = center.counts && center.counts.all === 0 && !center.rows().length;
        var parts = [
            center.earnings ? earningsCell(center.earnings) : null,
            totals ? cell({
                label: i18n('评论'),
                value: number(totals.comments),
                caption: count(totals.unread) ? fill(i18n('{count} 条未读'), {count: number(totals.unread)}) : api.iconNode('bubble'),
                tone: count(totals.unread) ? 'danger' : '',
                run: center.source.notices
            }) : null,
            totals ? cell({label: i18n('获赞'), value: number(totals.likes), caption: api.iconNode('heart')}) : null,
            center.ai ? aiCell(center.ai) : null
        ].filter(Boolean);
        center.strip.hidden = !parts.length;
        center.strip.replaceChildren.apply(center.strip, parts);
        // Nothing to search and nothing to choose from yet
        center.root.classList.toggle('is-none', !!none);
        center.none.hidden = !none;
    }

    /* The page of one app */

    function facts(row) {
        var info = social(row);
        if (!info) return [];
        var rated = rating(info);
        return [
            {label: i18n('评分'), value: rated || '—', caption: rated ? fill(i18n('{count} 个评分'), {count: number(info.rating_count)}) : i18n('暂无评分')},
            {
                label: [i18n('评论'), api.iconNode('next')],
                value: number(info.comments),
                caption: count(info.unread) ? el('b', 'admin-mobile-tone--danger', fill(i18n('{count} 条未读'), {count: number(info.unread)})) : api.iconNode('bubble'),
                run: function () { run('operation:4', row); }
            },
            {label: i18n('获赞'), value: number(info.likes), caption: api.iconNode('heart')}
        ];
    }

    function verdict(row, page) {
        var updating = Number(row.status) === 1;
        var text = el('div', 'md-reject-reason-body admin-mobile-dev__reason');
        var source = String(row.error_reason == null ? '' : row.error_reason).trim() || i18n('审核未填写具体原因');
        if (page.reason && page.reason.source === source) text.innerHTML = page.reason.html;
        else {
            center.source.markdown(source, function (html) {
                page.reason = {source: source, html: html};
                text.innerHTML = html;
            });
        }
        return ui.group({
            title: updating ? i18n('更新审核未通过') : i18n('审核未通过'),
            className: 'admin-mobile-dev__verdict',
            rows: text,
            note: updating ? i18n('线上版本不受影响。') : ''
        });
    }

    function appPage(page) {
        var row = page.row;
        var now = state(row);
        var next = step(row);
        var info = social(row) || {};
        var demo = center.source.demo(row);
        var offer = next ? {label: next.label, run: function () { run(next.action, row); }} : null;
        market.product(page.head, {
            icon: row.icon,
            name: [
                market.rich('h2', '', row.plugin_name || ''),
                el('p', 'admin-mobile-dev__state', [el('span', tone(now.tone), now.text), version(row) ? ' · ' + version(row) : null])
            ],
            locked: info.private === true,
            offer: offer,
            facts: facts(row)
        });
        page.rest.replaceChildren.apply(page.rest, [
            now.rejected ? verdict(row, page) : null,
            ui.group({rows: [
                ui.row({icon: 'tag', label: i18n('定价'), detail: plan(row), value: price(row), next: true, run: function () { run('operation:0', row); }}),
                ui.row({icon: 'key', label: i18n('授权与私有'), value: info.private === true ? i18n('私有') : (count(info.grants) ? number(info.grants) : ''), next: true, run: function () { run('operation:6', row); }}),
                demo ? link(ui.row({icon: 'globe', label: i18n('线上演示'), href: demo, control: api.iconNode('external', 'admin-mobile-row__next is-external')})) : null
            ]}),
            ui.group({
                title: i18n('简介'),
                aside: button('admin-mobile-market__more', i18n('编辑'), function () { run('operation:5', row); }),
                rows: row.description ? market.rich('p', '', row.description) : el('p', 'is-quiet', i18n('暂无数据'))
            }),
            ui.group({title: i18n('基本信息'), rows: [
                api.listDetail.field({label: i18n('标识'), value: String(row.plugin_key || '-'), copy: String(row.plugin_key || '')}),
                api.listDetail.field({label: i18n('类型'), value: typeText(row)})
            ]})
        ].filter(Boolean));
        // Bold type and line breaks: the store's description is written as text, not as one line
        market.bar(page.sheet.element, {icon: row.icon, title: api.listText.line(row.plugin_name), offer: offer});
    }

    function typeText(row) {
        return typeof _Dict === 'undefined' ? '-' : api.listText.line(_Dict.result('_store_plugin_type', row.type)) || '-';
    }

    function openApp(row) {
        var page = {id: Number(row.id), row: row, head: el('div'), rest: el('div', 'admin-mobile-app admin-mobile-dev__rest')};
        page.sheet = pushed({
            id: 'dev-app',
            title: api.listText.line(row.plugin_name),
            hero: true,
            className: 'admin-mobile-overlay--store',
            content: el('div', '', [page.head, page.rest]),
            onClose: function () { if (center && center.app === page) center.app = null; }
        });
        if (!page.sheet) return;
        center.app = page;
        appPage(page);
    }

    /** The open page follows its app, also when the list no longer has it: resubmitting takes it out of the rejected ones */
    function follow() {
        var page = center.app;
        if (!page) return;
        var row = center.rows().find(function (item) { return Number(item.id) === page.id; });
        if (row) {
            page.row = row;
            appPage(page);
            return;
        }
        center.source.find(page.id).then(function (found) {
            if (!found || !center || center.app !== page) return;
            page.row = found;
            appPage(page);
        });
    }

    /* Earnings */

    function payoutState(item) {
        var known = PAYOUTS[item.status] || PAYOUTS.pending;
        return {text: i18n(known.label), tone: known.tone};
    }

    function payoutRow(item) {
        var now = payoutState(item);
        return ui.row({
            className: 'admin-mobile-dev__payout',
            label: center.earnings.cny(item.amount),
            detail: center.earnings.date(item.create_date),
            value: [el('b', '', item.usdt_net ? center.earnings.usdt(item.usdt_net) : ''), el('small', tone(now.tone), now.text)],
            next: true,
            run: function () { openPayout(item); }
        });
    }

    function openPayout(item) {
        var money = center.earnings;
        var field = api.listDetail.field;
        var now = payoutState(item);
        var proof = money.tronscan(item.tx_url);
        var rows = function (list) { return list.filter(Boolean).map(field); };
        pushed({
            id: 'dev-payout',
            title: i18n('提现'),
            content: el('div', 'admin-mobile-record', [
                el('header', 'admin-mobile-record__hero', [
                    el('strong', 'admin-mobile-record__amount admin-mobile-num', money.cny(item.amount)),
                    el('p', 'admin-mobile-record__state', el('span', tone(now.tone), now.text))
                ]),
                item.status === 'rejected' && item.reason ? ui.group({rows: field({label: i18n('原因'), value: item.reason, stacked: true})}) : null,
                ui.group({rows: rows([
                    item.usdt_net && item.status !== 'rejected' ? {label: i18n('实际到账'), value: money.usdt(item.usdt_net)} : null,
                    item.usdt_gross ? {label: i18n('换算'), value: money.usdt(item.usdt_gross)} : null,
                    item.usdt_fee ? {label: i18n('手续费'), value: money.usdt(item.usdt_fee)} : null,
                    item.rate_applied ? {label: i18n('套用汇率'), value: fill(i18n('1 USDT = ¥{rate}'), {rate: item.rate_applied})} : null
                ])}),
                ui.group({rows: rows([
                    {label: i18n('提现单号'), value: item.trade_no || '-', copy: item.trade_no},
                    item.address || item.address_masked ? {label: i18n('收款地址') + ' · ' + (item.chain || 'TRC20'), value: item.address || item.address_masked, copy: item.address, stacked: true} : null,
                    {label: i18n('申请时间'), value: money.date(item.create_date)},
                    item.handle_date ? {label: i18n('处理时间'), value: money.date(item.handle_date)} : null,
                    item.status === 'paid' && !proof && item.pay_proof ? {label: i18n('凭证'), value: item.pay_proof, copy: item.pay_proof} : null
                ])}),
                proof ? ui.group({rows: link(ui.row({label: i18n('链上交易'), href: proof, link: true, control: api.iconNode('external', 'admin-mobile-row__next is-external')}))}) : null
            ])
        });
    }

    /** Every payout, a page at a time as the end of the list comes into view */
    function openPayouts() {
        var list = el('div', 'admin-mobile-group');
        var foot = el('div', 'admin-mobile-dev__foot');
        var page = 0;
        var watcher = null;
        list.hidden = true;
        var load = function () {
            var wanted = page + 1;
            watcher.disconnect();
            foot.replaceChildren(wanted === 1 ? ghosts(8) : el('div', 'admin-mobile-load-state', el('span', 'admin-mobile-spinner')));
            center.earnings.records(wanted).then(function (result) {
                if (!sheet.element.isConnected) return;
                page = wanted;
                api.ui.append(list, result.list.map(payoutRow));
                list.hidden = !list.childElementCount;
                foot.replaceChildren();
                if (list.hidden) foot.replaceChildren(ui.empty({icon: 'receipt', title: i18n('还没有提现记录')}));
                else if (result.has_more) watcher.observe(foot);
            }, function (error) {
                if (sheet.element.isConnected) foot.replaceChildren(wanted === 1 ? failure(error.msg, load) : wide(i18n('重新加载'), load, true));
            });
        };
        var sheet = pushed({id: 'dev-payouts', title: i18n('提现记录'), content: el('div', '', [list, foot]), onClose: function () { watcher.disconnect(); }});
        watcher = new IntersectionObserver(function (entries) {
            if (entries.some(function (entry) { return entry.isIntersecting; })) load();
        }, {root: sheet.element.querySelector('.admin-mobile-overlay__body'), rootMargin: '0px 0px 240px'});
        load();
    }

    /** Why nothing can be withdrawn right now: one sentence, or none */
    function obstacle(info, money) {
        return {
            paused: i18n('提现暂停受理中，请稍后再来'),
            rate_unavailable: i18n('暂时取不到可靠的汇率，提现暂停受理'),
            below_min: fill(i18n('可提现满 {amount} 才能申请'), {amount: money.cny(info.min_amount)}),
            not_developer: i18n('只有开发者账号可以提现')
        }[info.reason] || '';
    }

    function figure(label, value) {
        return el('div', 'admin-mobile-figs__item', [el('span', '', label), el('strong', value.length > 11 ? 'is-long' : '', value)]);
    }

    function balance(info, money) {
        var why = obstacle(info, money);
        var action = wide(i18n('提现'), function () { money.withdraw('withdraw'); });
        action.disabled = !info.can_withdraw;
        return el('section', 'admin-mobile-section', el('div', 'admin-mobile-group admin-mobile-dev__balance', [
            el('div', '', [
                el('span', '', i18n('可提现')),
                el('strong', 'admin-mobile-num', money.cny(info.withdrawable)),
                action,
                why ? el('p', '', why) : null
            ]),
            el('div', 'admin-mobile-figs', [
                figure(i18n('处理中'), money.cny(info.pending_total)),
                figure(i18n('累计收益'), money.cny(info.earnings_total)),
                figure(i18n('账户余额'), money.cny(info.balance))
            ])
        ]));
    }

    function wallet(info, money) {
        var held = info.wallet;
        var url = held ? money.tronscan(held.url) : '';
        return ui.group({
            title: i18n('收款地址'),
            aside: held ? held.chain || 'TRC20' : '',
            rows: held ? [
                api.listDetail.field({label: '', value: held.address, copy: held.address, stacked: false}),
                url ? link(ui.row({label: i18n('在 TRONSCAN 查看'), href: url, link: true, control: api.iconNode('external', 'admin-mobile-row__next is-external')})) : null
            ] : ui.row({icon: 'link', label: i18n('绑定收款地址'), next: true, run: function () { money.withdraw('bind'); }}),
            note: held ? '' : i18n('绑定后不能自行修改')
        });
    }

    function earningsBody(money) {
        var info = money.info;
        if (!info) return money.status === 'error' ? [failure(money.error, money.reload)] : [el('div', 'admin-mobile-group admin-mobile-dev__blank'), ghosts(3)];
        var records = (info.withdrawals || []).slice(0, 4);
        return [
            info.active ? ui.group({rows: ui.row({
                icon: 'clock',
                label: i18n(info.active.status === 'processing' ? '提现处理中' : '提现待审核'),
                detail: money.cny(info.active.amount) + ' → ' + money.usdt(info.active.usdt_net),
                next: true,
                run: function () { openPayout(info.active); }
            })}) : null,
            balance(info, money),
            wallet(info, money),
            ui.group({
                title: i18n('提现记录'),
                aside: records.length ? button('admin-mobile-market__more', i18n('全部'), openPayouts) : null,
                rows: records.length ? records.map(payoutRow) : ui.empty({icon: 'receipt', title: i18n('还没有提现记录')}),
                note: [
                    i18n('只有插件收益可提现'),
                    fill(i18n('最低 {amount}'), {amount: money.cny(info.min_amount)}),
                    fill(i18n('手续费 {fee}/笔'), {fee: money.usdt(info.fee_usdt)})
                ].join(' · ')
            })
        ].filter(Boolean);
    }

    function openEarnings() {
        if (!center.earnings) return;
        var host = el('div', 'admin-mobile-dev__money');
        center.money = host;
        host.replaceChildren.apply(host, earningsBody(center.earnings));
        pushed({id: 'dev-earnings', title: i18n('收益'), content: host, onClose: function () { if (center && center.money === host) center.money = null; }});
    }

    /* The AI link */

    function aiSetup(ai) {
        var file = ai.client.file;
        var pick = ui.row({label: i18n('选择工具'), value: ai.client.name, next: 'menu', run: function () {
            api.openActions({id: 'dev-ai-client', anchor: pick, actions: ai.clients.map(function (client) {
                return {label: client.name, checked: client.id === ai.client.id, run: function () { ai.choose(client.id); }};
            })});
        }});
        return ui.group({
            title: i18n('复制配置'),
            className: 'admin-mobile-dev__setup',
            rows: [pick, el('div', 'admin-mobile-dev__code', [file ? el('small', '', file) : null, el('p', '', ai.snippet)]), ui.row({label: i18n('复制配置'), icon: 'copy', link: true, run: function () { api.listText.copy(ai.snippet); }})],
            note: ai.hint
        });
    }

    function aiAddress(ai) {
        var shown = center.keyShown === true;
        var eye = button('admin-mobile-dev__eye', api.iconNode(shown ? 'eye-off' : 'eye'), function () {
            center.keyShown = !shown;
            paintAi();
        });
        eye.setAttribute('aria-label', i18n('显示 / 隐藏'));
        var key = api.listDetail.field({label: i18n('秘钥'), value: shown ? ai.key : '•'.repeat(12), copy: ai.key, stacked: shown});
        return ui.group({rows: [
            api.listDetail.field({label: i18n('端点'), value: ai.url, copy: ai.url, stacked: true}),
            el('div', 'admin-mobile-dev__key', [key, eye]),
            ui.row({label: i18n('重置秘钥'), danger: true, run: ai.reset})
        ], note: i18n('秘钥可管理名下插件与本机插件，不涉及资金与账号密码')});
    }

    function aiBody(ai) {
        var claude = ai.claude;
        var plain = !ai.https ? el('section', 'admin-mobile-section', market.callout({tone: 'warning', icon: 'warning', body: i18n('当前为明文 HTTP：秘钥将明文传输，建议仅在可信内网使用；桌面版 / Codex 所需的 --allow-http 已自动写入配置。')})) : null;
        var plugin = claude ? ui.group({rows: ui.row({
            icon: 'bolt',
            label: i18n('Claude 插件'),
            value: claude.connected ? i18n('已接入') : i18n('未接入'),
            next: true,
            run: claude.open
        })}) : null;
        if (!ai.configured) return [
            plain,
            ui.group({rows: ui.empty({icon: 'wand', title: i18n('未配置'), detail: i18n('让 Claude、Cursor 等工具管理插件'), action: {label: i18n('生成访问秘钥'), run: ai.generate}})}),
            plugin
        ].filter(Boolean);
        return [
            ui.group({rows: ui.toggle({label: i18n('启用'), checked: ai.enabled, onChange: function (checked, input) {
                input.checked = ai.enabled;
                ai.toggle();
            }})}),
            plain,
            plugin,
            aiSetup(ai),
            aiAddress(ai)
        ].filter(Boolean);
    }

    function paintAi() {
        if (center.link && center.ai) center.link.replaceChildren.apply(center.link, aiBody(center.ai));
    }

    function openAi() {
        if (!center.ai) return;
        var host = el('div', 'admin-mobile-dev__ai');
        center.link = host;
        center.keyShown = false;
        paintAi();
        pushed({id: 'dev-ai', title: i18n('AI 接入'), content: host, onClose: function () { if (center && center.link === host) center.link = null; }});
    }

    /* Who may use an app */

    function expired(source, grant) {
        return !!grant.expire_date && grant.expire_date < source.today();
    }

    function expiry(source, grant) {
        return grant.expire_date ? fill(i18n(expired(source, grant) ? '已于 {date} 到期' : '到期 {date}'), {date: grant.expire_date}) : i18n('永久');
    }

    function grantState(source, grant) {
        if (Number(grant.status) === 2) return {text: i18n('已撤销'), tone: ''};
        return expired(source, grant) ? {text: i18n('已过期'), tone: 'warning'} : {text: i18n('有效'), tone: ''};
    }

    function server(licence) {
        if (!licence) return '';
        if (!licence.exists) return i18n('授权已不存在');
        return licence.bound ? licence.server_ip || i18n('已绑定服务器') : i18n('未绑定');
    }

    function openGrant(source, grant) {
        var now = grantState(source, grant);
        var revoked = Number(grant.status) === 2;
        var sheet = pushed({
            id: 'dev-licence',
            title: i18n('授权记录'),
            content: el('div', '', [
                ui.group({rows: [
                    {label: i18n('用户名'), value: grant.username || '-', copy: grant.username},
                    {label: i18n('状态'), value: now.text, tone: now.tone},
                    revoked ? null : {label: i18n('期限'), value: expiry(source, grant)},
                    !revoked && server(grant.license) ? {label: i18n('服务器 IP'), value: server(grant.license)} : null,
                    {label: i18n('授权时间'), value: String(grant.create_date || '-').slice(0, 10)},
                    revoked && grant.revoke_date ? {label: i18n('撤销时间'), value: String(grant.revoke_date).slice(0, 10)} : null,
                    grant.note ? {label: i18n('备注'), value: grant.note} : null
                ].filter(Boolean).map(api.listDetail.field)}),
                revoked ? null : ui.group({rows: ui.row({label: i18n('撤销授权'), danger: true, center: true, run: function (event, row) {
                    row.disabled = true;
                    source.revoke(grant).then(function (done) {
                        row.disabled = false;
                        if (done && sheet.element.isConnected) sheet.close();
                    });
                }})})
            ])
        });
    }

    function grantForm(source, onClose) {
        var username = el('input');
        var note = el('input');
        var date = el('input', 'admin-mobile-dev__date');
        username.type = note.type = 'text';
        username.autocomplete = note.autocomplete = 'off';
        username.setAttribute('autocapitalize', 'none');
        username.setAttribute('spellcheck', 'false');
        username.maxLength = source.limits.name;
        note.maxLength = source.limits.note;
        username.placeholder = i18n('对方在应用商店的用户名');
        note.placeholder = i18n('选填');
        date.type = 'date';
        date.min = source.today();
        date.setAttribute('aria-label', i18n('到期日'));
        var chosen = el('span', 'admin-mobile-row__value admin-mobile-num', i18n('请选择'));
        date.addEventListener('input', function () { chosen.textContent = date.value || i18n('请选择'); });
        date.addEventListener('click', function () {
            // Only the little calendar of a desktop browser opens the picker by itself
            try { date.showPicker(); } catch (error) { date.focus(); }
        });
        var field = function (label, input, required) {
            return el('div', 'admin-mobile-field', [el('label', 'admin-mobile-field__label' + (required ? ' required' : ''), label), el('div', 'admin-mobile-field__control', input)]);
        };
        var fields = el('div', 'admin-mobile-fields', [field(i18n('用户名'), username, true), field(i18n('备注'), note)]);
        var until = ui.row({label: i18n('到期日'), control: [chosen, date], next: 'menu'});
        var forever = ui.toggle({label: i18n('永久'), checked: true, onChange: function (checked) {
            until.hidden = checked;
        }});
        until.hidden = true;
        var send = function () {
            source.send({username: username.value, note: note.value, forever: forever.input.checked, date: date.value});
        };
        var sheet = api.openSheet({
            id: 'dev-grant',
            title: i18n('授权给用户'),
            guardUnsaved: true,
            content: el('div', 'admin-mobile-dev__form', [fields, ui.group({rows: [forever, until]})]),
            primary: {label: i18n('确认授权'), run: send},
            onClose: function () {
                mounted.unmount();
                onClose();
            }
        });
        var mounted = api.fields.mount(fields, {onReturn: send});
        return {
            sheet: sheet,
            reject: function (name, text) {
                if (name === 'date') message.error(text);
                else api.fields.setError((name === 'note' ? note : username).closest('.admin-mobile-field'), text);
                (name === 'date' ? date : name === 'note' ? note : username).focus();
            }
        };
    }

    /**
     * source (controller/store/grants.js): {row, limits: {name, note}, today(), state(): {hidden, records, total, page, more, loading, error},
     * toggle() → Promise, load(page), send(values), revoke(grant) → Promise(done), closed()}.
     * Returns what the controller tells the page: {paint, busy(on), reject(field, text), sent, close}
     */
    function openGrants(source) {
        var form = null;
        var foot = el('div', 'admin-mobile-dev__foot');
        var list = el('div', 'admin-mobile-dev__list');
        var start = function () {
            var mine = form = grantForm(source, function () { if (form === mine) form = null; });
        };
        var hidden = ui.toggle({label: i18n('私有模式'), onChange: function () {
            hidden.input.disabled = true;
            source.toggle().then(function () {
                hidden.input.disabled = false;
                paint();
            });
        }});
        var sheet = pushed({
            id: 'dev-grants',
            title: i18n('授权与私有'),
            subtitle: api.listText.line(source.row.plugin_name),
            content: el('div', '', [ui.group({rows: hidden, note: i18n('不在应用商店上架，仅授权或购买过的用户可见、可安装')}), list, foot]),
            actions: [{icon: 'person-plus', label: i18n('授权给用户'), run: start}],
            onClose: function () {
                watcher.disconnect();
                source.closed();
            }
        });
        var watcher = new IntersectionObserver(function (entries) {
            if (!entries.some(function (entry) { return entry.isIntersecting; })) return;
            watcher.disconnect();
            source.load(source.state().page + 1);
        }, {root: sheet.element.querySelector('.admin-mobile-overlay__body'), rootMargin: '0px 0px 240px'});

        function paint() {
            var now = source.state();
            watcher.disconnect();
            if (!hidden.input.disabled) hidden.input.checked = now.hidden === true;
            list.replaceChildren();
            if (now.records.length) list.appendChild(ui.group({
                title: i18n('授权记录'),
                aside: now.total ? number(now.total) : '',
                rows: now.records.map(function (grant) {
                    var status = grantState(source, grant);
                    return ui.row({
                        label: grant.username || '-',
                        detail: [Number(grant.status) === 2 ? '' : expiry(source, grant), grant.note].filter(Boolean).join(' · '),
                        value: el('span', tone(status.tone), status.text),
                        className: Number(grant.status) === 2 ? 'is-quiet' : '',
                        next: true,
                        run: function () { openGrant(source, grant); }
                    });
                })
            }));
            if (now.loading) foot.replaceChildren(now.records.length ? el('div', 'admin-mobile-load-state', el('span', 'admin-mobile-spinner')) : ghosts(3));
            else if (now.error) foot.replaceChildren(now.records.length ? wide(i18n('重新加载'), function () { source.load(now.page + 1); }, true) : failure(now.error, function () { source.load(1); }));
            else if (!now.records.length) foot.replaceChildren(ui.group({rows: ui.empty({icon: 'key', title: i18n('还没有授权记录'), action: {label: i18n('授权给用户'), run: start}})}));
            else {
                foot.replaceChildren();
                if (now.more) watcher.observe(foot);
            }
        }

        paint();
        return {
            paint: paint,
            busy: function (on) {
                if (!form) return;
                if (on) form.sheet.primary.setAttribute('aria-busy', 'true');
                else form.sheet.primary.removeAttribute('aria-busy');
            },
            reject: function (name, text) { if (form) form.reject(name, text); },
            sent: function () { if (form) form.sheet.commit(); },
            close: function () { if (sheet.element.isConnected) sheet.commit(); }
        };
    }

    /* The page this belongs to */

    function chosen(tab) {
        var search = center && center.source.table.search;
        return !!search && String(search.getValue('status') || '') === tab.status && String(search.getValue('audit_review_status') || '') === tab.review;
    }

    function tabs() {
        var counts = center && center.counts;
        return TABS.filter(function (tab) {
            return !tab.optional || (counts && counts[tab.key] > 0) || chosen(tab);
        }).map(function (tab) {
            return {
                label: i18n(tab.label) + (counts && counts[tab.key] > 0 ? ' ' + number(counts[tab.key]) : ''),
                values: {status: tab.status, audit_review_status: tab.review}
            };
        });
    }

    /** The list draws itself again when its table reports a change; new counts are one for the tabs above it */
    function nudge() {
        var table = center.source.table;
        if (!api.isEnabled() || !table.$table || !table.hasEmittedReady || table.isDestroyed) return;
        var event = window.jQuery.Event('admin:table:update');
        event.detail = {table: table, snapshot: table.getMobileSnapshot('counts'), reason: 'counts'};
        table.$table.trigger(event, [event.detail]);
    }

    function place() {
        if (!center || !api.isEnabled()) return;
        center.root.prepend(center.strip, center.none);
        paintStrip();
    }

    function lift() {
        if (!center) return;
        center.strip.remove();
        center.none.remove();
        center.root.classList.remove('is-none');
    }

    /** A link to one of the pages above the list waits until there is something to show */
    function follows(name) {
        if (!center.wanted || center.wanted !== name || !api.isEnabled()) return;
        center.wanted = '';
        if (name === 'ai') openAi();
        else openEarnings();
    }

    /**
     * source: {root, table, social, notices(opener), create(), markdown(text, done(html)), demo(row) → address or '',
     * find(id) → Promise(row or null)}. Returns the page's side of it
     */
    /* Sending a package */

    /** Two lines on what the server packs, the rest behind one row */
    function packing(lines, rules) {
        var section = ui.group({
            rows: ui.row({
                label: i18n('打包规则'),
                next: true,
                run: function () {
                    api.openSheet({
                        id: 'dev-packing',
                        title: i18n('打包规则'),
                        content: ui.group({rows: rules.map(function (rule) { return ui.row({label: rule, wrap: true}); })})
                    });
                }
            }),
            className: 'admin-mobile-dev__packing'
        });
        section.appendChild(el('p', 'admin-mobile-group__note', lines.map(function (line) { return el('span', '', line); })));
        return section;
    }

    function connect(source) {
        // Back restores a cached copy of the page, with the strip of the last visit
        source.root.querySelectorAll(':scope > .admin-mobile-dev__strip, :scope > .admin-mobile-dev__none').forEach(function (node) { node.remove(); });
        var mine = center = {
            source: source,
            root: source.root,
            strip: el('section', 'admin-mobile-group admin-mobile-app__facts admin-mobile-dev__strip'),
            none: el('div', 'admin-mobile-dev__none', ui.group({rows: ui.empty({icon: 'puzzle', title: i18n('还没有插件'), action: {label: i18n('创建插件'), run: source.create}})})),
            counts: null,
            earnings: null,
            ai: null,
            wanted: '',
            rows: function () { return source.table.getData() || []; }
        };
        center.none.hidden = true;
        var on = function (run) { return function (value) { if (center === mine) run(value); }; };
        var mounted = on(place), unmounted = on(lift);
        document.addEventListener('admin:mobile:mount', mounted);
        document.addEventListener('admin:mobile:unmount', unmounted);
        place();
        return {
            counts: on(function (value) {
                center.counts = value || null;
                if (api.isEnabled()) paintStrip();
                nudge();
            }),
            earnings: on(function (value) {
                center.earnings = value;
                if (!api.isEnabled()) return;
                paintStrip();
                if (center.money && value) center.money.replaceChildren.apply(center.money, earningsBody(value));
                follows('earnings');
            }),
            ai: on(function (value) {
                center.ai = value;
                if (!api.isEnabled()) return;
                paintStrip();
                paintAi();
                follows('ai');
            }),
            painted: on(function () {
                if (!api.isEnabled()) return;
                paintStrip();
                follow();
            }),
            open: on(openApp),
            show: on(function (name) {
                center.wanted = name;
                if (name === 'ai' ? center.ai : center.earnings) follows(name);
            }),
            grants: openGrants,
            packing: packing,
            destroy: function () {
                document.removeEventListener('admin:mobile:mount', mounted);
                document.removeEventListener('admin:mobile:unmount', unmounted);
                if (center !== mine) return;
                lift();
                center = null;
            }
        };
    }

    api.registerRecipe({
        id: 'admin-store-developer',
        title: i18n('开发者中心'),
        pageType: 'store-list',
        match: {routes: ['/admin/store/developer'], queryUrls: ['/admin/api/app/developerPlugins']},
        primary: [{field: 'plugin_name', label: i18n('应用名称'), inlineHtml: true}],
        media: {field: 'icon', shape: 'rounded', fallbackIcon: 'puzzle', preview: false},
        status: [],
        metrics: [],
        autoMetrics: false,
        search: {fields: ['keyword'], placeholder: i18n('搜索应用')},
        tabs: 'capsules',
        get segments() { return tabs(); },
        emptyIcon: 'puzzle',
        row: {
            detail: [
                state,
                function (row) {
                    var info = social(row);
                    return info && info.private === true ? i18n('私有') : '';
                }
            ],
            extra: [
                price,
                version,
                function (row) {
                    var score = rating(social(row));
                    return score ? '★ ' + score : '';
                }
            ],
            value: null,
            state: null,
            time: '',
            badge: function (row) {
                var info = social(row);
                return info && count(info.unread) || '';
            },
            control: function (row) {
                var next = step(row);
                return next ? {type: 'button', label: next.label, action: next.action} : null;
            }
        },
        openAction: 'operation:7',
        swipe: false,
        selection: false,
        actions: {
            primary: [{id: 'operation:1', label: i18n('上传安装包'), icon: 'upload'}, {id: 'operation:2', label: i18n('上传更新包'), icon: 'upload'}],
            more: [
                {id: 'operation:0', label: i18n('定价'), icon: 'tag'},
                {id: 'operation:4', label: i18n('评论'), icon: 'bubble'},
                {id: 'operation:5', label: i18n('编辑简介'), icon: 'edit'},
                {id: 'operation:6', label: i18n('授权与私有'), icon: 'key'},
                {id: 'operation:3', label: i18n('查看演示'), icon: 'globe'},
                {id: 'operation:7', label: i18n('详情'), icon: 'info'}
            ],
            toolbar: [{selector: '.developerCreatePlugin', label: i18n('创建插件'), icon: 'plus', role: 'primary'}]
        }
    });

    api.developer = {connect: connect};
}(window, document));
