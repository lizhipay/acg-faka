!function () {
    const esc = (value) => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const subTime = (value) => {
        const text = String(value ?? '').trim();
        if (text === '' || text === '-' || text.startsWith('0000-00-00')) {
            return '';
        }
        return `<div class="md-pair__row"><span class="md-pair__v md-pair__v--muted" style="font-size:11px">${esc(text)}</span></div>`;
    };

    // 查看卡密弹窗(复用共享 .md-secret,与 purchase.record.js / 后台 trade/order.js 同源)
    const openSecret = (secret, trade, leave, files) => {
        secret = secret ?? '';
        const escaped = String(secret).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        //发货留言与游客查询页(index/query.js)保持一致，商家富文本原样渲染
        const leaveMessage = leave ? `<div style="margin-top:12px;white-space:pre-line">${leave}</div>` : '';
        // File cards: same rules as purchase.record.js.
        const delivery = window.acgDelivery && window.acgDelivery.hasFile(secret) ? window.acgDelivery : null;
        const view = delivery ? {meta: files, textClass: 'md-secret__code', layout: 'compact', scroll: true} : null;
        const hasText = !delivery || delivery.textOf(secret).trim() !== '';
        const plain = delivery ? delivery.plain(secret) : secret;
        const copyButton = hasText || delivery.files(secret).length > 1
            ? `<button type="button" class="md-secret__btn" data-act="copy">${util.icon("fa-duotone fa-regular fa-copy")} ${i18n(delivery ? '复制全部' : '复制')}</button>` : '';
        const downloadButton = !hasText ? '' : delivery
            ? `<button type="button" class="md-secret__btn" data-act="download">${util.icon("fa-duotone fa-regular fa-file-text")} ${i18n('下载文本')}</button>`
            : `<button type="button" class="md-secret__btn md-secret__btn--primary" data-act="download">${util.icon("fa-duotone fa-regular fa-download")} ${i18n('下载')}</button>`;
        const bar = copyButton || downloadButton ? `<div class="md-secret__bar">${copyButton}${downloadButton}</div>` : '';
        const body = delivery ? delivery.render(secret, view).outerHTML : `<div class="md-secret__code">${escaped}</div>`;
        layer.open({
            type: 1,
            title: `${util.icon("fa-duotone fa-regular fa-eye")} ${i18n('查看卡密')}`,
            area: util.isPc() ? '480px' : ["100%", "100%"],
            shadeClose: true,
            content: `<div class="md-secret${delivery ? ' md-secret--files' : ''}">${body}${bar}${leaveMessage}</div>`,
            success: (layero) => {
                if (delivery) {
                    layero.find('.md-secret > .acg-delivery').replaceWith(delivery.render(secret, view));
                }
                layero.find('[data-act="copy"]').on('click', () => {
                    util.copyTextToClipboard(plain, () => message.success(delivery ? '已复制' : '卡密已复制'), delivery ? () => message.error('复制失败') : null);
                });
                layero.find('[data-act="download"]').on('click', () => {
                    const blob = new Blob([plain], {type: 'text/plain;charset=utf-8'});
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${i18n('卡密')}_${trade || 'export'}.txt`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(url);
                });
            }
        });
    };

    // 最近购买 = 与「购买记录」完全同款表格(同数据接口/同列/同 formatter/同查看卡密),
    // 只取最近 5 条,不要搜索栏、状态切换、分页条(卡头已有「全部记录」入口)
    const table = new Table("/user/api/purchaseRecord/data", "#recent-buy-table");

    table.setColumns([
        {
            field: 'trade_no', title: '订单号', formatter: (value, row) => {
                const no = esc(value) || '-';
                return `<div class="md-pair"><div class="md-pair__row"><span class="md-pair__v">${no}</span></div>${subTime(row?.create_time)}</div>`;
            }
        }
        , {field: 'commodity', title: '商品', formatter: format.item}
        , {
            field: 'sku', title: '类别/SKU', formatter: (_, __) => {
                const race = (__.race && __.race !== '-') ? __.race : '';
                const hasSku = !util.isEmptyOrNotJson(__.sku);
                if (!race && !hasSku) return '-';
                let rows = `<div class="md-pair__row"><span class="md-pair__k">${i18n('类别')}</span><span class="md-pair__v">${esc(i18n(race)) || '-'}</span></div>`;
                if (hasSku) {
                    let badges = '';
                    for (const x in __.sku) badges += format.badge(`${esc(i18n(x))}: ${esc(i18n(__.sku[x]))}`, "a-badge-info");
                    rows += `<div class="md-pair__row"><span class="md-pair__k">SKU</span><span class="md-pair__v">${format.badgeGroup(badges)}</span></div>`;
                }
                return `<div class="md-pair">${rows}</div>`;
            }
        }
        , {
            field: 'amount', title: '数量/金额', formatter: (value, row) => {
                const num = Number(row?.card_num ?? 0) || 0;
                return `<div class="md-pair"><div class="md-pair__row"><span class="md-pair__k">${i18n('数量')}</span><span class="md-pair__v">${num}</span></div>`
                    + `<div class="md-pair__row"><span class="md-pair__k">${i18n('金额')}</span><span class="md-pair__v">${format.money(value, "green")}</span></div></div>`;
            }
        }
        , {field: 'pay', title: '支付方式', formatter: format.pay}
        , {
            field: 'status', title: '付款状态', formatter: (value, row) => {
                const badge = _Dict.result("_order_status", value) ?? esc(value);
                const paid = Number(value) === 1 ? subTime(row?.pay_time) : '';
                return `<div class="md-pair"><div class="md-pair__row">${badge}</div>${paid}</div>`;
            }
        }
        , {field: 'delivery_status', title: '发货状态', dict: "_order_delivery_status"}
        , {
            field: 'secret', title: '操作', type: "button", buttons: [
                {
                    icon: `fa-duotone fa-regular fa-eye`,
                    class: "text-primary",
                    title: "查看卡密",
                    show: _ => _.status == 1 && !!_.secret,
                    click: (event, value, map, index) => openSecret(map.secret, map.trade_no, map?.commodity?.leave_message, map.delivery_files)
                }
            ]
        }
    ]);

    table.setPagination(5, [5]);
    table.render();
}();
