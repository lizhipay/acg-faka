!function () {
    'use strict';
    /* Purchase window of the plugin market: the plugin tab and the enterprise tab.
       Views only. Prices, payment requests, confirmation and tab switching stay in home.js.
       Re-run on every pjax visit to the store page. */

    const previous = window.StorePurchase;
    if (previous && typeof previous.dispose === 'function') {
        try {
            previous.dispose();
        } catch (error) {
            // a stale instance must not block the new one
        }
    }

    const STYLE_ID = 'store-purchase-style';
    const STYLE_REV = 'store-purchase-3';
    const TYPE_LABELS = {0: '通用扩展', 1: '支付扩展', 2: '网站模版'};
    const PAY_METHODS = [
        {pay: 0, icon: '/assets/common/images/alipay.png', name: () => i18n('支付宝')},
        {pay: 1, icon: '/assets/common/images/wx.png', name: () => i18n('微信支付')},
        {pay: 2, icon: '/assets/common/images/usdt.png', name: () => 'USDT', note: 'TRC20'},
        {pay: 3, icon: '/assets/common/images/okpay.png', name: () => 'Okpay', featured: true}
    ];
    const STACK_MAX = 7;

    /* ---------- helpers ---------- */

    const hasComponent = name => typeof component !== 'undefined' && component && typeof component[name] === 'function';
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
    // Store rich text (cross-user content) always goes through the shared sanitizer
    const richHtml = value => hasComponent('sanitizeInlineHtml') ? component.sanitizeInlineHtml(value) : escapeHtml(value);
    const inlineHtml = value => {
        const template = document.createElement('template');
        template.innerHTML = richHtml(value);
        template.content.querySelectorAll('a').forEach(link => link.replaceWith(...link.childNodes));
        template.content.querySelectorAll('br').forEach(br => br.replaceWith(' '));
        return template.innerHTML;
    };
    const httpUrl = value => {
        if (!value) return '';
        try {
            const url = new URL(String(value), window.location.origin);
            return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password ? url.href : '';
        } catch (error) {
            return '';
        }
    };
    const count = value => Math.max(0, Math.trunc(Number(value) || 0));
    const money = value => {
        const number = Math.max(0, Number(value) || 0);
        const whole = Math.abs(number - Math.round(number)) < 0.005;
        try {
            return new Intl.NumberFormat('en-US', {minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2}).format(number);
        } catch (error) {
            return whole ? String(Math.round(number)) : number.toFixed(2);
        }
    };
    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    // "about N tenths of the single-purchase total", one decimal, same rule as the value card
    const discountRate = (price, value) => {
        if (!(value > 0) || !(price > 0) || price >= value) return '';
        return String(Math.round(price / value * 100) / 10).replace(/\.0$/, '');
    };
    const h = (tag, props, ...children) => {
        const node = document.createElement(tag);
        Object.entries(props || {}).forEach(([key, value]) => {
            if (value === null || value === undefined || value === false) return;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else if (key === 'html') node.innerHTML = value; // sanitized store rich text only
            else node.setAttribute(key, value === true ? '' : String(value));
        });
        children.flat(Infinity).forEach(child => {
            if (child === null || child === undefined || child === false || child === '') return;
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    };
    const mi = (name, cls) => h('span', {class: 'material-icons-outlined' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', text: name});
    const amount = (value, cls) => h('strong', {class: cls}, h('span', {class: 'sp-cur', text: '¥'}), money(value));
    let seq = 0;
    const uid = prefix => `${prefix}-${Date.now().toString(36)}-${++seq}`;

    /* ---------- tab titles (HTML for component.popup; the mobile sheet reads their plain text) ---------- */

    // No <span> wrappers of our own: the layer skin styles every span inside a tab title
    const pluginTabTitle = plugin => {
        const icon = httpUrl(plugin && plugin.icon);
        const glyph = icon
            ? `<img class="sp-tab__icon" src="${escapeHtml(icon)}" alt="" data-acg-fallback="remove">`
            : '<i class="fa-duotone fa-regular fa-puzzle-piece sp-tab__glyph" aria-hidden="true"></i>';
        return `<div class="sp-tab">${glyph}<div class="sp-tab__name">${inlineHtml(plugin && plugin.plugin_name || '')}</div></div>`;
    };
    const enterpriseTabTitle = () => `<div class="sp-tab sp-tab--ent"><i class="fa-duotone fa-regular fa-crown sp-tab__glyph" aria-hidden="true"></i>`
        + `<div class="sp-tab__name">${escapeHtml(i18n('开通企业版'))}</div>`
        + `<i class="sp-tab__badge" data-badge="${escapeHtml(i18n('推荐'))}" aria-hidden="true"></i></div>`;

    /* ---------- shared blocks ---------- */

    // Payment methods: real buttons, so they work with Tab, Enter and Space
    const checkout = options => {
        const labelId = uid('sp-pay');
        const due = h('span', {class: 'sp-due'});
        const setDue = price => {
            due.replaceChildren(...(price === null
                ? [h('span', {class: 'sp-due__wait', text: i18n('价格加载中')})]
                : [h('span', {class: 'sp-due__label', text: i18n('应付')}), amount(price, 'sp-due__value')]));
        };
        setDue(options.price);
        const buttons = PAY_METHODS.map(method => {
            const name = method.name();
            const button = h('button', {
                    type: 'button',
                    class: 'sp-pay' + (method.featured ? ' sp-pay--featured' : ''),
                    'data-pay': method.pay,
                    'aria-disabled': options.price === null ? 'true' : null
                },
                h('img', {class: 'sp-pay__icon', src: method.icon, alt: '', width: 24, height: 24, decoding: 'async'}),
                h('span', {class: 'sp-pay__name'}, name, method.note ? h('small', {class: 'sp-pay__note', text: method.note}) : null),
                method.featured ? h('span', {class: 'sp-pay__badge', text: i18n('推荐')}) : null);
            button.addEventListener('click', event => {
                event.preventDefault();
                if (typeof options.onPay === 'function') options.onPay(method.pay, button);
            });
            return button;
        });
        const node = h('section', {class: 'sp-checkout', 'aria-labelledby': labelId},
            h('div', {class: 'sp-checkout__head'}, h('h4', {class: 'sp-label', id: labelId, text: i18n('选择支付方式')}), due),
            h('div', {class: 'sp-pays'}, buttons));
        return {node, setDue};
    };
    const trust = lines => h('ul', {class: 'sp-trust'}, lines.map(([icon, text]) => h('li', null, mi(icon), h('span', {text: text}))));

    /* ---------- plugin tab ---------- */

    // "Free with enterprise" copy. Every number is exact: the category count includes this plugin,
    // the older official-only count includes it only when it is an official paid enterprise plugin.
    const upsellTitle = (facts, plugin) => {
        if (!facts || !(facts.total > 0)) return i18n('开通企业版，这款也能免费用');
        if (facts.category) return fill(i18n('开通企业版，这款和其他 {count} 款企业版应用都免费'), {count: Math.max(0, facts.total - 1)});
        const included = Number(plugin.price) > 0 && [1, 2].includes(Number(plugin.group))
            && (!plugin.user || Number(plugin.user.official) === 1);
        return included
            ? fill(i18n('开通企业版，这款和其他 {count} 款官方付费插件都免费'), {count: Math.max(0, facts.total - 1)})
            : fill(i18n('开通企业版，这款和 {count} 款官方付费插件都免费'), {count: facts.total});
    };

    const pluginView = options => {
        const plugin = options.plugin || {};
        const icon = httpUrl(plugin.icon);
        const iconBox = h('span', {class: 'sp-product__icon'});
        if (icon) {
            const img = h('img', {src: icon, alt: '', decoding: 'async'});
            img.addEventListener('error', () => img.replaceWith(mi('extension')), {once: true});
            iconBox.append(img);
        } else {
            iconBox.append(mi('extension'));
        }
        const user = plugin.user || {};
        const by = h('div', {class: 'sp-product__by'});
        if (Number(user.official) === 1) by.append(h('span', {class: 'sp-official', text: i18n('官方')}));
        else if (user.username) {
            // Third-party author: display name from the store; a small avatar only when one was uploaded
            const people = window.StorePeople;
            const face = people && typeof people.authorAvatar === 'function' ? people.authorAvatar(user, 18, 'sp-product__face') : null;
            by.append(h('span', {class: 'sp-product__author'}, face, h('span', {class: 'sp-product__author-name', text: String(user.username)})));
        }
        const type = TYPE_LABELS[Number(plugin.type)];
        if (type) by.append(h('span', {class: 'sp-dot', text: i18n(type)}));
        if (plugin.version) by.append(h('span', {class: 'sp-dot', text: 'v' + String(plugin.version)}));

        const price = options.price;
        const priceBox = h('div', {class: 'sp-product__price'},
            price === null ? h('strong', {class: 'sp-product__now is-wait', text: i18n('价格加载中')}) : amount(price, 'sp-product__now'),
            h('span', {class: 'sp-product__term'}, mi('all_inclusive'), i18n('终身可用')));

        const description = String(plugin.description ?? '').trim();
        const upsellTitleNode = h('span', {class: 'sp-upsell__title'});
        const upsellSubNode = h('span', {class: 'sp-upsell__sub'});
        let upsell = null;
        if (options.upsell) {
            upsell = h('button', {type: 'button', class: 'sp-upsell'},
                h('span', {class: 'sp-upsell__icon'}, mi('workspace_premium')),
                h('span', {class: 'sp-upsell__copy'}, upsellTitleNode, upsellSubNode),
                h('span', {class: 'sp-upsell__go'}, h('span', {text: i18n('了解企业版')}), mi('arrow_forward')));
            upsell.addEventListener('click', event => {
                event.preventDefault();
                if (typeof options.onUpsell === 'function') options.onUpsell(event);
            });
        }
        const pay = checkout({price: price, onPay: options.onPay});

        const node = h('div', {class: 'sp sp--plugin'},
            h('header', {class: 'sp-product'},
                iconBox,
                h('div', {class: 'sp-product__id'},
                    // autofocus: the mobile sheet focuses this heading instead of the first payment button
                    h('h3', {class: 'sp-product__name', tabindex: '-1', autofocus: true, html: inlineHtml(plugin.plugin_name || '')}),
                    by),
                priceBox),
            description ? h('div', {class: 'sp-desc'}, h('div', {class: 'store-introduce__text', html: richHtml(i18n(description))})) : null,
            upsell,
            pay.node,
            trust([['bolt', i18n('付款完成后自动开通到本机')], ['sync_lock', i18n('授权归属你的应用商店账户，换服务器可转移')]]));

        const update = context => {
            if (!upsell) return;
            const ctx = context || {};
            upsellTitleNode.textContent = upsellTitle(ctx.facts || null, plugin);
            const entPrice = ctx.enterprisePrice;
            upsellSubNode.textContent = entPrice === null || entPrice === undefined
                ? i18n('一次付费，永久有效')
                : fill(i18n('企业版 ¥{price}，一次付费永久有效'), {price: money(entPrice)});
        };
        update(options);
        return {node, update};
    };

    /* ---------- enterprise tab ---------- */

    const enterpriseView = options => {
        const price = options.price;
        const titleId = uid('sp-ent');
        const title = h('h3', {class: 'sp-hero__title', id: titleId, tabindex: '-1', autofocus: true});
        const stack = h('div', {class: 'sp-stack', 'aria-hidden': 'true'});
        const priceLine = h('div', {class: 'sp-hero__price'});
        const credit = h('p', {class: 'sp-hero__credit'});
        const hero = h('section', {class: 'sp-hero', 'aria-labelledby': titleId},
            h('span', {class: 'sp-hero__chip'}, mi('workspace_premium'), i18n('企业版')),
            title, stack, priceLine, credit);

        const dev = h('div', {class: 'sp-dev'},
            h('span', {class: 'sp-dev__icon'}, mi('terminal')),
            h('div', {class: 'sp-dev__body'},
                h('strong', {class: 'sp-dev__title'}, h('span', {text: i18n('自带开发者权限')}), h('span', {class: 'sp-dev__tag', text: i18n('免申请')})),
                h('p', {class: 'sp-dev__text', text: i18n('开通后即可在开发者中心创建、发布、出售自己的插件，支持 AI 接入')})));
        const list = h('ul', {class: 'sp-list'});
        const services = h('div', {class: 'sp-services'},
            h('span', {class: 'sp-services__label', text: i18n('专属服务')}),
            [['support_agent', i18n('技术支持')], ['verified_user', i18n('企业版专属售后通道')], ['science', i18n('内测版、预览版抢先体验')], ['lightbulb', i18n('企业版专属功能建议通道')]]
                .map(([icon, text]) => h('span', {class: 'sp-chip'}, mi(icon), text)));
        const perksId = uid('sp-perks');
        const perks = h('section', {class: 'sp-perks', 'aria-labelledby': perksId},
            h('h4', {class: 'sp-label', id: perksId, text: i18n('企业版特权')}), dev, list, services);
        const pay = checkout({price: price, onPay: options.onPay});

        const node = h('div', {class: 'sp sp--enterprise'}, hero, perks, pay.node, trust([['bolt', i18n('付款完成后自动开通到本机')]]));

        const item = (icon, text, sub, wide) => h('li', {class: 'sp-item' + (wide ? ' sp-item--wide' : '')}, mi(icon, 'sp-item__icon'),
            h('div', null, h('span', {class: 'sp-item__title', text: text}),
                sub ? h('span', {class: 'sp-item__sub'}, [].concat(sub).filter(Boolean).map((part, index) => h('span', {class: index ? 'sp-item__more' : null, text: part}))) : null));

        const update = context => {
            const ctx = context || {};
            const facts = ctx.facts && ctx.facts.total > 0 ? ctx.facts : null;
            // The deduction is explained only when it adds up to the price this order is charged at
            const deducted = facts && price !== null && facts.discount > 0 && Math.abs(facts.origin - facts.discount - price) < 0.005 ? facts.discount : 0;

            title.textContent = !facts
                ? i18n('企业版应用，一次全部带走')
                : (facts.category
                    ? fill(i18n('{count} 款企业版应用，一次全部带走'), {count: facts.total})
                    : fill(i18n('{count} 款官方付费插件，一次全部带走'), {count: facts.total}));

            const icons = (Array.isArray(ctx.icons) ? ctx.icons : []).map(httpUrl).filter(Boolean).slice(0, STACK_MAX);
            if (facts && icons.length >= 3) {
                const tiles = h('span', {class: 'sp-stack__icons'}, icons.map(src => {
                    const img = h('img', {src: src, alt: '', decoding: 'async'});
                    img.addEventListener('error', () => img.remove(), {once: true});
                    return img;
                }));
                const rest = facts.total - icons.length;
                stack.replaceChildren(tiles, rest > 0 ? h('span', {class: 'sp-stack__more', text: '+' + rest}) : null);
                stack.hidden = false;
            } else {
                stack.replaceChildren();
                stack.hidden = true;
            }

            priceLine.replaceChildren();
            if (price === null) {
                priceLine.append(h('strong', {class: 'sp-hero__now is-wait', text: i18n('价格加载中')}));
            } else {
                const value = facts ? facts.value : 0;
                if (value > price) priceLine.append(h('s', {class: 'sp-hero__was', text: fill(i18n('单买合计 ¥{value}'), {value: money(value)})}), mi('east', 'sp-hero__to'));
                priceLine.append(amount(price, 'sp-hero__now'));
                const rate = discountRate(price, value);
                if (rate) priceLine.append(h('span', {class: 'sp-hero__save', text: fill(i18n('立省 ¥{amount}・约 {rate} 折'), {amount: money(value - price), rate: rate})}));
            }
            credit.textContent = deducted > 0
                ? fill(i18n('企业版定价 ¥{origin}，已抵扣你现有授权 ¥{amount}'), {origin: money(facts.origin), amount: money(deducted)})
                : '';
            credit.hidden = !(deducted > 0);

            const items = [];
            if (facts) {
                const sub = facts.category
                    ? [fill(i18n('含官方 {official} 款、第三方 {third} 款付费应用'), {official: facts.official, third: facts.thirdParty}),
                        facts.free > 0 ? fill(i18n('另有 {count} 款免费应用'), {count: facts.free}) : '']
                    : null;
                items.push(item('apps', facts.category
                    ? fill(i18n('{count} 款企业版应用免费用'), {count: facts.total})
                    : fill(i18n('{count} 款官方付费插件免费用'), {count: facts.total}), sub, true));
            }
            items.push(
                item('new_releases', i18n('之后新上架的官方插件也免费')),
                item('all_inclusive', i18n('一次付费，永久有效')),
                item('savings', i18n('已有专业版或官方插件，自动抵扣'), deducted > 0 ? fill(i18n('已抵扣你现有授权 ¥{amount}'), {amount: money(deducted)}) : ''),
                item('sync_lock', i18n('换服务器、重装程序，授权不丢'), i18n('登录同一个应用商店账户即可转移授权'))
            );
            items.forEach((node, index) => node.style.setProperty('--sp-i', String(index)));
            list.replaceChildren(...items);
        };
        update(options);
        return {
            node,
            update,
            focus() {
                if (title.isConnected && typeof title.focus === 'function') title.focus({preventScroll: true});
            }
        };
    };

    /* ---------- the phone: one sheet, a method to pick, one button (looks in css/mobile/store.css) ---------- */

    const phoneProduct = (plugin, price) => {
        const ui = AdminMobile.ui;
        const user = plugin.user || {};
        const type = TYPE_LABELS[Number(plugin.type)];
        const by = [Number(user.official) === 1 ? i18n('官方') : String(user.username || ''), type ? i18n(type) : '', plugin.version ? 'v' + String(plugin.version) : ''];
        const description = String(plugin.description ?? '').trim();
        return [
            h('header', {class: 'admin-mobile-buy__head'},
                AdminMobile.market.icon(httpUrl(plugin.icon), 'admin-mobile-buy__icon'),
                h('h3', {html: inlineHtml(plugin.plugin_name || '')}),
                h('p', {text: by.filter(Boolean).join(' · ')}),
                price === null ? h('strong', {class: 'is-wait', text: i18n('价格加载中')}) : h('strong', {text: '¥' + money(price)}),
                h('p', {text: i18n('终身可用')})),
            description ? ui.group({title: i18n('简介'), rows: h('p', {class: 'admin-mobile-buy__text', html: richHtml(ui.known(description))})}) : null
        ];
    };

    const phoneEnterprise = (price, ctx) => {
        const ui = AdminMobile.ui;
        const facts = ctx.facts && ctx.facts.total > 0 ? ctx.facts : null;
        const deducted = facts && price !== null && facts.discount > 0 && Math.abs(facts.origin - facts.discount - price) < 0.005 ? facts.discount : 0;
        const value = facts ? facts.value : 0;
        const rate = price === null ? '' : discountRate(price, value);
        const icons = (Array.isArray(ctx.icons) ? ctx.icons : []).map(httpUrl).filter(Boolean).slice(0, 6);
        const perk = (icon, label, detail) => ui.row({icon: icon, label: label, detail: detail, wrap: true});
        const covers = facts && facts.category
            ? [fill(i18n('含官方 {official} 款、第三方 {third} 款付费应用'), {official: facts.official, third: facts.thirdParty}),
                facts.free > 0 ? fill(i18n('另有 {count} 款免费应用'), {count: facts.free}) : ''].filter(Boolean).join('\n')
            : '';
        return [
            h('header', {class: 'admin-mobile-buy__head'},
                facts && icons.length >= 3 ? h('div', {class: 'admin-mobile-plan__icons', 'aria-hidden': 'true'},
                    icons.map(src => AdminMobile.market.icon(src, '')),
                    facts.total > icons.length ? h('span', {class: 'is-more', text: '+' + (facts.total - icons.length)}) : null) : null,
                h('h3', {text: !facts ? i18n('企业版应用，一次全部带走') : fill(facts.category ? i18n('{count} 款企业版应用，一次全部带走') : i18n('{count} 款官方付费插件，一次全部带走'), {count: facts.total})}),
                price === null ? h('strong', {class: 'is-wait', text: i18n('价格加载中')}) : h('strong', {text: '¥' + money(price)}),
                price !== null && value > price ? h('p', null, h('s', {text: fill(i18n('单买合计 ¥{value}'), {value: money(value)})})) : null,
                rate ? h('p', {text: fill(i18n('立省 ¥{amount}・约 {rate} 折'), {amount: money(value - price), rate: rate}).replace('・', ' · ')}) : null,
                deducted > 0 ? h('p', {text: fill(i18n('企业版定价 ¥{origin}，已抵扣你现有授权 ¥{amount}'), {origin: money(facts.origin), amount: money(deducted)})}) : null),
            ui.group({title: i18n('企业版特权'), rows: [
                perk('code', [i18n('自带开发者权限'), h('small', {text: i18n('免申请')})], i18n('开通后即可在开发者中心创建、发布、出售自己的插件，支持 AI 接入')),
                facts ? perk('all', fill(facts.category ? i18n('{count} 款企业版应用免费用') : i18n('{count} 款官方付费插件免费用'), {count: facts.total}), covers) : null,
                perk('gift', i18n('之后新上架的官方插件也免费')),
                perk('check-circle', i18n('一次付费，永久有效')),
                perk('wallet', i18n('已有专业版或官方插件，自动抵扣'), deducted > 0 ? fill(i18n('已抵扣你现有授权 ¥{amount}'), {amount: money(deducted)}) : ''),
                perk('refresh', i18n('换服务器、重装程序，授权不丢'), i18n('登录同一个应用商店账户即可转移授权'))
            ]}),
            ui.group({title: i18n('专属服务'), rows: [
                perk('chat', i18n('技术支持')), perk('shield', i18n('企业版专属售后通道')), perk('flask', i18n('内测版、预览版抢先体验')), perk('bubble', i18n('企业版专属功能建议通道'))
            ]})
        ];
    };

    /**
     * {plugin or null, price, upsell, enterprise: whether the plan is on sale here, context: {facts, icons, enterprisePrice},
     *  onPay(kind 'plugin' | 'enterprise', payType)}; returns {update(context)}
     */
    const phoneSheet = options => {
        const ui = AdminMobile.ui;
        const plugin = options.plugin;
        let context = options.context;
        let kind = plugin ? 'plugin' : 'enterprise';
        let method = null;
        const top = h('div', {class: 'admin-mobile-buy__top'});
        const priceOf = () => (kind === 'plugin' ? options.price : context.enterprisePrice);
        const button = h('button', {type: 'button', class: 'admin-mobile-button admin-mobile-button--primary admin-mobile-button--wide'});
        const rows = PAY_METHODS.map(item => {
            const row = ui.row({
                image: item.icon, label: item.name(), value: item.note || (item.featured ? i18n('推荐') : ''),
                control: AdminMobile.iconNode('check', 'admin-mobile-buy__check'),
                run: () => {
                    method = item.pay;
                    sync();
                }
            });
            row.setAttribute('role', 'radio');
            return row;
        });
        const sync = () => {
            const price = priceOf();
            rows.forEach((row, index) => row.setAttribute('aria-checked', String(PAY_METHODS[index].pay === method)));
            button.disabled = method === null || price === null;
            button.textContent = price === null ? i18n('价格加载中') : (method === null ? i18n('选择支付方式') : `${i18n('前往支付')} ¥${money(price)}`);
        };
        const switchTo = value => {
            kind = value;
            if (segment) segment.setValue(value);
            draw();
            const body = top.closest('.admin-mobile-overlay__body');
            if (body) body.scrollTop = 0;
        };
        const segment = plugin && options.enterprise ? ui.segment({
            items: [{value: 'plugin', label: AdminMobile.listText.line(plugin.plugin_name)}, {value: 'enterprise', label: i18n('企业版')}],
            value: kind, label: i18n('购买'), onChange: switchTo
        }) : null;
        const draw = () => {
            const price = context.enterprisePrice;
            top.replaceChildren(...(kind === 'enterprise' ? phoneEnterprise(price, context) : phoneProduct(plugin, options.price).concat(options.upsell ? ui.group({rows: ui.row({
                icon: 'crown', label: upsellTitle(context.facts || null, plugin), wrap: true, next: true, run: () => switchTo('enterprise'),
                detail: price === null || price === undefined ? i18n('一次付费，永久有效') : fill(i18n('企业版 ¥{price}，一次付费永久有效'), {price: money(price)})
            })}) : [])).filter(Boolean));
            sync();
        };
        const methods = ui.group({
            title: i18n('选择支付方式'), rows: rows,
            note: [i18n('付款完成后自动开通到本机'), i18n('授权归属你的应用商店账户，换服务器可转移'), i18n('确认后将创建支付订单并跳转至外部收银台；付款完成后会生成对应授权，不能通过返回本页撤销。')]
                .map(text => h('span', {text: text}))
        });
        methods.querySelector('.admin-mobile-group').setAttribute('role', 'radiogroup');
        button.addEventListener('click', () => options.onPay(kind, method));
        draw();
        AdminMobile.openSheet({
            id: 'store-buy', title: i18n('购买'), className: 'admin-mobile-buy',
            content: h('div', null, segment, top, methods), footer: button
        });
        return {
            update(next) {
                context = next;
                if (top.isConnected) draw();
            }
        };
    };

    /* ---------- styles (injected; bump STYLE_REV together with the file's ?rev=) ---------- */

    const CSS = `
.sp{--sp-surface:var(--md-surface,#fff);--sp-text:var(--md-on-surface,rgba(0,0,0,.87));--sp-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --sp-line:var(--md-divider,rgba(0,0,0,.12));--sp-edge:color-mix(in srgb,var(--sp-text) 16%,transparent);--sp-soft:color-mix(in srgb,var(--sp-text) 4.5%,var(--sp-surface));
 --sp-indigo:#3c3489;--sp-night:#26215c;--sp-ink:#3c3489;--sp-amber:#ffc14d;--sp-amber-ink:#3a2500;--sp-ok:#147a55;--sp-focus:#5b4fd6;
 --sp-ease:cubic-bezier(.2,.8,.2,1);--sp-pad:28px;
 container:sp/inline-size;display:grid;gap:22px;min-width:0;padding:22px var(--sp-pad) 0;color:var(--sp-text);font-size:14px;line-height:1.6;text-align:left}
:root[data-theme="dark"] .sp{--sp-ink:#c9c2ff;--sp-ok:#5fd89c;--sp-focus:#a99fff;--sp-soft:color-mix(in srgb,var(--sp-text) 6.5%,var(--sp-surface))}

.sp *,.sp *::before,.sp *::after{box-sizing:border-box}
.sp :is(h3,h4,p,ul){margin:0}
.sp .sp-cur{margin-right:.06em;font-size:.58em;font-weight:760;vertical-align:.32em;letter-spacing:0}
.sp-label{color:var(--sp-muted);font-size:12px;font-weight:750;letter-spacing:.08em;line-height:1.4}

/* product header */
.sp-product{display:grid;grid-template-columns:56px minmax(0,1fr) auto;align-items:center;gap:16px}
.sp-product__icon{display:grid;place-items:center;width:56px;height:56px;overflow:hidden;border-radius:16px;color:var(--sp-muted)}
.sp-product__icon img{width:100%;height:100%;object-fit:cover}
.sp-product__icon .material-icons-outlined{font-size:30px}
.sp-product__id{display:grid;gap:5px;min-width:0}
.sp-product__name{color:var(--sp-text);font-size:19px;font-weight:780;line-height:1.35;letter-spacing:-.01em;overflow-wrap:anywhere;outline:none}
.sp-product__by{display:flex;flex-wrap:wrap;align-items:center;gap:4px 0;min-width:0;color:var(--sp-muted);font-size:12.5px;line-height:1.5}
.sp-product__author{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-width:0}
.sp-product__author-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:isolate}
.sp-official{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;font-size:11.5px;font-weight:750;
 color:var(--sp-ink);background:color-mix(in srgb,var(--sp-indigo) 11%,transparent)}
.sp-dot:not(:first-child)::before{content:"·";margin:0 7px;color:var(--sp-muted)}
.sp-product__price{display:grid;justify-items:end;gap:4px;text-align:right}
.sp-product__now{color:var(--sp-text);font-size:30px;font-weight:820;line-height:1;letter-spacing:-.02em;font-variant-numeric:tabular-nums;white-space:nowrap}
.sp-product__now.is-wait,.sp-hero__now.is-wait{font-size:15px;font-weight:650;letter-spacing:0}
.sp-product__term{display:inline-flex;align-items:center;gap:4px;color:var(--sp-ok);font-size:12.5px;font-weight:700;white-space:nowrap}
.sp-product__term .material-icons-outlined{font-size:16px}
.sp-desc{padding:16px 18px;border-radius:16px;background:var(--sp-soft)}
.sp-desc .store-introduce__text{max-width:none;color:var(--sp-text);font-size:13.5px;line-height:1.8}
.sp-desc .store-introduce__text a{color:var(--sp-ink);text-decoration:underline;text-underline-offset:2px}

/* enterprise upsell inside the plugin tab */
.sp-upsell{display:grid;grid-template-columns:40px minmax(0,1fr) auto;align-items:center;gap:14px;width:100%;padding:14px 14px 14px 16px;border:0;border-radius:16px;
 color:#f3f1ff;text-align:left;font:inherit;cursor:pointer;
 background:radial-gradient(90% 170% at 100% 0%,rgba(60,52,137,.96) 0%,rgba(60,52,137,0) 64%),radial-gradient(60% 120% at 0% 100%,rgba(116,98,232,.24) 0%,rgba(116,98,232,0) 60%),#26215c;
 box-shadow:0 18px 34px -26px rgba(38,33,92,.95),inset 0 0 0 1px rgba(255,255,255,.06);transition:transform .18s var(--sp-ease),box-shadow .18s ease}
.sp-upsell:hover{transform:translateY(-1px);box-shadow:0 22px 40px -24px rgba(38,33,92,.95),inset 0 0 0 1px rgba(255,255,255,.1)}
.sp-upsell:active{transform:scale(.99)}
.sp-upsell:focus-visible{outline:3px solid var(--sp-focus);outline-offset:3px}
.sp-upsell__icon{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:rgba(255,255,255,.1);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14);color:var(--sp-amber)}
.sp-upsell__icon .material-icons-outlined{font-size:22px}
.sp-upsell__copy{display:grid;gap:2px;min-width:0}
.sp-upsell__title{color:#fff;font-size:14.5px;font-weight:760;line-height:1.45}
.sp-upsell__sub{color:rgba(243,241,255,.78);font-size:12.5px;line-height:1.5;font-variant-numeric:tabular-nums}
.sp-upsell__go{display:inline-flex;align-items:center;gap:4px;height:34px;padding:0 10px 0 14px;border-radius:999px;background:#fff;color:#26215c;
 font-size:13px;font-weight:780;white-space:nowrap;box-shadow:0 10px 22px -14px rgba(0,0,0,.7)}
.sp-upsell__go .material-icons-outlined{font-size:17px;transition:transform .18s var(--sp-ease)}
.sp-upsell:hover .sp-upsell__go .material-icons-outlined{transform:translateX(2px)}

/* enterprise hero: the value card's deep indigo */
.sp-hero{position:relative;isolation:isolate;display:grid;justify-items:start;gap:14px;overflow:hidden;padding:26px 28px 26px;border-radius:20px;color:#f3f1ff;
 background:radial-gradient(85% 125% at 100% 0%,rgba(60,52,137,.95) 0%,rgba(60,52,137,0) 62%),radial-gradient(60% 90% at 0% 100%,rgba(116,98,232,.26) 0%,rgba(116,98,232,0) 60%),#26215c;
 box-shadow:0 26px 52px -34px rgba(38,33,92,.9),inset 0 0 0 1px rgba(255,255,255,.06)}
.sp-hero::before{content:"";position:absolute;z-index:-1;top:-92px;right:-84px;width:260px;height:260px;border-radius:50%;pointer-events:none;
 box-shadow:0 0 0 1px rgba(255,255,255,.07),0 0 0 34px rgba(255,255,255,.025),0 0 0 35px rgba(255,255,255,.05),0 0 0 72px rgba(255,255,255,.018)}
.sp-hero__chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px 0 10px;border-radius:999px;background:rgba(255,255,255,.1);
 box-shadow:inset 0 0 0 1px rgba(255,255,255,.18);color:#d8d3ff;font-size:12.5px;font-weight:750;letter-spacing:.04em}
.sp-hero__chip .material-icons-outlined{font-size:16px;color:var(--sp-amber)}
.sp-hero__title{max-width:30em;color:#fff;font-size:24px;font-weight:820;line-height:1.3;letter-spacing:-.016em;text-wrap:balance;outline:none}
.sp-stack{display:flex;align-items:center;gap:10px;margin-top:-2px}
.sp-stack[hidden]{display:none}
.sp-stack__icons{display:flex}
.sp-stack__icons img{width:32px;height:32px;border-radius:10px;object-fit:cover;background:#fff;box-shadow:0 0 0 2px #2b2566,0 6px 14px -8px rgba(0,0,0,.8)}
.sp-stack__icons img+img{margin-left:-6px}
.sp-stack__more{color:rgba(243,241,255,.8);font-size:13px;font-weight:750;font-variant-numeric:tabular-nums}
.sp-hero__price{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin-top:2px}
.sp-hero__was{color:rgba(243,241,255,.7);font-size:14.5px;font-variant-numeric:tabular-nums;text-decoration-thickness:1.5px}
.sp-hero__to{font-size:20px;color:rgba(243,241,255,.5)}
.sp-hero__now{color:#fff;font-size:44px;font-weight:850;line-height:1;letter-spacing:-.025em;font-variant-numeric:tabular-nums}
.sp-hero__save{position:relative;overflow:hidden;display:inline-flex;align-items:center;height:30px;padding:0 14px;border-radius:999px;background:var(--sp-amber);color:var(--sp-amber-ink);
 font-size:13.5px;font-weight:820;font-variant-numeric:tabular-nums;white-space:nowrap;box-shadow:0 8px 18px -10px rgba(255,193,77,.65)}
.sp-hero__save::after{content:"";position:absolute;top:0;bottom:0;left:0;width:45%;pointer-events:none;
 background:linear-gradient(100deg,transparent,rgba(255,255,255,.65),transparent);transform:translateX(-130%);animation:sp-shine 1.2s .75s ease-out both}
.sp-hero__credit{margin-top:-4px!important;color:rgba(243,241,255,.8);font-size:12.5px;font-variant-numeric:tabular-nums}
.sp-hero__credit[hidden]{display:none}

/* privileges */
.sp-perks{display:grid;gap:14px}
.sp-dev{display:grid;grid-template-columns:46px minmax(0,1fr);align-items:center;gap:16px;padding:16px 18px;border-radius:18px;
 background:linear-gradient(120deg,color-mix(in srgb,var(--sp-indigo) 10%,var(--sp-surface)) 0%,color-mix(in srgb,var(--sp-amber) 10%,var(--sp-surface)) 100%);
 box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sp-indigo) 22%,transparent)}
:root[data-theme="dark"] .sp-dev{background:linear-gradient(120deg,color-mix(in srgb,#3c3489 34%,var(--sp-surface)) 0%,color-mix(in srgb,#3c3489 12%,var(--sp-surface)) 100%);
 box-shadow:inset 0 0 0 1px color-mix(in srgb,#a99fff 24%,transparent)}
.sp-dev__icon{display:grid;place-items:center;width:46px;height:46px;border-radius:14px;color:var(--sp-amber);
 background:linear-gradient(140deg,#3c3489 0%,#26215c 100%);box-shadow:0 12px 22px -14px rgba(38,33,92,.95),inset 0 0 0 1px rgba(255,255,255,.1)}
.sp-dev__icon .material-icons-outlined{font-size:24px}
.sp-dev__body{min-width:0}
.sp-dev__title{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;color:var(--sp-ink);font-size:15.5px;font-weight:800;line-height:1.4}
.sp-dev__tag{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;background:var(--sp-amber);color:var(--sp-amber-ink);font-size:11px;font-weight:800;letter-spacing:.02em}
.sp-dev__text{margin-top:3px!important;color:var(--sp-muted);font-size:13px;line-height:1.65;text-wrap:pretty}
.sp-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 28px;padding:4px 2px 0!important;list-style:none}
.sp-item{display:grid;grid-template-columns:22px minmax(0,1fr);align-items:start;gap:10px}
.sp-item--wide{grid-column:1/-1}
.sp-item__icon{font-size:20px;line-height:22px;color:var(--sp-ok)}
.sp-item__title{display:block;color:var(--sp-text);font-size:14px;font-weight:680;line-height:1.55}
.sp-item__sub{display:block;margin-top:1px;color:var(--sp-muted);font-size:12.5px;line-height:1.55;font-variant-numeric:tabular-nums;text-wrap:pretty}
.sp-item__more::before{content:"・"}
.sp-services{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-top:4px}
.sp-services__label{margin-right:4px;color:var(--sp-muted);font-size:12.5px;font-weight:650}
.sp-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px 0 10px;border-radius:999px;background:var(--sp-soft);color:var(--sp-text);font-size:12.5px;font-weight:600;white-space:nowrap}
.sp-chip .material-icons-outlined{font-size:16px;color:var(--sp-ink)}

/* checkout: stays in view while the window scrolls */
.sp-checkout{position:sticky;bottom:0;z-index:2;display:grid;gap:12px;margin:2px calc(var(--sp-pad) * -1) 0;padding:16px var(--sp-pad) 14px;
 background:var(--sp-surface);border-top:1px solid var(--sp-line);box-shadow:0 -16px 24px -22px rgba(15,23,42,.35)}
.sp-checkout__head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.sp-due{display:inline-flex;align-items:baseline;gap:6px;color:var(--sp-muted);font-size:12.5px;white-space:nowrap}
.sp-due__value{color:var(--sp-text);font-size:18px;font-weight:820;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.sp-due__wait{color:var(--sp-muted)}
.sp-pays{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.sp-pay{position:relative;display:flex;align-items:center;justify-content:center;gap:9px;min-width:0;height:52px;padding:0 14px;border:0;border-radius:999px;
 background:var(--sp-surface);color:var(--sp-text);box-shadow:inset 0 0 0 1px var(--sp-edge);font:650 14px/1.2 var(--md-font,inherit);cursor:pointer;
 transition:box-shadow .16s ease,background-color .16s ease,transform .16s var(--sp-ease);-webkit-tap-highlight-color:transparent;touch-action:manipulation}
.sp-pay:hover{background:color-mix(in srgb,var(--sp-indigo) 5%,var(--sp-surface));box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--sp-ink) 60%,transparent);transform:translateY(-1px)}
.sp-pay:active{transform:scale(.98)}
.sp-pay:focus-visible{outline:3px solid var(--sp-focus);outline-offset:2px}
.sp-pay[aria-disabled="true"]{opacity:.45;cursor:not-allowed;transform:none;box-shadow:inset 0 0 0 1px var(--sp-edge);background:var(--sp-surface)}
.sp-pay__icon{flex:none;width:24px;height:24px;border-radius:6px;object-fit:contain}
.sp-pay__name{display:flex;align-items:baseline;gap:4px;min-width:0;overflow:hidden;white-space:nowrap}
.sp-pay__note{color:var(--sp-muted);font-size:11px;font-weight:650}
.sp-pay__badge{position:absolute;top:-9px;right:14px;height:19px;padding:0 8px;border-radius:999px;background:var(--sp-amber);color:var(--sp-amber-ink);
 font-size:10.5px;font-weight:800;line-height:19px;letter-spacing:.02em;box-shadow:0 0 0 2px var(--sp-surface)}
.sp .sp-trust{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:-14px;padding:0 0 20px;list-style:none;color:var(--sp-muted);font-size:12.5px;line-height:1.5}
.sp-trust li{display:inline-flex;align-items:center;gap:6px}
.sp-trust .material-icons-outlined{font-size:16px;color:var(--sp-ok)}

/* window chrome on desktop: rounder frame, flush content, a segmented tab bar */
html:not([data-admin-layout="mobile"]) .layui-layer.component-popup:has(.sp){border-radius:22px!important;
 box-shadow:0 32px 80px -30px rgba(15,23,42,.5),0 0 0 1px color-mix(in srgb,var(--md-on-surface,#000) 8%,transparent)!important}
html:not([data-admin-layout="mobile"]) .layui-layer.component-popup:has(.sp) .layui-layer-content{border-radius:0 0 22px 22px}
:root[data-theme] .component-popup .layui-card-body:has(.sp){padding:0!important;background:transparent!important}
:root[data-theme] .component-popup :is(.block-introduce_plugin,.block-introduce_group):has(.sp){margin:0!important}
html:not([data-admin-layout="mobile"]) .layui-layer.component-popup:has(.sp) .layui-layer-title{display:flex!important;align-items:center;gap:4px;height:64px!important;
 padding:0 64px 0 14px!important;border-radius:22px 22px 0 0;line-height:1.3!important;background:var(--md-surface,#fff)!important;border-bottom:1px solid var(--md-divider,rgba(0,0,0,.12))!important;
 color:var(--md-on-surface,rgba(0,0,0,.87))!important;font-size:15px!important;font-weight:720!important}
html:not([data-admin-layout="mobile"]) .layui-layer.component-popup:not(.layui-layer-tab):has(.sp) .layui-layer-title{padding-left:24px!important}
:root[data-theme]:not([data-admin-layout="mobile"]) .layui-layer-tab.component-popup:has(.sp) .layui-layer-title>span{float:none!important;display:inline-flex!important;align-items:center;
 width:auto!important;min-width:0!important;max-width:340px!important;height:42px!important;margin:0!important;padding:0 14px 0 12px!important;border:0!important;border-radius:13px!important;
 background:transparent!important;color:var(--md-on-surface-med,rgba(0,0,0,.6))!important;font-size:13.5px!important;font-weight:650!important;line-height:1.3!important}
:root[data-theme]:not([data-admin-layout="mobile"]) .layui-layer-tab.component-popup:has(.sp) .layui-layer-title>span:hover{background:var(--md-hover-overlay,rgba(0,0,0,.04))!important;color:var(--md-on-surface)!important}
:root[data-theme]:not([data-admin-layout="mobile"]) .layui-layer-tab.component-popup:has(.sp) .layui-layer-title>span.layui-this{
 background:color-mix(in srgb,var(--md-on-surface,#000) 7%,transparent)!important;color:var(--md-on-surface,rgba(0,0,0,.87))!important}
:root[data-theme]:not([data-admin-layout="mobile"]) .layui-layer-tab.component-popup:has(.sp) .layui-layer-title>span.layui-this:has(.sp-tab--ent){
 background:color-mix(in srgb,#3c3489 11%,transparent)!important;color:#3c3489!important}
:root[data-theme="dark"]:not([data-admin-layout="mobile"]) .layui-layer-tab.component-popup:has(.sp) .layui-layer-title>span.layui-this:has(.sp-tab--ent){
 background:color-mix(in srgb,#a99fff 18%,transparent)!important;color:#ddd8ff!important}
:root[data-theme]:not([data-admin-layout="mobile"]) .layui-layer-tab.component-popup:has(.sp) .layui-layer-title>span::after{display:none!important}
:root[data-theme]:not([data-admin-layout="mobile"]) .layui-layer-tab.component-popup:has(.sp) .layui-layer-title>span:focus-visible{outline:3px solid #5b4fd6;outline-offset:1px}
:root[data-theme] .component-popup:has(.sp) .layui-layer-title .sp-tab :is(span,b,strong,em,font){display:inline!important;float:none!important;width:auto!important;min-width:0!important;
 max-width:none!important;height:auto!important;margin:0!important;padding:0!important;border:0!important;background:none!important;line-height:inherit!important;position:static!important;overflow:visible!important}
:root[data-theme] .component-popup:has(.sp) .layui-layer-title .sp-tab .sp-tab__glyph{color:currentColor!important}
:root[data-theme] .component-popup:has(.sp) .layui-layer-title .sp-tab--ent .sp-tab__glyph{color:#e2a03b!important}
html:not([data-admin-layout="mobile"]) .layui-layer.component-popup:has(.sp) .layui-layer-setwin{top:20px!important;right:20px!important}

/* tab titles */
.sp-tab{display:inline-flex;align-items:center;gap:9px;max-width:100%;min-width:0;vertical-align:middle;font:inherit;color:inherit}
.sp-tab__icon{flex:none;width:22px;height:22px;border-radius:7px;object-fit:cover}
.sp-tab__glyph{flex:none;font-size:16px;font-style:normal}
.sp-tab__name{min-width:0;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sp-tab__badge{font-style:normal}
.sp-tab__badge::after{content:attr(data-badge);display:inline-flex;align-items:center;height:19px;padding:0 7px;border-radius:999px;background:#ffc14d;color:#3a2500;
 font-size:10.5px;font-weight:800;line-height:1;letter-spacing:.02em}

/* motion */
@keyframes sp-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes sp-shine{from{transform:translateX(-130%)}to{transform:translateX(260%)}}
.sp-hero>*{animation:sp-rise .46s var(--sp-ease) both}
.sp-hero>:nth-child(2){animation-delay:.04s}
.sp-hero>:nth-child(3){animation-delay:.08s}
.sp-hero>:nth-child(4){animation-delay:.12s}
.sp-hero>:nth-child(5){animation-delay:.16s}
.sp-dev{animation:sp-rise .46s .14s var(--sp-ease) both}
.sp-item{animation:sp-rise .42s var(--sp-ease) both;animation-delay:calc(.18s + var(--sp-i,0) * .035s)}

/* narrow: admin mobile sheet and small windows */
@container sp (max-width:560px){
 .sp{gap:18px}
 .sp-product{grid-template-columns:48px minmax(0,1fr);gap:14px}
 .sp-product__icon{width:48px;height:48px;border-radius:14px}
 .sp-product__name{font-size:17px}
 .sp-product__price{grid-column:1/-1;display:flex;align-items:baseline;justify-content:space-between;padding:12px 14px;border-radius:14px;background:var(--sp-soft)}
 .sp-product__now{font-size:26px}
 .sp-desc{padding:14px 16px}
 .sp-upsell{grid-template-columns:36px minmax(0,1fr);padding:14px}
 .sp-upsell__icon{width:36px;height:36px;border-radius:11px}
 .sp-upsell__go{grid-column:1/-1;justify-content:center;height:40px}
 .sp-hero{padding:22px 20px;border-radius:18px;gap:12px}
 .sp-hero__title{font-size:20px}
 .sp-hero__now{font-size:36px}
 .sp-hero__save{height:28px;font-size:12.5px}
 .sp-dev{grid-template-columns:40px minmax(0,1fr);gap:12px;padding:14px}
 .sp-dev__icon{width:40px;height:40px;border-radius:12px}
 .sp-list{grid-template-columns:minmax(0,1fr);gap:12px}
 .sp-item__more{display:block}
 .sp-item__more::before{content:none}
 .sp-pays{gap:8px}
 .sp-pay{flex-direction:column;gap:6px;height:auto;min-height:68px;padding:10px 4px 9px;border-radius:16px;font-size:12.5px}
 .sp-pay__icon{width:24px;height:24px}
 .sp-pay__name{flex-direction:column;align-items:center;gap:0;line-height:1.25}
 .sp-pay__note{font-size:10px}
 .sp-pay__badge{right:50%;transform:translateX(50%)}
 .sp .sp-trust{display:grid;gap:4px}
}
@media (prefers-reduced-motion:reduce){
 .sp *,.sp *::before,.sp *::after{animation:none!important;transition:none!important}
 .sp-pay:hover,.sp-pay:active,.sp-upsell:hover,.sp-upsell:active{transform:none}
}
`;

    function ensureStyle() {
        const existing = document.getElementById(STYLE_ID);
        if (existing && existing.textContent === CSS) return;
        const style = existing || document.createElement('style');
        style.id = STYLE_ID;
        style.setAttribute('data-rev', STYLE_REV);
        style.textContent = CSS;
        if (!existing) document.head.appendChild(style);
    }

    window.StorePurchase = {
        version: STYLE_REV,
        tabTitle: {
            plugin(plugin) {
                ensureStyle();
                return pluginTabTitle(plugin);
            },
            enterprise() {
                ensureStyle();
                return enterpriseTabTitle();
            }
        },
        plugin(options) {
            ensureStyle();
            return pluginView(options || {});
        },
        enterprise(options) {
            ensureStyle();
            return enterpriseView(options || {});
        },
        sheet: phoneSheet,
        dispose() {
            // stateless: the views live and die with their popup
        }
    };
}();
