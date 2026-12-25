!function () {
    let table;
    const namespace = '.mdTradeCommodityController';
    let controllerActive = true;
    const mobileAdminEnabled = () => Boolean(window.AdminMobile && window.AdminMobile.isEnabled && window.AdminMobile.isEnabled());
    const escapeHtml = value => $('<div>').text(String(value ?? '')).html();
    //属性上下文转义（escapeHtml 走 text()->html() 不编码引号，拼进 src="…" 会被属性突破）
    const escapeAttr = value => String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // Race/SKU combinations at zero stock (issue #985). A product with no stock at all already reads 0.
    const skuOutage = item => {
        const out = Number(item?.sku_out_count || 0);
        if (out < 1 || !(Number(item?.card_count) > 0)) return null;
        const all = out >= Number(item?.sku_combo_count || 0);
        return {all, text: all ? i18n('全部规格缺货') : `${out} ${i18n('个规格缺货')}`};
    };
    const skuComboLabel = combo => {
        const sku = combo?.sku && typeof combo.sku === 'object' ? combo.sku : {};
        const parts = Object.keys(sku).map(key => `${key}: ${sku[key]}`);
        if (combo?.race) parts.unshift(combo.race);
        return parts.join(' / ') || '-';
    };
    const skuOutageBadge = item => {
        const outage = skuOutage(item);
        if (!outage) return '';
        const labels = (Array.isArray(item.sku_out) ? item.sku_out : []).map(skuComboLabel);
        if (Number(item.sku_out_count) > labels.length) labels.push('…');
        return `<br><a class="badge badge-light-${outage.all ? 'danger' : 'warning'} sku-stock-view" data-id="${Number(item.id)}" href="javascript:void(0);" title="${escapeAttr(labels.join('\n'))}" style="margin-top:4px">${escapeHtml(outage.text)}</a>`;
    };
    const commodityDeleteNames = (values, fallback) => Array.isArray(values) && values.length
        ? values.map(escapeHtml).join(i18n('、'))
        : escapeHtml(fallback || i18n('所选商品'));
    const commodityDeleteDetail = impact => {
        const groupNames = Array.isArray(impact.commodity_group_names) && impact.commodity_group_names.length
            ? `（${impact.commodity_group_names.map(escapeHtml).join('、')}）`
            : '';
        return `${i18n('卡密')} ${Number(impact.card_count || 0)} ${i18n('张、订单')} ${Number(impact.order_count || 0)} ${i18n('笔、优惠券')} ${Number(impact.coupon_count || 0)} ${i18n('张、商户映射')} ${Number(impact.merchant_mapping_count || 0)} ${i18n('条、工单')} ${Number(impact.ticket_count || 0)} ${i18n('条、商品分组')} ${Number(impact.commodity_group_count || 0)} ${i18n('个')}${groupNames}`;
    };
    const commodityDeleteSkipReason = impact => {
        const reasons = [];
        const blockedCount = Number(impact.blocked_count || 0);
        const missingCount = Number(impact.missing_count || 0);
        if (blockedCount > 0) {
            const names = commodityDeleteNames(impact.blocked_names, i18n('有关联业务的商品'));
            reasons.push(`${i18n('有关联业务')} ${blockedCount} ${i18n('个（')}${names}；${commodityDeleteDetail(impact)}）`);
        }
        if (missingCount > 0) {
            reasons.push(`${i18n('已不存在')} ${missingCount} ${i18n('个')}`);
        }
        return reasons.join('；') || i18n('没有可删除的商品');
    };
    const showCommodityBatchDeleteResult = response => {
        const result = response?.data || {};
        const deletedCount = Number(result.deleted_count ?? result.count ?? 0);
        const skippedCount = Number(result.skipped_count || 0);
        if (skippedCount > 0) {
            message.alert(
                `${i18n('批量删除完成：成功删除')} <b>${deletedCount} ${i18n('个')}</b>，${i18n('自动跳过')} <b>${skippedCount} ${i18n('个')}</b>。<br><br>${i18n('跳过原因：')}${commodityDeleteSkipReason(result)}`,
                'warning'
            );
            return;
        }
        message.success(`${i18n('已删除')} ${deletedCount} ${i18n('个商品')}`);
    };
    const batchSettingDefinitions = [
        {name: 'api_status', title: 'API 对接'},
        {name: 'password_status', title: '下单密码'},
        {name: 'coupon', title: '优惠券'},
        {name: 'inventory_hidden', title: '隐藏库存'},
        {name: 'recommend', title: '推荐商品'},
        {name: 'shared_sync', title: '远端信息同步', tips: '仅对远端商品生效'},
        {name: 'shared_amount_sync', title: '远端价格同步', tips: '仅对远端商品生效'},
        {name: 'shared_config_sync', title: '远端配置同步', tips: '仅对远端商品生效'},
        {name: 'shared_leave_message_sync', title: '远端发货留言同步', tips: '仅对远端商品生效', phoneTips: '以上四项同步仅对对接商品生效'},
    ];
    const batchSettingForm = definition => ({
        title: definition.title,
        name: definition.name,
        type: mobileAdminEnabled() ? 'select' : 'radio',
        default: 'keep',
        dict: [
            {id: 'keep', name: '保持原设置'},
            {id: 1, name: '开启'},
            {id: 0, name: '关闭'},
        ],
        tips: mobileAdminEnabled() ? definition.phoneTips : definition.tips
    });
    const batchTemplateField = {
        title: '加价模板',
        name: 'shared_premium_template',
        type: 'select',
        dict: 'price_template,id,name',
        placeholder: '不修改',
        tips: '只对对接商品生效，不会立刻改价：下次同步按新模板计算，也可以到加价模板点「应用」。自动货源托管的商品请到托管设置里修改'
    };
    const showBatchTemplateResult = result => {
        const switched = Number(result.template_count || 0);
        const managed = Number(result.template_managed || 0);
        const unsupported = Number(result.template_unsupported || 0);
        const lines = [`${i18n('已切换加价模板')} <b>${switched} ${i18n('个商品')}</b>`];
        if (managed > 0) {
            lines.push(`${i18n('跳过自动货源托管的商品')} <b>${managed} ${i18n('个')}</b>`);
        }
        if (unsupported > 0) {
            lines.push(`${i18n('跳过非对接商品')} <b>${unsupported} ${i18n('个')}</b>`);
        }
        if (switched > 0) {
            lines.push(i18n('下次同步按新模板计算价格，想立刻生效请到加价模板点「应用」'));
        }
        message.alert(lines.join('<br>'), switched > 0 ? 'success' : 'warning');
    };
    if (typeof window.__mdTradeCommodityDestroy === 'function') window.__mdTradeCommodityDestroy();
    // On a phone only what is really there is listed
    const askCommodityDelete = (impact, name, done) => {
        const count = Number(impact.deletable_count || 0);
        const skipped = Number(impact.skipped_count || 0);
        const linked = [
            ['card_count', '卡密 {count} 张'], ['order_count', '订单 {count} 笔'], ['ticket_count', '工单 {count} 条'],
            ['coupon_count', '优惠券 {count} 张'], ['merchant_mapping_count', '商户映射 {count} 条'], ['commodity_group_count', '商品分组 {count} 个']
        ].filter(([field]) => Number(impact[field] || 0) > 0).map(([field, words]) => i18n(words).replace('{count}', Number(impact[field])));
        AdminMobile.ask({
            title: name ? i18n('删除「{name}」？').replace('{name}', () => name) : i18n('删除 {count} 个商品？').replace('{count}', count),
            text: [
                linked.length ? i18n('一并删除：{list}').replace('{list}', () => linked.join(i18n('、'))) : '',
                Number(impact.order_count || 0) + Number(impact.ticket_count || 0) > 0 ? i18n('其中订单与工单属于经营记录，删除后账单统计将无法追溯。') : '',
                skipped > 0 ? i18n('另有 {count} 个不能删除，自动跳过。').replace('{count}', skipped) : '',
                i18n('删除后不可恢复。')
            ],
            action: i18n('删除')
        }, done);
    };
    const confirmCommodityDelete = (list, fallbackName, done) => {
        if (!controllerActive) return;
        util.post({
            url: '/admin/api/commodity/deleteImpact',
            data: {list: list},
            done: res => {
                if (!controllerActive) return;
                const impact = res.data || {};
                const names = commodityDeleteNames(impact.names, fallbackName || i18n('所选商品'));
                const detail = commodityDeleteDetail(impact);
                const requestedCount = Number(impact.requested_count || list.length);
                const deletableCount = Number(impact.deletable_count || 0);
                const missingCount = Number(impact.missing_count || 0);
                const skippedCount = Number(impact.skipped_count || 0);
                if (list.length === 1 && missingCount > 0) {
                    message.alert('该商品已不存在，请刷新列表后重试。', 'warning');
                    return;
                }
                if (deletableCount < 1) {
                    message.alert(
                        `${i18n('所选')} ${requestedCount} ${i18n('个商品均无法物理删除，已全部自动跳过。')}<br><br>${i18n('跳过原因：')}${commodityDeleteSkipReason(impact)}`,
                        'warning'
                    );
                    return;
                }
                if (mobileAdminEnabled()) {
                    askCommodityDelete(impact, list.length === 1 ? fallbackName : '', done);
                    return;
                }
                if (skippedCount > 0) {
                    const deletableNames = commodityDeleteNames(impact.deletable_names, i18n('可删除商品'));
                    message.ask(
                        `${i18n('选中')} <b>${requestedCount} ${i18n('个商品')}</b>，${i18n('将永久删除其中')} <b>${deletableCount} ${i18n('个')}</b>：${deletableNames}<br><br>${i18n('另外')} <b>${skippedCount} ${i18n('个无法删除的商品会自动跳过')}</b>。<br>${i18n('跳过原因：')}${commodityDeleteSkipReason(impact)}<br><br>${i18n('删除后无法恢复。')}`,
                        done,
                        i18n('确认删除可删除商品'),
                        i18n('开始删除')
                    );
                    return;
                }
                const hasRecords = Number(impact.order_count || 0) > 0 || Number(impact.ticket_count || 0) > 0;
                message.ask(
                    `${i18n('将永久删除')} <b>${Number(impact.commodity_count || list.length)} ${i18n('个商品')}</b>：${names}`
                    + `<br><br>${i18n('以及其名下全部关联数据：')}${detail}`
                    + (hasRecords ? `<br><br><b style="color:#d33">${i18n('其中订单与工单属于经营记录，删除后账单统计将无法追溯。')}</b>` : '')
                    + `<br><br>${i18n('此操作无法恢复。')}`,
                    done,
                    i18n('确认永久删除商品'),
                    i18n('确认删除')
                );
            },
            error: res => controllerActive && message.error(res?.msg || i18n('无法计算商品删除影响，已阻止删除')),
            fail: () => controllerActive && message.error('网络异常，无法预览商品删除影响，已阻止删除')
        });
    };
    // On a phone the note stands under its field, so it only says what the title does not
    const PHONE_WORDS = {
        price: {tips: '游客看到的价格，0 为免费'},
        user_price: {tips: '登录后看到的价格，0 为免费'},
        factory_price: {tips: '用于统计利润；有 SKU 时在「配置参数」中另填'},
        sort: {placeholder: '越小越靠前'},
        tags: {tips: '显示在商品卡片上，最多 5 个，每个最多 10 字'},
        stock: {tips: '每售出 1 件减 1，减到 0 即售罄'},
        delivery_message: {placeholder: '固定卡密、下载链接等'},
        delivery_auto: {tips: '付款后立即发送上面的发货信息。由插件发货的商品请勿开启'},
        leave_message: {placeholder: '购买后显示在订单中', tips: ''},
        send_email: {tips: '联系方式为邮箱时，购买后把卡密发到邮箱'},
        password_status: {tips: '下单时设置，查询订单时验证'},
        minimum: {tips: '0 为不限'},
        maximum: {tips: '0 为不限'},
        coupon: {title: '优惠券'},
        draft_status: {tips: '购买时可自选卡密'},
        draft_premium: {tips: '自选卡密时加收'},
        only_user: {tips: '登录后才能购买'},
        purchase_count: {tips: '0 为不限；设置后需登录购买'},
        api_status: {tips: '允许其他店铺对接'},
        inventory_hidden: {tips: '商品页不显示库存'},
        hide: {tips: '隐藏后，仅「会员等级」中设为显示的等级可见'},
        substation_disable: {tips: '只在主站销售，分站不展示'},
        level_disable: {tips: '不享受会员等级折扣，会员价仍有效'},
        recommend: {tips: '需先在「网站设置 → 其他设置」开启首页推荐'},
        shared_sync: {tips: '同步上游的商品信息'},
        shared_amount_sync: {tips: '上游改价后立即同步'},
        shared_config_sync: {tips: '同步上游的 SKU、种类等参数'},
        shared_leave_message_sync: {tips: '用上游的发货留言覆盖本地留言'},
        shared_premium_template: {tips: '在「店铺共享 → 加价模板」中维护'}
    };
    const phoneWords = tabs => {
        if (mobileAdminEnabled()) tabs.forEach(tab => tab.form.forEach(field => Object.assign(field, PHONE_WORDS[field.name])));
        return tabs;
    };
    //after：保存成功后额外要做的事（商品详情抽屉用来刷新自己）
    const modal = (title, assign = {}, after = null) => {
        if (!controllerActive) return;
        let groupRevision = 0;

        //标签入库是 [{text,color}]，attribute 组件认的是 [{name,value}]，这里做一次转换
        try {
            const raw = typeof assign?.tags === 'string' ? JSON.parse(assign.tags || '[]') : (assign?.tags || []);
            assign = Object.assign({}, assign, {
                tags: JSON.stringify((raw || []).map(t => ({name: t.text ?? t.name ?? '', value: t.color ?? t.value ?? ''})))
            });
        } catch (e) {
            assign = Object.assign({}, assign, {tags: '[]'});
        }

        const owner = assign?.owner ? assign?.owner.id : 0;

        //推广分成比例（#1207）：只在「按成交金额比例」时生效；留空跟随全站，所以占位里写出全站比例
        const promoteNode = document.getElementById('md-commodity-promote');
        const promoteByRatio = promoteNode?.dataset.mode === 'ratio';
        const promoteDefault = String(parseFloat(promoteNode?.dataset.ratio || '0') || 0);

        //加价模式：0=固定金额 1=百分比 2=套用加价模板。后两个字段（加价数额/加价模板）二选一显示。
        //radio 的 complete 只用来记住当前值——那会儿"对接平台"可能还是本地商品，整块本就该藏着。
        let sharedPremiumType = String(assign?.shared_premium_type ?? 0);
        const applySharedPremiumMode = (form, value, visible = true) => {
            sharedPremiumType = String(value ?? 0);
            if (!visible) return;
            const useTemplate = sharedPremiumType === '2';
            useTemplate ? form.hide("shared_premium") : form.show("shared_premium");
            useTemplate ? form.show("shared_premium_template") : form.hide("shared_premium_template");
        };

        component.popup({
            drawer: true,          // content-heavy product form → open as a right-side drawer
            fitTabs: true,         // 标签页多到一行放不下时自动加宽（插件还会往这里塞标签页）
            submit: '/admin/api/commodity/save',
            tab: phoneWords([
                {
                    name: title,
                    form: [
                        {
                            title: "商品分类",
                            name: "category_id",
                            type: "treeSelect",
                            placeholder: "请选择商品分类",
                            dict: `category->owner=${owner},id,name,pid&tree=true`,
                            required: true,
                            parent: false
                        },
                        {
                            title: "商品图标",
                            name: "cover",
                            type: "image",
                            placeholder: "请选择图标",
                            uploadUrl: '/admin/api/upload/send',
                            photoAlbumUrl: '/admin/api/upload/get',
                            required: true
                        },
                        {
                            title: "商品名称",
                            name: "name",
                            type: "textarea",
                            height: 38,
                            placeholder: "商品名称",
                            required: true
                        },
                        {
                            title: "零售价",
                            name: "price",
                            type: "input",
                            inputmode: "decimal",
                            enterkeyhint: "next",
                            placeholder: "零售价",
                            tips: "零售价，游客看到的价格，0=免费",
                            required: true
                        },
                        {
                            title: "会员零售价",
                            name: "user_price",
                            type: "input",
                            inputmode: "decimal",
                            enterkeyhint: "next",
                            tips: "会员零售价，登录后看到的价格，0=免费",
                            placeholder: "会员零售价",
                            required: true
                        },
                        {
                            title: "成本价",
                            name: "factory_price",
                            type: "input",
                            inputmode: "decimal",
                            enterkeyhint: "next",
                            tips: "用来统计利润，需要给出真实成本价，如果商品有SKU，需要在配置参数中继续配置SKU的成本",
                            placeholder: "成本价"
                        },
                        {
                            title: "推广分成比例(%)",
                            name: "promote_ratio",
                            type: "input",
                            inputmode: "decimal",
                            enterkeyhint: "next",
                            placeholder: `${i18n('留空跟随全站')}（${promoteDefault}%）`,
                            tips: mobileAdminEnabled() ? (promoteByRatio ? '按成交金额计算，0 为不分成' : '当前按会员等级差价分成，此项不生效')
                                : i18n('留空跟随全站比例，填 0 这个商品不给推广分成，填 10 就是成交金额的 10%。')
                                + (promoteByRatio ? '' : i18n('现在用的是按会员等级差价分成，要到「网站设置 → 其他设置 → 推广」改成按成交金额比例才生效。'))
                        },
                        {title: "排序", name: "sort", type: "input", inputmode: "numeric", enterkeyhint: "done", placeholder: "排序，越小越靠前"},
                        {title: "状态", name: "status", type: "switch", text: "启用"},
                        {
                            title: "商品标签",
                            name: "tags",
                            type: "attribute",
                            allowEmpty: true,               //商品可以不设标签，允许一行不留
                            sortable: true,                 //可拖动排序，顺序即前台展示顺序
                            namePlaceholder: "标签文字，如：热销",
                            valueDict: [
                                {id: "red", name: "红色"},
                                {id: "orange", name: "橙色"},
                                {id: "green", name: "绿色"},
                                {id: "cyan", name: "青色"},
                                {id: "blue", name: "蓝色"},
                                {id: "purple", name: "紫色"},
                                {id: "pink", name: "粉色"},
                                {id: "gray", name: "灰色"}
                            ],
                            tips: "显示在商品列表卡片上，最多 5 个，每个最多 10 字；可拖动左侧手柄调整顺序"
                        },
                    ]
                },
                {
                    name: util.icon("fa-duotone fa-regular fa-truck") + i18n(" 发货设置"),
                    form: [
                        {
                            title: "发货方式",
                            name: "delivery_way",
                            type: "radio",
                            placeholder: "请选择",
                            dict: "_commodity_delivery_way",
                            default: 0,
                            required: true,
                            change: (_, __) => {
                                if (__ == 1) {
                                    _.show("delivery_message");
                                    _.show("delivery_auto");
                                    _.hide("delivery_auto_mode");
                                    _.show("stock");
                                } else {
                                    _.hide("delivery_message");
                                    _.hide("delivery_auto");
                                    _.show("delivery_auto_mode");
                                    _.hide("stock");
                                }
                            },
                            complete: (_, __) => {
                                _.triggerOtherPopupChange("delivery_way", __);
                            }
                        },
                        {
                            title: "卡密排序",
                            name: "delivery_auto_mode",
                            type: "radio",
                            dict: "_commodity_delivery_auto_mode",
                            default: 0,
                            hide: true
                        },
                        {
                            title: "虚拟库存",
                            name: "stock",
                            type: "number",
                            placeholder: "虚拟库存数量",
                            default: 10000000,
                            tips: "虚拟库存，每购买1次，则减1，直到为0，商品就会已售罄",
                            hide: true
                        },
                        {
                            title: "发货信息",
                            name: "delivery_message",
                            type: "textarea",
                            placeholder: "手动发货信息，可以是一些固定的卡密或者软件下载链接等..",
                            height: 100,
                            hide: true
                        },
                        {
                            title: "付款即发货",
                            name: "delivery_auto",
                            type: "switch",
                            text: "启用",
                            hide: true,
                            tips: "适合固定内容（通用卡密、下载链接等）：买家付款即收到上面的发货信息，订单直接变为已发货。由插件负责发货的商品请勿开启"
                        },
                        {
                            title: "发货留言",
                            name: "leave_message",
                            type: "textarea",
                            placeholder: "当用户购买商品后，该留言会显示在订单中",
                            height: 80,
                            tips: "当用户购买商品后，该留言会显示在订单中"
                        },
                        {
                            title: "联系方式",
                            name: "contact_type",
                            type: "radio",
                            dict: "_contact_type",
                            default: 0,
                            required: true
                        },
                        {
                            title: "邮件发送",
                            name: "send_email",
                            type: "switch",
                            text: "启用",
                            tips: "用户购买商品后，会将卡密信息发送至邮箱，仅联系方式为邮箱状态下有效。"
                        },
                        {
                            title: "查询密码",
                            name: "password_status",
                            type: "switch",
                            text: "启用",
                            tips: "开启后，下单时需要设置查询订单的密码，更强的保护用户隐私"
                        },
                    ]
                },
                {
                    name: util.icon("fa-duotone fa-regular fa-pen-field") + i18n(" 控件"),
                    form: [
                        {
                            name: "widget",
                            type: "widget",
                            height: 660
                        },
                    ]
                },
                {
                    name: util.icon("fa-duotone fa-regular fa-circle-info") + i18n(" 商品介绍"),
                    form: [
                        {
                            title: false,
                            name: "description",
                            type: "editorv2",
                            placeholder: "介绍一下你的商品..",
                            required: true,
                            uploadUrl: '/admin/api/upload/send',
                        },
                    ]
                },
                {
                    name: util.icon("fa-duotone fa-regular fa-shop-lock") + i18n(" 商品限制"),
                    form: [
                        {
                            title: "最低购买数量",
                            name: "minimum",
                            type: "input",
                            inputmode: "numeric",
                            enterkeyhint: "next",
                            tips: "单次最低购买数量，0=不限制，默认0",
                            default: 0,
                            placeholder: "单次最低购买数量"
                        },
                        {
                            title: "最大购买数量",
                            name: "maximum",
                            type: "input",
                            inputmode: "numeric",
                            enterkeyhint: "next",
                            tips: "单次最大购买数量，0=不限制，默认0",
                            default: 0,
                            placeholder: "单次最大购买数量"
                        },
                        {title: "优惠卷", name: "coupon", type: "switch"},
                        {
                            title: "限时秒杀",
                            name: "seckill_status",
                            type: "switch",
                            text: "启用",
                            change: (_, __) => {
                                if (__ == 1) {
                                    _.show('seckill_start_time');
                                    _.show('seckill_end_time');
                                } else {
                                    _.hide('seckill_start_time');
                                    _.hide('seckill_end_time');
                                }
                            },
                            complete: (_, __) => {
                                _.triggerOtherPopupChange("seckill_status", __);
                            }
                        },
                        {
                            title: "秒杀开始时间",
                            name: "seckill_start_time",
                            type: "date",
                            placeholder: "开始时间",
                            hide: true
                        },
                        {
                            title: "秒杀结束时间",
                            name: "seckill_end_time",
                            type: "date",
                            placeholder: "结束时间",
                            hide: true
                        },
                        {
                            title: "卡密预选",
                            name: "draft_status",
                            type: "switch",
                            text: "启用",
                            tips: "顾名思义，意思就是顾客在购买时，可以预先选择想要购买的那个卡密，一般针对于出售游戏账号等用途。",
                            change: (_, __) => {
                                if (__ == 1) {
                                    _.show('draft_premium');
                                } else {
                                    _.hide('draft_premium');
                                }
                            },
                            complete: (_, __) => {
                                _.triggerOtherPopupChange("draft_status", __);
                            }
                        },
                        {
                            title: "预选加价",
                            name: "draft_premium",
                            type: "input",
                            inputmode: "decimal",
                            enterkeyhint: "next",
                            tips: "如果用户使用预选功能，则会加价购买",
                            placeholder: "加价金额",
                            hide: true
                        },
                        {
                            title: "仅限会员购买",
                            name: "only_user",
                            type: "switch",
                            text: "启用",
                            tips: "用户必须登录后才能购买商品"
                        },
                        {
                            title: "会员限购",
                            name: "purchase_count",
                            type: "input",
                            inputmode: "numeric",
                            enterkeyhint: "done",
                            placeholder: "0代表不限制",
                            tips: "0代表不限制，如果限制了购买数量，那么用户必须登录才能购买",
                            default: 0,
                        },
                        {
                            title: "API对接",
                            name: "api_status",
                            type: "switch",
                            text: "启用",
                            tips: "如果你需要别人的店铺来对接这个商品，那么你就需要开启该选项"
                        },
                        {
                            title: "隐藏库存",
                            name: "inventory_hidden",
                            type: "switch",
                            text: "启用",
                            tips: "该功能开启后，库存会被隐藏"
                        },
                        {
                            title: "隐藏商品",
                            name: "hide",
                            type: "switch",
                            text: "是",
                            default: 0,
                            tips: "隐藏商品后，游客将看不见该商品，但你可以通过下面的《会员配置》来进行对指定的会员等级显示。"
                        },
                        {
                            title: "禁止分站销售",
                            name: "substation_disable",
                            type: "switch",
                            text: "禁止",
                            default: 0,
                            hide: owner !== 0,
                            tips: "开启后分站不再展示该商品，直接访问链接也无法购买，只在主站销售"
                        },
                        {
                            title: "禁用折扣",
                            name: "level_disable",
                            type: "switch",
                            text: "禁用",
                            tips: "如果禁用会员等级后，那么登录用户购买该商品将无法应用会员折扣，不包含会员价。"
                        },
                        {
                            title: "首页推荐",
                            name: "recommend",
                            type: "switch",
                            text: "上推荐",
                            tips: "该功能需要在'网站设置'->'其他设置'中开启首页推荐功能才会显示"
                        }
                    ]
                },
                {
                    name: util.icon("fa-duotone fa-regular fa-gears") + i18n(" 配置参数"),
                    form: [
                        {title: false, name: "config", type: "textarea", placeholder: "配置参数", height: 480},
                        {
                            title: false, name: "config_tips", type: "custom", complete: (_, __) => {
                                __.html(`<b style='color: red;'>${i18n('配置参数里面包括了商品种类，多')}SKU${i18n('等高阶功能，详细使用方法请查看文档：')}<a href='https://faka.wiki/zh-cn/guide/goods-config.html' target='_blank'>https://faka.wiki/zh-cn/guide/goods-config.html</a></b>`);
                            }
                        },
                    ]
                },
                {
                    name: util.icon("fa-duotone fa-regular fa-user-group") + " 会员等级",
                    form: [
                        {
                            name: "level_price",
                            type: "textarea",
                            hide: true
                        },
                        {
                            name: "group_user", type: "custom", complete: (form, __) => {
                                const revision = ++groupRevision;
                                __.html(`<div class="mcy-card"><table id="commodity-group-table"></table></div>`);

                                util.get("/admin/api/group/data", res => {
                                    if (!controllerActive || form.isDestroyed || revision !== groupRevision) return;
                                    let raw = form.getData("level_price");
                                    let configStr = raw ? decodeURIComponent(raw) : "{}";
                                    let config = {};

                                    try {
                                        config = JSON.parse(configStr);
                                        if (typeof config != "object") {
                                            config = {};
                                        }
                                    } catch (e) {
                                        config = {};
                                    }

                                    res.list.forEach(item => {
                                        const cfg = config[item.id] || {};
                                        item.show = cfg.show ? 1 : 0;
                                        item.amount = cfg.amount ?? "";
                                    });

                                    const groupTable = new Table(res.list, __.find('#commodity-group-table'));

                                    groupTable.setColumns([
                                        {
                                            field: 'name',
                                            title: '会员',
                                            class: 'nowrap',
                                            formatter: (_, __) => format.group(__)
                                        },
                                        {
                                            field: 'amount',
                                            title: '自定义单价',
                                            type: 'input',
                                            change: (_, __) => {
                                                let num = Number(_);
                                                if ((!isNaN(num) && num >= 0) || _ === "-") {
                                                    config[__.id] = config[__.id] || {};
                                                    config[__.id]['amount'] = num;
                                                    if (_ === "" || _ === "-") {
                                                        delete config[__.id]['amount'];
                                                    }
                                                    form.setTextarea("level_price", JSON.stringify(config));
                                                } else {
                                                    layer.msg(i18n("自定义单价无法低于0，并且仅支持数字"));
                                                }
                                            }
                                        },
                                        {
                                            field: 'show',
                                            title: '绝对显示',
                                            type: 'switch',
                                            text: "启用|关闭",
                                            change: (_, __) => {
                                                config[__.id] = config[__.id] || {};
                                                config[__.id]['show'] = _;
                                                form.setTextarea("level_price", JSON.stringify(config));
                                            }
                                        },
                                        {
                                            field: 'operation', title: '配置参数', type: 'button', buttons: [
                                                {
                                                    icon: 'fa-duotone fa-regular fa-gear',
                                                    class: "text-primary",
                                                    click: (event, value, row, index) => {
                                                        component.popup({
                                                            submit: (_, __) => {
                                                                config[row.id] = config[row.id] || {};
                                                                config[row.id]['config'] = _.config;
                                                                form.setTextarea("level_price", JSON.stringify(config));
                                                                layer.close(__);
                                                            },
                                                            tab: [
                                                                {
                                                                    name: util.icon("fa-duotone fa-regular fa-gears") + " 配置参数",
                                                                    form: [
                                                                        {
                                                                            title: false,
                                                                            name: "config",
                                                                            type: "textarea",
                                                                            placeholder: "配置参数",
                                                                            default: config[row.id]?.config ?? "",
                                                                            height: 480
                                                                        },
                                                                        {
                                                                            title: false,
                                                                            name: "config_tips",
                                                                            type: "custom",
                                                                            complete: (_, __) => {
                                                                                __.html(`<b style='color: red;'>${i18n('配置参数里面包括了商品种类，多')}SKU${i18n('等高阶功能，详细使用方法请查看文档：')}<a href='https://faka.wiki/zh-cn/guide/goods-config.html' target='_blank'>https://faka.wiki/zh-cn/guide/goods-config.html</a></b>`);
                                                                            }
                                                                        },
                                                                    ]
                                                                },
                                                            ],
                                                            autoPosition: true,
                                                            height: "auto",
                                                            width: "680px"
                                                        });
                                                    }
                                                }
                                            ]
                                        },
                                    ]);
                                    groupTable.render();
                                });
                            }
                        },
                    ]
                },
                {
                    name: util.icon("fa-duotone fa-regular fa-link") + i18n(" 远程对接"),
                    form: [
                        {
                            title: "对接平台",
                            name: "shared_id",
                            type: "select",
                            placeholder: "本地商品",
                            dict: "shared,id,name",
                            change: (_, __) => {
                                if (__ > 0 && __ != null) {
                                    _.show("shared_code");
                                    _.show("shared_premium_type");
                                    _.show("shared_sync");
                                    _.show("shared_amount_sync");
                                    _.show("shared_config_sync");
                                    _.show("shared_leave_message_sync");
                                    //加价数额/加价模板二选一，由加价模式决定显示哪个
                                    applySharedPremiumMode(_, sharedPremiumType);
                                } else {
                                    _.hide("shared_code");
                                    _.hide("shared_premium_type");
                                    _.hide("shared_premium");
                                    _.hide("shared_premium_template");
                                    _.hide("shared_sync");
                                    _.hide("shared_amount_sync");
                                    _.hide("shared_config_sync");
                                    _.hide("shared_leave_message_sync");
                                }
                            },
                            complete: (_, __) => {
                                _.triggerOtherPopupChange("shared_id", __);
                            }
                        },
                        {
                            title: "对接代码",
                            name: "shared_code",
                            type: "input",
                            tips: "上游商品的对接代码",
                            placeholder: "对接代码",
                            hide: true
                        },
                        {
                            title: "远端信息同步",
                            name: "shared_sync",
                            type: "switch",
                            tips: "启用后，远端商品信息会实时同步本地",
                            hide: true
                        },
                        {
                            title: "远端价格同步",
                            name: "shared_amount_sync",
                            type: "switch",
                            tips: "启用后，远端商品价格会实时同步本地，远端价发生变化会立即同步",
                            hide: true
                        },
                        {
                            title: "远端配置参数同步",
                            name: "shared_config_sync",
                            type: "switch",
                            tips: "启用后，远端商品配置参数会实时同步本地，比如SKU/种类这些参数",
                            hide: true
                        },
                        {
                            title: "远端发货留言同步",
                            name: "shared_leave_message_sync",
                            type: "switch",
                            tips: "启用后，接入与同步时会用上游的发货留言覆盖本地留言，本地修改的留言会被覆盖",
                            hide: true
                        },
                        {
                            title: "加价模式",
                            name: "shared_premium_type",
                            type: "radio",
                            dict: [
                                {id: 0, name: "普通金额加价"},
                                {id: 1, name: "百分比加价"},
                                {id: 2, name: "套用加价模板"}
                            ],
                            default: 0,
                            hide: true,
                            change: applySharedPremiumMode,
                            complete: (form, value) => applySharedPremiumMode(form, value, false)
                        },
                        {
                            title: "自动加价",
                            name: "shared_premium",
                            type: "input",
                            inputmode: "decimal",
                            enterkeyhint: "done",
                            default: "0.00",
                            hide: true
                        },
                        {
                            title: "加价模板",
                            name: "shared_premium_template",
                            type: "select",
                            dict: "price_template,id,name",
                            placeholder: "请选择加价模板",
                            tips: "在【店铺共享 - 加价模板】里维护。模板能一次配好游客价、会员价、每个会员等级的价格并对价格取整；远端价变动时按同一个模板重算。模板选「成本价」且共享店铺开了「成本价基准用账号拿货价」时按拿货价加价，其余情况按上游商品价加价",
                            hide: true
                        }
                    ]
                },
            ]),
            assign: assign,
            autoPosition: true,
            content: {
                css: {
                    height: "auto",
                    overflow: "inherit"
                }
            },
            height: "auto",
            width: "960px",
            done: () => {
                if (!controllerActive) return;
                table?.refresh();
                after && after();
            }
        });
    }

    const uploadCard = (commodityId, after = null) => {
        if (!controllerActive) return;
        let skuRevision = 0;
        const createForms = [];
        const refresh = () => {
            if (!controllerActive) return;
            table?.refresh();
            after && after();
        };
        // File cards (card_type 2) come from card-file-upload.js; without it the form stays text-only.
        const fileCards = window.CardFileUploader ? window.CardFileUploader.cardForm({isActive: () => controllerActive, done: refresh}) : null;
        const arrange = fileCards ? fileCards.arrange : fields => fields.filter(Boolean);
        component.popup({
            submit: fileCards ? fileCards.submit : '/admin/api/card/save',
            submitRoute: '/admin/api/card/save',
            renderComplete: fileCards ? fileCards.renderComplete : undefined,
            tab: [
                {
                    name: util.icon("fa-duotone fa-regular fa-folder-arrow-up") + i18n(" 上传卡密"),
                    form: arrange([
                        {
                            title: false,
                            name: "commodity_id",
                            type: "input",
                            default: commodityId,
                            hide: true,
                            complete: (_, __) => {
                                const revision = ++skuRevision;
                                _.setRadio("race_get_mode", 0, true);
                                _.setInput("race_input", "");

                                _.hide("race");
                                _.hide("race_input");
                                _.clearComponent("race");
                                _.hide("race_get_mode");
                                createForms.forEach(k => _.removeForm(k));
                                createForms.length = 0;

                                util.get(`/admin/api/card/sku?commodityId=${commodityId}`, data => {
                                    if (!controllerActive || _.isDestroyed || revision !== skuRevision) return;
                                    if (!util.isEmptyOrNotJson(data?.category)) {
                                        let i = 0;
                                        for (const cKey in data.category) {
                                            _.addRadio("race", cKey, cKey, i === 0);
                                            i++;
                                        }
                                        _.show("race");
                                        _.show(`race_get_mode`);
                                    }
                                    if (!util.isEmptyOrNotJson(data?.sku)) {
                                        for (const sKey in data.sku) {
                                            let dict = [];
                                            for (const sk in data.sku[sKey]) {
                                                dict.push({id: sk, name: sk});
                                            }
                                            _.createForm({
                                                title: sKey,
                                                name: `sku.${sKey}`,
                                                type: "radio",
                                                dict: dict
                                            }, "race", "after");
                                            createForms.push(`sku-${sKey}`);
                                        }
                                    }
                                });

                            }
                        },
                        {
                            title: "种类获取方法",
                            name: "race_get_mode",
                            type: "radio",
                            dict: [{id: 0, name: "自动获取"}, {id: 1, name: "手动填写(如独立设置了会员等级)"}],
                            hide: true,
                            change: (_, __) => {
                                if (__ == 1) {
                                    _.hide("race");
                                    _.show("race_input");
                                } else {
                                    _.show("race");
                                    _.hide("race_input");
                                }
                            }
                        },
                        {
                            title: "商品种类",
                            name: "race_input",
                            type: "input",
                            placeholder: "请填写商品种类",
                            hide: true
                        },
                        {
                            title: "商品种类",
                            name: "race",
                            type: "radio",
                            placeholder: "商品类别，一般你用不着，而且不懂不要乱填哦，想用请查看说明文档",
                            hide: true
                        },
                        {
                            title: "备注信息",
                            name: "note",
                            type: "input",
                            placeholder: "备注信息(可空)，方便查询某次添加的卡密"
                        },
                        {
                            title: "卡密类型",
                            name: "card_type",
                            type: "radio",
                            dict: [
                                {id: 0, name: "普通卡密"},
                                {id: 1, name: "账号/预告"}
                            ].concat(fileCards ? [fileCards.typeOption] : []),
                            change: (form, val) => {
                                const type = Number(val);
                                type === 0 ? form.show("general_card") : form.hide("general_card");
                                type === 1 ? form.show("account_card") : form.hide("account_card");
                                fileCards && fileCards.switchType(form, type);
                            }
                        },
                        {
                            title: false,
                            name: "general_card",
                            type: "custom",
                            complete: (form, dom) => {
                                dom.html(`<div class="uc-cardtip">
          <p>${i18n('一行一个库存卡密，内容随意。买家购买后直接获得该行内容。')}</p>
          <div class="uc-cardtip__label">${i18n('示例')}</div>
          <pre class="uc-cardtip__code">ABCDEF-GHIJK-LMNOP
VIP-2025-0821-XYZ</pre>
        </div>`);
                            }
                        },
                        {
                            title: false,
                            hide: true,
                            name: "account_card",
                            type: "custom",
                            complete: (form, dom) => {
                                dom.html(`<div class="uc-cardtip">
          <p>${i18n('一行一个，必须使用')} <code>║</code> ${i18n('分隔，结构为：')}<b>${i18n('卡密本体')} ║ ${i18n('预告信息')} ║ ${i18n('自选加价金额')}(${i18n('可选')}) ║ ${i18n('自选加价成本')}(${i18n('可选')})</b></p>
          <ul class="uc-cardtip__legend">
            <li><span class="a-badge a-badge-dark">${i18n('卡密本体')}</span><span>${i18n('买家付款后实际获得的完整内容')}</span></li>
            <li><span class="a-badge a-badge-success">${i18n('预告信息')}</span><span>${i18n('买家下单时可见，用于自选')}</span></li>
            <li><span class="a-badge a-badge-warning">${i18n('自选加价金额')}</span><span>${i18n('选填，不写默认为')} 0</span></li>
            <li><span class="a-badge a-badge-primary">${i18n('自选加价成本')}</span><span>${i18n('选填，不写默认为')} 0</span></li>
          </ul>
          <div class="uc-cardtip__label">${i18n('示例')}</div>
          <pre class="uc-cardtip__code">${i18n('账号')}:testname--${i18n('密码')}:testpassword123║${i18n('大区')}:${i18n('神境之地')}--${i18n('等级')}:100║5.5║2.5
ACC_US_12M_9F2K-7QPA-88XZ║${i18n('地区')}:${i18n('美区')}·${i18n('时长')}:12${i18n('个月')}║20║8
ACC_JP_6M_0KLD-22MM-PP31║${i18n('地区')}:${i18n('日区')}·${i18n('时长')}:6${i18n('个月')}</pre>
          <div class="uc-cardtip__warn"><span class="material-icons-outlined">warning_amber</span><span>${i18n('必须使用特殊符号')} <strong>║</strong>（U+2551），${i18n('不要用普通竖线')} |</span></div>
        </div>`);
                            }
                        },
                        fileCards ? fileCards.field() : null,
                        {
                            title: "卡密信息",
                            name: "secret",
                            type: "textarea",
                            placeholder: "卡密信息，一行一个",
                            preserveLiteral: true,
                            height: 200,
                            required: true
                        },
                        {
                            title: "去除重复",
                            name: "unique",
                            type: "switch",
                            text: "启用（保持数据唯一，会占用CPU资源）"
                        },
                    ])
                },
            ],
            autoPosition: true,
            height: "auto",
            width: "680px",
            done: refresh
        });
    }

    const banCommodity = (row, after = null) => {
        if (!controllerActive) return;
        component.popup({
            submit: '/admin/api/commodity/ban',
            tab: [
                {
                    name: util.icon("fa-duotone fa-regular fa-ban") + i18n(" 平台下架"),
                    form: [
                        {title: "", name: "id", type: "input", hide: true, default: row.id},
                        {
                            title: false,
                            name: "ban_tips",
                            type: "custom",
                            complete: (form, dom) => {
                                dom.html(`<div style="font-size:13px;line-height:1.7">${i18n('下架后商户不能自行上架，解除前一直保持下架。')}</div>`);
                            }
                        },
                        {title: "下架原因", name: "reason", type: "textarea", placeholder: "商户在商品列表里能看到，可留空", height: 90}
                    ]
                }
            ],
            autoPosition: true,
            height: "auto",
            width: "380px",
            maxmin: false,
            done: () => {
                if (!controllerActive) return;
                table?.refresh();
                after && after();
            }
        });
    };

    const unbanCommodity = (row, after = null) => {
        if (!controllerActive) return;
        message.ask(i18n('解除后商户可以自行重新上架，商品目前仍是下架状态。'), () => {
            util.post('/admin/api/commodity/unban', {id: row.id}, res => {
                if (!controllerActive || !table) return;
                message.success(res.msg || i18n('已解除'));
                table.refresh();
                after && after();
            });
        }, i18n('解除平台下架'), i18n('确认解除'));
    };

    const cloneOf = row => {
        const clone = {...row};
        delete clone.id;
        delete clone.shared_code;
        delete clone.code;
        delete clone.shared_id;
        delete clone.shared;
        return clone;
    };

    const deleteCommodity = (id, name, after = null) => {
        confirmCommodityDelete([id], name, () => {
            util.post('/admin/api/commodity/del', {list: [id]}, () => {
                if (!controllerActive || !table) return;
                message.success("删除成功");
                table.refresh();
                after && after();
            });
        });
    };

    //表格开关同一个接口（table.setUpdate），只改这一个字段
    const updateCommodity = (id, field, value) => new Promise((resolve, reject) => {
        if (!controllerActive) {
            reject();
            return;
        }
        util.post('/admin/api/commodity/save', {[field]: value, id: id}, res => {
            if (controllerActive) table?.refresh();
            resolve(res);
        }, res => {
            if (controllerActive) message.error(res?.msg || i18n('操作失败'));
            reject(res);
        }, () => {
            if (controllerActive) message.error(i18n('网络错误，请稍后重试'));
            reject();
        });
    });

    //编辑、克隆要整行数据：当前页里有就用表格里的那一行，没有（从网址直接打开的）就按 ID 取一条
    const withRow = (id, run) => {
        const row = (table?.getRows?.() || []).find(item => String(item?.id) === String(id));
        if (row) {
            run(row);
            return;
        }
        util.post({
            url: '/admin/api/commodity/data',
            data: {page: 1, limit: 1, 'equal-id': id},
            done: res => {
                if (!controllerActive) return;
                const found = (res?.data?.list || []).find(item => String(item?.id) === String(id));
                found ? run(found) : message.error(i18n('商品不存在'));
            }
        });
    };

    // 拖动排序：公共实现在 drag-sort.js（与分类管理共用，行为一模一样）。电脑版拖手柄，手机版长按整张卡片。
    // 商品列表分页且可筛选：后端只在「这一页商品当前占着的位置」里重排，其它商品原地不动，所以筛选、翻页时都能拖。
    const dragEnabled = Boolean(window.MdTableDragSort);
    let dragSort = null;
    let categoryTree = null;
    let drawer = null;

    table = new Table("/admin/api/commodity/data", "#commodity-table");
    table.setUpdate("/admin/api/commodity/save");
    table.setColumns([
        {checkbox: true}
        , {
            field: 'name', title: '商品', formatter: (val, item) => {
                //列表里显示缩略图（cover_thumb，没有时用原图），点开放大仍是原图（data-preview）
                const cover = item.cover
                    ? `<img src="${escapeAttr(item.cover_thumb || item.cover)}" data-preview="${escapeAttr(item.cover)}" data-id="${item.id}" class="render-image md-commodity-cell__cover" alt="${i18n('放大图片')}" width="44" height="44" loading="lazy" decoding="async">`
                    : `<span class="md-commodity-cell__cover md-commodity-cell__cover--ph"><i class="fa-duotone fa-regular fa-image"></i></span>`;
                const path = Array.isArray(item.category_path) ? item.category_path : [];
                const sep = `<span class="md-commodity-cell__cat-sep">›</span>`;
                const cat = path.length
                    ? `<span class="md-commodity-cell__cat">${path.map(s => `<span class="md-commodity-cell__cat-seg">${s}</span>`).join(sep)}</span>`
                    : '';
                const flags = [];
                if (Number(item.ban) === 1) {
                    flags.push(`<span class="badge badge-light-danger">${i18n('平台下架')}</span>`);
                    if (item.ban_reason) flags.push(`<small class="text-muted">${escapeHtml(item.ban_reason)}</small>`);
                }
                if (!item.owner && Number(item.substation_disable) === 1) {
                    flags.push(`<span class="badge badge-light-info">${i18n('仅主站')}</span>`);
                }
                const flag = flags.length ? `<span style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:2px">${flags.join('')}</span>` : '';
                return `<div class="md-commodity-cell">${cover}<div class="md-commodity-cell__text"><span class="md-commodity-cell__name">${val ?? ''}</span>${flag}${cat}</div></div>`;
            }
        }
        , {
            field: 'card_count', title: '库存', class: "nowrap", formatter: function (val, item) {
                if (item.shared_id > 0) {
                    return '-';
                }
                if (item.delivery_way == 0) {
                    const count = `<a class='sku-stock-view' data-id='${item.id}' title='${i18n('点击查看')}SKU${i18n('详细库存')}' href='javascript:void(0);' style='color: var(--md-primary); font-weight: 600;'>${item.card_count}</a>`;
                    if (mobileAdminEnabled()) return count + skuOutageBadge(item);
                    return count + ` <a class='add-card' data-id='${item.id}' style='color: green;' href='javascript:void(0);'>${i18n('加卡')}</a>` + skuOutageBadge(item);
                }
                return item.stock;
            }
        }
        , {field: 'price', title: '零售价'}
        , {field: 'user_price', title: '会员价'}
        , {field: 'order_today_amount', title: '今日'}
        , {field: 'order_yesterday_amount', title: '昨日'}
        , {field: 'order_week_amount', title: '本周'}
        , {field: 'order_all_amount', title: '全部'}
        , ...(dragEnabled ? [MdTableDragSort.column()] : [])
        , {field: 'sort', title: '排序'}
        , {
            field: 'share_url', title: '推广链接', type: "button", buttons: [
                {
                    icon: 'fa-duotone fa-regular fa-copy',
                    class: "text-primary",
                    title: "复制",
                    click: (event, value, row, index) => {
                        util.copyTextToClipboard(row.share_url, () => {
                            message.success("复制成功");
                        });
                    }
                },
            ]
        }
        , {
            field: 'owner', title: '商家', formatter: (_, __) => mdOwnerCell(_)
        }
        , {
            field: 'shared', title: '对接平台', formatter: format.shared
        }
        , {
            field: 'status', title: '状态', type: "switch", text: "上架|下架", reload: true, class: "nowrap"
        },
        {
            field: 'recommend', title: '推荐', type: "switch", text: "已推荐|未推荐", reload: true, class: "nowrap"
        },
        //操作列不再显示：编辑、克隆、加卡、平台下架、删除都在商品详情抽屉里（commodity-drawer.js）。
        //留一个隐藏的按钮给手机版卡片用（recipes.js 的 openAction: 'operation:0'）
        {
            field: 'operation', title: '操作', type: 'button', visible: false, buttons: [
                {
                    icon: 'fa-duotone fa-regular fa-eye',
                    class: "text-primary",
                    title: '查看详情',
                    //抽屉脚本没载入时（极少见）退回编辑弹窗，至少还能改商品
                    click: (event, value, row) => drawer ? drawer.open(row.id) : modal(util.icon("fa-duotone fa-regular fa-pen-to-square me-1") + i18n("修改商品"), row)
                },
                //Swipe and long-press on the phone. recipes.js counts them: append, never insert
                {
                    icon: 'fa-pen-to-square', title: '编辑', show: mobileAdminEnabled,
                    click: (event, value, row) => modal(util.icon("fa-duotone fa-regular fa-pen-to-square me-1") + i18n("修改商品"), row)
                },
                {
                    icon: 'fa-key', title: '添加卡密', show: row => mobileAdminEnabled() && Number(row.delivery_way) === 0 && !(Number(row.shared_id) > 0),
                    click: (event, value, row) => uploadCard(row.id)
                },
                {icon: 'fa-trash-can', title: '删除', show: mobileAdminEnabled, click: (event, value, row) => deleteCommodity(row.id, row.name)}
            ]
        },
    ]);

    table.setSearch([
        {
            title: "显示范围：整站",
            name: "display_scope",
            type: "select",
            dict: [
                {id: 1, name: "仅主站"},
                {id: 2, name: "仅商家"}
            ],
            change: (search, val) => {
                if (val == 2) {
                    search.show("user_id");
                } else {
                    search.hide("user_id");
                }
                categoryTree?.reload();
            }
        },
        {
            title: "搜索商家",
            name: "user_id",
            hide: true,
            type: "remoteSelect",
            dict: "user->business_level>0,id,username",
            change: () => categoryTree?.reload()
        },
        {title: "商品名称(模糊搜索)", name: "search-name", type: "input"},
        {title: "对接平台", name: "equal-shared_id", type: "select", dict: "shared,id,name", search: true},
        {title: "平台下架", name: "equal-ban", type: "select", dict: [{id: 1, name: "仅看平台下架"}]},
    ]);
    table.setState("status", "_commodity_status");

    //分类树 attach 时已经取过一次：列表第一次带数据渲染完不必再取（之前那次是占位渲染，还没有数据）；之后（增删改、筛选后）照旧刷新数量
    let listLoaded = false;
    table.onComplete((_, __, response) => {
        dragSort?.sync();
        if (!response) return;
        if (listLoaded) {
            categoryTree?.refreshSoon();
        } else {
            //网址带 ?view=ID（分享、刷新、从会员详情返回）：列表第一次出来后还原商品详情
            drawer?.openFromUrl();
        }
        listLoaded = true;
    });

    // 左侧分类树（取代原来的「商品分类」下拉）：点分类筛选商品，含全部下级分类；跟随上方的显示范围
    if (window.MdCategoryTree) {
        categoryTree = MdCategoryTree.attach({
            layout: document.getElementById('commodity-layout'),
            panel: document.getElementById('commodity-category-panel'),
            bar: document.getElementById('commodity-category-bar'),
            url: '/admin/api/commodity/categoryTree',
            scope: () => {
                const search = table?.getSearchData?.() || {};
                return {display_scope: search.display_scope ?? '', user_id: search.user_id ?? ''};
            },
            onSelect: id => {
                if (!controllerActive || !table) return;
                table.setWhere('category_tree', id || '');
                table.reload({pageNumber: 1});
            },
            // 在分类栏里改名 / 删除 / 启停分类后，商品行里显示的分类（删除时连带删掉的商品）也要跟着变
            onMutate: () => {
                if (controllerActive && table) table.refresh();
            }
        });
    }
    if (dragEnabled) {
        dragSort = MdTableDragSort.attach({
            table,
            selector: '#commodity-table',
            namespace: namespace + 'Drag',
            url: '/admin/api/commodity/reorder',
            isActive: () => controllerActive,
            hint: '按住拖动，调整商品顺序',
            singleText: '这一页只有这一个商品，不需要排序',
            blockedReason: () => {
                // 按其它列排过序时，列表显示的不是实际顺序，拖完会把这个顺序当成实际顺序存进去
                const sortField = String(table?.queryParams?.sort_field ?? '');
                if (sortField !== '' && !(sortField === 'sort' && String(table?.queryParams?.sort_rule ?? '') === 'asc')) {
                    return '列表正按其它列排序，显示的不是实际顺序，请刷新页面恢复默认排序后再拖动';
                }
                // 后端单次最多处理 500 个商品
                if ((table?.getRows?.() || []).length > 500) {
                    return '每页超过 500 个商品时不能拖动排序，请把每页条数调小';
                }
                return '';
            },
            // 卡片上显示商品主图和名称（名称单元格里还有分类路径，不能整格取文本）
            describe: tr => {
                const cell = tr.querySelector('.md-commodity-cell');
                return {
                    name: (cell?.querySelector('.md-commodity-cell__name')?.textContent || '').trim(),
                    icon: cell?.querySelector('img.md-commodity-cell__cover')?.getAttribute('src') || ''
                };
            }
        });
    }

    table.render();

    //商品详情抽屉：单击商品行打开（勾选框、开关、链接、封面这些有自己交互的地方除外）
    if (window.CommodityDrawer && window.RecordDrawer && window.RecordDrawer.create) {
        drawer = CommodityDrawer.create({
            rows: () => table?.getRows?.() || [],
            edit: (id, after) => withRow(id, row => modal(util.icon("fa-duotone fa-regular fa-pen-to-square me-1") + i18n("修改商品"), row, after)),
            clone: (id, after) => withRow(id, row => modal(util.icon("fa-duotone fa-regular fa-copy me-1") + i18n("克隆商品"), cloneOf(row), after)),
            uploadCard: (id, after) => uploadCard(id, after),
            ban: (id, after) => banCommodity({id: id}, after),
            unban: (id, after) => unbanCommodity({id: id}, after),
            remove: (id, name, after) => deleteCommodity(id, name, after),
            update: updateCommodity,
            filterCategory: id => {
                if (!controllerActive || !table || !(Number(id) > 0)) return;
                if (categoryTree?.choose) {
                    categoryTree.choose(Number(id));
                } else {
                    table.setWhere('category_tree', Number(id));
                    table.reload({pageNumber: 1});
                }
            },
            qrcode: (link, title) => showQrcode(link, title)
        });
        drawer.attach('#commodity-table');
    }


    $('.btn-app-create').off(namespace).on('click' + namespace, function () {
        modal(`<i class="fa-duotone fa-regular fa-circle-plus"></i> ${i18n('添加商品')}`);
    });

    $('.delist').off(namespace).on('click' + namespace, () => {
        let data = table.getSelectionIds();
        if (data.length == 0) {
            layer.msg(i18n("请至少勾选1个商品进行操作！"));
            return;
        }

        const delist = () => {
            util.post("/admin/api/commodity/status", {list: data, status: 0}, res => {
                if (!controllerActive || !table) return;
                message.success("全部下架完成");
                table.refresh();
            });
        };
        if (mobileAdminEnabled()) {
            AdminMobile.ask({title: i18n('下架 {count} 个商品？').replace('{count}', data.length), text: i18n('下架后不再展示和出售。'), action: i18n('下架')}, delist);
            return;
        }
        message.ask("您确定要下架选中的商品吗？", delist);
    });


    $('.listed').off(namespace).on('click' + namespace, () => {
        let data = table.getSelectionIds();
        if (data.length == 0) {
            layer.msg(i18n("请至少勾选1个商品进行操作！"));
            return;
        }
        const publish = () => {
            util.post("/admin/api/commodity/status", {list: data, status: 1}, res => {
                if (!controllerActive || !table) return;
                message.success("全部上架完成");
                table.refresh();
            });
        };
        if (mobileAdminEnabled()) {
            AdminMobile.ask({title: i18n('上架 {count} 个商品？').replace('{count}', data.length), action: i18n('上架')}, publish);
            return;
        }
        message.ask("您确定要上架选中的商品吗？", publish);
    });


    $('.btn-app-del').off(namespace).on('click' + namespace, () => {
        let data = table.getSelectionIds();
        if (data.length == 0) {
            layer.msg(i18n("请至少勾选1个商品进行操作！"));
            return;
        }
        confirmCommodityDelete(data, `${data.length} ${i18n('个商品')}`, () => {
            util.post("/admin/api/commodity/del", {list: data}, res => {
                if (!controllerActive || !table) return;
                showCommodityBatchDeleteResult(res);
                table.refresh();
            });
        });
    });


    $('.handle').off(namespace).on('click' + namespace, () => {
        let data = table.getSelectionIds();
        if (data.length == 0) {
            layer.msg(i18n("请至少勾选1个商品进行操作！"));
            return;
        }

        let join = data.join(",");
        let submitting = false;
        const submitBatchSettings = (formData, index) => {
            if (submitting) return;
            const changes = batchSettingDefinitions.filter(item => {
                const value = String(formData[item.name] ?? 'keep');
                return value === '0' || value === '1';
            });
            const templateId = String(formData.shared_premium_template || '');
            if (!changes.length && !templateId) {
                message.warning('请至少选择一项需要修改的设置');
                return;
            }
            const templateName = document.querySelector('select[name="shared_premium_template"]')?.selectedOptions?.[0]?.textContent;
            const apply = () => {
                submitting = true;
                util.post('/admin/api/commodity/fastEnable', formData, res => {
                    submitting = false;
                    if (!controllerActive || !table) return;
                    layer.close(index);
                    const count = Number(res.data?.selected_count || data.length);
                    if (res.data?.template_count !== undefined) {
                        showBatchTemplateResult(res.data);
                    } else {
                        message.success(`${i18n('已完成')} ${count} ${i18n('个商品的批量设置')}`);
                    }
                    table.refresh();
                }, error => {
                    submitting = false;
                    if (!controllerActive) return;
                    message.alert(error.msg || i18n('批量设置失败'), 'error');
                }, () => {
                    submitting = false;
                    if (!controllerActive) return;
                    message.error('网络错误，请稍后重试');
                });
            };
            if (mobileAdminEnabled()) {
                AdminMobile.ask({
                    title: i18n('修改 {count} 个商品？').replace('{count}', data.length),
                    text: changes.map(item => `${i18n(item.title)}：${String(formData[item.name]) === '1' ? i18n('开启') : i18n('关闭')}`)
                        .concat(templateId ? `${i18n('加价模板')}：${templateName || templateId}` : []),
                    action: i18n('修改')
                }, apply);
                return;
            }
            const summary = changes.map(item => {
                const enabled = String(formData[item.name]) === '1';
                return `<li><b>${item.title}</b> → ${enabled ? i18n('开启') : i18n('关闭')}</li>`;
            }).join('') + (templateId ? `<li><b>${i18n('加价模板')}</b> → ${escapeHtml(templateName || templateId)}</li>` : '');
            message.ask(
                `${i18n('将修改')} <b>${data.length} ${i18n('个商品')}</b>，${i18n('仅变更以下项目，其他设置保持原值：')}<ul style="text-align:left;margin:14px 0 0 22px">${summary}</ul>`,
                apply,
                i18n('确认批量设置'),
                i18n('确认应用')
            );
        };

        component.popup({
            submit: submitBatchSettings,
            submitRoute: '/admin/api/commodity/fastEnable',
            tab: [
                {
                    name: util.icon("fa-duotone fa-regular fa-sliders") + i18n(" 批量设置"),
                    form: [
                        {
                            title: "",
                            name: "list",
                            type: "input",
                            hide: true,
                            default: join
                        },
                        ...batchSettingDefinitions.map(batchSettingForm),
                        mobileAdminEnabled() ? {...batchTemplateField, tips: '仅对对接商品生效，下次同步时按新模板改价'} : batchTemplateField
                    ]
                },
            ],
            autoPosition: true,
            height: "auto",
            width: "380px",
            maxmin: false
        });
    });

    $(document).off('click' + namespace, '.add-card').on('click' + namespace, '.add-card', function () {
        const id = $(this).data("id");
        uploadCard(id);
    });

    //SKU库存明细弹窗：动态拉取该商品按 类别/SKU 组合的库存统计
    //注意：util.get 的回调入参已经是 res.data 本身(与 util.post 不同)
    const openSkuStock = (commodityId) => {
        util.get(`/admin/api/card/skuStock?commodityId=${commodityId}`, data => {
            if (!controllerActive) return;
            const list = data?.list ?? [];
            if (!list.length) {
                layer.msg(i18n("该商品还没有入库卡密"));
                return;
            }
            const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            let rows = '';
            list.forEach(item => {
                let sku = item.sku;
                if (typeof sku === 'string') {
                    try {
                        sku = JSON.parse(sku);
                    } catch (e) {
                        sku = null;
                    }
                }
                let skuText = '-';
                if (sku && typeof sku === 'object') {
                    skuText = Object.keys(sku).map(k => `${k}: ${sku[k]}`).join(' / ') || '-';
                }
                const race = (item.race && item.race !== '-') ? item.race : '-';
                const unsold = Number(item.unsold) || 0;
                rows += `<tr><td>${esc(race)}</td><td>${esc(skuText)}</td><td style="color:var(${unsold > 0 ? '--md-success' : '--md-error'});font-weight:600">${unsold}</td><td>${item.locked}</td><td>${item.sold}</td><td>${item.total}</td></tr>`;
            });
            layer.open({
                type: 1,
                title: `${util.icon("fa-duotone fa-regular fa-boxes-stacked")} SKU${i18n('库存')} - ${esc(String(data?.name ?? '').replace(/<[^>]*>/g, ''))}`,
                area: util.isPc() ? '640px' : ["100%", "100%"],
                shadeClose: true,
                content: `<div style="padding:16px;overflow:auto"><table class="table align-middle"><thead><tr><th>${i18n('类别')}</th><th>SKU</th><th>${i18n('未售')}</th><th>${i18n('锁定')}</th><th>${i18n('已售')}</th><th>${i18n('合计')}</th></tr></thead><tbody>${rows}</tbody></table></div>`
            });
        });
    };

    $(document).off('click' + namespace, '.sku-stock-view').on('click' + namespace, '.sku-stock-view', function () {
        openSkuStock($(this).data("id"));
    });

    //表格组件按 <img> 的 src 放大图片，而这里的 src 是缩略图：在捕获阶段先接住点击（与回车、空格），放大原图
    const zoomOriginal = event => {
        const img = event.target instanceof Element ? event.target.closest('#commodity-table img[data-preview]') : null;
        if (!img || (event.type === 'keydown' && !['Enter', ' '].includes(event.key))) return;
        event.preventDefault();
        event.stopPropagation();
        component.previewImage(img.getAttribute('data-preview'));
    };
    document.addEventListener('click', zoomOriginal, true);
    document.addEventListener('keydown', zoomOriginal, true);

    function destroy() {
        if (!controllerActive) return;
        controllerActive = false;
        document.removeEventListener('click', zoomOriginal, true);
        document.removeEventListener('keydown', zoomOriginal, true);
        $('.btn-app-create, .delist, .listed, .btn-app-del, .handle').off(namespace);
        $(document).off(namespace);
        dragSort?.destroy();
        dragSort = null;
        categoryTree?.destroy();
        categoryTree = null;
        drawer?.destroy();
        drawer = null;
        if (table && !table.isDestroyed && typeof table.destroy === 'function') table.destroy();
        table = null;
        if (window.__mdTradeCommodityDestroy === destroy) delete window.__mdTradeCommodityDestroy;
    }

    window.__mdTradeCommodityDestroy = destroy;
    $(document).off('pjax:beforeReplace' + namespace).one('pjax:beforeReplace' + namespace, destroy);

}();
