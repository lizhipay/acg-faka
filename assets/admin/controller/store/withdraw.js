!function () {
    'use strict';
    /* 开发者中心「收益与提现」的对话框：首次绑定 TRC20 收款地址、填金额看实时报价、确认提交。
       金额、汇率、手续费全部以商店报价为准（核心与本文件都不计算），提交时把报价原样送回，商店重算对不上就请用户再确认。
       收款地址绑定后开发者不能自行修改，所以绑定要核对地址末 6 位、勾选确认并输入后台登录密码。
       pjax 每次进开发者中心都会重新执行本文件。 */

    const previous = window.StoreWithdraw;
    if (previous && typeof previous.close === 'function') {
        try {
            previous.close();
        } catch (error) {
            // 旧弹窗收不干净也不能挡住新实例
        }
    }

    const STYLE_ID = 'store-withdraw-style';
    const API = '/admin/api/app/';
    const QUOTE_DELAY = 450;
    //商店错误码（App\Service\Withdraw\Code）与核心自己的密码错误码
    const CODE = {
        address: 40001, amount: 40002, belowMin: 40003, aboveMax: 40004, netSmall: 40005,
        notDeveloper: 40301, paused: 40302, noWallet: 40303, bound: 40304, password: 40310,
        expired: 40901, changed: 40902, active: 40903, limited: 42901, rate: 50301,
        unsupported: 404, unavailable: 503
    };

    const fill = (template, values) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
        Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
    const plainText = value => typeof component !== 'undefined' && component && typeof component.plainInlineText === 'function'
        ? component.plainInlineText(value)
        : String(value ?? '').replace(/<[^>]*>/g, '');
    const matches = query => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
    const reducedMotion = () => matches('(prefers-reduced-motion: reduce)');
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
    let seq = 0;
    const uid = prefix => prefix + '-' + (++seq);

    /* ---------- 金额与地址：只做显示与输入检查，不做换算 ---------- */

    //"1560.5" → "1,560.50"；只处理字符串，不经过浮点
    const groupDigits = digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const decimalText = (value, scale) => {
        const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value ?? '').trim());
        if (!match) return '';
        const fraction = (match[3] || '').padEnd(scale, '0').slice(0, scale);
        return match[1] + groupDigits(match[2].replace(/^0+(?=\d)/, '')) + (scale > 0 ? '.' + fraction : '');
    };
    const cny = value => '¥' + (decimalText(value, 2) || '0.00');
    const usdt = value => (decimalText(value, 2) || '0.00') + ' USDT';
    //比较两个最多两位小数的金额：-1 / 0 / 1
    const cents = value => {
        const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
        return match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : NaN;
    };
    const amountInput = value => String(value ?? '').trim().replace(/[,，\s]/g, '').replace(/^¥/, '');
    const shortDate = value => {
        const text = String(value || '');
        const match = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/.exec(text);
        if (!match) return text;
        const sameYear = Number(match[1]) === new Date().getFullYear();
        return (sameYear ? `${match[2]}-${match[3]}` : `${match[1]}-${match[2]}-${match[3]}`) + (match[4] ? ` ${match[4]}:${match[5]}` : '');
    };
    const chunks = address => String(address || '').match(/.{1,4}/g) || [];

    //TRON 地址：Base58Check，版本字节 0x41，校验码是前 21 字节两次 SHA-256 的前 4 字节。
    //后台多半是 HTTP，没有 crypto.subtle，所以自带一个小的 SHA-256
    const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const sha256 = (() => {
        const K = new Uint32Array(64);
        const H0 = new Uint32Array(8);
        const frac = x => (x - Math.floor(x)) * 0x100000000 >>> 0;
        for (let n = 2, found = 0; found < 64; n++) {
            let prime = true;
            for (let d = 2; d * d <= n; d++) if (n % d === 0) {
                prime = false;
                break;
            }
            if (!prime) continue;
            if (found < 8) H0[found] = frac(Math.sqrt(n));
            K[found++] = frac(Math.cbrt(n));
        }
        const rotr = (x, n) => (x >>> n) | (x << (32 - n));
        return bytes => {
            const length = bytes.length;
            const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6);
            padded.set(bytes);
            padded[length] = 0x80;
            const bits = length * 8;
            padded[padded.length - 4] = bits >>> 24;
            padded[padded.length - 3] = (bits >>> 16) & 0xff;
            padded[padded.length - 2] = (bits >>> 8) & 0xff;
            padded[padded.length - 1] = bits & 0xff;
            const hash = H0.slice();
            const w = new Uint32Array(64);
            for (let offset = 0; offset < padded.length; offset += 64) {
                for (let i = 0; i < 16; i++) {
                    const j = offset + i * 4;
                    w[i] = (padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3];
                }
                for (let i = 16; i < 64; i++) {
                    const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
                    const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
                    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
                }
                let [a, b, c, d, e, f, g, k] = hash;
                for (let i = 0; i < 64; i++) {
                    const t1 = (k + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
                    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
                    k = g;
                    g = f;
                    f = e;
                    e = (d + t1) >>> 0;
                    d = c;
                    c = b;
                    b = a;
                    a = (t1 + t2) >>> 0;
                }
                [a, b, c, d, e, f, g, k].forEach((value, i) => {
                    hash[i] = (hash[i] + value) >>> 0;
                });
            }
            const out = new Uint8Array(32);
            hash.forEach((value, i) => {
                out[i * 4] = value >>> 24;
                out[i * 4 + 1] = (value >>> 16) & 0xff;
                out[i * 4 + 2] = (value >>> 8) & 0xff;
                out[i * 4 + 3] = value & 0xff;
            });
            return out;
        };
    })();
    const base58 = text => {
        const bytes = [];
        for (const ch of text) {
            let carry = ALPHABET.indexOf(ch);
            if (carry < 0) return null;
            for (let i = bytes.length - 1; i >= 0; i--) {
                carry += bytes[i] * 58;
                bytes[i] = carry & 0xff;
                carry >>= 8;
            }
            while (carry > 0) {
                bytes.unshift(carry & 0xff);
                carry >>= 8;
            }
        }
        const zeros = text.length - text.replace(/^1+/, '').length;
        return Uint8Array.from([...new Array(zeros).fill(0), ...bytes]);
    };
    //通过回 ''，否则回原因（和商店的检查一致：商店还会挡 USDT 合约地址与零地址）
    const addressProblem = value => {
        const text = String(value || '');
        if (!text) return i18n('请填写 TRC20 收款地址');
        if (/\s/.test(text)) return i18n('地址里不能有空格');
        if (text[0] !== 'T' || text.length !== 34) return i18n('TRC20 地址是 34 位、以大写 T 开头');
        if ([...text].some(ch => ALPHABET.indexOf(ch) < 0)) return i18n('地址含有无效字符（不会出现 0、O、I、l），请直接从钱包复制');
        const raw = base58(text);
        if (!raw || raw.length !== 25 || raw[0] !== 0x41) return i18n('这不是有效的 TRON 地址，请直接从钱包复制');
        const check = sha256(sha256(raw.slice(0, 21)));
        for (let i = 0; i < 4; i++) {
            if (check[i] !== raw[21 + i]) return i18n('地址校验码不正确，可能有字符抄错，请直接从钱包复制');
        }
        if (text === 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' || text === 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb') {
            return i18n('这是合约或零地址，转进去的 USDT 无法取回，请改用你自己的钱包地址');
        }
        return '';
    };

    /* ---------- 接口 ---------- */

    const request = (action, data) => new Promise((resolve, reject) => {
        if (typeof util === 'undefined' || !util || typeof util.post !== 'function') {
            reject({code: -1, msg: ''});
            return;
        }
        util.post({
            url: API + action,
            data: data || {},
            loader: false,
            done: res => resolve({msg: plainText(res && res.msg), data: res && res.data && typeof res.data === 'object' ? res.data : {}}),
            error: res => reject({code: Number(res && res.code) || 0, msg: plainText(res && res.msg)}),
            fail: () => reject({code: -1, msg: ''})
        });
    });
    const notify = (type, text) => {
        if (text && typeof message !== 'undefined' && message && typeof message[type] === 'function') message[type](text);
    };
    //商店的错误码换成本站语言的说法；不认识的码照商店的原话
    const errorText = error => {
        const code = Number(error && error.code);
        const known = {
            [CODE.belowMin]: '',
            [CODE.notDeveloper]: i18n('只有开发者账号可以提现'),
            [CODE.paused]: i18n('提现暂停受理中，请稍后再试'),
            [CODE.noWallet]: i18n('请先绑定 TRC20 收款地址'),
            [CODE.bound]: i18n('收款地址已绑定，不能自行修改'),
            [CODE.password]: i18n('后台登录密码不正确'),
            [CODE.expired]: i18n('报价已过期，请重新确认金额'),
            [CODE.changed]: i18n('汇率或手续费已更新，请按新的报价重新确认'),
            [CODE.active]: i18n('你有一笔提现正在处理中，完成后才能再申请'),
            [CODE.limited]: i18n('操作太频繁，请稍后再试'),
            [CODE.rate]: i18n('暂时无法取得可靠的汇率，提现暂停受理，请稍后再试'),
            [CODE.unsupported]: i18n('应用商店暂未开放提现'),
            [CODE.unavailable]: i18n('应用商店暂时无法连接'),
            [-1]: i18n('网络异常，请稍后重试')
        };
        return (known[code] || '') || error && error.msg || i18n('操作没有成功，请稍后重试');
    };

    /* ---------- 对话框 ---------- */

    let current = null;

    const close = () => {
        if (!current) return;
        const active = current;
        current = null;
        active.alive = false;
        window.clearInterval(active.timer);
        window.clearTimeout(active.quoteTimer);
        if (typeof layer !== 'undefined' && layer && active.index) layer.close(active.index);
    };

    /**
     * options: {info（商店概况，见 developerWithdrawInfo）, mode: 'withdraw' | 'bind', onChange(kind, payload)}
     */
    const open = options => {
        const opts = options || {};
        const info = opts.info && typeof opts.info === 'object' ? opts.info : null;
        if (!info || typeof component === 'undefined' || !component || typeof component.popup !== 'function') return false;
        close();
        ensureStyle();
        const state = {
            alive: true,
            index: 0,
            busy: false,
            step: '',
            info: info,
            wallet: info.wallet || null,
            //这次是从绑定地址开始的：步骤条上一直保留「绑定地址」
            boundHere: !info.wallet,
            mode: opts.mode === 'bind' ? 'bind' : 'withdraw',
            address: '',
            amount: '',
            quote: null,
            quoteSeq: 0,
            quoteTimer: 0,
            timer: 0,
            notice: null
        };
        current = state;
        const changed = (kind, payload) => {
            if (typeof opts.onChange === 'function') {
                try {
                    opts.onChange(kind, payload);
                } catch (error) {
                    // 卡片刷新失败不影响对话框
                }
            }
        };
        //手机（css/mobile/developer.css）：一块一块的卡片、底部一颗整宽的按钮；流程和请求都一样
        const mobile = window.AdminMobile && AdminMobile.isEnabled() ? AdminMobile : null;
        const root = h('div', {class: 'sw', 'aria-live': 'off'});
        const decorated = () => window.StoreDialog && typeof window.StoreDialog.decorate === 'function';
        const dialog = () => {
            const el = state.index ? document.getElementById('layui-layer' + state.index) : null;
            return el && el.__storeDialog ? el.__storeDialog : null;
        };
        const setBusy = on => {
            state.busy = Boolean(on);
            root.classList.toggle('is-busy', state.busy);
            root.querySelectorAll('[data-sw-busy]').forEach(button => {
                button.disabled = state.busy || button.getAttribute('data-sw-blocked') === '1';
                if (state.busy && button.getAttribute('data-sw-busy') === 'primary') button.setAttribute('aria-busy', 'true');
                else button.removeAttribute('aria-busy');
            });
            const ctrl = dialog();
            if (ctrl) ctrl.busy = state.busy;
        };
        const focusFirst = node => {
            window.setTimeout(() => {
                if (!state.alive) return;
                const target = node || root.querySelector('[data-sw-focus]') || root.querySelector('input:not([disabled]), button:not([disabled])');
                if (target && typeof target.focus === 'function') target.focus({preventScroll: true});
            }, 40);
        };
        const button = (label, tone, icon, attrs) => h('button', Object.assign({
            type: 'button',
            class: 'sw-btn sw-btn--' + tone + (mobile ? ' admin-mobile-button admin-mobile-button--wide' + (tone === 'solid' ? ' admin-mobile-button--primary' : '') : '')
        }, attrs || {}), icon && !mobile ? mi(icon) : null, h('span', {text: label}));
        const steps = labels => h('ol', {class: 'sw-steps', 'aria-label': i18n('提现步骤')}, labels.map(([key, label]) =>
            h('li', {class: 'sw-steps__item' + (key === state.step ? ' is-current' : ''), 'aria-current': key === state.step ? 'step' : null}, h('span', {text: label}))));
        const flowSteps = () => {
            const list = [];
            if (!state.wallet || state.boundHere) list.push(['bind', i18n('绑定地址')]);
            if (state.mode === 'withdraw') list.push(['amount', i18n('填写金额')], ['confirm', i18n('确认提交')]);
            return list.length > 1 ? steps(list.map(([key, label]) => [key === 'bind' && state.step === 'bind-confirm' ? 'bind-confirm' : key, label])) : null;
        };
        //汇率来源：商店给代号与名称，认识的代号换成本站语言
        const SOURCES = {chinamoney: () => i18n('中国外汇交易中心'), erapi: () => 'ExchangeRate-API', frankfurter: () => i18n('Frankfurter（欧洲央行）'), fawaz: () => 'fawazahmed0'};
        const sourceName = quote => {
            const key = String(quote.rate_source || '');
            return Object.prototype.hasOwnProperty.call(SOURCES, key) ? SOURCES[key]() : (quote.rate_source_name || '');
        };
        const callout = (tone, icon, title, body) => mobile ? mobile.market.callout({tone: tone, icon: icon === 'update' ? 'refresh' : icon, title: title, body: body}) : h('div', {class: 'sw-callout sw-callout--' + tone, role: tone === 'danger' ? 'alert' : null},
            mi(icon, 'sw-callout__icon'),
            h('div', {class: 'sw-callout__main'}, title ? h('strong', {text: title}) : null, ...(Array.isArray(body) ? body : [body]).filter(Boolean).map(part => part instanceof Node ? part : h('p', {text: part}))));
        const field = (id, label, control, help) => h('div', {class: 'sw-field'},
            h('label', {class: 'sw-label', for: id, text: label}), control, help || null);
        const inlineError = () => h('p', {class: 'sw-error', role: 'alert', hidden: true});
        const showError = (node, text) => {
            node.hidden = !text;
            node.textContent = text || '';
        };
        const addressBlock = (address, emphasize) => {
            const parts = chunks(address);
            return h('div', {class: 'sw-address' + (emphasize ? ' sw-address--big' : ''), 'aria-label': address, role: 'text'},
                parts.map((part, index) => h('span', {class: 'sw-address__chunk' + (index === 0 || index >= parts.length - 2 ? ' is-key' : ''), 'aria-hidden': 'true', text: part})));
        };
        const render = (...nodes) => {
            root.replaceChildren(...nodes.filter(Boolean));
            //手机键盘开着时上一步往往已经往下滚，新的一步从头看
            if (mobile) for (let node = root.parentElement; node && node !== document.body; node = node.parentElement) node.scrollTop = 0;
            const ctrl = dialog();
            if (ctrl) ctrl.touched = state.step === 'bind-confirm' || state.step === 'confirm' || Boolean(state.address || state.amount);
        };

        /* ---- 1. 绑定收款地址 ---- */
        const renderBind = errorMessage => {
            state.step = 'bind';
            const id = uid('sw-address');
            const helpId = uid('sw-help');
            const input = h('input', {type: 'text', id: id, class: 'sw-input sw-input--mono', maxlength: 40, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
                placeholder: i18n('T 开头的 34 位地址'), 'aria-describedby': helpId, 'data-sw-focus': true, value: state.address});
            const status = h('p', {class: 'sw-hint', id: helpId, 'aria-live': 'polite'});
            const next = button(i18n('下一步'), 'solid', 'arrow_forward', {'data-sw-busy': 'primary'});
            const sync = () => {
                state.address = input.value.trim();
                const problem = state.address ? addressProblem(state.address) : '';
                status.className = 'sw-hint' + (problem ? ' is-bad' : (state.address ? ' is-good' : ''));
                status.replaceChildren(...[problem ? mi('error_outline') : (state.address ? mi('check_circle') : null),
                    h('span', {text: problem || (state.address ? i18n('地址校验通过') : i18n('从钱包的「收款」页复制 TRON（TRC20）地址后粘贴'))})].filter(Boolean));
                input.setAttribute('aria-invalid', problem ? 'true' : 'false');
                next.disabled = !state.address || Boolean(problem);
                next.setAttribute('data-sw-blocked', next.disabled ? '1' : '0');
            };
            input.addEventListener('input', sync);
            input.addEventListener('keydown', event => {
                if (event.key === 'Enter' && !event.isComposing && !next.disabled) next.click();
            });
            next.addEventListener('click', () => {
                if (!next.disabled) renderBindConfirm();
            });
            const error = inlineError();
            render(
                flowSteps(),
                callout('warning', 'lock', i18n('收款地址绑定后不能自行修改'), [
                    h('ul', {class: 'sw-list'},
                        h('li', {text: i18n('只支持 TRC20（波场 TRON）网络的 USDT；转到其他网络或其他币种的地址无法找回')}),
                        h('li', {text: i18n('请填写你自己钱包的地址，不要填交易所的临时充值地址')}),
                        h('li', {text: i18n('绑定后如需更换，只能联系官方处理')}))
                ]),
                field(id, i18n('TRC20 收款地址'), input, status),
                error,
                h('div', {class: 'sw-actions'}, button(i18n('取消'), 'ghost', null, {'data-sw-close': true}), next));
            showError(error, errorMessage || '');
            sync();
            focusFirst(input);
        };

        const renderBindConfirm = () => {
            state.step = 'bind-confirm';
            const address = state.address;
            const tailId = uid('sw-tail');
            const pwdId = uid('sw-pwd');
            const tail = h('input', {type: 'text', id: tailId, class: 'sw-input sw-input--mono sw-input--tail', maxlength: 6, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', inputmode: 'text', 'data-sw-focus': true});
            const agree = h('input', {type: 'checkbox', class: 'sw-check__box', 'lay-ignore': true});
            const password = h('input', {type: 'password', id: pwdId, class: 'sw-input', autocomplete: 'current-password', maxlength: 128});
            const submit = button(i18n('确认绑定'), 'solid', 'lock', {'data-sw-busy': 'primary'});
            const back = button(i18n('返回修改'), 'ghost', null, {'data-sw-busy': 'secondary'});
            const error = inlineError();
            const sync = () => {
                const ok = tail.value === address.slice(-6) && agree.checked && password.value !== '';
                submit.disabled = !ok || state.busy;
                submit.setAttribute('data-sw-blocked', ok ? '0' : '1');
                tail.setAttribute('aria-invalid', tail.value.length === 6 && tail.value !== address.slice(-6) ? 'true' : 'false');
            };
            [tail, password].forEach(input => input.addEventListener('input', sync));
            agree.addEventListener('change', sync);
            password.addEventListener('keydown', event => {
                if (event.key === 'Enter' && !event.isComposing && !submit.disabled) submit.click();
            });
            back.addEventListener('click', () => renderBind());
            submit.addEventListener('click', async () => {
                if (submit.disabled || state.busy) return;
                showError(error, '');
                setBusy(true);
                try {
                    const res = await request('developerWithdrawBind', {address: address, confirm_address: address, password: password.value});
                    password.value = '';
                    state.wallet = res.data.wallet || {address: address, masked: address.slice(0, 6) + '…' + address.slice(-6), chain: 'TRC20'};
                    state.info = Object.assign({}, state.info, {wallet: state.wallet});
                    changed('bound', state.wallet);
                    notify('success', i18n('收款地址已绑定'));
                    if (!state.alive) return;
                    setBusy(false);
                    if (state.mode === 'withdraw' && state.info.can_withdraw !== false) renderAmount();
                    else close();
                } catch (failure) {
                    password.value = '';
                    if (!state.alive) return;
                    setBusy(false);
                    sync();
                    if (failure.code === CODE.address) {
                        renderBind(failure.msg || errorText(failure));
                        return;
                    }
                    if (failure.code === CODE.bound) {
                        changed('refresh');
                        showError(error, errorText(failure));
                        return;
                    }
                    showError(error, errorText(failure));
                    if (failure.code === CODE.password) password.focus();
                }
            });
            render(
                flowSteps(),
                h('div', {class: 'sw-review'},
                    h('p', {class: 'sw-review__label', text: i18n('即将绑定的收款地址（TRC20）')}),
                    addressBlock(address, true)),
                field(tailId, i18n('请输入地址的最后 6 位以确认'), tail),
                h('label', {class: 'sw-check'}, agree, h('span', {text: i18n('我已核对，这是我自己的 TRC20 收款地址；绑定后不能自行修改')})),
                field(pwdId, i18n('后台登录密码'), password, h('p', {class: 'sw-hint', text: i18n('绑定收款地址需要再次确认身份')})),
                error,
                h('div', {class: 'sw-actions'}, back, submit));
            sync();
            focusFirst(tail);
        };

        /* ---- 2. 金额与实时报价 ---- */
        const quoteRows = quote => h('dl', {class: 'sw-quote__rows'},
            h('div', {class: 'sw-quote__row'},
                h('dt', {text: i18n('套用汇率')}),
                h('dd', {class: 'sw-num'}, fill(i18n('1 USDT = ¥{rate}'), {rate: quote.applied_rate}))),
            h('div', {class: 'sw-quote__row sw-quote__row--sub'},
                h('dt', {text: ''}),
                h('dd', {text: [fill(i18n('市价 ¥{market} + {markup}% 加成'), {market: decimalText(quote.market_rate, 4), markup: quote.markup}), sourceName(quote), shortDate(quote.rate_updated_at)].filter(Boolean).join(' · ')})),
            h('div', {class: 'sw-quote__row'}, h('dt', {text: i18n('换算')}), h('dd', {class: 'sw-num', text: usdt(quote.usdt_gross)})),
            h('div', {class: 'sw-quote__row'}, h('dt', {text: i18n('手续费')}), h('dd', {class: 'sw-num', text: '− ' + usdt(quote.usdt_fee)})),
            h('div', {class: 'sw-quote__row sw-quote__row--total'}, h('dt', {text: i18n('实际到账')}), h('dd', {class: 'sw-num', text: usdt(quote.usdt_net)})));

        const renderAmount = notice => {
            state.step = 'amount';
            const info = state.info;
            const id = uid('sw-amount');
            const helpId = uid('sw-amount-help');
            const input = h('input', {type: 'text', id: id, class: 'sw-input sw-input--amount', inputmode: 'decimal', autocomplete: 'off', maxlength: 13,
                placeholder: decimalText(info.min_amount, 2), 'aria-describedby': helpId, value: state.amount, 'data-sw-focus': true});
            const all = h('button', {type: 'button', class: 'sw-chip-btn', text: i18n('全部')});
            const help = h('p', {class: 'sw-hint', id: helpId},
                fill(i18n('可提现 {amount}'), {amount: cny(info.withdrawable)}), h('span', {class: 'sw-dot', 'aria-hidden': 'true'}),
                fill(i18n('最低 {amount}'), {amount: cny(info.min_amount)}), h('span', {class: 'sw-dot', 'aria-hidden': 'true'}),
                fill(i18n('手续费 {fee}/笔'), {fee: usdt(info.fee_usdt)}));
            const panel = h('div', {class: 'sw-quote', 'aria-live': 'polite', 'aria-busy': 'false'});
            const next = button(i18n('下一步'), 'solid', 'arrow_forward', {'data-sw-busy': 'primary'});
            const error = inlineError();
            const countdown = h('span', {class: 'sw-quote__ttl'});
            const block = on => {
                next.disabled = on || state.busy;
                next.setAttribute('data-sw-blocked', on ? '1' : '0');
            };
            const placeholder = text => panel.replaceChildren(h('p', {class: 'sw-quote__empty', text: text}));
            const tick = () => {
                const quote = state.quote;
                if (!quote || !state.alive) return;
                const left = Math.max(0, Math.round((quote.expiresAt - Date.now()) / 1000));
                countdown.textContent = left > 0 ? fill(i18n('报价 {time} 内有效'), {time: Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')}) : i18n('报价已过期，下一步时会重新报价');
                countdown.classList.toggle('is-expired', left <= 0);
            };
            const paintQuote = quote => {
                panel.setAttribute('aria-busy', 'false');
                panel.replaceChildren(
                    quoteRows(quote),
                    h('div', {class: 'sw-quote__foot'},
                        h('span', {class: 'sw-quote__to'}, mi('account_balance_wallet'), h('span', {text: (quote.chain || 'TRC20') + ' · ' + (quote.address_masked || '')})),
                        countdown));
                tick();
            };
            const fetchQuote = async (immediate) => {
                window.clearTimeout(state.quoteTimer);
                const value = amountInput(input.value);
                state.amount = value;
                state.quote = null;
                block(true);
                showError(error, '');
                if (!value) {
                    placeholder(i18n('输入金额后显示汇率、手续费与实际到账'));
                    return;
                }
                const amount = cents(value);
                if (Number.isNaN(amount) || amount <= 0) {
                    placeholder(i18n('金额最多两位小数'));
                    return;
                }
                if (amount < cents(info.min_amount)) {
                    placeholder(fill(i18n('每笔最低 {amount}'), {amount: cny(info.min_amount)}));
                    return;
                }
                if (amount > cents(info.withdrawable)) {
                    placeholder(fill(i18n('超过可提现金额 {amount}'), {amount: cny(info.withdrawable)}));
                    return;
                }
                const seqNow = ++state.quoteSeq;
                const go = async () => {
                    panel.setAttribute('aria-busy', 'true');
                    panel.classList.add('is-loading');
                    try {
                        const res = await request('developerWithdrawQuote', {amount: value});
                        if (!state.alive || seqNow !== state.quoteSeq) return;
                        state.quote = Object.assign({}, res.data, {expiresAt: Date.now() + Math.max(1, Number(res.data.expires_in) || 120) * 1000});
                        paintQuote(state.quote);
                        block(false);
                    } catch (failure) {
                        if (!state.alive || seqNow !== state.quoteSeq) return;
                        placeholder(errorText(failure));
                        if ([CODE.active, CODE.rate, CODE.paused, CODE.noWallet].includes(failure.code)) changed('refresh');
                    } finally {
                        if (seqNow === state.quoteSeq) panel.classList.remove('is-loading');
                    }
                };
                if (immediate) go();
                else state.quoteTimer = window.setTimeout(go, QUOTE_DELAY);
            };
            input.addEventListener('input', () => fetchQuote(false));
            input.addEventListener('keydown', event => {
                if (event.key === 'Enter' && !event.isComposing && !next.disabled) next.click();
            });
            all.addEventListener('click', () => {
                input.value = decimalText(info.withdrawable, 2).replace(/,/g, '');
                fetchQuote(true);
                input.focus();
            });
            next.addEventListener('click', async () => {
                if (next.disabled || !state.quote) return;
                if (state.quote.expiresAt <= Date.now()) {
                    await fetchQuote(true);
                    return;
                }
                renderConfirm();
            });
            window.clearInterval(state.timer);
            state.timer = window.setInterval(tick, 1000);
            render(
                flowSteps(),
                notice ? callout('info', 'info', '', notice) : null,
                h('div', {class: 'sw-field'},
                    h('label', {class: 'sw-label', for: id, text: i18n('提现金额')}),
                    h('div', {class: 'sw-money'}, h('span', {class: 'sw-money__unit', 'aria-hidden': 'true', text: '¥'}), input, all),
                    help),
                panel,
                h('p', {class: 'sw-fine', text: i18n('USDT 数量按套用汇率换算后舍去到 0.01；以提交时商店的报价为准。')}),
                error,
                h('div', {class: 'sw-actions'}, button(i18n('取消'), 'ghost', null, {'data-sw-close': true}), next));
            if (state.amount) fetchQuote(true);
            else placeholder(i18n('输入金额后显示汇率、手续费与实际到账'));
            block(!state.quote);
            focusFirst(input);
        };

        /* ---- 3. 确认提交 ---- */
        const renderConfirm = notice => {
            state.step = 'confirm';
            const quote = state.quote;
            const submit = button(i18n('确认提交'), 'solid', 'check', {'data-sw-busy': 'primary', 'data-sw-focus': true});
            const back = button(i18n('返回修改'), 'ghost', null, {'data-sw-busy': 'secondary'});
            const error = inlineError();
            back.addEventListener('click', () => renderAmount());
            submit.addEventListener('click', async () => {
                if (submit.disabled || state.busy) return;
                showError(error, '');
                setBusy(true);
                try {
                    const res = await request('developerWithdrawApply', {quote_id: quote.quote_id, amount: quote.amount, usdt_net: quote.usdt_net});
                    changed('applied', res.data.withdraw);
                    if (!state.alive) {
                        notify('success', i18n('提现申请已提交'));
                        return;
                    }
                    setBusy(false);
                    renderDone(res.data.withdraw, res.data.duplicate === true);
                } catch (failure) {
                    if (!state.alive) return;
                    setBusy(false);
                    if (failure.code === CODE.expired || failure.code === CODE.changed) {
                        //报价过期或对不上：用同一个金额重新报价，把新数字摆出来再确认一次
                        try {
                            const res = await request('developerWithdrawQuote', {amount: quote.amount});
                            if (!state.alive) return;
                            state.quote = Object.assign({}, res.data, {expiresAt: Date.now() + Math.max(1, Number(res.data.expires_in) || 120) * 1000});
                            renderConfirm(failure.code === CODE.changed ? i18n('汇率或手续费刚刚更新，请确认新的到账数量') : i18n('报价已过期，已按最新汇率重新报价，请再确认一次'));
                        } catch (again) {
                            if (!state.alive) return;
                            showError(error, errorText(again));
                            submit.disabled = true;
                            submit.setAttribute('data-sw-blocked', '1');
                            changed('refresh');
                        }
                        return;
                    }
                    showError(error, errorText(failure));
                    if ([CODE.active, CODE.rate, CODE.paused, CODE.aboveMax, CODE.belowMin, CODE.noWallet, CODE.notDeveloper].includes(failure.code)) {
                        submit.disabled = true;
                        submit.setAttribute('data-sw-blocked', '1');
                        changed('refresh');
                    }
                }
            });
            const address = (state.wallet && state.wallet.address) || quote.address || '';
            render(
                flowSteps(),
                notice ? callout('warning', 'update', '', notice) : null,
                h('div', {class: 'sw-sum'},
                    h('div', {class: 'sw-sum__from'}, h('span', {class: 'sw-sum__label', text: i18n('提现金额')}), h('strong', {class: 'sw-num', text: cny(quote.amount)})),
                    mi('arrow_forward', 'sw-sum__arrow'),
                    h('div', {class: 'sw-sum__to'}, h('span', {class: 'sw-sum__label', text: i18n('实际到账')}), h('strong', {class: 'sw-num', text: usdt(quote.usdt_net)}))),
                h('div', {class: 'sw-review'},
                    h('p', {class: 'sw-review__label'}, h('span', {text: i18n('收款地址')}), h('span', {class: 'sw-tag', text: quote.chain || 'TRC20'})),
                    addressBlock(address, false)),
                quoteRows(quote),
                h('p', {class: 'sw-fine', text: fill(i18n('提交后立即从余额扣除 {amount}，审核通过后打款；被驳回会全额退回余额。'), {amount: cny(quote.amount)})}),
                error,
                h('div', {class: 'sw-actions'}, back, submit));
            focusFirst(submit);
        };

        /* ---- 4. 已提交 ---- */
        const renderDone = (row, duplicate) => {
            state.step = 'done';
            window.clearInterval(state.timer);
            const ok = button(i18n('完成'), 'solid', null, {'data-sw-close': true, 'data-sw-focus': true});
            render(
                h('div', {class: 'sw-done', role: 'status'},
                    h('span', {class: 'sw-done__icon', 'aria-hidden': 'true'}, mobile ? mobile.iconNode('check-circle') : mi('task_alt')),
                    h('strong', {class: 'sw-done__title', text: duplicate ? i18n('这笔申请已经提交过了') : i18n('提现申请已提交')}),
                    h('p', {class: 'sw-done__text', text: i18n('等待审核。打款后可以在提现记录里看到链上交易哈希。')}),
                    row ? h('dl', {class: 'sw-done__meta'},
                        h('div', null, h('dt', {text: i18n('提现单号')}), h('dd', {class: 'sw-mono', text: row.trade_no || '-'})),
                        h('div', null, h('dt', {text: i18n('金额')}), h('dd', {class: 'sw-num', text: cny(row.amount) + ' → ' + usdt(row.usdt_net)}))) : null),
                h('div', {class: 'sw-actions sw-actions--center'}, ok));
            const ctrl = dialog();
            if (ctrl) ctrl.touched = false;
            focusFirst(ok);
        };

        root.addEventListener('click', event => {
            const closer = event.target.closest ? event.target.closest('[data-sw-close]') : null;
            if (closer && root.contains(closer) && !state.busy) close();
        });

        const titleText = state.mode === 'bind' ? i18n('绑定收款地址') : i18n('提现');
        component.popup({
            tab: [{
                name: `${typeof util !== 'undefined' && util && typeof util.icon === 'function' ? util.icon('fa-duotone fa-regular fa-wallet') : ''} ${titleText}`,
                form: [{
                    title: false,
                    name: 'store_withdraw',
                    type: 'custom',
                    complete: (form, dom) => {
                        const host = dom && dom[0] ? dom[0] : null;
                        if (host) host.append(root);
                    }
                }]
            }],
            autoPosition: true,
            adaptiveHeight: true,
            maxmin: false,
            width: '520px',
            renderComplete: (unique, index) => {
                state.index = index;
                if (!state.alive) return;
                if (decorated()) window.StoreDialog.decorate(index, {unique: unique, icon: state.mode === 'bind' ? 'lock' : 'account_balance_wallet', title: titleText, subtitle: 'USDT · TRC20', size: 'md', focus: false});
                if (!state.wallet) renderBind();
                else renderAmount();
            },
            end: () => {
                state.alive = false;
                window.clearInterval(state.timer);
                window.clearTimeout(state.quoteTimer);
                if (current === state) current = null;
            }
        });
        return true;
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

    //和开发者中心、统一弹窗同一组设计变量
    const CSS = `
.sw{--sw-surface:var(--md-surface,#fff);--sw-text:var(--md-on-surface,rgba(0,0,0,.87));--sw-muted:var(--md-on-surface-med,rgba(0,0,0,.6));
 --sw-faint:var(--md-on-surface-dis,rgba(0,0,0,.38));--sw-line:var(--md-divider,rgba(0,0,0,.12));--sw-primary:var(--md-primary,#1976d2);
 --sw-on-primary:var(--md-on-primary,#fff);--sw-ok:var(--md-success,#2e7d32);--sw-warn:var(--md-warning,#ed6c02);--sw-danger:var(--md-error,#d32f2f);
 --sw-soft:color-mix(in srgb,var(--sw-text) 5%,var(--sw-surface));--sw-warn-ink:color-mix(in srgb,var(--sw-warn) 78%,var(--sw-text));
 --sw-primary-ink:color-mix(in srgb,var(--sw-primary) 80%,var(--sw-text));--sw-danger-ink:color-mix(in srgb,var(--sw-danger) 84%,var(--sw-text));
 display:grid;gap:16px;padding:4px 22px 20px;color:var(--sw-text);font-size:13.5px;line-height:1.6}
:root[data-theme="dark"] .sw{--sw-soft:color-mix(in srgb,var(--sw-text) 7%,var(--sw-surface));--sw-warn-ink:var(--sw-warn)}
.sw *{box-sizing:border-box}
.sw [hidden]{display:none!important}
.layui-layer.sd:not(.sd--mobile) .sw{padding:0 0 4px}
.sw-num{font-variant-numeric:tabular-nums}
.sw-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.sw-steps{display:flex;gap:6px;margin:0;padding:0;list-style:none;counter-reset:sw}
.sw-steps__item{flex:1;display:grid;gap:6px;color:var(--sw-muted);font-size:12px;font-weight:650;counter-increment:sw}
.sw-steps__item::before{content:"";height:3px;border-radius:3px;background:var(--sw-line)}
.sw-steps__item.is-current{color:var(--sw-text)}
.sw-steps__item.is-current::before{background:var(--sw-primary)}
.sw-steps__item:has(~ .is-current){color:var(--sw-muted)}
.sw-steps__item:has(~ .is-current)::before{background:color-mix(in srgb,var(--sw-primary) 45%,var(--sw-line))}
.sw-callout{display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;padding:13px 16px 13px 14px;border-radius:14px;--sw-co:var(--sw-primary);
 background:color-mix(in srgb,var(--sw-co) 8%,var(--sw-surface));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sw-co) 20%,transparent)}
.sw-callout--warning{--sw-co:var(--sw-warn)}
.sw-callout--danger{--sw-co:var(--sw-danger)}
.sw-callout__icon{margin-top:1px;color:var(--sw-co);font-size:20px}
.sw-callout--warning .sw-callout__icon{color:var(--sw-warn-ink)}
.sw-callout__main{display:grid;gap:4px;min-width:0}
.sw-callout__main strong{font-size:13.5px;font-weight:720}
.sw-callout__main p{margin:0;color:var(--sw-muted)}
.sw-list{display:grid;gap:4px;margin:2px 0 0;padding:0;color:var(--sw-muted);font-size:12.5px;line-height:1.65;list-style:none}
.sw-list li{position:relative;padding-left:14px}
.sw-list li::before{content:"";position:absolute;left:3px;top:.72em;width:4px;height:4px;border-radius:50%;background:currentColor;opacity:.55}
.sw-field{display:grid;gap:7px;min-width:0}
.sw-label{margin:0;color:var(--sw-text);font-size:13px;font-weight:650}
.sw-input{width:100%;height:42px;padding:0 13px;border:1px solid var(--sw-line);border-radius:12px;background:transparent;color:var(--sw-text);font:inherit;outline:none;
 transition:border-color .15s ease,box-shadow .15s ease}
.sw-input:focus{border-color:var(--sw-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--sw-primary) 16%,transparent)}
.sw-input[aria-invalid="true"]{border-color:var(--sw-danger)}
.sw-input--mono{font:600 13.5px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.02em}
.sw-input--tail{max-width:180px;letter-spacing:.18em}
.sw-hint{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;margin:0;color:var(--sw-muted);font-size:12.5px;line-height:1.55}
.sw-hint .material-icons-outlined{font-size:16px}
.sw-hint.is-good{color:var(--sw-ok)}
.sw-hint.is-bad{color:var(--sw-danger-ink)}
.sw-dot::before{content:"·";color:var(--sw-faint)}
.sw-error{margin:0;padding:10px 12px;border-radius:12px;color:var(--sw-danger-ink);background:color-mix(in srgb,var(--sw-danger) 8%,transparent);font-size:12.5px;font-weight:650}
.sw-fine{margin:0;color:var(--sw-muted);font-size:12px;line-height:1.6}
.sw-check{display:grid;grid-template-columns:18px minmax(0,1fr);gap:10px;align-items:start;margin:0;padding:12px 14px;border:1px solid var(--sw-line);border-radius:12px;cursor:pointer;font-size:13px}
.layui-form .sw-check input.sw-check__box,.sw-check__box{display:block!important;width:16px;height:16px;margin:3px 0 0;accent-color:var(--sw-primary);cursor:pointer}
.sw-check>span{grid-column:2}
.sw-check:has(.sw-check__box:checked){border-color:color-mix(in srgb,var(--sw-primary) 45%,var(--sw-line));background:color-mix(in srgb,var(--sw-primary) 5%,transparent)}
.sw-review{display:grid;gap:8px;padding:14px 16px;border-radius:14px;background:var(--sw-soft)}
.sw-review__label{display:flex;align-items:center;gap:8px;margin:0;color:var(--sw-muted);font-size:12px;font-weight:650}
.sw-tag{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;background:color-mix(in srgb,var(--sw-primary) 12%,transparent);color:var(--sw-primary-ink);font-size:11px;font-weight:750;letter-spacing:.02em}
.sw-address{display:flex;flex-wrap:wrap;gap:4px 7px;font:600 14px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--sw-muted);word-break:break-all}
.sw-address--big{font-size:16px;gap:5px 9px}
.sw-address__chunk.is-key{color:var(--sw-text);font-weight:750}
.sw-money{position:relative;display:flex;align-items:center;gap:8px}
.sw-money__unit{position:absolute;left:14px;color:var(--sw-muted);font-size:17px;font-weight:650;pointer-events:none}
.sw-input--amount{height:50px;padding-left:34px;font-size:20px;font-weight:720;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.sw-chip-btn{flex:none;height:36px;padding:0 14px;border:0;border-radius:999px;background:color-mix(in srgb,var(--sw-primary) 11%,transparent);color:var(--sw-primary-ink);
 font:700 12.5px/1 var(--md-font,inherit);cursor:pointer}
.sw-chip-btn:hover{background:color-mix(in srgb,var(--sw-primary) 17%,transparent)}
.sw-quote{min-height:118px;padding:14px 16px;border:1px solid var(--sw-line);border-radius:14px;transition:opacity .15s ease}
.sw-quote.is-loading{opacity:.55}
.sw-quote__empty{display:grid;place-items:center;min-height:88px;margin:0;color:var(--sw-muted);font-size:12.5px;text-align:center}
.sw-quote__rows{display:grid;gap:6px;margin:0}
.sw-quote__row{display:flex;align-items:baseline;justify-content:space-between;gap:16px;margin:0}
.sw-quote__row dt{color:var(--sw-muted);font-size:12.5px;font-weight:600}
.sw-quote__row dd{margin:0;font-size:13.5px;font-weight:650;text-align:right}
.sw-quote__row--sub{margin-top:-4px}
.sw-quote__row--sub dd{color:var(--sw-muted);font-size:11.5px;font-weight:500}
.sw-quote__row--total{margin-top:4px;padding-top:10px;border-top:1px dashed var(--sw-line)}
.sw-quote__row--total dt{color:var(--sw-text);font-weight:720}
.sw-quote__row--total dd{color:var(--sw-ok);font-size:20px;font-weight:800;letter-spacing:-.01em}
.sw-quote__foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 12px;margin-top:12px;padding-top:10px;border-top:1px solid var(--sw-line);color:var(--sw-muted);font-size:12px}
.sw-quote__to{display:inline-flex;align-items:center;gap:5px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:600}
.sw-quote__to .material-icons-outlined{font-size:16px}
.sw-quote__ttl{font-variant-numeric:tabular-nums}
.sw-quote__ttl.is-expired{color:var(--sw-warn-ink);font-weight:650}
.sw-sum{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:12px;padding:18px 16px;border-radius:16px;
 background:linear-gradient(135deg,color-mix(in srgb,var(--sw-primary) 8%,var(--sw-surface)),var(--sw-surface));box-shadow:inset 0 0 0 1px var(--sw-line)}
.sw-sum__from,.sw-sum__to{display:grid;gap:3px;min-width:0}
.sw-sum__to{text-align:right}
.sw-sum__label{color:var(--sw-muted);font-size:12px;font-weight:650}
.sw-sum strong{font-size:22px;font-weight:800;letter-spacing:-.02em;white-space:nowrap}
.sw-sum__to strong{color:var(--sw-ok)}
.sw-sum__arrow{color:var(--sw-faint);font-size:22px}
.sw-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:10px;margin-top:2px}
.sw-actions--center{justify-content:center}
.sw-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:40px;padding:0 20px;border:0;border-radius:999px;
 font:650 13.5px/1 var(--md-font,inherit);white-space:nowrap;cursor:pointer;transition:filter .15s ease,background-color .15s ease,opacity .15s ease}
.sw-btn .material-icons-outlined{font-size:18px}
.sw-btn--solid{background:var(--sw-primary);color:var(--sw-on-primary);box-shadow:0 10px 20px -12px color-mix(in srgb,var(--sw-primary) 80%,transparent)}
.sw-btn--solid:hover:not(:disabled){filter:brightness(1.07)}
.sw-btn--ghost{background:transparent;color:var(--sw-muted);box-shadow:inset 0 0 0 1px var(--sw-line)}
.sw-btn--ghost:hover:not(:disabled){color:var(--sw-text);background:var(--sw-soft)}
.sw-btn:disabled{opacity:.5;cursor:not-allowed;box-shadow:none}
.sw-btn[aria-busy="true"]{opacity:.8;cursor:progress}
.sw-btn[aria-busy="true"] .material-icons-outlined{animation:sw-spin .8s linear infinite}
.sw-btn:focus-visible,.sw-chip-btn:focus-visible,.sw-check__box:focus-visible{outline:2px solid var(--sw-primary);outline-offset:2px}
@keyframes sw-spin{to{transform:rotate(360deg)}}
.sw-done{display:grid;justify-items:center;gap:8px;padding:12px 4px 4px;text-align:center}
.sw-done__icon{display:grid;place-items:center;width:56px;height:56px;border-radius:18px;color:var(--sw-ok);background:color-mix(in srgb,var(--sw-ok) 12%,transparent)}
.sw-done__icon .material-icons-outlined{font-size:30px}
.sw-done__title{font-size:17px;font-weight:780}
.sw-done__text{margin:0;color:var(--sw-muted);font-size:13px}
.sw-done__meta{display:grid;gap:6px;width:100%;max-width:360px;margin:10px 0 0;padding:12px 14px;border-radius:14px;background:var(--sw-soft);text-align:left}
.sw-done__meta div{display:flex;justify-content:space-between;gap:12px}
.sw-done__meta dt{color:var(--sw-muted);font-size:12.5px}
.sw-done__meta dd{margin:0;font-size:13px;font-weight:650;overflow-wrap:anywhere;text-align:right}
@media (max-width:560px){
 .sw{padding:4px 16px 18px}
 .sw-input--mono{font-size:12.5px;letter-spacing:0}
 .sw-address--big{font-size:14.5px}
 .sw-sum{grid-template-columns:minmax(0,1fr);text-align:left}
 .sw-sum__to{text-align:left}
 .sw-sum__arrow{transform:rotate(90deg);justify-self:start}
 .sw-actions{display:grid;grid-template-columns:1fr 1.6fr}
 .sw-actions--center{grid-template-columns:1fr}
 .sw-actions .sw-btn{height:46px;border-radius:14px}
}
@media (prefers-reduced-motion:reduce){
 .sw-input,.sw-btn,.sw-quote{transition:none}
 .sw-btn[aria-busy="true"] .material-icons-outlined{animation:none}
}
`;

    window.StoreWithdraw = {
        open: open,
        close: close,
        addressProblem: addressProblem,
        sha256: sha256,
        format: {cny: cny, usdt: usdt, decimal: decimalText, shortDate: shortDate}
    };
}();
