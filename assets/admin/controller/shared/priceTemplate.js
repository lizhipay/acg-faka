!function () {
    const namespace = '.mdSharedPriceTemplateController';
    let table, controllerActive = true;
    let groupRevision = 0;

    if (typeof window.__mdPriceTemplateDestroy === 'function') window.__mdPriceTemplateDestroy();

    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);

    //商品名常带 <b>/<span> 等美化标签，预览里只要纯文本，
    //否则会把标签本身当内容显示出来
    const plainText = value => {
        const holder = document.createElement('div');
        holder.innerHTML = String(value ?? '');
        return (holder.textContent || '').trim();
    };

    const BASE = [
        {id: 0, name: '成本价'},
        {id: 1, name: '当前售价'}
    ];
    const TYPE = [
        {id: 1, name: '百分比 (%)'},
        {id: 0, name: '固定金额 (元)'}
    ];
    const ROUNDING = [
        {id: 0, name: '不取整（保留小数）'},
        {id: 1, name: '四舍五入到整元'},
        {id: 2, name: '向上取整到整元'}
    ];

    const typeName = value => (TYPE.find(t => t.id === Number(value)) || {}).name || '-';
    //加价值的可读写法：百分比 +30%、固定金额 +3.00 元；负数即为降价
    const ruleText = (type, value) => {
        const number = Number(value || 0);
        const sign = number >= 0 ? '+' : '';
        return Number(type) === 1 ? `${sign}${number}%` : `${sign}${number.toFixed(2)} 元`;
    };

    /**
     * 模板编辑弹窗。会员等级规则用一张表编辑，值留空＝该等级不参与模板（保留商品原有配置）。
     */
    const PHONE_TIPS = {
        base: '对接商品要按拿货价加价，需在共享店铺开启「成本价基准用账号拿货价」',
        guest_value: '30 即加 30% 或 30 元，负数为降价',
        user_value: '会员等级没有单独设置时生效',
        rounding: ''
    };
    const phoneTips = fields => mobileAdminEnabled() ? fields.map(field => ({...field, tips: PHONE_TIPS[field.name]})) : fields;
    const modal = (title, assign = {}) => {
        component.popup({
            submit: '/admin/api/priceTemplate/save',
            tab: [
                {
                    name: title,
                    form: phoneTips([
                        {title: 'id', name: 'id', type: 'input', hide: true},
                        {title: 'level_config', name: 'level_config', type: 'textarea', hide: true},
                        {
                            title: '模板名称',
                            name: 'name',
                            type: 'input',
                            required: true,
                            placeholder: '例如：对接商品-标准加价'
                        },
                        {
                            title: '加价基准',
                            name: 'base',
                            type: 'radio',
                            dict: BASE,
                            default: 0,
                            tips: '成本价＝商品的进货价；当前售价＝商品现在的游客价。对接商品要在共享店铺开启「成本价基准用账号拿货价」，才会按拿货价加价。'
                        },
                        {
                            title: '游客价加价方式',
                            name: 'guest_type',
                            type: 'radio',
                            dict: TYPE,
                            default: 1
                        },
                        {
                            title: '游客价加价值',
                            name: 'guest_value',
                            type: 'input',
                            inputmode: 'decimal',
                            default: '0',
                            tips: '百分比填 30 表示在基准价上 +30%；固定金额填 3 表示 +3 元。填负数即为降价。'
                        },
                        {
                            title: '会员价加价方式',
                            name: 'user_type',
                            type: 'radio',
                            dict: TYPE,
                            default: 1
                        },
                        {
                            title: '会员价加价值',
                            name: 'user_value',
                            type: 'input',
                            inputmode: 'decimal',
                            default: '0',
                            tips: '登录用户看到的基准价（未单独设置等级价时生效）。'
                        },
                        {
                            title: '价格取整',
                            name: 'rounding',
                            type: 'select',
                            dict: ROUNDING,
                            default: 0,
                            tips: '按百分比加价后常出现小数，可统一取整到整元。'
                        },
                        {
                            title: false,
                            name: 'level_rules',
                            type: 'custom',
                            submit: false,
                            complete: (form, dom) => {
                                const revision = ++groupRevision;
                                dom.html(`<div class="mcy-card"><div class="text-gray-600 fs-7 mb-3">${mobileAdminEnabled() ? i18n('会员等级加价，留空则保留商品原有的等级价') : i18n('会员等级加价：留空表示该等级不参与本模板，应用时保留商品原有的等级价。')}</div><table id="tpl-group-table"></table></div>`);

                                util.get('/admin/api/group/data', res => {
                                    if (!controllerActive || form.isDestroyed || revision !== groupRevision) return;

                                    let config = {};
                                    try {
                                        const raw = form.getData('level_config');
                                        config = JSON.parse(raw ? decodeURIComponent(raw) : '{}') || {};
                                    } catch (e) {
                                        config = {};
                                    }

                                    const list = (res.list || []).map(item => {
                                        const rule = config[item.id] || {};
                                        return Object.assign({}, item, {
                                            rule_type: rule.type ?? 1,
                                            rule_value: rule.value ?? ''
                                        });
                                    });

                                    const sync = () => form.setTextarea('level_config', JSON.stringify(config));
                                    const groupTable = new Table(list, dom.find('#tpl-group-table'));

                                    groupTable.setColumns([
                                        {
                                            field: 'name', title: '会员等级', class: 'nowrap',
                                            formatter: (_, row) => format.group(row)
                                        },
                                        {
                                            field: 'rule_type', title: '加价方式', type: 'select', dict: TYPE,
                                            change: (value, row) => {
                                                config[row.id] = config[row.id] || {};
                                                config[row.id].type = Number(value);
                                                if (config[row.id].value === undefined || config[row.id].value === '') delete config[row.id];
                                                sync();
                                            }
                                        },
                                        {
                                            field: 'rule_value', title: '加价值', type: 'input',
                                            //表格组件会把空值渲染成 "-"，这里还原成空白：本列留空＝该等级不参与模板
                                            formatter: value => (value === '-' ? '' : value),
                                            change: (value, row) => {
                                                if (value === '' || value === null) {
                                                    delete config[row.id];
                                                    sync();
                                                    return;
                                                }
                                                if (isNaN(Number(value))) {
                                                    layer.msg(i18n('加价值必须是数字'));
                                                    return;
                                                }
                                                config[row.id] = config[row.id] || {};
                                                config[row.id].type = Number(config[row.id].type ?? row.rule_type ?? 1);
                                                config[row.id].value = Number(value);
                                                sync();
                                            }
                                        }
                                    ]);
                                    groupTable.render();
                                });
                            }
                        }
                    ])
                }
            ],
            assign: assign,
            autoPosition: true,
            height: 'auto',
            width: '720px',
            done: () => {
                if (!controllerActive || !table) return;
                table.refresh();
            }
        });
    };

    const alertNothingApplicable = (total, baseLabel) => {
        if (Number(total) <= 0) {
            message.alert(i18n('当前范围内没有可应用的商品'), 'warning');
            return;
        }
        message.alert(`${i18n('命中')} ${Number(total)} ${i18n('个商品，但它们的')}${escapeHtml(baseLabel || '')}${i18n('都是 0，套用后价格会变成 0，已全部跳过。请先补齐')}${escapeHtml(baseLabel || '')}${i18n('，或改用其他加价基准。')}`, 'warning');
    };

    const renderApplyProgress = state => {
        const container = typeof Swal.getHtmlContainer === 'function' ? Swal.getHtmlContainer() : null;
        const view = container ? container.querySelector('.md-price-apply-progress') : null;
        if (!view) return;
        const total = Math.max(state.total, state.processed);
        const percent = total > 0 ? Math.min(100, Math.round(state.processed / total * 100)) : 0;
        view.querySelector('[data-role="count"]').textContent = `${state.processed} / ${total}`;
        view.querySelector('.progress-bar').style.width = `${percent}%`;
        view.querySelector('.progress').setAttribute('aria-valuenow', String(percent));
    };

    const openApplyProgress = state => {
        const phone = mobileAdminEnabled();
        Swal.fire({
            title: phone ? i18n('正在套用') : i18n('正在应用加价模板'),
            html: `<div class="md-price-apply-progress" style="text-align:left;">
                <div class="d-flex justify-content-between mb-2">${phone ? '' : `<span>${i18n('正在应用…')}</span>`}<span aria-live="polite">${i18n('已处理')} <b data-role="count">0 / 0</b></span></div>
                <div class="progress h-6px" role="progressbar" aria-label="${escapeHtml(i18n('应用进度'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="progress-bar bg-primary" style="width:0%;"></div></div>
                <div class="mt-3 text-gray-600 fs-7">${phone ? i18n('完成前请勿关闭页面。') : i18n('请勿关闭或刷新页面，完成后会自动提示。')}</div>
            </div>`,
            allowOutsideClick: false,
            allowEscapeKey: false,
            showConfirmButton: false,
            didOpen: () => renderApplyProgress(state)
        });
    };

    const leaveGuard = event => {
        event.preventDefault();
        event.returnValue = '';
    };

    /**
     * 分批应用（#1178）：服务端每批单独提交，这里带着 after_id 串行续批直到 done。
     * 切走页面也继续跑完剩下的批次，免得停在一半；出错时保留进度，可从中断处继续。
     */
    const runApply = (data, index, state) => {
        openApplyProgress(state);
        window.addEventListener('beforeunload', leaveGuard);

        const interrupted = (reason, uncertain = false) => {
            window.removeEventListener('beforeunload', leaveGuard);
            const total = Math.max(state.total, state.processed);
            if (mobileAdminEnabled()) {
                AdminMobile.ask({
                    title: i18n('没有全部套用'),
                    text: [
                        i18n('已处理 {done} / {total} 个商品。').replace('{done}', state.processed).replace('{total}', total),
                        reason,
                        uncertain ? i18n('最后一批可能已生效，按当前售价加价时继续会重复加价。') : i18n('继续时不会再改动已处理的商品。')
                    ],
                    action: i18n('继续')
                }, () => runApply(data, index, state));
                return;
            }
            message.ask(`<div style="text-align:left;line-height:1.8;">
                <div>${i18n('应用在中途停止：已处理')} <b>${state.processed}</b> / ${total}${i18n('，其中已改价')} <b>${state.applied}</b> ${i18n('个商品')}</div>
                <div class="text-danger">${escapeHtml(reason)}</div>
                ${uncertain ? `<div class="text-warning">${i18n('没有收到服务器响应，无法确认最后一批是否已生效；按「当前售价」加价的模板继续后，这一批可能会被再加一次价。')}</div>` : ''}
                <div class="mt-2">${i18n('从中断处继续，已处理的商品不会再改动；如果从头重新应用，按「当前售价」加价的模板会在已完成的商品上再加一次价。')}</div>
            </div>`, () => runApply(data, index, state), i18n('加价模板没有全部应用'), i18n('从中断处继续'));
        };

        const finish = msg => {
            window.removeEventListener('beforeunload', leaveGuard);
            Swal.close();
            if (state.applied === 0) {
                alertNothingApplicable(state.processed, state.base_label);
                return;
            }
            message.success(msg || `${i18n('已应用到')} ${state.applied} ${i18n('个商品')}`);
            layer.close(index);
        };

        const step = () => {
            util.post({
                url: '/admin/api/priceTemplate/apply',
                data: Object.assign({}, data, {chunk: 1, after_id: state.after_id, applied: state.applied}),
                loader: false,
                done: res => {
                    const chunk = res.data || {};
                    const processed = Number(chunk.processed || 0);
                    const afterId = Number(chunk.after_id || 0);
                    //没往前推进却说没完：再请求只会原地打转
                    if (chunk.done !== true && (processed <= 0 || afterId <= state.after_id)) {
                        interrupted(i18n('服务器返回的进度无效'));
                        return;
                    }
                    state.applied += Number(chunk.count || 0);
                    state.processed += processed;
                    state.after_id = Math.max(state.after_id, afterId);
                    state.total = Number(chunk.total ?? state.total) || state.total;
                    renderApplyProgress(state);
                    chunk.done === true ? finish(res.msg) : step();
                },
                error: res => interrupted(res?.msg || i18n('应用失败')),
                fail: () => interrupted(i18n('网络异常'), true)
            });
        };
        step();
    };

    const mobileAdminEnabled = () => Boolean(window.AdminMobile?.isEnabled?.());

    /** On the phone the preview is a sheet with one block per product; a table of six columns does not fit there */
    const openPreviewSheet = (impact, affected, skipped, run) => {
        const {ui, openSheet, overlay} = window.AdminMobile;
        const symbol = format.currencySymbol();
        const line = (label, before, after) => ui.element('p', '', [
            ui.element('span', '', label),
            before === after ? ui.element('b', '', symbol + after) : [`${symbol}${before} → `, ui.element('b', '', symbol + after)]
        ]);
        const products = (impact.preview || []).map(item => {
            const changes = Array.isArray(item.category_changes) ? item.category_changes : [];
            const rest = Number(item.category_count || 0) - changes.length;
            const lines = item.base_source === 'category' ? [] : [
                line(i18n('游客价'), item.old_price, item.new_price),
                line(i18n('会员价'), item.old_user_price, item.new_user_price)
            ];
            changes.forEach(change => lines.push(line(plainText(change.name), change.old, change.new)));
            if (rest > 0) lines.push(ui.element('small', '', i18n('另有 {count} 个种类价').replace('{count}', rest)));
            return ui.element('div', 'admin-mobile-price-change', [ui.element('strong', '', plainText(item.name)), ...lines]);
        });
        const notes = [i18n('该操作不可撤销。')];
        if (affected > products.length) notes.unshift(i18n('仅列出前 {count} 个。').replace('{count}', products.length));
        if (skipped > 0) notes.unshift(i18n('另有 {count} 个商品的{base}为 0，自动跳过。').replace('{count}', skipped).replace('{base}', plainText(impact.base_label)));
        openSheet({
            id: 'price-template-preview',
            title: i18n('价格变化'),
            content: ui.group({title: i18n('{count} 个商品').replace('{count}', affected), rows: products, note: notes.join('')}),
            primary: {label: i18n('套用'), icon: false, run: () => overlay.runAfterClose(run)}
        });
    };

    /**
     * 应用弹窗：选范围 -> 预览命中数量与前几条价格变化 -> 确认执行。
     */
    const applyModal = row => {
        component.popup({
            mobileTitle: i18n('套用「{name}」').replace('{name}', () => row.name),
            tab: [
                {
                    name: `${util.icon('fa-duotone fa-regular fa-wand-magic-sparkles')} ${i18n('应用模板')}：${escapeHtml(row.name)}`,
                    form: [
                        {title: 'template_id', name: 'template_id', type: 'input', hide: true},
                        {
                            title: mobileAdminEnabled() ? '套用范围' : '应用范围',
                            name: 'scope',
                            type: 'radio',
                            dict: [
                                {id: 'bound', name: `${i18n('仅绑定此模板')}（${Number(row.bound_count || 0)}）`},
                                {id: 'shared', name: '全部对接商品'},
                                {id: 'category', name: '指定分类'},
                                {id: 'all', name: '全部自营商品'}
                            ],
                            default: 'bound',
                            tips: '绑定：商品的加价模式选了这个模板',
                            change: (form, value) => {
                                value === 'category' ? form.show('category_id') : form.hide('category_id');
                            }
                        },
                        {
                            title: '商品分类',
                            name: 'category_id',
                            type: 'select',
                            dict: 'category->owner=0,id,name',
                            search: true,
                            hide: true,
                            placeholder: '请选择分类'
                        }
                    ]
                }
            ],
            assign: {template_id: row.id, scope: 'bound'},
            autoPosition: true,
            //分类下拉展开时会超出弹层高度，默认的 overflow 会把它裁掉，这里放它出去
            content: {
                css: {
                    height: 'auto',
                    overflow: 'inherit'
                }
            },
            height: 'auto',
            width: '600px',
            confirmText: i18n('预览影响'),
            submit: (data, index) => {
                util.post('/admin/api/priceTemplate/applyImpact', data, res => {
                    if (!controllerActive) return;
                    const impact = res.data || {};
                    const total = Number(impact.total || 0);
                    const affected = Number(impact.affected ?? total);
                    const skipped = Number(impact.skipped || 0);
                    if (total === 0) {
                        message.alert(i18n(data.scope === 'bound' ? '还没有商品绑定这个模板，可以在商品管理的批量设置里切换' : '当前范围内没有可应用的商品'), 'warning');
                        return;
                    }
                    if (affected === 0) {
                        alertNothingApplicable(total, impact.base_label);
                        return;
                    }
                    const run = () => runApply(data, index, {after_id: 0, applied: 0, processed: 0, total: total, base_label: impact.base_label});
                    if (mobileAdminEnabled()) {
                        openPreviewSheet(impact, affected, skipped, run);
                        return;
                    }

    const cell = 'padding:7px 12px;border-bottom:1px solid rgba(var(--md-on-surface-rgb,60,64,67),.08);';
                    const rows = (impact.preview || []).map(item => {
                        //种类价的变化直接列出来（前几个），纯种类商品的单价不变，光看单价会以为模板没生效
                        const changes = Array.isArray(item.category_changes) ? item.category_changes : [];
                        //已按成本价加过的种类价再套不会变：不变的只写价格不画箭头，全都不变时标出来
                        const catList = changes.map(c => c.old === c.new
                            ? `${escapeHtml(plainText(c.name))} ${escapeHtml(c.new)}`
                            : `${escapeHtml(plainText(c.name))} ${escapeHtml(c.old)}→<b style="color:#1a73e8;">${escapeHtml(c.new)}</b>`).join(' · ');
                        const catMore = Number(item.category_count || 0) > changes.length ? ` …${i18n('共')} ${Number(item.category_count)} ${i18n('个种类价')}` : '';
                        const catSame = Number(item.category_changed || 0) === 0 ? i18n('种类价不变：') : '';
                        const catTip = changes.length > 0
                            ? `<div style="font-size:11px;color:#9aa0a6;margin-top:2px;white-space:normal;">${catSame}${catList}${catMore}</div>`
                            : (Number(item.category_count || 0) > 0
                                ? `<div style="font-size:11px;color:#9aa0a6;margin-top:2px;">${i18n('含')} ${Number(item.category_count)} ${i18n('个种类价，随配置参数一起加价')}</div>`
                                : '');
                        //种类商品（含对接来的：上游对种类商品固定发成本价 0，拿货价按种类放在配置参数里）：
                        //下单按所选种类收费，单价不参与，基准列留空、单价不高亮，免得把没变的单价看成「新价格」
                        const byCategory = item.base_source === 'category';
                        const sourceTip = byCategory
                            ? `<div style="font-size:11px;color:#9aa0a6;margin-top:2px;white-space:normal;">${i18n('种类商品按所选种类计价，单价不参与加价')}</div>`
                            : '';
                        const newCell = byCategory ? `${cell}text-align:right;color:#9aa0a6;` : `${cell}text-align:right;font-weight:700;color:#1a73e8;`;
                        return `<tr>
                        <td style="${cell}">${escapeHtml(plainText(item.name))}${catTip}${sourceTip}</td>
                        <td style="${cell}text-align:right;">${byCategory ? '—' : escapeHtml(item.base)}</td>
                        <td style="${cell}text-align:right;color:#9aa0a6;">${escapeHtml(item.old_price)}</td>
                        <td style="${newCell}">${escapeHtml(item.new_price)}</td>
                        <td style="${cell}text-align:right;color:#9aa0a6;">${escapeHtml(item.old_user_price)}</td>
                        <td style="${newCell}">${escapeHtml(item.new_user_price)}</td>
                    </tr>`;
                    }).join('');

                    const skipTip = skipped > 0
                        ? `<div class="mb-2 text-warning">${i18n('另有')} <b>${skipped}</b> ${i18n('个商品的')}${escapeHtml(impact.base_label || '')}${i18n('为 0，会被自动跳过（避免价格被算成 0）。')}</div>`
                        : '';
                    const detail = `<div style="text-align:left;">
                        <div class="mb-3">${i18n('本次将影响')} <b>${affected}</b> ${i18n('个商品，以下为前几条的价格变化预览：')}</div>
                        ${skipTip}
                        <div style="overflow-x:auto;"><table style="width:100%;font-size:13px;border-collapse:collapse;white-space:nowrap;">
                            <thead><tr style="color:#9aa0a6;font-size:12px;">
                                <th style="${cell}text-align:left;white-space:normal;">${i18n('商品')}</th>
                                <th style="${cell}text-align:right;">${i18n('基准')}</th>
                                <th style="${cell}text-align:right;">${i18n('原游客价')}</th>
                                <th style="${cell}text-align:right;">${i18n('新游客价')}</th>
                                <th style="${cell}text-align:right;">${i18n('原会员价')}</th>
                                <th style="${cell}text-align:right;">${i18n('新会员价')}</th>
                            </tr></thead>
                            <tbody>${rows}</tbody>
                        </table></div>
                        <div class="mt-3 text-danger">${i18n('价格将被直接覆盖，且没有一键撤销，请确认预览结果无误。')}</div>
                    </div>`;

                    message.ask(detail, run, i18n('确认应用加价模板？'), i18n('确认应用'), {
                        width: 'min(92vw, 860px)',
                        //style.bundle.css 给所有 Swal 的正文区写死了 max-height:200px，
                        //预览表格会被压成三四行；这里只对本弹窗放开
                        customClass: {htmlContainer: 'md-price-preview'}
                    });
                });
                return false; //预览与执行都在这里处理，不走组件默认提交
            }
        });
    };

    table = new Table('/admin/api/priceTemplate/data', '#price-template-table');
    table.setColumns([
        {checkbox: true},
        {field: 'name', title: '模板名称'},
        {
            field: 'base', title: '加价基准', class: 'nowrap',
            formatter: value => format.badge((BASE.find(b => b.id === Number(value)) || {name: '-'}).name, 'a-badge-primary')
        },
        {
            field: 'guest_value', title: '游客价', class: 'nowrap',
            formatter: (value, row) => format.badge(ruleText(row.guest_type, value), 'a-badge-success')
        },
        {
            field: 'user_value', title: '会员价', class: 'nowrap',
            formatter: (value, row) => format.badge(ruleText(row.user_type, value), 'a-badge-info')
        },
        {
            field: 'level_config', title: '会员等级', class: 'nowrap',
            formatter: value => {
                let count = 0;
                try {
                    count = Object.keys(JSON.parse(value || '{}') || {}).length;
                } catch (e) {
                    count = 0;
                }
                return count > 0 ? format.badge(`${count} ${i18n('个等级')}`, 'a-badge-warning') : '-';
            }
        },
        {
            field: 'rounding', title: '取整', class: 'nowrap',
            formatter: value => i18n((ROUNDING.find(r => r.id === Number(value)) || {name: '-'}).name)
        },
        {
            field: 'bound_count', title: '绑定商品', class: 'nowrap',
            formatter: value => Number(value) > 0 ? format.badge(`${Number(value)} ${i18n('个商品')}`, 'a-badge-primary') : '-'
        },
        {field: 'create_time', title: '创建时间', class: 'nowrap'},
        {
            field: 'operation', title: '操作', class: 'nowrap action-col', type: 'button', buttons: [
                {
                    icon: 'fa-duotone fa-regular fa-wand-magic-sparkles',
                    class: 'text-success',
                    title: '应用',
                    click: (event, value, row) => applyModal(row)
                },
                {
                    icon: 'fa-duotone fa-regular fa-pen-to-square',
                    class: 'text-primary',
                    title: '编辑',
                    click: (event, value, row) => {
                        modal(util.icon('fa-duotone fa-regular fa-pen-to-square') + ' ' + i18n('编辑加价模板'), row);
                    }
                }
            ]
        }
    ]);
    table.setSearch([{title: '模板名称', name: 'search-name', type: 'input'}]);
    table.render();

    $('.btn-tpl-create').off(namespace).on('click' + namespace, () => {
        modal(util.icon('fa-duotone fa-regular fa-circle-plus') + ' ' + i18n('新建加价模板'));
    });

    $('.btn-tpl-del').off(namespace).on('click' + namespace, () => {
        const data = table.getSelectionIds();
        if (data.length === 0) {
            layer.msg(i18n('请至少勾选 1 个模板'));
            return;
        }
        const remove = () => {
            util.post('/admin/api/priceTemplate/del', {list: data}, res => {
                if (!controllerActive || !table) return;
                message.success(res.msg || i18n('删除成功'));
                table.refresh();
            });
        };
        if (mobileAdminEnabled()) {
            AdminMobile.ask({title: i18n('删除 {count} 个加价模板？').replace('{count}', data.length), text: i18n('已套用的商品价格不变。'), action: i18n('删除')}, remove);
            return;
        }
        message.ask(i18n('删除模板不会影响已应用到商品上的价格，确认删除？'), remove, i18n('确认删除加价模板？'), i18n('确认删除'));
    });

    function destroy() {
        if (!controllerActive) return;
        controllerActive = false;
        groupRevision += 1;
        $('.btn-tpl-create, .btn-tpl-del').off(namespace);
        $(document).off('pjax:beforeReplace' + namespace);
        if (table && !table.isDestroyed && typeof table.destroy === 'function') table.destroy();
        table = null;
        if (window.__mdPriceTemplateDestroy === destroy) delete window.__mdPriceTemplateDestroy;
    }

    window.__mdPriceTemplateDestroy = destroy;
    $(document).off('pjax:beforeReplace' + namespace).one('pjax:beforeReplace' + namespace, destroy);
}();
