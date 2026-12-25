!function () {
    'use strict';
    /* Developer center "earnings & withdrawals" card: withdrawable, pending, total earned, balance, payout address,
       the withdrawal in progress, recent withdrawals and the paged withdrawal history dialog (no income entries).
       Withdraw / bind dialogs live in withdraw.js. Old stores without these APIs report "unavailable" (the tab hides);
       other failures show a retry. Amounts are shown exactly as the store sends them.
       pjax re-runs this file on every visit; developer.js calls destroy() when leaving. */

    const previous = window.StoreEarnings;
    if (previous && typeof previous.destroy === 'function') {
        try {
            previous.destroy();
        } catch (error) {
            // 旧实例收不干净也不能挡住新实例
        }
    }

    const STYLE_ID = 'store-earnings-style';
    const API = '/admin/api/app/';
    const PAGE_LIMIT = 10;
    const UNSUPPORTED = 404;

    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    const plainText = value => typeof component !== 'undefined' && component && typeof component.plainInlineText === 'function'
        ? component.plainInlineText(value)
        : String(value ?? '').replace(/<[^>]*>/g, '');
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
    const mi = (name, cls) => h('span', {class: 'material-icons-outlined' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', text: name});
    const mobileLayout = () => document.documentElement.getAttribute('data-admin-layout') === 'mobile';
    const fmt = () => window.StoreWithdraw && window.StoreWithdraw.format ? window.StoreWithdraw.format : null;
    const groupDigits = digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    //金额拆成「符号＋整数＋小数」：整数大字、货币符号与小数弱化
    const moneyParts = (value, unit) => {
        const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value ?? '').trim());
        const whole = match ? match[1] + groupDigits(match[2].replace(/^0+(?=\d)/, '')) : '0';
        const fraction = match ? (match[3] || '').padEnd(2, '0').slice(0, 2) : '00';
        return [unit === 'usdt' ? null : h('span', {class: 'se-cur', text: '¥'}), h('span', {text: whole}), h('span', {class: 'se-frac', text: '.' + fraction}), unit === 'usdt' ? h('span', {class: 'se-unit', text: ' USDT'}) : null];
    };
    const cny = value => fmt() ? fmt().cny(value) : '¥' + value;
    const usdt = value => fmt() ? fmt().usdt(value) : value + ' USDT';
    const shortDate = value => fmt() ? fmt().shortDate(value) : String(value || '');
    const isZero = value => !/[1-9]/.test(String(value ?? '0'));
    const safeTronscan = url => /^https:\/\/tronscan\.org\/#\/(address|transaction)\/[A-Za-z0-9]+$/.test(String(url || '')) ? String(url) : '';
    const request = (action, data) => new Promise((resolve, reject) => {
        if (typeof util === 'undefined' || !util || typeof util.post !== 'function') {
            reject({code: -1, msg: ''});
            return;
        }
        util.post({
            url: API + action,
            data: data || {},
            loader: false,
            done: res => resolve(res && res.data && typeof res.data === 'object' ? res.data : {}),
            error: res => reject({code: Number(res && res.code) || 0, msg: plainText(res && res.msg)}),
            fail: () => reject({code: -1, msg: ''})
        });
    });
    const copyText = (text, button) => {
        const done = () => {
            if (!button) return;
            button.classList.add('is-copied');
            button.setAttribute('aria-label', i18n('已复制'));
            window.setTimeout(() => {
                button.classList.remove('is-copied');
                button.setAttribute('aria-label', i18n('复制完整地址'));
            }, 1600);
        };
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
        } else {
            fallbackCopy(text, done);
        }
    };
    const fallbackCopy = (text, done) => {
        const area = h('textarea', {class: 'se-copybuf', readonly: true, 'aria-hidden': 'true'});
        area.value = text;
        document.body.append(area);
        area.select();
        try {
            document.execCommand('copy');
            done();
        } catch (error) {
            // 复制不了就算了，地址仍在页面上
        }
        area.remove();
    };

    const STATUS = {
        pending: {tone: 'wait', label: () => i18n('待审核')},
        processing: {tone: 'info', label: () => i18n('处理中')},
        paid: {tone: 'ok', label: () => i18n('已打款')},
        rejected: {tone: 'bad', label: () => i18n('已驳回')}
    };
    const statusChip = status => {
        const meta = STATUS[status] || STATUS.pending;
        return h('span', {class: 'se-chip se-chip--' + meta.tone}, h('span', {class: 'se-chip__dot', 'aria-hidden': 'true'}), meta.label());
    };

    /* ---------- 一条提现 ---------- */

    const withdrawalRow = (row, compact) => {
        const tx = safeTronscan(row.tx_url);
        const extra = [];
        if (row.status === 'paid' && tx) {
            extra.push(h('a', {class: 'se-link', href: tx, target: '_blank', rel: 'noopener noreferrer'}, mi('open_in_new'), h('span', {text: i18n('链上交易')})));
        } else if (row.status === 'paid' && row.pay_proof) {
            extra.push(h('span', {class: 'se-meta-text', text: fill(i18n('凭证 {proof}'), {proof: row.pay_proof})}));
        }
        if (row.status === 'rejected' && row.reason) {
            extra.push(h('span', {class: 'se-reason', text: fill(i18n('原因：{reason}'), {reason: row.reason})}));
        }
        return h('li', {class: 'se-item'},
            h('div', {class: 'se-item__main'},
                h('div', {class: 'se-item__line'},
                    h('strong', {class: 'se-num', text: cny(row.amount)}),
                    row.usdt_net ? h('span', {class: 'se-item__to se-num'}, mi('arrow_forward'), usdt(row.usdt_net)) : null),
                h('div', {class: 'se-item__sub'},
                    h('span', {text: shortDate(row.create_date)}),
                    compact ? null : h('span', {class: 'se-mono', text: row.trade_no}),
                    compact ? null : (row.address_masked ? h('span', {class: 'se-mono', text: 'TRC20 · ' + row.address_masked}) : null)),
                extra.length ? h('div', {class: 'se-item__extra'}, extra) : null),
            statusChip(row.status));
    };

    /* ---------- 卡片 ---------- */

    const pages = new Set();

    //options: {host (element the card goes into), onState(state, info): 'ready' | 'error' | 'unavailable', phone (the phone's side of the page)}
    const attach = options => {
        const opts = options || {};
        const host = typeof opts.host === 'string' ? document.querySelector(opts.host) : opts.host;
        if (!host) return null;
        ensureStyle();
        //pjax restores a cached copy of the page on Back, including the previous card
        host.querySelectorAll(':scope > section.se').forEach(node => node.remove());
        const page = {alive: true, info: null, seq: 0, card: null};
        pages.add(page);

        const card = h('section', {class: 'se', 'aria-labelledby': 'se-title'});
        page.card = card;
        host.append(card);

        //手机的收益页（js/mobile/developer.js）用同一份资料；不支持提现的商店传 null，入口就不出现
        const tellPhone = (status, error) => {
            if (!page.alive || !opts.phone) return;
            opts.phone.earnings(status === 'unavailable' ? null : {
                status: status,
                info: page.info && page.info.eligible ? page.info : null,
                error: error || '',
                cny: cny,
                usdt: usdt,
                date: shortDate,
                tronscan: safeTronscan,
                reload: load,
                withdraw: openWithdraw,
                records: number => request('developerWithdrawList', {page: number, limit: PAGE_LIMIT}).then(data => ({
                    list: Array.isArray(data.list) ? data.list : [],
                    has_more: Boolean(data.has_more)
                }), error => Promise.reject({msg: error.msg || i18n('明细加载失败')}))
            });
        };
        const notify = (state, info) => {
            if (!page.alive || typeof opts.onState !== 'function') return;
            try {
                opts.onState(state, info || null);
            } catch (error) {
                // the page layout must not break the card
            }
        };

        const load = () => {
            const seqNow = ++page.seq;
            card.setAttribute('aria-busy', 'true');
            if (!page.info || card.classList.contains('is-error')) {
                paintSkeleton();
                tellPhone('loading');
            }
            request('developerWithdrawInfo').then(info => {
                if (!page.alive || seqNow !== page.seq) return;
                page.info = info;
                card.removeAttribute('aria-busy');
                if (!info.eligible) {
                    card.hidden = true;
                    tellPhone('unavailable');
                    notify('unavailable');
                    return;
                }
                paint(info);
                tellPhone('ready');
                notify('ready', info);
            }, error => {
                if (!page.alive || seqNow !== page.seq) return;
                card.removeAttribute('aria-busy');
                //old stores have no withdrawal APIs: no card, no tab
                if (error.code === UNSUPPORTED) {
                    card.hidden = true;
                    tellPhone('unavailable');
                    notify('unavailable');
                    return;
                }
                paintError(error);
                tellPhone('error', errorText(error));
                notify('error');
            });
        };

        const openWithdraw = mode => {
            const api = window.StoreWithdraw;
            if (!page.info || !api || typeof api.open !== 'function') return;
            api.open({
                info: page.info,
                mode: mode,
                onChange: kind => {
                    if (kind === 'bound' || kind === 'applied' || kind === 'refresh') load();
                }
            });
        };

        const head = info => {
            const canWithdraw = Boolean(info.can_withdraw);
            const withdraw = h('button', {type: 'button', class: 'se-btn se-btn--solid', 'aria-describedby': canWithdraw ? null : 'se-why'}, mi('account_balance_wallet'), h('span', {text: i18n('提现')}));
            withdraw.disabled = !canWithdraw;
            withdraw.addEventListener('click', () => openWithdraw('withdraw'));
            const detail = h('button', {type: 'button', class: 'se-btn se-btn--ghost'}, mi('receipt_long'), h('span', {text: i18n('明细')}));
            detail.addEventListener('click', () => openHistory(detail));
            const rules = [
                i18n('只有插件收益可提现'),
                'USDT · ' + (info.chain || 'TRC20'),
                fill(i18n('手续费 {fee}/笔'), {fee: usdt(info.fee_usdt)}),
                fill(i18n('最低 {amount}'), {amount: cny(info.min_amount)})
            ];
            return h('header', {class: 'se-head'},
                h('div', {class: 'se-head__intro'},
                    h('h2', {class: 'se-title', id: 'se-title', text: i18n('收益与提现')}),
                    h('p', {class: 'se-sub'}, rules.map((text, index) => [index ? h('span', {class: 'se-dot', 'aria-hidden': 'true'}) : null, h('span', {text: text})]))),
                h('div', {class: 'se-acts'}, detail, withdraw));
        };

        const figures = info => {
            const fig = (label, value, cls, unit) => h('div', {class: 'se-fig' + (cls ? ' ' + cls : '')},
                h('span', {class: 'se-fig__num se-num'}, moneyParts(value, unit)),
                h('span', {class: 'se-fig__label', text: label}));
            return h('div', {class: 'se-figs'},
                fig(i18n('可提现'), info.withdrawable, 'se-fig--lead'),
                fig(i18n('处理中'), info.pending_total, isZero(info.pending_total) ? 'is-zero' : 'is-wait'),
                fig(i18n('累计收益'), info.earnings_total),
                fig(i18n('账户余额'), info.balance));
        };

        //为什么现在不能提：只说一句，按优先顺序
        const reasonLine = info => {
            const reason = info.reason;
            if (!reason || reason === 'active') return null;
            const text = {
                paused: i18n('提现暂停受理中，请稍后再来'),
                rate_unavailable: i18n('暂时取不到可靠的汇率，提现暂停受理'),
                below_min: fill(i18n('可提现满 {amount} 才能申请'), {amount: cny(info.min_amount)}),
                not_developer: i18n('只有开发者账号可以提现')
            }[reason];
            return text ? h('p', {class: 'se-why', id: 'se-why'}, mi(reason === 'below_min' ? 'info' : 'pause_circle'), h('span', {text: text})) : null;
        };

        const walletLine = info => {
            const wallet = info.wallet;
            if (!wallet) {
                const bind = h('button', {type: 'button', class: 'se-textbtn'}, h('span', {text: i18n('现在绑定')}), mi('chevron_right'));
                bind.addEventListener('click', () => openWithdraw('bind'));
                return h('div', {class: 'se-wallet is-empty'},
                    mi('link_off', 'se-wallet__icon'),
                    h('div', {class: 'se-wallet__main'},
                        h('span', {class: 'se-wallet__label', text: i18n('收款地址')}),
                        h('span', {class: 'se-wallet__value', text: i18n('尚未绑定，首次提现时绑定（绑定后不能自行修改）')})),
                    bind);
            }
            const copy = h('button', {type: 'button', class: 'se-iconbtn', 'aria-label': i18n('复制完整地址'), title: i18n('复制完整地址')}, mi('content_copy'));
            copy.addEventListener('click', () => copyText(wallet.address, copy));
            const url = safeTronscan(wallet.url);
            return h('div', {class: 'se-wallet'},
                mi('verified_user', 'se-wallet__icon'),
                h('div', {class: 'se-wallet__main'},
                    h('span', {class: 'se-wallet__label'}, i18n('收款地址'), h('span', {class: 'se-tag', text: wallet.chain || 'TRC20'})),
                    h('span', {class: 'se-wallet__value se-mono', title: wallet.address, 'aria-label': wallet.address, text: wallet.masked})),
                h('div', {class: 'se-wallet__tools'},
                    copy,
                    url ? h('a', {class: 'se-iconbtn', href: url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': i18n('在 TRONSCAN 查看'), title: i18n('在 TRONSCAN 查看')}, mi('open_in_new')) : null));
        };

        const activeLine = info => {
            const row = info.active;
            if (!row) return null;
            return h('div', {class: 'se-active', role: 'status'},
                mi(row.status === 'processing' ? 'autorenew' : 'hourglass_top', 'se-active__icon'),
                h('div', {class: 'se-active__main'},
                    h('strong', {text: row.status === 'processing' ? i18n('提现处理中') : i18n('提现待审核')}),
                    h('span', {class: 'se-num', text: `${cny(row.amount)} → ${usdt(row.usdt_net)}`}),
                    h('span', {class: 'se-active__sub', text: shortDate(row.create_date)})),
                statusChip(row.status));
        };

        const records = info => {
            const rows = (info.withdrawals || []).slice(0, 4);
            const more = rows.length ? h('button', {type: 'button', class: 'se-textbtn'}, h('span', {text: i18n('全部')}), mi('chevron_right')) : null;
            if (more) more.addEventListener('click', () => openHistory(more));
            return h('div', {class: 'se-recs'},
                h('div', {class: 'se-recs__head'}, h('h3', {class: 'se-recs__title', text: i18n('提现记录')}), more),
                rows.length
                    ? h('ul', {class: 'se-list'}, rows.map(row => withdrawalRow(row, true)))
                    : h('p', {class: 'se-empty'}, mi('receipt_long'), h('span', {text: i18n('还没有提现记录')})));
        };

        const paint = info => {
            card.hidden = false;
            card.classList.remove('is-error', 'is-loading');
            card.replaceChildren(
                head(info),
                figures(info),
                h('div', {class: 'se-status'}, walletLine(info), activeLine(info), reasonLine(info)),
                records(info));
        };

        //first load: the card's shape, so an opened tab is never blank
        const paintSkeleton = () => {
            card.hidden = false;
            card.classList.remove('is-error');
            card.classList.add('is-loading');
            const bone = cls => h('i', {class: 'se-bone ' + cls});
            card.replaceChildren(
                h('div', {class: 'se-skel', 'aria-hidden': 'true'},
                    h('div', {class: 'se-skel__head'}, h('div', null, bone('se-bone--title'), bone('se-bone--sub')), bone('se-bone--btn')),
                    h('div', {class: 'se-figs'}, [0, 1, 2, 3].map(() => h('div', {class: 'se-fig'}, bone('se-bone--num'), bone('se-bone--label')))),
                    bone('se-bone--bar')),
                h('span', {class: 'se-sr', role: 'status', text: i18n('正在加载')}));
        };

        const errorText = error => error.code === -1 ? i18n('网络异常，请稍后重试') : (error.msg || i18n('应用商店暂时无法连接'));
        const paintError = error => {
            card.hidden = false;
            card.classList.remove('is-loading');
            card.classList.add('is-error');
            const retry = h('button', {type: 'button', class: 'se-btn se-btn--ghost'}, mi('refresh'), h('span', {text: i18n('重新加载')}));
            retry.addEventListener('click', load);
            card.replaceChildren(h('div', {class: 'se-state', role: 'alert'},
                mi('cloud_off', 'se-state__icon'),
                h('div', null, h('strong', {text: i18n('收益与提现加载失败')}), h('p', {text: errorText(error)})),
                retry));
        };

        /* ---- withdrawal history dialog, paged ---- */
        const openHistory = opener => {
            if (typeof component === 'undefined' || !component || typeof component.popup !== 'function') return;
            const state = {page: 0, hasMore: false, alive: true, seq: 0};
            const list = h('ul', {class: 'se-list se-list--full', 'aria-live': 'polite'});
            const foot = h('div', {class: 'se-foot'});
            const body = h('div', {class: 'se-history'}, list, foot);
            const loading = () => foot.replaceChildren(h('div', {class: 'se-loading', role: 'status'}, h('span', {class: 'se-spinner', 'aria-hidden': 'true'}), h('span', {text: i18n('正在加载')})));
            const load = async page => {
                const seqNow = ++state.seq;
                if (page === 1) list.replaceChildren();
                loading();
                try {
                    const data = await request('developerWithdrawList', {page: page, limit: PAGE_LIMIT});
                    if (!state.alive || seqNow !== state.seq) return;
                    const rows = Array.isArray(data.list) ? data.list : [];
                    rows.forEach(row => list.append(withdrawalRow(row, false)));
                    state.page = page;
                    state.hasMore = Boolean(data.has_more) && rows.length > 0;
                    if (!list.childElementCount) {
                        foot.replaceChildren(h('p', {class: 'se-empty se-empty--big'}, mi('receipt_long'), h('span', {text: i18n('还没有提现记录')})));
                    } else if (state.hasMore) {
                        const more = h('button', {type: 'button', class: 'se-btn se-btn--ghost se-more'}, h('span', {text: i18n('加载更多')}));
                        more.addEventListener('click', () => load(state.page + 1));
                        foot.replaceChildren(more);
                    } else {
                        foot.replaceChildren();
                    }
                } catch (error) {
                    if (!state.alive || seqNow !== state.seq) return;
                    const retry = h('button', {type: 'button', class: 'se-btn se-btn--ghost'}, mi('refresh'), h('span', {text: i18n('重试')}));
                    retry.addEventListener('click', () => load(page));
                    foot.replaceChildren(h('div', {class: 'se-state se-state--inline', role: 'alert'}, h('span', {text: error.msg || i18n('明细加载失败')}), retry));
                }
            };
            component.popup({
                tab: [{
                    name: `${typeof util !== 'undefined' && util && typeof util.icon === 'function' ? util.icon('fa-duotone fa-regular fa-receipt') : ''} ${i18n('提现记录')}`,
                    form: [{title: false, name: 'store_earnings', type: 'custom', complete: (form, dom) => {
                        const host = dom && dom[0] ? dom[0] : null;
                        if (host) host.append(body);
                    }}]
                }],
                autoPosition: true,
                adaptiveHeight: true,
                maxmin: false,
                width: '600px',
                renderComplete: (unique, index) => {
                    if (window.StoreDialog && typeof window.StoreDialog.decorate === 'function') {
                        window.StoreDialog.decorate(index, {unique: unique, icon: 'receipt_long', title: i18n('提现记录'), subtitle: 'USDT · TRC20', size: 'md', focus: false});
                    }
                    load(1);
                },
                end: () => {
                    state.alive = false;
                    if (opener && opener.isConnected && typeof opener.focus === 'function' && !mobileLayout()) opener.focus({preventScroll: true});
                }
            });
        };

        load();
        const handle = {
            refresh: load,
            destroy() {
                if (!page.alive) return;
                page.alive = false;
                page.seq += 1;
                card.remove();
                pages.delete(page);
            }
        };
        page.destroy = handle.destroy;
        return handle;
    };

    const destroy = () => {
        Array.from(pages).forEach(page => page.destroy());
        pages.clear();
        if (window.StoreWithdraw && typeof window.StoreWithdraw.close === 'function') window.StoreWithdraw.close();
    };

    /* ---------- 样式（跟着本文件的 ?rev= 一起更新） ---------- */

    function ensureStyle() {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    }

    //和开发者中心页头（devfront.js 的 --dv-*）同一组取值
    const CSS = `
.se,.se-history{--se-surface:var(--md-surface,#fff);--se-text:var(--md-on-surface,rgba(0,0,0,.87));--se-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --se-faint:var(--md-on-surface-dis,rgba(0,0,0,.38));--se-line:var(--md-divider,rgba(0,0,0,.12));--se-hover:var(--md-hover-overlay,rgba(0,0,0,.04));
 --se-primary:var(--md-primary,#1976d2);--se-on-primary:var(--md-on-primary,#fff);--se-ok:var(--md-success,#2e7d32);--se-warn:var(--md-warning,#ed6c02);
 --se-danger:var(--md-error,#d32f2f);--se-info:var(--md-info,#0288d1);--se-soft:color-mix(in srgb,var(--se-text) 5%,var(--se-surface));
 --se-warn-ink:color-mix(in srgb,var(--se-warn) 78%,var(--se-text));--se-ok-ink:color-mix(in srgb,var(--se-ok) 88%,var(--se-text));
 --se-info-ink:color-mix(in srgb,var(--se-info) 70%,var(--se-text));--se-danger-ink:color-mix(in srgb,var(--se-danger) 84%,var(--se-text));
 --se-primary-ink:color-mix(in srgb,var(--se-primary) 80%,var(--se-text))}
:root[data-theme="dark"] .se,:root[data-theme="dark"] .se-history{--se-soft:color-mix(in srgb,var(--se-text) 7%,var(--se-surface));--se-warn-ink:var(--se-warn);--se-ok-ink:var(--se-ok);
 --se-info-ink:color-mix(in srgb,var(--se-info) 85%,var(--se-text));--se-danger-ink:color-mix(in srgb,var(--se-danger) 85%,var(--se-text))}
.se *,.se-history *{box-sizing:border-box}
.se[hidden],.se [hidden]{display:none!important}
.se{position:relative;container:se/inline-size;margin:0 0 24px;padding:24px 32px 22px;border:1px solid var(--se-line);border-radius:24px;background:var(--se-surface);color:var(--se-text);
 animation:se-in .28s cubic-bezier(.2,.8,.2,1)}
@keyframes se-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.se-num{font-variant-numeric:tabular-nums}
.se-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.se-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:14px 24px}
.se-head__intro{flex:1 1 300px;min-width:0}
.se-title{margin:0;color:var(--se-text);font-size:18px;font-weight:800;letter-spacing:-.01em;line-height:1.3}
.se-sub{display:flex;flex-wrap:wrap;align-items:center;gap:2px 7px;margin:5px 0 0;color:var(--se-muted);font-size:12.5px;line-height:1.6}
.se-dot::before{content:"·";color:var(--se-faint)}
.se-acts{display:flex;align-items:center;gap:10px}
.se-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:40px;padding:0 18px 0 15px;border:0;border-radius:999px;
 font:700 13px/1 var(--md-font,inherit);white-space:nowrap;cursor:pointer;transition:filter .15s ease,background-color .15s ease,color .15s ease,opacity .15s ease}
.se-btn .material-icons-outlined{font-size:18px}
.se-btn--solid{background:var(--se-primary);color:var(--se-on-primary);box-shadow:0 10px 20px -12px color-mix(in srgb,var(--se-primary) 80%,transparent)}
.se-btn--solid:hover:not(:disabled){filter:brightness(1.07)}
.se-btn--ghost{background:transparent;color:var(--se-text);box-shadow:inset 0 0 0 1px var(--se-line)}
.se-btn--ghost:hover{background:var(--se-hover)}
.se-btn:disabled{opacity:.45;cursor:not-allowed;box-shadow:none}
.se-btn:focus-visible,.se-textbtn:focus-visible,.se-iconbtn:focus-visible,.se-link:focus-visible{outline:2px solid var(--se-primary);outline-offset:2px}
.se-figs{display:grid;grid-template-columns:1.3fr repeat(3,1fr);align-items:end;gap:16px 0;margin-top:20px;padding-top:18px;border-top:1px solid var(--se-line)}
.se-fig{display:grid;align-content:start;gap:4px;min-width:0;padding:0 24px;border-left:1px solid var(--se-line)}
.se-fig:first-child{padding-left:0;border-left:0}
.se-fig__num{color:var(--se-text);font-size:22px;font-weight:780;letter-spacing:-.02em;line-height:1.15;white-space:nowrap}
.se-fig--lead .se-fig__num{font-size:30px;font-weight:820;color:var(--se-ok-ink)}
.se-fig.is-zero .se-fig__num{color:var(--se-muted)}
.se-fig.is-wait .se-fig__num{color:var(--se-warn-ink)}
.se-cur,.se-frac,.se-unit{font-size:.62em;font-weight:600;color:inherit}
.se-cur{margin-right:2px}
.se-fig__label{color:var(--se-muted);font-size:12.5px;font-weight:600}
.se-status{display:grid;gap:10px;margin-top:18px}
.se-wallet{display:grid;grid-template-columns:22px minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 14px;border-radius:14px;background:var(--se-soft)}
.se-wallet__icon{color:var(--se-ok-ink);font-size:20px}
.se-wallet.is-empty .se-wallet__icon{color:var(--se-faint)}
.se-wallet__main{display:grid;gap:2px;min-width:0}
.se-wallet__label{display:inline-flex;align-items:center;gap:8px;color:var(--se-muted);font-size:12px;font-weight:650}
.se-wallet__value{overflow:hidden;color:var(--se-text);font-size:14px;font-weight:650;white-space:nowrap;text-overflow:ellipsis}
.se-wallet.is-empty .se-wallet__value{color:var(--se-muted);font-size:13px;font-weight:500;white-space:normal}
.se-wallet__tools{display:flex;gap:2px}
.se-iconbtn{display:grid;place-items:center;width:34px;height:34px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--se-muted);cursor:pointer;text-decoration:none;
 transition:background-color .15s ease,color .15s ease}
.se-iconbtn:hover{background:var(--se-hover);color:var(--se-text)}
.se-iconbtn .material-icons-outlined{font-size:18px}
.se-iconbtn.is-copied{color:var(--se-ok-ink)}
.se-tag{display:inline-flex;align-items:center;height:19px;padding:0 6px;border-radius:6px;background:color-mix(in srgb,var(--se-primary) 11%,transparent);
 color:var(--se-primary-ink);font-size:10.5px;font-weight:750;letter-spacing:.02em;white-space:nowrap}
.se-textbtn{display:inline-flex;align-items:center;gap:1px;height:30px;padding:0 4px 0 10px;border:0;border-radius:999px;background:transparent;color:var(--se-primary-ink);
 font:700 12.5px/1 var(--md-font,inherit);white-space:nowrap;cursor:pointer}
.se-textbtn:hover{background:color-mix(in srgb,var(--se-primary) 9%,transparent)}
.se-textbtn .material-icons-outlined{font-size:18px}
.se-active{display:grid;grid-template-columns:22px minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 14px;border-radius:14px;
 background:color-mix(in srgb,var(--se-warn) 9%,var(--se-surface));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--se-warn) 22%,transparent)}
.se-active__icon{color:var(--se-warn-ink);font-size:20px}
.se-active__main{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px;min-width:0;font-size:13px}
.se-active__main strong{font-weight:720}
.se-active__sub{color:var(--se-muted);font-size:12px}
.se-why{display:flex;align-items:center;gap:6px;margin:0;color:var(--se-muted);font-size:12.5px}
.se-why .material-icons-outlined{font-size:17px;color:var(--se-faint)}
.se-recs{margin-top:20px;padding-top:16px;border-top:1px solid var(--se-line)}
.se-recs__head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:30px;margin-bottom:4px}
.se-recs__title{margin:0;color:var(--se-muted);font-size:12px;font-weight:720;letter-spacing:.06em}
.se-list{display:grid;margin:0;padding:0;list-style:none}
.se-item{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px;padding:10px 0;border-top:1px solid var(--se-line)}
.se-item:first-child{border-top:0}
.se-item__main{display:grid;gap:2px;min-width:0}
.se-item__line{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 10px;min-width:0;font-size:13.5px}
.se-item__line strong{font-weight:720}
.se-item__to{display:inline-flex;align-items:center;gap:3px;color:var(--se-muted);font-size:12.5px}
.se-item__to .material-icons-outlined{font-size:14px;color:var(--se-muted)}
.se-item__sub{display:flex;flex-wrap:wrap;gap:2px 10px;color:var(--se-muted);font-size:12px}
.se-item__extra{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:2px}
.se-link{display:inline-flex;align-items:center;gap:3px;color:var(--se-primary-ink);font-size:12px;font-weight:650;text-decoration:none;border-radius:4px}
.se-link:hover{text-decoration:underline;text-underline-offset:3px}
.se-link .material-icons-outlined{font-size:14px}
.se-reason{color:var(--se-danger-ink);font-size:12px;overflow-wrap:anywhere}
.se-meta-text{color:var(--se-muted);font-size:12px;overflow-wrap:anywhere}
.se-chip{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px 0 8px;border-radius:999px;font-size:11.5px;font-weight:700;white-space:nowrap;
 color:var(--se-chip);background:color-mix(in srgb,var(--se-chip) 11%,transparent)}
.se-chip__dot{width:6px;height:6px;border-radius:50%;background:currentColor}
.se-chip--wait{--se-chip:var(--se-warn-ink)}
.se-chip--info{--se-chip:var(--se-info-ink)}
.se-chip--ok{--se-chip:var(--se-ok-ink)}
.se-chip--bad{--se-chip:var(--se-danger-ink)}
.se-empty{display:flex;align-items:center;gap:8px;margin:4px 0 0;color:var(--se-muted);font-size:12.5px}
.se-empty .material-icons-outlined{font-size:18px;color:var(--se-faint)}
.se-empty--big{flex-direction:column;justify-content:center;padding:28px 0;text-align:center}
.se-empty--big .material-icons-outlined{font-size:30px}
.se-state{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:14px}
.se-state strong{font-size:14px}
.se-state p{margin:2px 0 0;color:var(--se-muted);font-size:12.5px}
.se-state__icon{color:var(--se-faint);font-size:28px}
.se-state--inline{grid-template-columns:minmax(0,1fr) auto;color:var(--se-danger);font-size:12.5px}
.se-copybuf{position:fixed;top:-100px;left:0;opacity:0}
.se-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}
/* first-load skeleton */
.se-skel__head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px}
.se-skel__head>div{display:grid;flex:1;gap:10px}
.se-bone{display:block;height:12px;border-radius:7px;background:linear-gradient(90deg,var(--se-soft) 0%,color-mix(in srgb,var(--se-text) 9%,var(--se-surface)) 50%,var(--se-soft) 100%);
 background-size:200% 100%;animation:se-shimmer 1.3s linear infinite}
.se-bone--title{width:132px;height:20px}
.se-bone--sub{width:min(360px,70%)}
.se-bone--btn{flex:none;width:188px;height:40px;border-radius:999px}
.se-bone--num{width:62%;height:26px}
.se-bone--label{width:40%;margin-top:6px}
.se-bone--bar{height:58px;margin-top:18px;border-radius:14px}
@keyframes se-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}
/* 明细对话框 */
.se-history{display:grid;gap:12px;padding:4px 22px 20px;color:var(--se-text);font-size:13.5px}
.layui-layer.sd:not(.sd--mobile) .se-history{padding:0 0 4px}
.se-list--full .se-item{padding:12px 2px}
.se-foot:empty{display:none}
.se-more{width:100%;margin-top:6px}
.se-loading{display:flex;justify-content:center;align-items:center;gap:8px;padding:18px 0;color:var(--se-muted);font-size:12.5px}
.se-spinner{width:16px;height:16px;border-radius:50%;border:2px solid color-mix(in srgb,var(--se-text) 14%,transparent);border-top-color:var(--se-primary);animation:se-spin .8s linear infinite}
@keyframes se-spin{to{transform:rotate(360deg)}}
@container se (max-width:820px){
 .se-figs{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 0}
 .se-fig{padding:0 16px}
 .se-fig:nth-child(odd){padding-left:0;border-left:0}
}
/* wide cards: recent withdrawals sit in the same four columns as the figures above (amount, date, chain link or reason, status) */
@container se (min-width:900px){
 .se-recs .se-item{grid-template-columns:minmax(0,1.3fr) repeat(3,minmax(0,1fr));column-gap:0}
 .se-recs .se-item__main{display:contents}
 .se-recs .se-item__line{grid-column:1}
 .se-recs .se-item__sub{grid-column:2;padding-left:24px}
 .se-recs .se-item__extra{grid-column:3;margin-top:0;padding-left:24px}
 .se-recs .se-item>.se-chip{grid-column:4;justify-self:start;margin-left:24px}
}
@media (max-width:640px){
 .se{padding:18px 16px;border-radius:20px}
 .se-acts{width:100%}
 .se-acts .se-btn{flex:1}
 .se-fig--lead .se-fig__num{font-size:26px}
 .se-fig__num{font-size:19px}
}
@media (prefers-reduced-motion:reduce){
 .se{animation:none}
 .se-btn,.se-iconbtn{transition:none}
 .se-spinner,.se-bone{animation:none}
}
`;

    window.StoreEarnings = {attach: attach, destroy: destroy};
}();
