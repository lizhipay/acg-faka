(function (window) {
    'use strict';

    // What every table of the admin says on a phone, one recipe per table; the list-*.js files read them.
    //   row        the lines of a row: title, detail, value, state, time, badge, icon, control
    //   group      the date a list is split by, total() what such a day adds up to
    //   search     what the search row takes, segments the tabs under it (false: the state goes into the filter sheet, under stateLabel)
    //   swipe, tiles, hero, groups   the gestures of a row and the page behind it
    // Plugins may still describe a table with the older fields (primary, subtitle, status, metrics, details).
    var api = window.AdminMobile;
    if (!api) return;

    /* Values */

    function symbol() {
        var currency = typeof getVar === 'function' ? getVar('CURRENCY') : null;
        return currency && currency.symbol ? String(currency.symbol) : '¥';
    }

    function filled(value) {
        return value !== undefined && value !== null && value !== '-' && String(value).trim() !== '';
    }

    /** ¥1,234.50: two decimals, more only when the amount really has them */
    function money(value) {
        var amount = Number(String(filled(value) ? value : '').replace(/[^\d.\-]/g, ''));
        if (!filled(value) || !Number.isFinite(amount)) return '';
        return (amount < 0 ? '-' : '') + symbol() + Math.abs(amount).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 4});
    }

    function count(value) {
        return (Number(value) || 0).toLocaleString('en-US');
    }

    function percent(value) {
        return Number((Number(value) * 100).toFixed(2)) + '%';
    }

    function on(value) {
        return api.listDetail.isOn(value);
    }

    /** Text people typed: shown to the letter, never read as markup */
    function own(value, tone) {
        return {text: filled(value) ? String(value) : '', literal: true, tone: tone || ''};
    }

    /** Names the shop gives things may carry markup and may have a translation */
    function named(record) {
        var name = record && typeof record === 'object' ? api.listText.line(record.name) : '';
        return name ? api.ui.known(name) : '';
    }

    function username(record) {
        return record && typeof record === 'object' ? own(record.username) : '';
    }

    function skuText(row) {
        var parts = filled(row.race) ? [api.ui.known(String(row.race).trim())] : [];
        var sku = row.sku && typeof row.sku === 'object' ? row.sku : {};
        return parts.concat(Object.keys(sku).filter(function (key) { return filled(sku[key]); }).map(function (key) {
            return api.ui.known(key) + ' ' + api.ui.known(String(sku[key]));
        }));
    }

    /* Building blocks */

    function field(name, label, options) {
        return Object.assign({field: name, label: label}, options);
    }

    function moneyField(name, label, options) {
        return field(name, label, Object.assign({format: function (value, row) { return money(api.listText.raw(row, name)); }}, options));
    }

    /** An amount that is only worth a line when there is one */
    function extraMoney(name, label) {
        return moneyField(name, label, {show: function (row) { return Number(api.listText.raw(row, name)) !== 0; }});
    }

    function literalField(name, label, options) {
        return field(name, label, Object.assign({literal: true}, options));
    }

    function memberField(name, label) {
        return literalField(name, label, {
            format: function (value, row) { return username(row[name]).text; },
            link: function (row) { return row[name] && row[name].id ? '/admin/user/index?view=' + Number(row[name].id) : ''; }
        });
    }

    function media(fields, icon, options) {
        return Object.assign({fields: [].concat(fields), type: 'image', fallbackIcon: icon}, options);
    }

    function portrait(owner) {
        var path = owner ? owner + '.' : '';
        return media(path + 'avatar', 'person', {shape: 'circle', name: path + 'username'});
    }

    function action(id, label, options) {
        return Object.assign({id: id, label: label}, options);
    }

    function copyAction(name, label) {
        return action('copy:' + name, label, {copyField: name, icon: 'copy'});
    }

    function openMember(name) {
        return action('open:member', i18n('查看会员'), {icon: 'person', href: function (row) {
            return row[name] && row[name].id ? '/admin/user/index?view=' + Number(row[name].id) : '';
        }});
    }

    function button(selector, label, options) {
        return Object.assign({selector: selector, label: label}, options);
    }

    var TRADE_NO = /^\d{15,24}$/;
    var EMAIL = /^[^@\s]+@[^@\s]*$/;
    var ADDRESS = /^(?:\d{1,3}\.){1,3}\d{0,3}$|^[\da-f]*:[\da-f:]+$/i;

    var add = api.registerRecipe;

    /* Trade */

    function orderPaid(row) {
        return Number(row.status) === 1;
    }

    function orderDelivery(row) {
        if (!orderPaid(row) || Number(row.refund_status) === 1) return '';
        if (filled(row.shared_error)) return {text: i18n('上游取货失败'), tone: 'danger'};
        return Number(row.delivery_status) === 1 ? {text: i18n('已发货')} : {text: i18n('待发货'), tone: 'warning'};
    }

    function orderPayment(row) {
        if (Number(row.refund_status) === 1) return {text: i18n('已退款')};
        return orderPaid(row) ? {text: i18n('已支付')} : {text: i18n('未支付'), tone: 'danger'};
    }

    /** "3 笔 · ¥560.00": what was paid is left out where nothing was */
    function dayTotal(rows, unit) {
        var paid = rows.reduce(function (sum, row) {
            return sum + (Number(row.status) === 1 && Number(row.refund_status) !== 1 ? Number(row.amount) || 0 : 0);
        }, 0);
        return count(rows.length) + ' ' + unit + (paid ? ' · ' + money(paid) : '');
    }

    add({
        id: 'admin-order',
        title: '商品订单',
        pageType: 'order-list',
        workflow: 'order-management',
        match: {routes: ['/admin/order/index'], queryUrls: ['/admin/api/order/data']},
        media: media('commodity.cover', 'box', {thumbs: true}),
        row: {
            title: function (row) { return named(row.commodity) || i18n('商品已删除或不可用'); },
            detail: [
                function (row) { return username(row.owner) || (filled(row.contact) ? own(row.contact) : i18n('游客')); },
                function (row) { return named(row.pay); },
                function (row) { return Number(row.card_num) > 1 ? '×' + count(row.card_num) : ''; }
            ],
            value: function (row) { return money(row.amount); },
            state: function (row) { return orderDelivery(row) || orderPayment(row); },
            time: 'create_time'
        },
        emptyIcon: 'receipt',
        total: function (rows) { return dayTotal(rows, i18n('单')); },
        search: {placeholder: i18n('订单号、联系方式'), fields: [{name: 'equal-trade_no', test: TRADE_NO}, 'equal-contact']},
        segments: [
            {label: i18n('全部'), state: '', values: {'equal-delivery_status': ''}},
            {label: i18n('待发货'), state: '1', values: {'equal-delivery_status': '0'}},
            {label: i18n('已发货'), state: '1', values: {'equal-delivery_status': '1'}},
            {label: i18n('未支付'), state: '0', values: {'equal-delivery_status': ''}}
        ],
        selection: false,
        swipe: ['copy:trade_no', 'secret:0', 'secret:1', 'secret:2'],
        tiles: ['secret:1', 'secret:0', 'secret:2', 'copy:trade_no', 'open:member', 'widget:0'],
        hero: {state: [orderPayment, orderDelivery]},
        groups: [
            {title: i18n('商品'), fields: [
                field('sku', i18n('类别'), {format: function (value, row) { return skuText(row).join(' · '); }}),
                field('card_num', i18n('数量'), {format: function (value, row) { return count(row.card_num); }}),
                field('commodity.delivery_way', i18n('发货方式')),
                field('user', i18n('商家'), {format: function (value, row) { return username(row.user || row.substation_user).text || i18n('主站'); }}),
                literalField('card.secret', i18n('预选卡密'), {copy: true}),
                literalField('coupon.code', i18n('优惠券'), {copy: true})
            ]},
            {title: i18n('付款'), fields: [
                field('pay', i18n('支付方式'), {format: function (value, row) { return named(row.pay); }}),
                extraMoney('pay_cost', i18n('手续费')),
                extraMoney('rent', i18n('成本')),
                extraMoney('rebate', i18n('佣金')),
                literalField('promote', i18n('推广人'), {format: function (value, row) { return username(row.promote).text; }}),
                extraMoney('divide_amount', i18n('分成')),
                moneyField('refund_amount', i18n('退款金额'), {show: function (row) { return Number(row.refund_status) === 1; }}),
                field('refund_time', i18n('退款时间'))
            ]},
            {title: i18n('买家'), fields: [
                memberField('owner', i18n('会员')),
                literalField('contact', i18n('联系方式'), {copy: true}),
                literalField('password', i18n('查询密码'), {copy: true}),
                'create_ip',
                'create_device'
            ]},
            {title: i18n('订单'), fields: [
                field('trade_no', i18n('订单号'), {literal: true, copy: true}),
                field('create_time', i18n('下单时间')),
                field('pay_time', i18n('支付时间')),
                literalField('shared_error', i18n('错误原因'), {wrap: true, tone: 'danger'})
            ]}
        ],
        recordDetailExclude: ['commodity', 'status', 'delivery_status'],
        actions: {
            primary: [action('secret:0', i18n('查看卡密'), {icon: 'key'})],
            more: [
                action('secret:1', i18n('手动发货'), {icon: 'box', tone: 'work'}),
                action('secret:2', i18n('重新取货'), {icon: 'refresh', tone: 'work'}),
                copyAction('trade_no', i18n('复制订单号')),
                openMember('owner'),
                action('widget:0', i18n('控件信息'), {icon: 'list'}),
                action('open:commodity', i18n('查看商品'), {icon: 'box', href: function (row) {
                    return row.commodity && row.commodity.id ? '/admin/commodity/index?view=' + Number(row.commodity.id) : '';
                }}),
                action('refund:1', i18n('查看退款'), {icon: 'undo'}),
                action('refund:0', i18n('退款到会员余额'), {icon: 'undo', danger: true})
            ],
            toolbar: [
                button('.btn-app-export', i18n('导出订单'), {icon: 'upload'}),
                button('.clear', i18n('清理订单'), {
                    icon: 'trash',
                    danger: true,
                    confirm: {title: '清理未支付订单？', message: i18n('删除 30 分钟前仍未支付的订单，不可恢复。'), confirmText: i18n('清理')}
                })
            ]
        }
    });

    // 'operation:0' opens the page of controller/trade/commodity-drawer.js; the other buttons exist on the phone only
    function commodityStock(row) {
        if (Number(row.shared_id) > 0) return named(row.shared);
        var stock = Number(row.delivery_way) === 0 ? row.card_count : row.stock;
        if (!filled(stock) || !Number.isFinite(Number(stock))) return '';
        if (Number(stock) < 1) return {text: i18n('缺货'), tone: 'warning'};
        var out = Number(row.sku_out_count) || 0;
        if (out < 1) return i18n('库存') + ' ' + count(stock);
        return {text: out >= Number(row.sku_combo_count) ? i18n('全部规格缺货') : out + ' ' + i18n('个规格缺货'), tone: 'warning'};
    }

    add({
        id: 'admin-commodity',
        title: '商品管理',
        pageType: 'catalog-list',
        workflow: 'commodity-management',
        match: {routes: ['/admin/commodity/index'], queryUrls: ['/admin/api/commodity/data']},
        media: media('cover', 'box', {thumbs: true}),
        row: {
            title: function (row) { return api.listText.line(row.name); },
            detail: [commodityStock, function (row) { return named(row.category); }],
            value: function (row) { return money(row.price); },
            state: function (row) {
                if (Number(row.ban) === 1) return {text: i18n('平台下架'), tone: 'danger'};
                if (Number(row.status) !== 1) return i18n('已下架');
                return Number(row.order_today_amount) > 0 ? i18n('今日') + ' ' + money(row.order_today_amount) : '';
            },
            time: ''
        },
        emptyIcon: 'box',
        openAction: 'operation:0',
        swipe: ['operation:1', 'operation:2', 'operation:3'],
        actions: {
            primary: [action('operation:0', i18n('查看商品详情'), {icon: 'eye'})],
            more: [
                action('operation:1', i18n('编辑商品'), {icon: 'edit'}),
                action('operation:2', i18n('添加卡密'), {icon: 'key', tone: 'work'}),
                action('share_url:0', i18n('复制推广链接'), {icon: 'link'}),
                action('operation:3', i18n('删除商品'), {danger: true})
            ],
            batch: [
                button('.listed', i18n('上架'), {icon: 'up'}),
                button('.delist', i18n('下架'), {icon: 'down'}),
                button('.handle', i18n('批量设置'), {icon: 'sliders'}),
                button('.btn-app-del', i18n('删除'), {danger: true})
            ],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('新增商品'), {role: 'primary'})]
        }
    });

    add({
        id: 'admin-category',
        title: '分类管理',
        pageType: 'tree-list',
        workflow: 'category-management',
        match: {routes: ['/admin/category/index'], queryUrls: ['/admin/api/category/data']},
        media: media('icon', 'folder', {thumbs: true}),
        row: {
            title: function (row) { return api.listText.line(row.name); },
            detail: [
                function (row) { return Number(row.hide) === 1 ? i18n('已隐藏') : ''; },
                function (row) { return username(row.owner); }
            ],
            value: null,
            state: null,
            time: '',
            control: {type: 'switch', field: 'status', label: i18n('启用')}
        },
        emptyIcon: 'folder',
        swipe: ['operation:0', 'share_url:0', 'operation:1'],
        groups: [
            {fields: [field('status', i18n('启用')), field('hide', i18n('隐藏'))]},
            {fields: [
                field('sort', i18n('排序')),
                literalField('owner', i18n('创建者'), {format: function (value, row) { return username(row.owner).text || i18n('主站'); }}),
                field('create_time', i18n('创建时间'))
            ]}
        ],
        recordDetailExclude: ['name', '_drag'],
        actions: {
            primary: [action('operation:0', i18n('编辑分类'), {icon: 'edit'})],
            more: [action('share_url:0', i18n('复制推广链接'), {icon: 'link'}), action('operation:1', i18n('删除分类'), {danger: true})],
            batch: [
                button('.start', i18n('启用')),
                button('.stop', i18n('停用'), {danger: false}),
                button('.btn-app-del', i18n('删除'), {danger: true})
            ],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('新增分类'), {role: 'primary'})]
        }
    });

    function cardFile(row) {
        return row.file && typeof row.file === 'object' ? row.file : null;
    }

    function cardState(row) {
        var status = Number(row.status);
        if (status === 2) return {text: i18n('已锁定'), tone: 'warning'};
        return status === 1 ? i18n('已出售') : i18n('未出售');
    }

    add({
        id: 'admin-card',
        title: '卡密管理',
        pageType: 'inventory-list',
        workflow: 'card-inventory',
        match: {routes: ['/admin/card/index'], queryUrls: ['/admin/api/card/data']},
        media: media('commodity.cover', 'key'),
        row: {
            title: function (row) { return own(cardFile(row) ? cardFile(row).name : row.secret); },
            detail: [
                function (row) { return named(row.commodity) || i18n('商品已删除或不可用'); },
                function (row) { return skuText(row).join(' '); }
            ],
            value: null,
            state: cardState,
            time: 'create_time'
        },
        emptyIcon: 'key',
        search: {placeholder: i18n('卡密内容'), fields: ['search-secret']},
        swipe: ['copy:secret', 'operation:1', 'operation:2', 'operation:3'],
        tiles: ['copy:secret', 'operation:0', 'operation:1', 'operation:2'],
        hero: {title: function (row) { return named(row.commodity) || i18n('商品已删除或不可用'); }},
        groups: [
            {title: i18n('卡密'), fields: [
                literalField('secret', i18n('卡密内容'), {
                    copy: true,
                    copyValue: function (row) { return row.secret; },
                    wrap: true,
                    format: function (value, row) { return cardFile(row) ? cardFile(row).name : row.secret; }
                }),
                field('race', i18n('类别'), {format: function (value, row) { return skuText(row).join(' · '); }}),
                field('draft', i18n('预选信息')),
                extraMoney('draft_premium', i18n('独立加价')),
                extraMoney('cost', i18n('预选成本')),
                literalField('note', i18n('备注'))
            ]},
            {title: i18n('记录'), fields: [
                literalField('create_time', i18n('创建时间')),
                field('purchase_time', i18n('出售时间')),
                literalField('order.trade_no', i18n('订单号'), {link: function (row) {
                    return row.order && filled(row.order.trade_no) ? '/admin/order/index?trade_no=' + encodeURIComponent(row.order.trade_no) : '';
                }}),
                literalField('owner', i18n('所属者'), {format: function (value, row) { return username(row.owner).text; }})
            ]}
        ],
        recordDetailExclude: ['commodity', 'status', 'sku'],
        actions: {
            primary: [copyAction('secret', i18n('复制卡密')), action('operation:0', i18n('编辑卡密'), {icon: 'edit'})],
            more: [
                action('operation:1', i18n('锁定卡密'), {icon: 'lock', tone: 'work', confirm: {title: '锁定这张卡密？', message: i18n('锁定后不再出售。'), confirmText: i18n('锁定')}}),
                action('operation:2', i18n('解锁卡密'), {icon: 'unlock', tone: 'work', confirm: {title: '解锁这张卡密？', message: i18n('解锁后恢复出售。'), confirmText: i18n('解锁')}}),
                action('operation:3', i18n('删除卡密'), {danger: true})
            ],
            batch: [
                button('.btn-app-lock', i18n('锁定')),
                button('.btn-app-unlock', i18n('解锁')),
                button('.btn-app-sell', i18n('标记已出售'), {danger: false}),
                button('.btn-app-del', i18n('删除'), {danger: true})
            ],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('导入卡密'), {role: 'primary'}), button('.btn-app-export', i18n('导出卡密'), {icon: 'upload'})]
        }
    });

    function couponWorth(row) {
        if (Number(row.mode) !== 1) return money(row.money);
        // The shop keeps the share taken off. Chinese counts what is left in tenths, other languages the percentage off
        var unit = i18n('折');
        var off = Number(row.money);
        if (unit === '折') return Math.round((1 - off) * 1000) / 100 + ' ' + unit;
        return Math.round(off * 10000) / 100 + (unit.charAt(0) === '%' ? '' : '%') + unit;
    }

    function couponScope(row) {
        if (row.commodity) return named(row.commodity);
        if (Number(row.commodity_id) > 0) return i18n('商品已删除或不可用');
        if (row.category) return named(row.category);
        return Number(row.category_id) > 0 ? i18n('商品分类已删除或不可用') : i18n('全场通用');
    }

    add({
        id: 'admin-coupon',
        title: '优惠券',
        pageType: 'list',
        match: {routes: ['/admin/coupon/index'], queryUrls: ['/admin/api/coupon/data']},
        media: media('commodity.cover', 'coupon'),
        row: {
            title: function (row) { return own(row.code); },
            detail: [couponScope, function (row) { return Number(row.life) > 1 ? i18n('剩余') + ' ' + count(row.life) + ' ' + i18n('次') : ''; }],
            value: couponWorth,
            state: function (row) {
                var status = Number(row.status);
                if (status === 2) return {text: i18n('已锁定'), tone: 'warning'};
                if (status === 1) return i18n('已失效');
                return filled(row.expire_time) ? '' : i18n('永久');
            },
            time: 'expire_time'
        },
        emptyIcon: 'coupon',
        search: {placeholder: i18n('券码'), fields: ['equal-code']},
        swipe: ['copy:code', 'operation:0', 'operation:1', 'operation:2'],
        tiles: ['copy:code', 'operation:0', 'operation:1'],
        hero: {
            amount: couponWorth,
            state: function (row) { return [i18n('正常使用'), i18n('已失效'), {text: i18n('已锁定'), tone: 'warning'}][Number(row.status)]; }
        },
        groups: [
            {title: i18n('抵扣范围'), fields: [
                field('commodity', i18n('商品'), {format: function (value, row) { return couponScope(row); }}),
                field('race', i18n('类别'), {format: function (value, row) { return skuText(row).join(' · '); }})
            ]},
            {title: i18n('记录'), fields: [
                field('life', i18n('剩余次数')),
                field('use_life', i18n('已使用次数')),
                field('expire_time', i18n('到期时间'), {format: function (value, row) { return filled(row.expire_time) ? row.expire_time : i18n('永久'); }}),
                field('create_time', i18n('创建时间')),
                field('service_time', i18n('最后使用时间')),
                literalField('trade_no', i18n('最后使用订单号'), {link: function (row) {
                    return filled(row.trade_no) ? '/admin/order/index?trade_no=' + encodeURIComponent(row.trade_no) : '';
                }}),
                literalField('owner', i18n('所属者'), {format: function (value, row) { return username(row.owner).text || i18n('主站'); }}),
                literalField('note', i18n('备注'))
            ]}
        ],
        recordDetailExclude: ['code', 'mode', 'money', 'status'],
        actions: {
            primary: [copyAction('code', i18n('复制券码'))],
            more: [
                action('operation:0', i18n('锁定'), {icon: 'lock', tone: 'work', confirm: {title: '锁定这张优惠券？', message: i18n('锁定后暂停使用。'), confirmText: i18n('锁定')}}),
                action('operation:1', i18n('解锁'), {icon: 'unlock', tone: 'work', confirm: {title: '解锁这张优惠券？', message: i18n('解锁后恢复使用。'), confirmText: i18n('解锁')}}),
                action('operation:2', i18n('删除优惠券'), {danger: true})
            ],
            batch: [
                button('.btn-app-lock', i18n('锁定')),
                button('.btn-app-unlock', i18n('解锁')),
                button('.btn-app-del', i18n('删除'), {danger: true})
            ],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('生成优惠券'), {role: 'primary'}), button('.btn-app-export', i18n('导出优惠券'), {icon: 'upload'})]
        }
    });

    /* Members and their money */

    // 'operation:0' opens the page of controller/user/drawer.js; the other buttons exist on the phone only
    add({
        id: 'admin-user',
        title: '会员管理',
        pageType: 'list',
        workflow: 'user-management',
        match: {routes: ['/admin/user/index'], queryUrls: ['/admin/api/user/data']},
        media: portrait(''),
        row: {
            title: function (row) { return own(row.username); },
            detail: [function (row) { return named(row.group); }, function (row) { return named(row.business_level); }],
            value: function (row) { return money(row.balance); },
            state: function (row) { return Number(row.status) === 0 ? {text: i18n('已禁用'), tone: 'danger'} : ''; },
            time: 'login_time'
        },
        stateOptions: [{value: '', label: '全部'}, {value: 1, label: '正常'}, {value: 0, label: '已禁用'}],
        emptyIcon: 'people',
        search: {placeholder: i18n('用户名、UID、邮箱、手机号'), fields: [
            {name: 'equal-id', test: /^\d{1,7}$/},
            {name: 'equal-phone', test: /^\+?\d{8,15}$/},
            {name: 'equal-email', test: EMAIL},
            'search-username'
        ]},
        openAction: 'operation:0',
        swipe: ['operation:1', 'operation:4', 'operation:5', 'operation:6'],
        actions: {
            primary: [action('operation:0', i18n('查看会员详情'), {icon: 'person'})],
            more: [
                action('operation:1', i18n('余额充值'), {icon: 'wallet'}),
                action('operation:2', i18n('编辑会员'), {icon: 'edit'}),
                action('operation:3', i18n('修改会员等级'), {icon: 'crown'}),
                copyAction('username', i18n('复制用户名')),
                action('operation:4', i18n('禁用'), {icon: 'block', tone: 'work', danger: false}),
                action('operation:5', i18n('启用'), {icon: 'check-circle', tone: 'work'}),
                action('operation:6', i18n('删除会员'), {danger: true})
            ],
            batch: [
                button('.handle', i18n('批量修改会员等级'), {icon: 'crown', short: i18n('会员等级')}),
                button('.btn-app-del', i18n('删除'), {danger: true})
            ]
        }
    });

    add({
        id: 'admin-user-log',
        title: '安全日志',
        pageType: 'audit-list',
        match: {queryUrls: ['/admin/api/user/log']},
        media: false,
        row: {
            title: 'action',
            detail: [function (row) { return own(row.content); }, function (row) { return own(row.create_ip); }],
            value: null,
            state: function (row) { return Number(row.risk) === 1 ? {text: i18n('风险较高'), tone: 'danger'} : ''; },
            time: 'create_time'
        },
        emptyIcon: 'shield',
        search: {placeholder: i18n('详情'), fields: [{name: 'equal-create_ip', test: ADDRESS}, 'search-content']},
        hero: {state: function (row) { return Number(row.risk) === 1 ? {text: i18n('风险较高'), tone: 'danger'} : i18n('无风险'); }},
        groups: [{fields: [
            literalField('content', i18n('详情'), {wrap: true}),
            field('create_time', i18n('时间')),
            literalField('create_ip', 'IP', {copy: true}),
            literalField('ua', i18n('浏览器'), {wrap: true})
        ]}],
        recordDetailExclude: ['action', 'risk'],
        selection: false,
        actions: {}
    });

    add({
        id: 'admin-recharge-order',
        title: '充值订单',
        pageType: 'order-list',
        match: {routes: ['/admin/recharge/order'], queryUrls: ['/admin/api/rechargeOrder/data']},
        media: media('pay', 'wallet', {type: 'payment', preview: false}),
        row: {
            title: function (row) { return username(row.user) || i18n('未知会员'); },
            detail: function (row) { return named(row.pay); },
            value: function (row) { return money(row.amount); },
            state: orderPayment,
            time: 'create_time'
        },
        emptyIcon: 'wallet',
        total: function (rows) { return dayTotal(rows, i18n('笔')); },
        search: {placeholder: i18n('订单号'), fields: ['equal-trade_no']},
        selection: false,
        swipe: ['copy:trade_no', 'operation:0'],
        tiles: ['operation:0', 'copy:trade_no', 'open:member'],
        groups: [
            {title: i18n('付款'), fields: [
                literalField('trade_no', i18n('订单号'), {copy: true}),
                field('pay', i18n('支付方式'), {format: function (value, row) { return named(row.pay); }}),
                extraMoney('pay_cost', i18n('手续费')),
                field('create_time', i18n('下单时间')),
                field('pay_time', i18n('支付时间'))
            ]},
            {title: i18n('买家'), fields: [
                memberField('user', i18n('会员')),
                literalField('create_ip', i18n('客户IP'), {copy: true})
            ]}
        ],
        recordDetailExclude: ['amount', 'status'],
        actions: {
            primary: [action('operation:0', i18n('补单'), {icon: 'check-circle', tone: 'work'})],
            more: [copyAction('trade_no', i18n('复制订单号')), openMember('user')],
            toolbar: [button('.btn-app-export', i18n('导出充值订单'), {icon: 'upload'}), button('.clear', i18n('清理记录'), {icon: 'trash', danger: true})]
        }
    });

    function billAmount(row) {
        var spent = Number(row.type) === 0;
        var value = Number(row.currency) === 1 ? count(row.amount) : money(row.amount);
        return (spent ? '-' : '+') + value;
    }

    add({
        id: 'admin-user-bill',
        title: '账单管理',
        pageType: 'order-list',
        match: {routes: ['/admin/user/bill'], queryUrls: ['/admin/api/bill/data']},
        media: portrait('owner'),
        row: {
            title: function (row) { return api.listText.line(row.log); },
            detail: [function (row) { return username(row.owner) || i18n('未知会员'); }, function (row) { return Number(row.currency) === 1 ? i18n('硬币') : ''; }],
            value: billAmount,
            state: null,
            time: 'create_time'
        },
        emptyIcon: 'list',
        search: {placeholder: i18n('交易信息'), fields: ['search-log']},
        selection: false,
        swipe: ['open:member'],
        tiles: ['open:member'],
        hero: {state: function (row) { return Number(row.type) === 0 ? i18n('支出') : i18n('收入'); }},
        groups: [{fields: [
            memberField('owner', i18n('会员')),
            field('currency', i18n('货币类型')),
            field('balance', i18n('账户余额'), {format: function (value, row) { return Number(row.currency) === 1 ? count(row.balance) : money(row.balance); }}),
            field('create_time', i18n('交易时间'))
        ]}],
        recordDetailExclude: ['log', 'amount', 'type'],
        actions: {more: [openMember('owner')]}
    });

    function cashAccount(row) {
        var user = row.user || {};
        return {0: user.alipay, 3: user.wallet_address}[Number(row.card)] || '';
    }

    function cashState(row) {
        return [{text: i18n('等待处理'), tone: 'warning'}, i18n('成功'), {text: i18n('失败'), tone: 'danger'}, i18n('冻结期')][Number(row.status)];
    }

    add({
        id: 'admin-cash',
        title: '提现管理',
        pageType: 'list',
        workflow: 'cash-review',
        match: {routes: ['/admin/cash/index'], queryUrls: ['/admin/api/cash/data']},
        media: portrait('user'),
        row: {
            title: function (row) { return username(row.user) || i18n('未知会员'); },
            detail: ['card', 'type'],
            value: function (row) { return money(row.amount); },
            state: cashState,
            time: 'create_time'
        },
        emptyIcon: 'wallet',
        swipe: ['open:member', 'operation:0', 'operation:1'],
        tiles: ['operation:0', 'open:member'],
        hero: {state: cashState},
        groups: [
            {title: i18n('收款'), fields: [
                field('card', i18n('收款方式'), {copy: false}),
                literalField('user.nicename', i18n('收款人'), {copy: true}),
                literalField('__account', i18n('收款账号'), {copy: true, format: function (value, row) { return cashAccount(row); }}),
                extraMoney('cost', i18n('手续费')),
                field('type', i18n('结算类型'))
            ]},
            {title: i18n('记录'), fields: [
                memberField('user', i18n('会员')),
                field('create_time', i18n('提交时间')),
                field('arrive_time', i18n('处理时间')),
                literalField('message', i18n('处理信息'), {wrap: true})
            ]}
        ],
        recordDetailExclude: ['amount', 'status'],
        actions: {
            primary: [action('operation:0', i18n('打款'), {icon: 'check-circle', tone: 'work'})],
            more: [openMember('user'), action('operation:1', i18n('驳回'), {icon: 'close-circle', danger: true})],
            toolbar: [button('.settlement', i18n('一键自动结算'), {icon: 'bolt', danger: false})]
        }
    });

    add({
        id: 'admin-user-group',
        title: '会员等级',
        tab: '会员等级',
        pageType: 'segmented-list',
        workflow: 'group-management',
        match: {routes: ['/admin/user/group'], queryUrls: ['/admin/api/group/data']},
        media: media('icon', 'crown', {preview: false}),
        row: {
            title: named,
            detail: function (row) { return i18n('需累计元气') + ' ' + count(row.recharge); },
            value: null,
            state: null,
            time: '',
            control: {type: 'next'}
        },
        emptyIcon: 'crown',
        search: false,
        groups: [{fields: [field('recharge', i18n('累计元气'), {format: function (value, row) { return count(row.recharge); }})]}],
        recordDetailExclude: ['name'],
        actions: {
            primary: [action('operation:0', i18n('编辑'), {icon: 'edit'})],
            more: [action('operation:1', i18n('删除'), {danger: true})],
            toolbar: [button('.btn-group-create', i18n('新增会员等级'), {role: 'primary'})]
        }
    });

    add({
        id: 'admin-commodity-group',
        title: '商品分组',
        tab: '商品分组',
        pageType: 'segmented-list',
        workflow: 'group-management',
        match: {queryUrls: ['/admin/api/commodityGroup/data']},
        media: media([], 'folder'),
        row: {
            title: named,
            detail: function (row) { return count((row.commodity_list || []).length) + ' ' + i18n('个商品'); },
            value: null,
            state: null,
            time: '',
            control: {type: 'next'}
        },
        emptyIcon: 'folder',
        search: false,
        groups: [{fields: [field('count', i18n('商品'))]}],
        recordDetailExclude: ['name'],
        actions: {
            primary: [action('operation:0', i18n('设置'), {icon: 'gear'})],
            more: [action('operation:1', i18n('删除'), {danger: true})],
            toolbar: [button('.btn-commodity-group-create', i18n('新增商品分组'), {role: 'primary'})]
        }
    });

    add({
        id: 'admin-business-level',
        title: '商户等级',
        pageType: 'list',
        match: {routes: ['/admin/user/businessLevel'], queryUrls: ['/admin/api/businessLevel/data']},
        media: media('icon', 'store', {preview: false}),
        row: {
            title: named,
            detail: [
                function (row) { return on(row.supplier) ? i18n('供货权限') : ''; },
                function (row) { return on(row.substation) ? i18n('分站权限') : ''; },
                function (row) { return on(row.top_domain) ? i18n('独立域名') : ''; }
            ],
            value: function (row) { return money(row.price); },
            state: null,
            time: '',
            control: {type: 'next'}
        },
        emptyIcon: 'store',
        search: false,
        hero: {amount: function (row) { return money(row.price); }, state: function (row) { return i18n('供货手续费') + ' ' + percent(row.cost); }},
        groups: [{fields: [field('supplier', i18n('供货权限')), field('substation', i18n('分站权限')), field('top_domain', i18n('绑定独立域名'))]}],
        recordDetailExclude: ['name', 'price', 'cost'],
        actions: {
            primary: [action('operation:0', i18n('编辑等级'), {icon: 'edit'})],
            more: [action('operation:1', i18n('删除等级'), {danger: true})],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('新增等级'), {role: 'primary'})]
        }
    });

    add({
        id: 'admin-ticket',
        title: '工单管理',
        pageType: 'list',
        workflow: 'ticket-management',
        match: {routes: ['/admin/ticket/index'], queryUrls: ['/admin/api/ticket/data']},
        media: portrait('user'),
        row: {
            title: function (row) { return own(row.title); },
            detail: [function (row) { return username(row.user) || i18n('未知会员'); }, function (row) { return own(row.last_message_excerpt); }],
            value: null,
            state: function (row) {
                return [{text: i18n('待客服'), tone: 'warning'}, i18n('等待用户'), i18n('已解决'), i18n('已关闭')][Number(row.status)];
            },
            time: 'last_message_time',
            badge: function (row) { return Number(row.manage_unread) || null; },
            mail: true
        },
        emptyIcon: 'bubble',
        search: {placeholder: i18n('工单号或标题'), fields: ['keyword']},
        segments: {controls: '.md-ticket-state-tabs [role="tab"]'},
        openAction: 'operation:0',
        swipe: ['operation:0', 'operation:1'],
        actions: {
            primary: [action('operation:0', i18n('查看工单'), {icon: 'chat'})],
            more: [action('operation:1', i18n('删除'), {danger: true})]
        }
    });

    add({
        id: 'admin-message',
        title: '消息管理',
        pageType: 'list',
        workflow: 'message-management',
        match: {routes: ['/admin/message/index'], queryUrls: ['/admin/api/message/data']},
        media: media([], 'mail', {icon: function (row) { return ['people', 'crown', 'person'][Number(row.audience_type)] || 'mail'; }}),
        row: {
            title: function (row) { return own(row.title); },
            detail: [
                function (row) { return Number(row.audience_type) === 0 ? i18n('全部正常会员') : own(row.audience_name); },
                function (row) { return Number(row.audience_type) === 2 ? '' : count(row.recipient_count) + ' ' + i18n('人'); }
            ],
            value: null,
            state: null,
            time: 'create_time',
            mail: true
        },
        emptyIcon: 'mail',
        search: {placeholder: i18n('消息标题'), fields: ['keyword']},
        swipe: ['operation:0', 'operation:1', 'operation:2'],
        tiles: ['operation:0', 'operation:1'],
        hero: {note: function (row) { return own(row.summary); }},
        groups: [
            {fields: [
                literalField('audience_type', i18n('接收范围'), {format: function (value, row) {
                    return Number(row.audience_type) === 0 ? i18n('全部正常会员') : row.audience_name;
                }}),
                field('recipient_count', i18n('接收人数'), {format: function (value, row) { return count(row.recipient_count); }}),
                literalField('jump_url', i18n('跳转地址'), {copy: true, wrap: true})
            ]},
            {fields: [
                field('create_time', i18n('发送时间'), {format: function (value, row) { return row.create_time; }}),
                literalField('manage_name', i18n('管理员')),
                field('update_time', i18n('更新时间'), {show: function (row) { return filled(row.update_time) && row.update_time !== row.create_time; }}),
                literalField('update_manage_name', i18n('更新人'), {show: function (row) { return filled(row.update_manage_name) && row.update_manage_name !== row.manage_name; }})
            ]}
        ],
        recordDetailExclude: ['title'],
        actions: {
            primary: [action('operation:0', i18n('查看'), {icon: 'eye'})],
            more: [action('operation:1', i18n('编辑'), {icon: 'edit'}), action('operation:2', i18n('删除'), {danger: true})],
            toolbar: [button('.btn-message-create', i18n('发送消息'), {role: 'primary', icon: 'compose'})]
        }
    });

    /* Member levels inside other forms */

    add({
        id: 'admin-category-group-visibility',
        title: '会员等级显示',
        pageType: 'list',
        match: {tableIds: ['category-group-table']},
        media: media('icon', 'crown', {preview: false}),
        row: {title: named, detail: [], value: null, state: null, time: '', control: {type: 'switch', field: 'show', label: i18n('显示')}},
        search: false,
        staticCard: true,
        actions: {}
    });

    add({
        id: 'admin-commodity-group-pricing',
        title: '会员等级价格',
        pageType: 'list',
        match: {tableIds: ['commodity-group-table']},
        media: media('icon', 'crown', {preview: false}),
        row: {
            title: named,
            detail: function (row) { return on(row.show) ? i18n('绝对显示') : ''; },
            value: function (row) { return money(row.amount); },
            state: null,
            time: '',
            control: {type: 'next'}
        },
        search: false,
        hero: {state: null},
        groups: [{fields: [field('amount', i18n('自定义单价')), field('show', i18n('绝对显示'))]}],
        recordDetailExclude: ['name'],
        swipe: ['operation:0'],
        actions: {primary: [action('operation:0', i18n('配置参数'), {icon: 'gear'})]}
    });

    add({
        id: 'admin-price-template-levels',
        title: '会员等级加价',
        pageType: 'list',
        match: {tableIds: ['tpl-group-table']},
        media: media('icon', 'crown', {preview: false}),
        row: {
            title: named,
            detail: [],
            value: function (row) { return filled(row.rule_value) ? markup(row.rule_type, row.rule_value) : ''; },
            state: null,
            time: '',
            control: {type: 'next'}
        },
        search: false,
        hero: {state: null},
        groups: [{fields: [field('rule_type', i18n('加价方式')), field('rule_value', i18n('加价值'))]}],
        recordDetailExclude: ['name'],
        actions: {}
    });

    add({
        id: 'admin-group-discount-config',
        title: '商品分组折扣',
        pageType: 'list',
        match: {tableIds: ['discount-config-table']},
        media: media([], 'folder'),
        row: {
            title: named,
            detail: [],
            value: function (row) { return filled(row.value) ? String(row.value).trim() + '%' : ''; },
            state: null,
            time: '',
            control: {type: 'next'}
        },
        search: false,
        openInlineField: 'value',
        actions: {}
    });

    add({
        id: 'admin-commodity-group-choice',
        title: '分组商品',
        pageType: 'catalog-list',
        match: {queryUrlPrefixes: [/^\/admin\/api\/commodityGroup\/list(?:\?|$)/], tableIds: ['commodity-table']},
        media: false,
        row: {title: function (row) { return api.listText.line(row.name); }, detail: [], value: null, state: null, time: ''},
        tree: true,
        selectionPersistent: true,
        actions: {}
    });

    /* Shop */

    // On and off are the page's own start and stop buttons, so its confirmation and permission checks stay in force
    function pluginSwitch(row) {
        return row.PLUGIN_CONFIG ? {type: 'switch', label: i18n('启用'), checked: Number(row.PLUGIN_CONFIG.STATUS) === 1, on: 'operation:1', off: 'operation:0'} : null;
    }

    function updateButton(action) {
        return {type: 'button', label: i18n('更新'), action: action};
    }

    function version(value) {
        return filled(value) ? 'v' + String(value).trim().replace(/^v/i, '') : '';
    }

    function author(value) {
        return filled(value) && value !== '#' ? api.listText.line(value) : '';
    }

    function newVersion(value) {
        return filled(value) ? i18n('发现新版本：v') + String(value).trim().replace(/^v/i, '') : '';
    }

    add({
        id: 'admin-plugin',
        title: '通用插件',
        pageType: 'catalog-list',
        workflow: 'plugin-management',
        match: {routes: ['/admin/plugin/index'], queryUrls: ['/admin/api/plugin/getPlugins']},
        media: media('icon', 'puzzle', {preview: false}),
        row: {
            title: function (row) { return api.listText.line(row.NAME) || row.id; },
            detail: [function (row) { return version(row.VERSION); }, function (row) { return author(row.AUTHOR); }],
            value: null,
            state: null,
            time: '',
            control: function (row) { return filled(row.__adminMobilePluginUpdateVersion) ? updateButton('operation:4') : pluginSwitch(row); }
        },
        emptyIcon: 'puzzle',
        search: {placeholder: i18n('插件名称'), fields: ['keywords']},
        swipe: ['operation:2', 'operation:3', 'uninstall:0'],
        tiles: ['operation:4', 'operation:2', 'operation:3', 'operation:5'],
        hero: {
            note: function (row) { return [version(row.VERSION), author(row.AUTHOR)].filter(Boolean).join(' · '); },
            state: function (row) { return newVersion(row.__adminMobilePluginUpdateVersion); }
        },
        groups: [
            {fields: [field('__running', i18n('启用'), {control: pluginSwitch}), field('PLUGIN_CONFIG.top', i18n('置顶'))]},
            {title: i18n('简介'), fields: [field('DESCRIPTION', '', {wrap: true, copy: false})]}
        ],
        recordDetailExclude: ['plugin_name', 'status', 'wiki', 'version', 'author'],
        actions: {
            primary: [action('operation:2', i18n('配置'), {icon: 'gear'})],
            more: [
                action('operation:4', i18n('更新'), {icon: 'refresh'}),
                action('operation:3', i18n('日志'), {icon: 'terminal'}),
                action('operation:5', i18n('文档'), {icon: 'doc', href: function (row) { return row.wiki || ''; }}),
                action('operation:1', i18n('启用'), {icon: 'play'}),
                action('operation:0', i18n('停用'), {icon: 'block', danger: false, tone: 'work'}),
                action('uninstall:0', i18n('卸载'), {danger: true})
            ],
            batch: [
                button('.plugin-start', i18n('启动插件'), {short: i18n('启用')}),
                button('.plugin-stop', i18n('停止插件'), {short: i18n('停用'), danger: false}),
                button('.plugin-restart', i18n('重启插件'), {short: i18n('重启')})
            ],
            toolbar: [button('.btn-app-create', i18n('安装插件'), {role: 'primary'}), button('.plugin-update-all', i18n('更新全部插件'), {icon: 'refresh'}), button('.plugin-profile', i18n('效能分析'), {icon: 'chart'})]
        }
    });

    function payMethods(row) {
        var options = (row.info && row.info.options) || {};
        return Object.keys(options).map(function (key) { return api.listText.line(options[key]); }).filter(Boolean).join('、');
    }

    add({
        id: 'admin-pay-plugin',
        title: '支付插件',
        pageType: 'catalog-list',
        workflow: 'payment-plugin-management',
        match: {routes: ['/admin/pay/plugin'], queryUrls: ['/admin/api/pay/getPlugins']},
        media: media('icon', 'card', {preview: false}),
        row: {
            title: function (row) { return named(row.info) || row.id; },
            detail: [function (row) { return version(row.info && row.info.version); }, payMethods],
            value: null,
            state: null,
            time: '',
            control: function (row) { return filled(row.__adminMobilePayUpdateVersion) ? updateButton('operation:2') : {type: 'next'}; }
        },
        emptyIcon: 'card',
        swipe: ['operation:0', 'operation:1', 'uninstall:0'],
        tiles: ['operation:2', 'operation:0', 'operation:1'],
        hero: {
            note: function (row) { return [version(row.info && row.info.version), author(row.info && row.info.author)].filter(Boolean).join(' · '); },
            state: function (row) { return newVersion(row.__adminMobilePayUpdateVersion); }
        },
        groups: [
            {fields: [field('config.top', i18n('置顶')), field('options', i18n('支付方式'), {format: function (value, row) { return payMethods(row); }})]},
            {title: i18n('简介'), fields: [literalField('info.description', '', {wrap: true, copy: false})]}
        ],
        recordDetailExclude: ['plugin_name', 'version', 'author'],
        actions: {
            primary: [action('operation:0', i18n('配置'), {icon: 'gear'})],
            more: [
                action('operation:2', i18n('更新'), {icon: 'refresh'}),
                action('operation:1', i18n('日志'), {icon: 'terminal'}),
                action('uninstall:0', i18n('卸载'), {danger: true})
            ],
            toolbar: [button('.btn-app-create', i18n('安装更多插件'), {role: 'primary'})]
        }
    });

    function builtInPayment(row) {
        return Number(row.id) === 1;
    }

    add({
        id: 'admin-pay',
        title: '支付设置',
        pageType: 'list',
        workflow: 'payment-management',
        match: {routes: ['/admin/pay/index'], queryUrls: ['/admin/api/pay/data']},
        media: media('icon', 'wallet', {preview: false}),
        row: {
            title: function (row) { return own(row.name); },
            detail: [
                function (row) { return builtInPayment(row) ? i18n('系统内置') : ''; },
                field('plugin', i18n('所属插件'), {show: function (row) { return !builtInPayment(row); }}),
                field('equipment', i18n('终端控制'), {show: function (row) { return !builtInPayment(row) && Number(row.equipment) !== 0; }})
            ],
            value: null,
            state: function (row) {
                if (builtInPayment(row)) return '';
                if (Number(row.archived) === 1) return i18n('已归档');
                var open = [on(row.commodity) ? i18n('商品下单') : '', on(row.recharge) ? i18n('余额充值') : ''].filter(Boolean);
                return open.length === 2 ? '' : (open[0] || i18n('未启用'));
            },
            time: '',
            control: {type: 'next'}
        },
        emptyIcon: 'wallet',
        segments: false,
        stateLabel: i18n('所属插件'),
        swipe: ['operation:1', 'operation:0', 'operation:3', 'operation:2'],
        tiles: ['operation:1', 'operation:0', 'operation:3'],
        hero: {state: function (row) { return Number(row.archived) === 1 ? i18n('已归档') : ''; }},
        groups: [
            {fields: [field('commodity', i18n('商品下单')), field('recharge', i18n('余额充值')), field('sort', i18n('排序'))]},
            {title: i18n('支付方式'), fields: [
                field('plugin', i18n('所属插件')),
                field('pay_config', i18n('配置')),
                field('type', i18n('支付方式')),
                field('equipment', i18n('终端控制')),
                field('cost', i18n('手续费')),
                field('max_amount', i18n('单笔限额')),
                field('create_time', i18n('创建时间'))
            ]}
        ],
        recordDetailExclude: ['name'],
        actions: {
            // Numbered as the buttons stand in controller/pay/api.js: 0 test, 1 edit, 2 delete, 3 restore
            primary: [action('operation:1', i18n('编辑'), {icon: 'edit'})],
            more: [
                action('operation:0', i18n('拨测'), {icon: 'flask'}),
                action('operation:3', i18n('恢复'), {icon: 'undo'}),
                action('operation:2', i18n('移除'), {danger: true})
            ],
            batch: [button('.btn-app-del', i18n('移除'), {danger: true})],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('新增支付方式'), {role: 'primary'})]
        }
    });

    function storeFailed(row) {
        return !!(row.__mobileConnectStatus && row.__mobileConnectStatus.success === false);
    }

    /** What is left with the other shop, in the currency that shop counts in */
    function storeBalance(row) {
        var code = String(row.currency || 'CNY').toUpperCase();
        if (code === 'CNY' || !filled(row.balance)) return money(row.balance);
        return Number(row.balance).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 4}) + ' ' + code;
    }

    add({
        id: 'admin-store',
        title: '店铺共享',
        pageType: 'store-list',
        workflow: 'application-store',
        match: {routes: ['/admin/store/index'], queryUrls: ['/admin/api/store/data']},
        media: media([], 'store'),
        row: {
            title: function (row) { return own(row.name); },
            detail: [function (row) { return own(String(row.domain || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '')); }, 'type'],
            value: storeBalance,
            state: function (row) { return storeFailed(row) ? {text: i18n('连接失败'), tone: 'danger'} : ''; },
            time: ''
        },
        emptyIcon: 'store',
        search: {placeholder: i18n('店铺名称'), fields: [{name: 'search-domain', test: /^https?:\/\/|\.[a-z]{2,}/i}, 'search-name']},
        selection: false,
        swipe: ['operation:1', 'operation:0', 'operation:3'],
        tiles: ['operation:1', 'operation:0', 'operation:2', 'operation:4'],
        hero: {amount: storeBalance, state: function (row) {
            if (!row.__mobileConnectStatus) return '';
            return storeFailed(row) ? {text: i18n('连接失败'), tone: 'danger'} : i18n('正常');
        }},
        groups: [{fields: [
            literalField('domain', i18n('店铺地址'), {copy: true}),
            field('type', i18n('协议')),
            field('__mobileConnectStatus.message', i18n('错误原因'), {literal: true, wrap: true, tone: 'danger', show: storeFailed}),
            literalField('app_id', i18n('商户ID'), {copy: true}),
            field('create_time', i18n('创建时间'))
        ]}],
        recordDetailExclude: ['name', 'balance', 'status'],
        actions: {
            primary: [action('operation:1', i18n('接入货源'), {icon: 'download'})],
            more: [
                action('operation:0', i18n('同步商品'), {icon: 'refresh', tone: 'work'}),
                action('operation:2', i18n('编辑'), {icon: 'edit'}),
                action('operation:4', i18n('访问店铺'), {icon: 'globe'}),
                action('operation:3', i18n('删除店铺'), {danger: true})
            ],
            toolbar: [button('.btn-app-create', i18n('新增店铺'), {role: 'primary'})]
        }
    });

    function markup(type, value) {
        var number = Number(value) || 0;
        var sign = number < 0 ? '-' : '+';
        return Number(type) === 1 ? sign + Math.abs(number) + '%' : sign + money(Math.abs(number));
    }

    add({
        id: 'admin-price-template',
        title: '加价模板',
        pageType: 'list',
        match: {routes: ['/admin/store/priceTemplate'], queryUrls: ['/admin/api/priceTemplate/data']},
        media: media([], 'percent'),
        row: {
            title: function (row) { return own(row.name); },
            detail: [
                function (row) { return i18n('游客') + ' ' + markup(row.guest_type, row.guest_value); },
                function (row) { return i18n('会员') + ' ' + markup(row.user_type, row.user_value); }
            ],
            value: null,
            state: function (row) { return Number(row.bound_count) > 0 ? count(row.bound_count) + ' ' + i18n('个商品') : ''; },
            time: ''
        },
        emptyIcon: 'percent',
        swipe: ['operation:1', 'operation:0'],
        tiles: ['operation:0', 'operation:1'],
        hero: {state: null},
        groups: [
            {fields: [
                field('base', i18n('加价基准')),
                field('guest_value', i18n('游客价'), {format: function (value, row) { return markup(row.guest_type, row.guest_value); }}),
                field('user_value', i18n('会员价'), {format: function (value, row) { return markup(row.user_type, row.user_value); }}),
                field('level_config', i18n('会员等级')),
                field('rounding', i18n('取整'))
            ]},
            {fields: [field('bound_count', i18n('绑定商品')), field('create_time', i18n('创建时间'))]}
        ],
        recordDetailExclude: ['name'],
        actions: {
            primary: [action('operation:0', i18n('套用'), {icon: 'wand', tone: 'work'})],
            more: [action('operation:1', i18n('编辑'), {icon: 'edit'})],
            batch: [button('.btn-tpl-del', i18n('删除'), {danger: true})],
            toolbar: [button('.btn-tpl-create', i18n('新建加价模板'), {role: 'primary'})]
        }
    });

    /* System */

    function fileIcon(row) {
        return {video: 'film', image: 'photo', message: 'photo', ticket: 'photo'}[row.type] || 'doc';
    }

    add({
        id: 'admin-file',
        title: '文件管理',
        pageType: 'media-list',
        workflow: 'file-management',
        match: {routes: ['/admin/file/index'], queryUrls: ['/admin/api/file/data']},
        media: media(['thumb_url', 'url'], 'doc', {
            show: function (row) { return fileIcon(row) === 'photo'; },
            icon: fileIcon
        }),
        row: {
            title: function (row) { return own(filled(row.note) ? row.note : row.name); },
            detail: ['size', 'user_id'],
            value: null,
            state: null,
            time: 'create_time'
        },
        emptyIcon: 'folder',
        search: {placeholder: i18n('备注'), fields: [{name: 'search-path', test: /[\/\\]|\.[a-z\d]{2,5}$/i}, 'search-note']},
        swipe: ['operation:1', 'operation:0', 'operation:3'],
        tiles: ['operation:4', 'operation:0', 'operation:1', 'operation:2'],
        groups: [{fields: [
            literalField('name', i18n('文件名'), {copy: true}),
            literalField('path', i18n('文件路径'), {copy: true}),
            field('type', i18n('类型')),
            field('size', i18n('大小')),
            field('user_id', i18n('归属'), {copy: false}),
            field('create_time', i18n('上传时间'))
        ]}],
        recordDetailExclude: ['note'],
        actions: {
            primary: [action('operation:0', i18n('下载'), {icon: 'download'})],
            more: [
                action('operation:1', i18n('复制链接'), {icon: 'link'}),
                action('operation:2', i18n('编辑备注'), {icon: 'edit'}),
                action('operation:4', i18n('预览'), {icon: 'eye'}),
                action('operation:3', i18n('删除文件'), {danger: true})
            ],
            batch: [button('.file-batch-del', i18n('删除'), {danger: true})],
            toolbar: [button('.file-upload-btn', i18n('上传文件'), {role: 'primary'})]
        }
    });

    add({
        id: 'admin-photo-album-picker',
        title: '图片选择',
        pageType: 'media-picker',
        match: {queryUrlPrefixes: [/^\/admin\/api\/upload\/get(?:\?|$)/], tableIds: ['photo-album-table']},
        nativeTable: true,
        actions: {}
    });

    add({
        id: 'admin-lang',
        title: '语言翻译',
        pageType: 'list',
        match: {routes: ['/admin/lang/index'], queryUrls: ['/admin/api/lang/data']},
        media: false,
        row: {
            title: function (row) { return own(row.source); },
            detail: function (row) { return Number(row.status) === 0 ? {text: i18n('待翻译'), tone: 'warning'} : own(row.text); },
            value: null,
            state: 'lang',
            time: ''
        },
        emptyIcon: 'translate',
        search: {placeholder: i18n('原文/译文'), fields: ['search-source']},
        swipe: ['operation:0'],
        hero: {title: function () { return i18n('词条'); }, state: 'status'},
        groups: [{fields: [
            literalField('source', i18n('原文'), {copy: true, wrap: true}),
            literalField('text', i18n('译文'), {copy: true, wrap: true}),
            field('lang', i18n('语言')),
            field('scene', i18n('来源')),
            field('update_time', i18n('更新时间'))
        ]}],
        recordDetailExclude: ['status'],
        actions: {
            primary: [action('operation:0', i18n('编辑'), {icon: 'edit'})],
            batch: [
                button('.btn-lang-retranslate', i18n('标记重译选中'), {short: i18n('重译'), danger: false}),
                button('.btn-lang-del', i18n('删除选中'), {short: i18n('删除'), danger: true})
            ],
            toolbar: [
                button('.btn-lang-rebuild', i18n('重建缓存'), {icon: 'refresh'}),
                button('.btn-lang-resend', i18n('补投待翻条目'), {icon: 'translate'}),
                button('.btn-lang-scan', i18n('扫描扩展词包'), {icon: 'scan'}),
                button('.btn-lang-recycle', i18n('清理废弃词条'), {icon: 'trash', danger: true})
            ]
        }
    });

    add({
        id: 'admin-log',
        title: '操作日志',
        pageType: 'audit-list',
        match: {routes: ['/admin/log/index'], queryUrls: ['/admin/api/log/data']},
        media: false,
        row: {
            title: function (row) { return own(row.content); },
            detail: [function (row) { return own(filled(row.nickname) ? row.nickname : row.email); }, function (row) { return own(row.create_ip); }],
            value: null,
            state: function (row) { return Number(row.risk) === 1 ? {text: i18n('风险较高'), tone: 'danger'} : ''; },
            time: 'create_time'
        },
        emptyIcon: 'history',
        search: {placeholder: i18n('操作内容'), fields: [{name: 'equal-email', test: EMAIL}, {name: 'equal-create_ip', test: ADDRESS}, 'search-content']},
        hero: {
            title: function (row) { return own(filled(row.nickname) ? row.nickname : row.email); },
            state: function (row) { return Number(row.risk) === 1 ? {text: i18n('风险较高'), tone: 'danger'} : i18n('无风险'); }
        },
        groups: [{fields: [
            literalField('content', i18n('操作内容'), {wrap: true, copy: false}),
            field('create_time', i18n('时间')),
            literalField('email', i18n('邮箱'), {copy: true}),
            literalField('create_ip', i18n('IP地址'), {copy: true}),
            literalField('ua', i18n('浏览器'), {wrap: true, copy: false})
        ]}],
        recordDetailExclude: ['manage', 'risk'],
        actions: {}
    });

    add({
        id: 'admin-manage',
        title: '管理员',
        pageType: 'list',
        workflow: 'manager-management',
        match: {routes: ['/admin/manage/index'], queryUrls: ['/admin/api/manage/data']},
        media: media('avatar', 'admin', {shape: 'circle', name: 'nickname'}),
        row: {
            title: function (row) { return own(filled(row.nickname) ? row.nickname : row.email); },
            detail: ['type', function (row) { return own(row.note); }],
            value: null,
            state: function (row) { return Number(row.status) === 1 ? '' : {text: i18n('禁用'), tone: 'danger'}; },
            time: 'login_time'
        },
        emptyIcon: 'admin',
        search: {placeholder: i18n('昵称'), fields: [{name: 'search-email', test: EMAIL}, {name: 'search-login_ip', test: ADDRESS}, 'search-nickname']},
        stateOptions: [{value: '', label: '全部'}, {value: 1, label: '正常'}, {value: 0, label: '禁用'}],
        hero: {state: ['type', function (row) { return Number(row.status) === 1 ? i18n('正常') : {text: i18n('禁用'), tone: 'danger'}; }]},
        groups: [
            {fields: [literalField('email', i18n('邮箱'), {copy: true}), literalField('note', i18n('备注')), field('create_time', i18n('创建时间'))]},
            {title: i18n('登录'), fields: [
                field('login_time', i18n('最近登录')),
                literalField('login_ip', i18n('登录IP'), {copy: true}),
                field('last_login_time', i18n('上次登录时间')),
                literalField('last_login_ip', i18n('上次登录IP'), {copy: true})
            ]}
        ],
        recordDetailExclude: ['avatar', 'status', 'type'],
        actions: {
            primary: [action('operation:0', i18n('编辑'), {icon: 'edit'})],
            more: [action('operation:1', i18n('删除'), {danger: true})],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('新增管理员'), {role: 'primary'})]
        }
    });

    add({
        id: 'admin-license-transfer',
        title: '授权',
        pageType: 'list',
        match: {queryUrls: ['/admin/api/app/levels']},
        media: media([], 'key'),
        row: {
            title: function (row) { return own(row.server_ip); },
            detail: [
                function (row) { return api.listText.line(filled(row.level) && Number.isNaN(Number(row.level)) ? row.level : (Number(row.level) === 0 ? i18n('专业版') : i18n('企业版'))); },
                function (row) { return i18n('到期') + ' ' + (filled(row.expire_date) ? row.expire_date : i18n('未提供')); }
            ],
            value: null,
            state: null,
            time: ''
        },
        search: false,
        actions: {}
    });

    /* Pages that are more form than list */

    add({
        id: 'admin-dashboard',
        title: '控制台',
        pageType: 'dashboard',
        workflow: 'dashboard',
        match: {routes: ['/admin/dashboard/index']}
    });

    add({
        id: 'admin-config-other',
        title: '其他设置',
        pageType: 'settings',
        workflow: 'settings-form',
        match: {routes: ['/admin/config/other'], queryUrls: ['/admin/api/config/getBusiness']},
        media: portrait('user'),
        row: {
            title: function (row) { return own(row.shop_name); },
            detail: [function (row) { return username(row.user); }, function (row) { return own(filled(row.topdomain) ? row.topdomain : row.subdomain); }],
            value: null,
            state: null,
            time: '',
            control: masterSwitch
        },
        groups: [{fields: [
            field('__master', i18n('主站显示'), {control: masterSwitch}),
            memberField('user', i18n('商家')),
            literalField('subdomain', i18n('子域名'), {copy: true}),
            literalField('topdomain', i18n('独立域名'), {copy: true}),
            field('business_level', i18n('店铺等级'))
        ]}],
        recordDetailExclude: ['shop_name', 'status'],
        tiles: [],
        actions: {
            primary: [button('.save-data', i18n('保存设置'))],
            more: [
                action('operation:0', i18n('从主站隐藏'), {
                    icon: 'eye-off',
                    danger: false,
                    tone: 'work',
                    confirm: {title: '从主站隐藏这个商家？', message: i18n('主站不再展示该商家及其商品。'), confirmText: i18n('隐藏')}
                }),
                action('operation:1', i18n('在主站显示'), {icon: 'eye'})
            ]
        }
    });

    function masterSwitch(row) {
        return {type: 'switch', label: i18n('主站显示'), checked: Number(row.master_display) === 1, on: 'operation:1', off: 'operation:0'};
    }

    add({
        id: 'admin-config-website',
        title: '网站设置',
        pageType: 'settings',
        workflow: 'settings-form',
        match: {routes: ['/admin/config/index']},
        actions: {
            primary: [button('.save-data', i18n('保存设置'))],
            inline: [
                button('#data-form .image-input label[data-kt-image-input-action="change"]', i18n('更换网站 LOGO')),
                button('.theme-setting', i18n('配置 PC 网站模板')),
                button('.theme-mobile-setting', i18n('配置手机网站模板')),
                button('.theme-user-setting', i18n('配置 PC 会员中心模板')),
                button('.theme-user-mobile-setting', i18n('配置手机会员中心模板')),
                button('button.background-upload', i18n('上传 PC 背景图片')),
                button('button.background-mb-upload', i18n('上传手机背景图片'))
            ]
        }
    });

    add({
        id: 'admin-config-sms',
        title: '短信设置',
        pageType: 'settings',
        workflow: 'settings-form',
        match: {routes: ['/admin/config/sms']},
        actions: {primary: [button('.save-data', i18n('保存设置'))], more: [button('.send-test-message', i18n('发送测试短信'))]}
    });

    add({
        id: 'admin-config-email',
        title: '邮箱设置',
        pageType: 'settings',
        workflow: 'settings-form',
        match: {routes: ['/admin/config/email']},
        actions: {primary: [button('.save-data', i18n('保存设置'))], more: [button('.send-test-message', i18n('发送测试邮件'))]}
    });

    add({
        id: 'admin-wiki',
        title: '使用帮助',
        pageType: 'document',
        workflow: 'document-navigation',
        match: {routes: ['/admin/plugin/wiki']}
    });

    add({
        id: 'admin-personal',
        title: '个人设置',
        pageType: 'settings',
        workflow: 'personal-settings',
        match: {routes: ['/admin/manage/set']},
        actions: {
            primary: [button('.save-data', i18n('保存设置'))],
            more: [
                button('#g2fa-bind-btn', i18n('绑定谷歌口令'), {icon: 'qr_code_2'}),
                button('#g2fa-unbind-btn', i18n('解绑谷歌口令'), {icon: 'link_off', danger: true})
            ]
        }
    });

    /* Plugins without recipes of their own */

    add({
        id: 'supply-market-index',
        title: '供货市场',
        pageType: 'catalog-list',
        workflow: 'supply-market',
        match: {routes: ['/plugin/SupplyMarket/market/index'], queryUrls: ['/plugin/SupplyMarket/api/market/data']},
        primary: [
            field('name', i18n('店铺'), {format: function (value, row) { return filled(row.name) ? row.name : value; }}),
            field('domain', i18n('店铺域名'))
        ],
        media: media('logo_url', 'store'),
        status: [field('docked', i18n('对接状态'))],
        metrics: [field('product_count', i18n('商品数')), field('probe_count', i18n('探针数'))],
        details: [field('domain', i18n('店铺域名')), field('description', i18n('简介'), {wrap: true})],
        actions: {
            primary: [action('operation:0', i18n('对接店铺'), {icon: 'link'})],
            more: [action('operation:1', i18n('取消对接'), {icon: 'unlink', danger: true})],
            toolbar: [button('.btn-supply-refresh', i18n('刷新市场'), {icon: 'refresh'})]
        }
    });

    add({
        id: 'supply-market-create',
        title: '创建供货店铺',
        pageType: 'form',
        workflow: 'supply-market-form',
        match: {routes: ['/plugin/SupplyMarket/market/create']},
        actions: {primary: [button('button[type="submit"]', i18n('提交审核'))]}
    });

    add({
        id: 'third-dock-site',
        title: '第三方站点',
        pageType: 'list',
        workflow: 'third-dock-site',
        match: {routes: ['/plugin/ThirdDockManage/site/index'], queryUrls: ['/plugin/ThirdDockManage/api/site/data']},
        primary: field('name', i18n('站点名称')),
        media: media([], 'server'),
        status: [field('connect_status', i18n('实时连接')), field('type_name', i18n('类型'))],
        metrics: [field('balance', i18n('缓存余额'), {prominent: true})],
        details: [field('domain', i18n('站点地址')), field('account', i18n('账号')), field('remark', i18n('备注'))],
        actions: {
            primary: [action('operation:0', i18n('编辑站点'), {icon: 'edit'})],
            more: [
                action('operation:2', i18n('拉取分类'), {icon: 'download'}),
                action('operation:3', i18n('访问站点'), {icon: 'globe'}),
                action('operation:1', i18n('删除站点'), {danger: true})
            ],
            batch: [button('.btn-app-del', i18n('批量删除'), {danger: true})],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('新增站点'), {role: 'primary'})]
        }
    });

    add({
        id: 'third-dock-class',
        title: '分类对接',
        pageType: 'mapping-list',
        workflow: 'third-dock-category',
        match: {
            routes: ['/plugin/ThirdDockManage/site/class'],
            queryUrlPrefixes: [/^\/plugin\/ThirdDockManage\/api\/site\/class(?:\?|$)/]
        },
        primary: field('name', i18n('远端分类')),
        media: media(['img_url', 'image', 'icon'], 'folder'),
        details: [field('id', i18n('分类 ID'))],
        actions: {
            primary: [action('operate:0', i18n('新增分类'), {icon: 'plus'})],
            batch: [button('.btn-app-sync', i18n('新增选中分类'))]
        }
    });

    add({
        id: 'third-dock-good',
        title: '商品采集',
        pageType: 'mapping-list',
        workflow: 'third-dock-product',
        match: {routes: ['/plugin/ThirdDockManage/good/index'], queryUrls: ['/plugin/ThirdDockManage/api/good/data']},
        primary: field('name', i18n('远端商品')),
        media: media('img', 'box'),
        status: [field('status', i18n('远端状态'))],
        metrics: [field('price', i18n('远端零售价'), {prominent: true}), field('stock', i18n('库存'))],
        details: [
            field('site_name', i18n('对接站点')),
            field('c_id', i18n('远端商品 ID')),
            field('category', i18n('商品分类')),
            field('updated_at', i18n('最后更新'))
        ],
        actions: {
            primary: [action('operate:0', i18n('生成商品'), {icon: 'plus'})],
            batch: [button('.btn-app-batch', i18n('批量生成商品'))],
            toolbar: [
                button('.btn-app-sync', i18n('同步远端商品'), {
                    icon: 'refresh',
                    confirm: {
                        title: '确认同步远端商品',
                        message: i18n('同步会连接全部已启用的第三方站点，并持续更新本地商品缓存。确认现在开始吗？'),
                        confirmText: i18n('开始同步')
                    }
                }),
                button('.btn-app-all', i18n('生成当前全部商品'), {icon: 'layers'})
            ]
        }
    });

    function given(name) {
        return function (row) { return filled(row[name]); };
    }

    function ruleField(name, label) {
        return field(name, label, {show: given(name)});
    }

    function ruleChoice(name, label, names) {
        return field(name, label, {show: given(name), format: function (value, row) { return names[String(row[name])] || value; }});
    }

    function ruleSwitch(name, label) {
        return field(name, label, {show: given(name), format: function (value, row) { return on(row[name]) ? i18n('已开启') : i18n('未开启'); }});
    }

    add({
        id: 'third-dock-rule',
        title: '克隆规则',
        pageType: 'list',
        workflow: 'third-dock-rule',
        match: {routes: ['/plugin/ThirdDockManage/rule/index'], queryUrls: ['/plugin/ThirdDockManage/api/rule/data']},
        primary: [
            field('site_ids_string', i18n('适用站点'), {format: function (value) { return filled(value) ? value : i18n('全部站点'); }}),
            field('categories_string', i18n('匹配条件'), {format: function (value, row) {
                return filled(value) ? value : (filled(row.good_names_string) ? row.good_names_string : i18n('全部商品'));
            }})
        ],
        media: media([], 'sliders'),
        status: [
            field('status', i18n('规则状态'), {format: function (value, row) { return on(row.status) ? i18n('规则开启') : i18n('规则关闭'); }}),
            field('auto_class', i18n('自动对应分类'), {format: function (value, row) { return on(row.auto_class) ? i18n('自动分类开启') : i18n('自动分类关闭'); }})
        ],
        metrics: [field('sort', i18n('序号'))],
        details: [
            field('c_site_ids', i18n('站点 ID')),
            field('c_categories', i18n('系统分类')),
            field('categories_ext', i18n('额外分类')),
            field('good_names_string', i18n('商品名条件')),
            ruleField('settings_exclude_good_names', i18n('排除商品名')),
            ruleSwitch('settings_cover', i18n('覆盖配置')),
            ruleField('settings_category_id', i18n('指定分类 ID')),
            ruleChoice('settings_mode', i18n('加价模式'), {0: i18n('普通金额加价'), 1: i18n('百分比加价'), 2: i18n('阶梯复杂加价')}),
            ruleField('settings_mode_value', i18n('加价数量')),
            ruleField('settings_lucky_decimal', i18n('吉利小数')),
            ruleSwitch('settings_sync_now', i18n('实时同步')),
            ruleSwitch('settings_sync_price', i18n('同步价格')),
            ruleSwitch('settings_sync_content', i18n('同步详情及参数')),
            ruleSwitch('settings_sync_title', i18n('同步标题及封面图')),
            ruleSwitch('settings_only_user', i18n('强制登录')),
            ruleChoice('settings_use_upload', i18n('使用图床'), {0: i18n('关闭'), 1: i18n('开启'), 2: i18n('全局设置'), 3: i18n('保存本地')}),
            ruleField('settings_content_replace', i18n('详情文本替换')),
            ruleChoice('settings_show_stock', i18n('展示库存'), {0: i18n('全局设置'), 1: i18n('关闭'), 2: i18n('开启')}),
            ruleSwitch('settings_api_status', i18n('API 对接'))
        ],
        // The desktop repeats these in columns of their own
        recordDetailExclude: ['site_ids', 'categories', 'good_names', 'status', 'auto_class', 'sort'],
        actions: {
            primary: [action('operate:0', i18n('编辑规则'), {icon: 'edit'})],
            batch: [button('.btn-app-exchange', i18n('切换状态')), button('.btn-app-del', i18n('批量删除'), {danger: true})],
            toolbar: [button('.btn-app-create, .btn-app-add', i18n('新增规则'), {role: 'primary'})]
        }
    });

    add({
        id: 'third-dock-log',
        title: '对接日志',
        pageType: 'audit-list',
        match: {routes: ['/plugin/ThirdDockManage/log/index'], queryUrls: ['/plugin/ThirdDockManage/api/log/data']},
        primary: field('trade_no', i18n('订单号'), {format: function (value, row) {
            return [value, row.uri, row.created_at].find(filled) || i18n('请求日志');
        }}),
        media: false,
        status: [field('method', i18n('请求方式'))],
        details: [
            field('site_name', i18n('站点名称')),
            field('uri', i18n('请求地址')),
            field('parameter', i18n('请求参数'), {wrap: true}),
            field('result', i18n('结果'), {wrap: true}),
            field('remark', i18n('备注')),
            field('created_at', i18n('请求时间'))
        ],
        selection: false,
        actions: {}
    });
}(window));
