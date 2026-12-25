!function () {
    const table = new Table("/admin/api/user/data", "#user-table");
    //会员详情抽屉（user/drawer.js）：表格最后一栏的操作都搬进了抽屉，单击会员行打开
    let drawer = null;
    const refreshAll = () => {
        table.refresh();
        drawer && drawer.refresh();
    };
    const controllerLayers = new Set();
    const businessRows = new Map();
    let controllerActive = true;
    let accountConfirmationOpen = false;
    let groupUpdatePending = false;
    const openControllerLayer = options => {
        const originalEnd = options.end;
        let index;
        index = layer.open({
            ...options,
            end: function () {
                controllerLayers.delete(index);
                if (typeof originalEnd === 'function') return originalEnd.apply(this, arguments);
            }
        });
        if (controllerActive) controllerLayers.add(index); else layer.close(index);
        return index;
    };
    $(document)
        .off('pjax:beforeReplace.mdUserController')
        .one('pjax:beforeReplace.mdUserController', () => {
            controllerActive = false;
            controllerLayers.forEach(index => layer.close(index));
            controllerLayers.clear();
            businessRows.clear();
            $('.handle, .btn-app-del').off('.mdAdminUserToolbar');
            $(document).off('.mdUserBusinessDetails');
            if (accountConfirmationOpen && typeof Swal !== 'undefined') Swal.close();
            accountConfirmationOpen = false;
            groupUpdatePending = false;
        });
    const escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    const mobileAdminEnabled = () => Boolean(window.AdminMobile && window.AdminMobile.isEnabled && window.AdminMobile.isEnabled());
    //Money, status and deletion are the owner's alone, on the server as in the member drawer
    const ownerOnMobile = () => mobileAdminEnabled() && document.getElementById('user-table')?.dataset.owner === '1';
    const inputMeta = (name, attributes) => form => {
        $('.' + form.unique + ' input[name="' + name + '"]').attr(attributes);
    };
    const mobileAccountSubmit = (url, row, account) => {
        let confirming = false;
        let requesting = false;
        return (data, popupIndex) => {
            if (!controllerActive || confirming || requesting || accountConfirmationOpen) return;
            const action = String(data.action);
            if (!['0', '1'].includes(action)) {
                message.warning('请选择增加或扣减。');
                return;
            }
            const rawAmount = String(data.amount ?? '').trim();
            const amountNumber = Number(rawAmount);
            if (!/^\d+(?:\.\d{1,2})?$/.test(rawAmount) || !Number.isFinite(amountNumber) || amountNumber <= 0 || amountNumber > 99999999.99) {
                message.warning('请输入大于 0、最多两位小数且不超过 99999999.99 的数量。');
                return;
            }
            const amount = amountNumber.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
            const rawReason = String(data.log ?? '').trim();
            const reasonLength = Array.from(rawReason).length;
            if (reasonLength < 2 || reasonLength > 64) {
                message.warning('操作原因去除首尾空格后须为 2–64 个字。');
                return;
            }
            data = {...data, amount: amount, log: rawReason};
            const increase = action === '1';
            const direction = increase ? i18n('增加') : i18n('扣减');
            const username = escapeHtml(row.username || i18n('未命名会员'));
            const userId = escapeHtml(row.id ?? '-');
            const current = escapeHtml(row[account.field] ?? '0');
            const reason = escapeHtml(rawReason);
            const cumulativeLabel = account.totalLabel || i18n('累计统计');
            const cumulative = increase
                ? (String(data.total) === '1' ? `${i18n('计入')}${cumulativeLabel}` : `${i18n('不计入')}${cumulativeLabel}`)
                : `${i18n('扣减操作不影响')}${cumulativeLabel}`;
            const submit = () => {
                requesting = true;
                util.post({
                    url: url,
                    data: data,
                    done: res => {
                        requesting = false;
                        if (!controllerActive) return;
                        layer.close(popupIndex);
                        message.alert(!res.msg || res.msg === 'success' ? i18n('会员账户变动已保存。') : res.msg, 'success');
                        refreshAll();
                    },
                    error: res => {
                        requesting = false;
                        if (controllerActive) message.alert(res?.msg || i18n('会员账户变动未能保存。'), 'error');
                    },
                    fail: () => {
                        requesting = false;
                        if (controllerActive) message.error('网络异常，会员账户变动未提交。');
                    }
                });
            };
            confirming = true;
            accountConfirmationOpen = true;
            if (mobileAdminEnabled()) {
                const coin = account.field === 'coin';
                const worth = value => coin ? format.amounts(value) : `${format.currencySymbol()}${Number(value).toFixed(2)}`;
                const before = Number(row[account.field] ?? 0);
                const after = before + (increase ? 1 : -1) * Number(amount);
                const settled = () => {
                    confirming = false;
                    accountConfirmationOpen = false;
                };
                AdminMobile.ask({
                    title: i18n(increase ? '为 {name} 充值 {amount}？' : '从 {name} 扣除 {amount}？')
                        .replace('{amount}', coin ? `${worth(amount)} ${account.label}` : worth(amount))
                        .replace('{name}', () => row.username || i18n('未命名会员')),
                    text: [`${account.label} ${worth(before)} → ${worth(after)}`, `${i18n('原因')}：${rawReason}`],
                    action: increase ? i18n('充值') : i18n('扣除'),
                    danger: !increase,
                    cancel: settled
                }, () => {
                    settled();
                    if (controllerActive && !requesting) submit();
                });
                return;
            }
            Swal.fire({
                title: `${i18n('确认')}${direction}${account.label}`,
                html: `<div style="text-align:left;line-height:1.8;">
                    <div><b>${i18n('会员：')}</b>${username}（ID ${userId}）</div>
                    <div><b>${i18n('当前')}${account.label}：</b>${current}</div>
                    <div><b>${i18n('变动方向：')}</b>${direction}</div>
                    <div><b>${i18n('变动数量：')}</b>${escapeHtml(amount)}</div>
                    <div><b>${i18n('累计统计：')}</b>${escapeHtml(cumulative)}</div>
                    <div><b>${i18n('操作原因：')}</b>${reason}</div>
                    <div style="margin-top:10px;color:#d14343;">${i18n('提交后会立即写入账单并改变会员')}${account.label}，${i18n('无法在本页面一键撤销。')}</div>
                </div>`,
                icon: 'warning',
                showCancelButton: true,
                cancelButtonText: i18n('返回修改'),
                confirmButtonText: `${i18n('确认')}${direction}`
            }).then(result => {
                confirming = false;
                accountConfirmationOpen = false;
                if (!(result.isConfirmed === true || result.value === true) || !controllerActive || requesting) return;
                submit();
            });
        };
    };
    const detailValue = value => {
        value = String(value ?? '').trim();
        return value ? escapeHtml(value) : '-';
    };
    const safeExternalLink = (value, hostOnly = false) => {
        const label = String(value ?? '').trim();
        if (!label) return '-';
        let href = label;
        if (hostOnly && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//')) href = 'https://' + href;
        try {
            const parsed = new URL(href, window.location.origin);
            if (!['http:', 'https:'].includes(parsed.protocol)) return detailValue(label);
            return `<a href="${escapeHtml(parsed.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
        } catch (error) {
            return detailValue(label);
        }
    };
    const detailRow = (label, value) => `<div class="md-detail__row"><span class="md-detail__label">${escapeHtml(label)}</span><span class="md-detail__value">${value}</span></div>`;
    const renderBusinessDetail = (row, statistics) => {
        const business = row.business || {};
        const avatar = row.avatar || '/favicon.ico';
        const shopName = business.shop_name || row.username || i18n('未命名商户');
        return `<div class="md-detail md-user-business-detail">
            <div class="md-detail__header">${mdUserCell({avatar: escapeHtml(avatar), username: escapeHtml(shopName), id: escapeHtml(row.id)})}</div>
            <div class="md-detail__body">
                ${detailRow(i18n('浏览器标题'), detailValue(business.title))}
                ${detailRow(i18n('店铺公告'), detailValue(business.notice))}
                ${detailRow(i18n('客服 QQ'), detailValue(business.service_qq))}
                ${detailRow(i18n('客服链接'), safeExternalLink(business.service_url))}
                ${detailRow(i18n('子域名'), safeExternalLink(business.subdomain, true))}
                ${detailRow(i18n('绑定域名'), safeExternalLink(business.topdomain, true))}
                ${detailRow(i18n('主站商品'), business.master_display == 1 ? '<span class="text-success">' + i18n('显示') + '</span>' : '<span class="text-muted">' + i18n('隐藏') + '</span>')}
                ${detailRow(i18n('创建时间'), detailValue(business.create_time))}
                ${detailRow(i18n('今日交易'), detailValue(statistics.today_order_amount))}
                ${detailRow(i18n('昨日交易'), detailValue(statistics.yesterday_order_amount))}
                ${detailRow(i18n('本周交易'), detailValue(statistics.week_order_amount))}
                ${detailRow(i18n('本月交易'), detailValue(statistics.month_order_amount))}
                ${detailRow(i18n('总交易'), detailValue(statistics.total_order_amount))}
            </div>
        </div>`;
    };
    const renderLegacyBusinessDetail = (row, statistics) => {
        const business = row.business || {};
        const link = (value, hostOnly = false) => {
            const label = detailValue(value);
            if (label === '-') return label;
            return safeExternalLink(value, hostOnly);
        };
        return `<div style="padding:0;" class="more-table"><table class="layui-table"><tbody>
            <tr><td colspan="2" style="text-align:center;"><img src="${escapeHtml(row.avatar || '/favicon.ico')}" alt="" style="height:80px;width:80px;border-radius:100%;box-shadow:1px 1px 10px 1px #ed9b9bb3;"></td></tr>
            <tr><td>${i18n('店铺名称')}</td><td>${detailValue(business.shop_name)}</td></tr>
            <tr><td>${i18n('浏览器标题')}</td><td>${detailValue(business.title)}</td></tr>
            <tr><td>${i18n('店铺公告')}</td><td>${detailValue(business.notice)}</td></tr>
            <tr><td>${i18n('客服')}QQ</td><td>${detailValue(business.service_qq)}</td></tr>
            <tr><td>${i18n('客服链接')}</td><td>${link(business.service_url)}</td></tr>
            <tr><td>${i18n('子域名')}</td><td>${link(business.subdomain, true)}</td></tr>
            <tr><td>${i18n('绑定域名')}</td><td>${link(business.topdomain, true)}</td></tr>
            <tr><td>${i18n('主站商品')}</td><td>${business.master_display == 1 ? '<span style="color:green;">' + i18n('显示') + '</span>' : '<span style="color:green;">' + i18n('隐藏') + '</span>'}</td></tr>
            <tr><td>${i18n('创建时间')}</td><td>${detailValue(business.create_time)}</td></tr>
            <tr><td>${i18n('今日交易')}</td><td>${detailValue(statistics.today_order_amount)}</td></tr>
            <tr><td>${i18n('昨日交易')}</td><td>${detailValue(statistics.yesterday_order_amount)}</td></tr>
            <tr><td>${i18n('本周交易')}</td><td>${detailValue(statistics.week_order_amount)}</td></tr>
            <tr><td>${i18n('本月交易')}</td><td>${detailValue(statistics.month_order_amount)}</td></tr>
            <tr><td>${i18n('总交易')}</td><td>${detailValue(statistics.total_order_amount)}</td></tr>
        </tbody></table></div>`;
    };
    const openBusinessDetail = row => {
        const userId = Number(row?.id || 0);
        if (!userId || !row?.business_level || !row?.business) return;
        util.get(`/admin/api/user/statistics?id=${userId}`, statistics => {
            if (!controllerActive) return;
            const mobile = mobileAdminEnabled();
            component.popup({
                submit: false,
                maxmin: false,
                tab: [{
                    name: mobile
                        ? `<i class="fa-duotone fa-regular fa-store"></i> ${i18n('商户详情')}`
                        : `<i class="fa-duotone fa-regular fa-face-viewfinder"></i> ${i18n('查看商家')}`,
                    form: [{
                        title: false,
                        name: 'business_detail',
                        type: 'custom',
                        complete: (form, dom) => dom.html(mobile
                            ? renderBusinessDetail(row, statistics || {})
                            : renderLegacyBusinessDetail(row, statistics || {}))
                    }]
                }],
                autoPosition: true,
                height: 'auto',
                width: '520px'
            });
        });
    };
    const openWechatQr = (value, id) => {
        const mobile = mobileAdminEnabled();
        const targetClass = mobile ? `md-user-wechat-qr-${Number(id) || 0}` : `wxqrcode-${Number(id) || 0}`;
        openControllerLayer({
            ...(mobile ? {
                type: 1,
                title: '微信收款码',
                closeBtn: 1,
                anim: 2,
                area: ['100%', 'auto'],
                offset: 'b',
                maxmin: false,
                resize: false,
                move: false,
                shadeClose: true,
                skin: 'admin-mobile-layer-popup admin-mobile-layer-popup--sheet md-user-qr-layer',
                content: `<div class="md-user-wechat-qr ${targetClass}"></div>`
            } : {
                type: 1,
                title: false,
                closeBtn: 0,
                anim: 5,
                area: ['245px', '245px'],
                shadeClose: true,
                content: `<div class="${targetClass}" style="padding:22px 20px 20px 24px;overflow:hidden;"></div>`
            }),
            success: layero => {
                $(layero).find(`.${targetClass}`).qrcode({
                    render: 'canvas',
                    width: 200,
                    height: 200,
                    text: value
                });
            }
        });
    };

    $(document)
        .off('click.mdUserBusinessDetails', '.md-user-business-detail-trigger')
        .on('click.mdUserBusinessDetails', '.md-user-business-detail-trigger', function (event) {
            event.preventDefault();
            const row = businessRows.get(String($(this).attr('data-user-id') || ''));
            if (!row) return;
            if (drawer && typeof drawer.openTab === 'function') drawer.openTab(row.id, 'shop');
            else openBusinessDetail(row);
        })
        .off('click.mdAdminUserWechatQr', '.md-user-wechat-qr-trigger')
        .on('click.mdAdminUserWechatQr', '.md-user-wechat-qr-trigger', function () {
            const value = decodeURIComponent(String($(this).attr('data-wechat-code') || ''));
            if (value) openWechatQr(value, $(this).attr('data-user-id'));
        })
        .off('pjax:beforeReplace.mdAdminUserQr')
        .one('pjax:beforeReplace.mdAdminUserQr', () => {
            $(document).off('click.mdAdminUserWechatQr', '.md-user-wechat-qr-trigger');
        });

    const modal = function (title, a = {}) {
        let values = {...a};

        delete values.password;
        values?.group && (values.group_id = values.group.id);
        values?.business_level && (values.business_level = values.business_level.id);

        component.popup({
            submit: '/admin/api/user/save',
            tab: [
                {
                    name: title,
                    form: [
                        {
                            title: "头像", name: "avatar", type: "image",
                            uploadUrl: '/admin/api/upload/send',
                            photoAlbumUrl: '/admin/api/upload/get',
                            placeholder: "请选择图片", width: 64, height: 64
                        },
                        {
                            title: "用户名", name: "username", type: "input", placeholder: "请输入用户名",
                            inputmode: 'text', enterkeyhint: 'next',
                            complete: inputMeta('username', {autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false'})
                        },
                        {
                            title: "会员等级",
                            name: "group_id",
                            type: "select",
                            dict: "user_group,id,name",
                            placeholder: "请选择"
                        },
                        {
                            title: "商户等级",
                            name: "business_level",
                            type: "select",
                            dict: "business_level,id,name",
                            placeholder: "暂未开通"
                        },
                        {
                            title: "邮箱", name: "email", type: "input", placeholder: "请输入邮箱",
                            inputmode: 'email', enterkeyhint: 'next',
                            complete: inputMeta('email', {inputmode: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: 'false'})
                        },
                        {
                            title: "手机", name: "phone", type: "input", placeholder: "请输入手机号",
                            inputmode: 'tel', enterkeyhint: 'next',
                            complete: inputMeta('phone', {inputmode: 'tel', autocomplete: 'tel'})
                        },
                        {
                            title: "QQ", name: "qq", type: "input", placeholder: "请输入QQ号",
                            inputmode: 'numeric', enterkeyhint: 'next',
                            complete: inputMeta('qq', {inputmode: 'numeric', autocomplete: 'off'})
                        },
                        {
                            title: "登录密码", name: "password", type: "password", placeholder: "不修改请留空",
                            enterkeyhint: 'next',
                            complete: inputMeta('password', {autocomplete: 'new-password', autocapitalize: 'none', spellcheck: 'false'})
                        },
                        {
                            title: "上级ID", name: "pid", type: "input", placeholder: "请输入上级ID",
                            inputmode: 'numeric', enterkeyhint: 'done',
                            complete: inputMeta('pid', {inputmode: 'numeric', autocomplete: 'off'})
                        },
                        {title: "状态", name: "status", type: "switch", text: "正常"},
                    ]
                }
            ],
            assign: values,
            autoPosition: true,
            height: "auto",
            width: "520px",
            done: () => {
                refreshAll();
            }
        });
    }
    const USER_LOG_LABELS = {
        login: '登录成功', login_passkey: '通行密钥登录', login_fail: '登录失败', logout: '退出登录',
        password: '修改密码', email: '修改邮箱', phone: '修改手机', settlement: '资料/结算',
        totp_on: '开启两步验证', totp_off: '关闭两步验证', totp_recovery: '重置恢复码',
        fund_2fa_on: '开启资金验证', fund_2fa_off: '关闭资金验证', fund_verify: '资金验证通过',
        device_revoke: '退出设备', cash: '申请兑现', transfer: '转账',
        passkey_add: '添加通行密钥', passkey_remove: '删除通行密钥', app_key_reset: '重置对接密钥',
        ip_whitelist_add: '添加对接白名单', ip_whitelist_remove: '移除对接白名单', api_ip_denied: '对接下单被拒'
    };
    const USER_LOG_TONE = {
        login: 'success', login_passkey: 'success', logout: 'success',
        login_fail: 'danger', totp_off: 'danger', fund_2fa_off: 'danger', api_ip_denied: 'danger',
        password: 'warning', cash: 'warning', transfer: 'warning', device_revoke: 'warning', passkey_remove: 'warning', app_key_reset: 'warning', ip_whitelist_add: 'warning', ip_whitelist_remove: 'warning',
        email: 'primary', phone: 'primary', settlement: 'primary',
        totp_on: 'primary', totp_recovery: 'primary', fund_2fa_on: 'primary', fund_verify: 'primary', passkey_add: 'primary'
    };
    // 会员安全日志：就地弹层内挂一张自包含的 Table（复用后台通用表格组件），关闭时销毁
    const openUserLog = (row) => {
        const uid = Number(row.id) || 0;
        if (uid <= 0) return;
        const uname = escapeHtml(row.username || ('#' + uid));
        const mobile = mobileAdminEnabled();
        let logTable = null;
        openControllerLayer({
            type: 1,
            title: `${util.icon('fa-duotone fa-regular fa-shield-halved')} ${i18n('安全日志')} · ${uname}`,
            area: mobile ? ['100%', '100%'] : [Math.min(1160, Math.max(920, Math.floor(window.innerWidth * 0.94))) + 'px', '82%'],
            shadeClose: true,
            content: `<div class="md-user-log-wrap" style="padding:14px 16px 4px;"><table id="user-log-table"></table></div>`,
            success: () => {
                if (!controllerActive) return;
                logTable = new Table('/admin/api/user/log', '#user-log-table');
                logTable.setWhere('user_id', uid);
                logTable.setColumns([
                    {
                        field: 'action', title: '类型', width: 116, formatter: (val) => {
                            const tone = USER_LOG_TONE[val] || 'secondary';
                            const label = i18n(USER_LOG_LABELS[val] || val || '-');
                            return `<span class="badge badge-light-${tone}" style="white-space:nowrap;">${escapeHtml(label)}</span>`;
                        }
                    },
                    {field: 'content', title: '详情', width: 240, formatter: (val) => escapeHtml(val)},
                    {field: 'create_time', title: '时间', width: 172, formatter: (val) => `<span style="white-space:nowrap;">${escapeHtml(val)}</span>`},
                    {field: 'create_ip', title: 'IP', width: 140, formatter: (val) => `<span style="white-space:nowrap;">${escapeHtml(val)}</span>`},
                    {field: 'ua', title: '浏览器', formatter: (val) => escapeHtml(val)},
                    {
                        field: 'risk', title: '评估', width: 100, formatter: (val, item) => Number(item.risk) === 1
                            ? `<span class="badge badge-light-danger" style="white-space:nowrap;">${i18n('风险较高')}</span>`
                            : `<span class="badge badge-light-success" style="white-space:nowrap;">${i18n('无风险')}</span>`
                    }
                ]);
                logTable.setPagination(15, [15, 30, 50]);
                logTable.setSearch([
                    {title: '类型', name: 'equal-action', type: 'select', dict: Object.keys(USER_LOG_LABELS).map(k => ({id: k, name: USER_LOG_LABELS[k]}))},
                    {title: '详情', name: 'search-content', type: 'input'},
                    {title: 'IP地址', name: 'equal-create_ip', type: 'input'},
                    {title: '时间', name: 'between-create_time', type: 'date'}
                ]);
                logTable.setState('risk', [
                    {id: 0, name: '无风险'},
                    {id: 1, name: '风险较高'}
                ]);
                logTable.render();
            },
            end: () => {
                if (logTable && !logTable.isDestroyed && typeof logTable.destroy === 'function') logTable.destroy();
                logTable = null;
            }
        });
    };

    //—— 会员操作：原来挂在表格最后一栏，现在由会员详情抽屉调用 ——
    const accountPopup = (row, kind) => {
        const coin = kind === 'coin';
        const url = coin ? '/admin/api/user/coin' : '/admin/api/user/recharge';
        // A phone names the reason below the field instead of in a message at the top of the screen
        const checked = (value, reason) => mobileAdminEnabled() ? {required: true, regex: {value: value, message: reason}} : {};
        component.popup({
            submit: mobileAccountSubmit(url, row, coin
                ? {label: '硬币', field: 'coin', totalLabel: i18n('硬币累计')}
                : {label: '余额', field: 'balance', totalLabel: i18n('元气累计')}),
            submitRoute: url,
            tab: [
                {
                    name: coin
                        ? `<i class="fa-duotone fa-regular fa-coins"></i> ${i18n('硬币充值')}`
                        : "<i class='fa-duotone fa-regular fa-envelope-open-dollar'></i> " + i18n('余额充值'),
                    form: [
                        {
                            title: "类型",
                            name: "action",
                            type: "radio",
                            placeholder: "请选择",
                            default: 1,
                            dict: [
                                {id: 1, name: "<b style='color: green;'>" + i18n('充值') + "</b>"},
                                {id: 0, name: "<b style='color: red;'>" + i18n('扣费') + "</b>"},
                            ]
                        },
                        {
                            title: "金额", name: "amount", type: "input", placeholder: coin ? "请输入硬币数量" : "请输入金额",
                            inputmode: 'decimal', enterkeyhint: 'next',
                            ...checked('^(?!0+(?:\\.0+)?$)\\d{1,8}(?:\\.\\d{1,2})?$', '须大于 0，最多两位小数'),
                            complete: inputMeta('amount', {inputmode: 'decimal', autocomplete: 'off'})
                        },
                        {
                            title: "原因", name: "log", type: "input", placeholder: "请输入原因",
                            inputmode: 'text', enterkeyhint: 'done',
                            ...checked('^\\s*\\S.{0,62}\\S\\s*$', '须为 2–64 个字'),
                            complete: inputMeta('log', {autocomplete: 'off', maxlength: '64'})
                        },
                        {title: coin ? "硬币累计" : "元气累计", name: "total", type: "switch", text: "是", default: 1}
                    ]
                }
            ],
            assign: {id: row.id},
            autoPosition: true,
            height: "auto",
            width: "520px",
            maxmin: false,
            confirmText: i18n('核对并提交'),
            done: () => refreshAll()
        });
    };
    //编辑表单只带它自己的字段，别把抽屉里的统计、安全等嵌套资料一起交上去
    const editShape = row => ({
        id: row.id, avatar: row.avatar, username: row.username, group: row.group || null,
        business_level: row.business_level && typeof row.business_level === 'object' ? row.business_level : null,
        email: row.email, phone: row.phone, qq: row.qq, pid: row.pid, status: row.status
    });
    const setStatus = (row, status) => {
        if (Number(status) === 1) {
            util.post('/admin/api/user/save', {id: row.id, status: 1}, () => {
                message.success("启用成功");
                refreshAll();
            });
            return;
        }
        const disable = () => util.post('/admin/api/user/save', {id: row.id, status: 0}, () => {
            message.info("已禁用");
            refreshAll();
        });
        if (mobileAdminEnabled()) {
            AdminMobile.ask({
                title: i18n('禁用「{name}」？').replace('{name}', () => row.username || i18n('未命名会员')),
                text: i18n('禁用后不能登录。'),
                action: i18n('禁用'),
                danger: true
            }, disable);
            return;
        }
        message.ask(
            `${i18n('禁用后，会员')}“${escapeHtml(row.username || i18n('未命名会员'))}”（ID ${escapeHtml(row.id)}）${i18n('将无法正常使用账户。确认禁用吗？')}`,
            disable,
            i18n('确认禁用会员'),
            i18n('确认禁用')
        );
    };
    const removeUser = row => {
        const remove = () => {
            util.post("/admin/api/user/del", {list: [row.id]}, () => {
                message.success("删除成功");
                drawer && drawer.close();
                table.refresh();
            });
        };
        if (mobileAdminEnabled()) {
            AdminMobile.ask({
                title: i18n('删除「{name}」？').replace('{name}', () => row.username || i18n('未命名会员')),
                text: i18n('关联数据一并删除，不可恢复。'),
                action: i18n('删除')
            }, remove);
            return;
        }
        message.ask(`${i18n('将永久删除会员')}“${escapeHtml(row.username || i18n('未命名会员'))}”（ID ${escapeHtml(row.id)}）${i18n('及其关联数据，无法恢复。确认删除吗？')}`, remove);
    };
    const openGroup = row => {
        let pending = false;
        component.popup({
            submitRoute: '/admin/api/user/fastUpdateUserGroup',
            submit: (data, popupIndex) => {
                if (pending || !controllerActive) return;
                const groupId = Number(data.group_id || 0);
                if (!Number.isInteger(groupId) || groupId < 1) {
                    message.warning('请选择会员等级');
                    return;
                }
                pending = true;
                util.post({
                    url: '/admin/api/user/fastUpdateUserGroup',
                    data: {...data, list: String(row.id), group_id: groupId},
                    done: response => {
                        pending = false;
                        layer.close(popupIndex);
                        message.success(response?.msg || i18n('会员等级已更新'));
                        refreshAll();
                    },
                    error: response => {
                        pending = false;
                        message.error(response?.msg || i18n('会员等级更新失败'));
                    },
                    fail: () => {
                        pending = false;
                        message.error('网络异常，会员等级未修改');
                    }
                });
            },
            tab: [
                {
                    name: `<i class="fa-duotone fa-regular fa-ranking-star"></i> ${i18n('修改会员等级')}`,
                    form: [
                        {title: "会员等级", name: "group_id", type: "select", dict: "user_group,id,name", placeholder: "请选择", default: row.group ? row.group.id : ''}
                    ]
                }
            ],
            assign: {},
            autoPosition: true,
            content: {css: {height: "auto", overflow: "inherit"}},
            maxmin: false,
            height: "auto",
            width: "420px"
        });
    };
    //「同 IP 会员」：把登录 IP 填进搜索栏直接查
    const sameIp = ip => {
        if (!ip || !table.search) return;
        table.search.set('equal-login_ip', ip);
        table.search.submit();
        message.info(i18n('已按登录 IP 筛选会员'));
    };

    table.setColumns([
        {checkbox: true},
        {field: 'id', title: 'ID', width: 80, visible: false}
        , {
            field: 'avatar',
            title: '用户名',
            formatter: (_, row) => {
                const username = String(row?.username ?? '');
                if (!username) return mdUserCell(row);
                const userId = String(row?.id ?? '');
                const avatar = row?.avatar
                    ? `<img src="${escapeHtml(row.avatar)}" class="md-user-cell__avatar" alt="">`
                    : `<span class="md-user-cell__avatar md-user-cell__avatar--ph">${escapeHtml((username.charAt(0) || '?').toUpperCase())}</span>`;
                return `<div class="md-user-cell md-user-cell--copyable">${avatar}<div class="md-user-cell__text"><span class="md-user-cell__name-row"><span class="md-user-cell__name">${escapeHtml(username)}</span><button type="button" class="md-copyable-cell__copy" aria-label="${i18n('复制用户名')}" title="${i18n('复制用户名')}">${util.icon("fa-duotone fa-regular fa-copy")}</button></span><span class="md-user-cell__id">${escapeHtml(userId)}</span></div></div>`;
            },
            events: {
                'click .md-copyable-cell__copy': (event, _, row) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const username = String(row?.username ?? '');
                    if (!username) {
                        message.error('用户名为空，无法复制');
                        return;
                    }
                    util.copyTextToClipboard(
                        username,
                        () => message.success('用户名已复制'),
                        () => message.error('用户名复制失败')
                    );
                },
                'dblclick .md-copyable-cell__copy': event => {
                    event.preventDefault();
                    event.stopPropagation();
                }
            }
        }
        , {field: 'group', title: '会员等级', formatter: _ => format.group(_)}
        , {field: 'email', title: '邮箱'}
        , {field: 'phone', title: '手机号'}
        , {field: 'qq', title: 'QQ'}
        , {field: 'balance', title: '余额', formatter: _ => format.money(_, "green"), sort: true}
        , {field: 'recharge', title: '元气', sort: true}
        , {field: 'coin', title: '硬币', formatter: _ => format.money(_, "#447cf3"), sort: true}
        , {
            field: 'business_level', title: '商户信息', formatter: (_, row) => {
                if (!_) return '-';
                if (mobileAdminEnabled()) return format.group(_);
                businessRows.set(String(row.id), row);
                return `${escapeHtml(_.name)} <a class="text-primary md-user-business-detail-trigger" data-user-id="${Number(row.id) || 0}" href="#" data-acg-noop>${i18n('详细')}</a>`;
            }
        }
        , {field: 'parent', title: '上级', formatter: (_, __) => mdUserCell(_)}
        , {field: 'status', title: '状态', dict: "_user_status"}
        , {
            //操作都在会员详情抽屉里；这一栏不显示，只留「查看详情」给手机版卡片（recipes.js 的 openAction）
            field: 'operation', title: '操作', type: 'button', visible: false, buttons: [
                {
                    icon: 'fa-duotone fa-regular fa-id-card text-primary',
                    title: '查看会员详情',
                    tips: '查看会员详情',
                    click: (event, value, row) => drawer && drawer.open(row.id)
                },
                //Swipe and long-press on the phone. recipes.js counts them: append, never insert
                {icon: 'fa-wallet', title: '余额充值', show: ownerOnMobile, click: (event, value, row) => accountPopup(row, 'balance')},
                {
                    icon: 'fa-user-pen', title: '编辑', show: ownerOnMobile,
                    click: (event, value, row) => modal(`<i class="fa-duotone fa-regular fa-user-pen"></i> ${i18n('修改用户')}`, editShape(row))
                },
                {icon: 'fa-ranking-star', title: '修改会员等级', show: ownerOnMobile, click: (event, value, row) => openGroup(row)},
                {icon: 'fa-ban', title: '禁用', show: row => ownerOnMobile() && Number(row.status) === 1, click: (event, value, row) => setStatus(row, 0)},
                {icon: 'fa-circle-check', title: '启用', show: row => ownerOnMobile() && Number(row.status) === 0, click: (event, value, row) => setStatus(row, 1)},
                {icon: 'fa-trash-can', title: '删除', show: ownerOnMobile, click: (event, value, row) => removeUser(row)}
            ]
        },

    ]);


    table.setSearch([
        {title: "用户名", name: "search-username", type: "input", inputmode: 'search', enterkeyhint: 'search'},
        //UID 精确匹配：列表里用户名下面显示的就是这个号，照着填能直接定位到人。
        //用 equal 而不是 search，避免填 1 把 1/10/11/100 全捞出来
        {title: "UID", name: "equal-id", type: "input", inputmode: 'numeric', enterkeyhint: 'search'},
        {title: "会员等级", name: "equal-group_id", type: "select", dict: "user_group,id,name"},
        {title: "邮箱", name: "equal-email", type: "input", inputmode: 'email', enterkeyhint: 'search'},
        {title: "手机号", name: "equal-phone", type: "input", inputmode: 'tel', enterkeyhint: 'search'},
        {title: "QQ号", name: "equal-qq", type: "input", inputmode: 'numeric', enterkeyhint: 'search'},
        {title: "IP地址", name: "equal-login_ip", type: "input", inputmode: 'text', enterkeyhint: 'search'},
        {title: "上级ID", name: "equal-pid", type: "remoteSelect", dict: "user,id,username", default: util.urlParam('pid', /^\d{1,12}$/), defaultLabel: util.urlParam('uname', /^[^<>"'&]{1,64}$/)}
    ]);
    table.setState("status", "_user_status");

    table.render();

    drawer = window.MemberDrawer && typeof window.MemberDrawer.create === 'function' ? window.MemberDrawer.create({
        table: table,
        refreshAll: refreshAll,
        logLabels: USER_LOG_LABELS,
        logTones: USER_LOG_TONE,
        actions: {
            balance: row => accountPopup(row, 'balance'),
            coin: row => accountPopup(row, 'coin'),
            edit: row => modal(`<i class="fa-duotone fa-regular fa-user-pen"></i> ${i18n('修改用户')}`, editShape(row)),
            log: openUserLog,
            setStatus: setStatus,
            remove: removeUser,
            group: openGroup,
            wechatQr: openWechatQr,
            sameIp: sameIp
        }
    }) : null;
    if (drawer) {
        drawer.attach('#user-table');
        drawer.openFromUrl();
    }

    $('.handle').off('.mdAdminUserToolbar').on('click.mdAdminUserToolbar', () => {
        let selections = table.getSelectionIds();
        if (selections.length == 0) {
            message.error("请至少勾选1个会员进行操作！");
            return;
        }

        let join = selections.join(",");

        component.popup({
            submitRoute: '/admin/api/user/fastUpdateUserGroup',
            submit: (data, popupIndex) => {
                if (groupUpdatePending || !controllerActive) return;
                const groupId = Number(data.group_id || 0);
                if (!Number.isInteger(groupId) || groupId < 1) {
                    message.warning('请选择会员等级');
                    return;
                }
                const update = () => {
                    if (groupUpdatePending || !controllerActive) return;
                    groupUpdatePending = true;
                    util.post({
                        url: '/admin/api/user/fastUpdateUserGroup',
                        data: data,
                        done: response => {
                            groupUpdatePending = false;
                            if (!controllerActive) return;
                            layer.close(popupIndex);
                            message.success(response?.msg || i18n('会员等级已更新'));
                            table.refresh();
                        },
                        error: response => {
                            groupUpdatePending = false;
                            if (controllerActive) message.error(response?.msg || i18n('会员等级更新失败'));
                        },
                        fail: () => {
                            groupUpdatePending = false;
                            if (controllerActive) message.error('网络异常，会员等级未修改');
                        }
                    });
                };
                if (mobileAdminEnabled()) {
                    AdminMobile.ask({
                        title: i18n('修改 {count} 名会员的等级？').replace('{count}', selections.length),
                        text: i18n('新等级的规则立即生效。'),
                        action: i18n('修改')
                    }, update);
                    return;
                }
                message.ask(
                    `${i18n('将修改已选中的')} ${selections.length} ${i18n('名会员等级，并立即影响对应等级规则。确认继续吗？')}`,
                    update,
                    i18n('确认批量修改会员等级'),
                    i18n('确认修改')
                );
            },
            tab: [
                {
                    name: `<i class="fa-duotone fa-regular fa-user-pen"></i> ${i18n('批量修改会员等级')}`,
                    form: [
                        {
                            title: "",
                            name: "list",
                            type: "input",
                            hide: true,
                            default: join
                        },
                        {
                            title: "会员等级",
                            name: "group_id",
                            type: "select",
                            dict: "user_group,id,name",
                            placeholder: "请选择"
                        }
                    ]
                }
            ],
            assign: {},
            autoPosition: true,
            content: {
                css: {
                    height: "auto",
                    overflow: "inherit"
                }
            },
            maxmin: false,
            height: "auto",
            width: "520px",
            done: () => {
                table.refresh();
            }
        });
    });

    $('.btn-app-del').off('.mdAdminUserToolbar').on('click.mdAdminUserToolbar', () => {
        let selections = table.getSelectionIds();
        if (selections.length == 0) {
            message.error("请至少勾选1个会员进行操作！");
            return;
        }

        const remove = () => {
            util.post("/admin/api/user/del", {list: selections}, res => {
                message.success("全部删除完毕");
                table.refresh();
            });
        };
        if (mobileAdminEnabled()) {
            AdminMobile.ask({
                title: i18n('删除 {count} 名会员？').replace('{count}', selections.length),
                text: i18n('关联数据一并删除，不可恢复。'),
                action: i18n('删除')
            }, remove);
            return;
        }
        message.ask(`${i18n('将永久删除已选中的')} ${selections.length} ${i18n('名会员及其关联数据，无法恢复。确认删除吗？')}`, remove);
    });
}();
