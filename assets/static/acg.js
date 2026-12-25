//站点货币符号：读 Helper 注入的 CURRENCY（部分旧主题不加载 ready.js，探测兜底 ¥）
function acgCurrencySymbol() {
    var currency = typeof getVar === 'function' ? getVar('CURRENCY') : null;
    return (currency && currency.symbol) || '¥';
}

//这套 acg.js 被 10 套旧版 PHP 引擎主题共用，其中只有部分主题会加载 ready.js。
//所以不能直接调 i18n()——没加载的主题会 ReferenceError 整个挂掉。
//acgT() 在 i18n 不存在时原样返回，等于零影响。
function acgT(text) {
    return typeof i18n === 'function' ? i18n(text) : text;
}

//放进标签属性的文字；& 不动，入库时已经是实体写法
function acgAttr(value) {
    return String(value == null ? '' : value).replace(/["'<>`]/g, c => '&#' + c.charCodeAt(0) + ';');
}

//放进 [data-sku="…"] 这类选择器里的文字
function acgSelector(value) {
    return String(value == null ? '' : value).replace(/["\\]/g, '\\$&');
}

//请求没拿到正常响应（服务器出错、断网）时的统一结果（#1196）：服务端回了 JSON 就用它的提示
function acgHttpFailure(xhr) {
    var status = xhr && xhr.status ? xhr.status : 0;
    var json = xhr && xhr.responseJSON;
    if (json && typeof json.msg === 'string' && json.msg !== '') {
        return {code: typeof json.code === 'number' ? json.code : status, msg: json.msg, data: null};
    }
    if (status === 0) {
        return {code: 0, msg: acgT("网络连接失败，请检查网络后重试"), data: null};
    }
    if (status >= 200 && status < 300) {
        return {code: status, msg: acgT("服务器数据返回错误，可通过F12查看浏览器错误并且反馈给维护人员"), data: null};
    }
    return {code: status, msg: acgT("服务器出错了，请稍后重试；如果一直这样，请联系站长查看错误日志") + " (HTTP " + status + ")", data: null};
}

//以前请求失败时加载层不会关闭，页面一直转圈；现在关掉加载层并提示（#1196）
function acgRequestFailed(loaderIndex, error) {
    return function (xhr, status) {
        layer.close(loaderIndex);
        if (status === 'abort') {
            return;
        }
        var res = acgHttpFailure(xhr);
        typeof error === 'function' ? error(res) : layer.msg(res.msg);
    };
}

//单笔限额（#1129）：min/max 为 0 或缺省（旧版服务端、本地缓存的旧支付列表）即不限，两头都不限的返回 null
function acgPayLimit(item) {
    const amount = v => Number.isFinite(+v) && +v > 0 ? +v : 0;
    const min = amount(item.min_amount), max = amount(item.max_amount);
    if (!min && !max) {
        return null;
    }
    return {name: acgT(item.name), min: min, max: max, cost: Number.isFinite(+item.cost) ? +item.cost : 0, percent: item.cost_type == 1};
}

//与服务端同一口径：按含手续费的实付金额判断，免费单/还没询到价不受限；超限返回 {over, amount}
function acgPayBreach(limit, base) {
    base = +base;
    if (!limit || !(base > 0)) {
        return null;
    }
    //百分比手续费服务端 bcmul 截断到分，先取 6 位小数消掉浮点误差再截断
    const fee = limit.percent ? Math.trunc(Math.round(base * limit.cost * 1e6) / 1e4) / 100 : limit.cost;
    const amount = Math.round((base + fee) * 100) / 100;
    if (limit.max > 0 && amount > limit.max) {
        return {over: true, amount: amount};
    }
    if (limit.min > 0 && amount < limit.min) {
        return {over: false, amount: amount};
    }
    return null;
}

function acgPayMoney(v) {
    const n = Math.round(+v * 100) / 100;
    return acgCurrencySymbol() + (n % 1 === 0 ? String(n) : n.toFixed(2));
}

function acgPayFill(text, vars) {
    return String(text).replace(/\{(\w+)\}/g, (m, k) => vars.hasOwnProperty(k) ? vars[k] : m);
}

function acgPayHint(limit, breach) {
    if (breach) {
        return breach.over ? acgPayFill(acgT('超出上限 {amount}'), {amount: acgPayMoney(limit.max)}) : acgPayFill(acgT('低于下限 {amount}'), {amount: acgPayMoney(limit.min)});
    }
    if (limit.min && limit.max) {
        return acgPayFill(acgT('单笔 {min}–{max}'), {min: acgPayMoney(limit.min), max: acgPayMoney(limit.max)});
    }
    return limit.max ? acgPayFill(acgT('单笔最高 {amount}'), {amount: acgPayMoney(limit.max)}) : acgPayFill(acgT('单笔最低 {amount}'), {amount: acgPayMoney(limit.min)});
}

function acgPayReason(limit, breach) {
    const vars = {name: limit.name, limit: acgPayMoney(breach.over ? limit.max : limit.min), amount: acgPayMoney(breach.amount)};
    return breach.over ? acgPayFill(acgT('{name} 单笔最高 {limit}，本次需支付 {amount}，请更换其他支付方式'), vars) : acgPayFill(acgT('{name} 单笔最低 {limit}，本次需支付 {amount}，请更换其他支付方式'), vars);
}

//状态样式与 item.js、recharge.js 共用同一个 id，只认 acg-pay-* 自有类，旧主题的按钮原有外观不受影响
function acgPayLimitStyle() {
    if (document.getElementById('acg-pay-limit-style')) {
        return;
    }
    const style = document.createElement('style');
    style.id = 'acg-pay-limit-style';
    style.textContent = '.acg-pay-label{display:inline-block;min-width:0;max-width:100%;vertical-align:middle;text-align:start}' +
        '.acg-pay-name{display:block;overflow:hidden;text-overflow:ellipsis}' +
        '.acg-pay-limit{display:block;margin-top:2px;font-size:11px;font-size:max(11px,.78em);font-weight:500;line-height:1.3;letter-spacing:0;white-space:normal;opacity:.66;font-variant-numeric:tabular-nums}' +
        '.acg-pay-limited>img,.acg-pay-limited .acg-pay-name,.acg-pay-limit{transition:opacity .2s ease,filter .2s ease,color .2s ease}' +
        '.acg-pay-limited{vertical-align:middle}' +
        ':has(>.acg-pay-limited)>*{vertical-align:middle}' +
        '.acg-pay-off{cursor:not-allowed!important}' +
        '.acg-pay-off>img,.acg-pay-off .acg-pay-name{opacity:.42;filter:grayscale(1)}' +
        '.acg-pay-off .acg-pay-limit{opacity:1;color:#c8383e;color:color-mix(in srgb,#e5484d 74%,currentColor)}' +
        '.acg-pay-off::after{filter:opacity(.45)}' +
        '.acg-pay-off:hover,.acg-pay-off:active{transform:none!important}' +
        '@media (prefers-reduced-motion:reduce){.acg-pay-limited>img,.acg-pay-limited .acg-pay-name,.acg-pay-limit{transition:none}}';
    document.head.appendChild(style);
}

//支付按钮是主题拼的 <a>（没有 href），键盘够不着：补了 tabindex，回车/空格等同点击
function acgPayKey(e) {
    if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
        e.preventDefault();
        this.click();
    }
}

//跳转外部收银台付款后，网关没回跳、顾客点「返回」回到原页面时，自动查一次这笔订单，已付就带去查单页（#1229）。
//记录只认发起跳转的那一条历史记录（history.state.acgCheckout），与 item.js 共用同一个键。
const acgCheckoutKey = 'acg:pending-checkout';
const acgCheckoutDoneKey = 'acg:checkout-done';
let acgCheckoutBusy = false;

function acgForgetCheckout() {
    try {
        sessionStorage.removeItem(acgCheckoutKey);
    } catch (e) {
    }
}

function acgRememberCheckout(res) {
    if (!res || !['guest', 'member'].includes(res.resume) || typeof res.tradeNo !== 'string' || !/^\d{18}$/.test(res.tradeNo)) {
        return;
    }
    try {
        const started = Date.now();
        history.replaceState(Object.assign({}, history.state, {acgCheckout: started}), '');
        sessionStorage.setItem(acgCheckoutKey, JSON.stringify({tradeNo: res.tradeNo, resume: res.resume, started: started, attempts: 0}));
    } catch (e) {
    }
}

function acgPendingCheckout() {
    try {
        const order = JSON.parse(sessionStorage.getItem(acgCheckoutKey));
        if (!order || !Number.isSafeInteger(order.started)) {
            return null;
        }
        const age = Date.now() - order.started;
        if (age < 0 || age >= 600000) {
            acgForgetCheckout();
            return null;
        }
        if (!history.state || history.state.acgCheckout !== order.started || typeof order.tradeNo !== 'string') {
            return null;
        }
        if (!/^\d{18}$/.test(order.tradeNo) || !['guest', 'member'].includes(order.resume)) {
            return null;
        }
        if (acgCheckoutDone(order.tradeNo)) {
            acgForgetCheckout();
            return null;
        }
        return order;
    } catch (e) {
        return null;
    }
}

//查单页、购买记录页看过结果的订单。必须放 localStorage：跨站跳一趟再后退，Chrome 往返缓存下本页拿到的是分叉前的 sessionStorage
function acgCheckoutDoneMap() {
    try {
        const map = JSON.parse(localStorage.getItem(acgCheckoutDoneKey));
        return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    } catch (e) {
        return {};
    }
}

function acgCheckoutDone(tradeNo) {
    const at = acgCheckoutDoneMap()[tradeNo], age = Date.now() - at;
    return Number.isSafeInteger(at) && age >= 0 && age < 600000;
}

function acgMarkCheckoutDone(tradeNo) {
    if (!/^\d{18}$/.test(tradeNo)) {
        return;
    }
    try {
        const now = Date.now(), map = acgCheckoutDoneMap(), next = {};
        Object.keys(map).forEach(key => {
            const age = now - map[key];
            if (Number.isSafeInteger(map[key]) && age >= 0 && age < 600000) {
                next[key] = map[key];
            }
        });
        next[tradeNo] = now;
        localStorage.setItem(acgCheckoutDoneKey, JSON.stringify(next));
    } catch (e) {
    }
}

function acgResumeCheckout() {
    if (acgCheckoutBusy || document.hidden) {
        return;
    }
    const order = acgPendingCheckout();
    if (!order || !Number.isInteger(order.attempts) || order.attempts < 0 || order.attempts >= 5) {
        return;
    }
    order.attempts++;
    try {
        sessionStorage.setItem(acgCheckoutKey, JSON.stringify(order));
    } catch (e) {
        return;
    }
    acgCheckoutBusy = true;
    const finish = res => {
        acgCheckoutBusy = false;
        const current = acgPendingCheckout();
        if (!current || current.tradeNo !== order.tradeNo) {
            return;
        }
        if (res && res.code === 200 && res.data && res.data.trade_no === order.tradeNo && Number(res.data.status) === 1) {
            acgForgetCheckout();
            location.replace((order.resume === 'guest' ? '/user/index/query' : '/user/personal/purchaseRecord') + '?tradeNo=' + order.tradeNo);
        } else if (order.attempts >= 5) {
            acgForgetCheckout();
        } else if (!document.hidden) {
            acgCheckoutBusy = true;
            setTimeout(() => {
                acgCheckoutBusy = false;
                acgResumeCheckout();
            }, 1000 * 2 ** (order.attempts - 1));
        }
    };
    $.post('/user/api/order/state', {tradeNo: order.tradeNo}, finish).fail(() => finish(null));
}

function acgWatchCheckout() {
    //正常回跳到查单页（DreamYi/Lan/Shang 会再转到 /?tradeNo=）后就不用再恢复了，免得后退时又被带走一次
    try {
        const tradeNo = new URLSearchParams(location.search).get('tradeNo') || '';
        acgMarkCheckoutDone(tradeNo);
        const order = JSON.parse(sessionStorage.getItem(acgCheckoutKey));
        if (order && order.tradeNo && tradeNo === order.tradeNo) {
            acgForgetCheckout();
        }
    } catch (e) {
    }
    window.addEventListener('pageshow', acgResumeCheckout);
    document.addEventListener('visibilitychange', acgResumeCheckout);
    acgResumeCheckout();
}

//清掉分类、商品清单的本地缓存：过期的、剩余时间比 limit 秒还长的（时间填 0 曾经会存成「永不过期」）；limit = 0 时全部清掉
function acgSweepCache(limit) {
    try {
        Object.keys(localStorage).filter(key => key.startsWith('cache_/user/api/')).forEach(key => {
            let item = null;
            try {
                item = JSON.parse(localStorage.getItem(key));
            } catch (e) {
            }
            const left = item ? item.time + item.expire - Math.round(Date.now() / 1000) : 0;
            if (!(left > 0 && left <= limit)) {
                localStorage.removeItem(key);
            }
        });
    } catch (e) {
    }
}

let acg = {
    //缓存只是让清单出得快：空间写满、浏览器禁用存储时当作没有缓存，不能连带让清单出不来
    setCache(key, value, expire = 0) {
        try {
            localStorage.setItem("cache_" + key, JSON.stringify({
                data: value, expire: expire, time: Math.round(new Date().getTime() / 1000)
            }));
        } catch (e) {
            acgSweepCache(0);
        }
    }, getCache(key) {
        key = "cache_" + key;
        let item = null;
        try {
            item = JSON.parse(localStorage.getItem(key));
        } catch (e) {
        }
        if (!item) {
            return null;
        }
        if (item.expire != 0 && Math.round(new Date().getTime() / 1000) > item.time + item.expire) {
            localStorage.removeItem(key);
            return null;
        }
        return item.data;
    }, property: {
        Browser: {
            ie: /msie/.test(window.navigator.userAgent.toLowerCase()),
            moz: /gecko/.test(window.navigator.userAgent.toLowerCase()),
            opera: /opera/.test(window.navigator.userAgent.toLowerCase()),
            safari: /safari/.test(window.navigator.userAgent.toLowerCase())
        }, cache: {
            raceId: "", payHtml: "", inventoryHidden: 0, order: [],
            //单笔限额：id => 限额；payBase 是最近一次询到的总价（null=还没询到），询价进行中不拦
            payLimits: {}, payBase: null, payPricing: false, paySeq: 0
        }, setting: {
            cache: 0, cache_expire: 0
        },
    }, loadScript(url, callback = null) {
        let _script = document.createElement('script');
        _script.setAttribute('type', 'text/javascript');
        //带上版本号：这里加载的 layer.js / clipboard.js 原先没有任何缓存串，
        //改了库文件老用户的浏览器会一直用旧副本（layer 的关闭按钮就因此长期留着
        //href="javascript:;"，CSP 强制模式下每关一次弹窗报一条）。版本号取自
        //本文件自己的 ?v=，跟着发版走，取不到就退回原样、不影响加载。
        try {
            if (url.indexOf('?') === -1) {
                let self = document.querySelector('script[src*="/assets/static/acg.js"]');
                let v = self && (self.getAttribute('src').split('v=')[1] || '').split('&')[0];
                if (v) {
                    url += '?v=' + v;
                }
            }
        } catch (e) {
        }
        _script.setAttribute('src', url);
        document.getElementsByTagName('head')[0].appendChild(_script);
        if (this.property.Browser.ie) {
            _script.onreadystatechange = function () {
                if (this.readyState == 'loaded') {
                    typeof callback === 'function' && callback();
                }
            };
        } else if (this.property.Browser.moz) {
            _script.onload = function () {
                typeof callback === 'function' && callback();
            };
        } else {
            typeof callback === 'function' && callback();
        }
    }, fillTime(template, langTime) {
        //倒计时原来是「还剩」+天+「天」+时+「时」… 这样拼的,
        //每个字都成了单独词条,翻出来是一堆碎片且语序改不了。
        //改成整句带 {d}{h}{m}{s} 占位符,各语言自己决定顺序。
        return String(template)
            .replace("{d}", langTime.days)
            .replace("{h}", langTime.hours)
            .replace("{m}", langTime.minutes)
            .replace("{s}", langTime.seconds);
    }, getLangTime(start, end) {
        let seconds = 1000;
        let minutes = seconds * 60;
        let hours = minutes * 60;
        let days = hours * 24;
        let years = days * 365;
        let t1 = start;
        let t2 = end;
        let diff = t2 - t1;
        let diffYears = Math.floor(diff / years);
        let diffDays = Math.floor((diff / days) - diffYears * 365);
        let diffHours = Math.floor((diff - (diffYears * 365 + diffDays) * days) / hours);
        let diffMinutes = Math.floor((diff - (diffYears * 365 + diffDays) * days - diffHours * hours) / minutes);
        let diffSeconds = Math.floor((diff - (diffYears * 365 + diffDays) * days - diffHours * hours - diffMinutes * minutes) / seconds);
        return {
            days: diffDays, hours: diffHours, minutes: diffMinutes, seconds: diffSeconds,
        }
    }, ready(fromId, callback) {
        let from = parseInt(fromId);
        if (from !== 0) {
            try {
                localStorage.setItem("from_id", from);
            } catch (e) {
            }
        }

        if (typeof cache_status != "undefined") {
            acg.property.setting.cache = cache_status;
        }

        if (typeof cache_expire != "undefined") {
            //留空按 60 秒；getCache 把 0 当成「永不过期」，访客会一直停在第一次看到的清单，所以填 0 直接不缓存
            const expire = parseInt(cache_expire);
            acg.property.setting.cache_expire = expire > 0 ? expire : 60;
            if (expire <= 0) {
                acg.property.setting.cache = 0;
            }
            acgSweepCache(acg.property.setting.cache == 1 ? acg.property.setting.cache_expire : 0);
        }

        // acg.loadScript("/assets/static/jquery.min.js", () => {
        acg.loadScript("/assets/static/layer/layer.js", () => {
            acg.loadScript("/assets/static/clipboard.js", callback);
        });
        // });
    }, fundVerify(retry) {
        //资金操作二次验证：弹出动态码输入 → /user/api/security/fundVerify → 通过后重放原请求。
        //这些主题页只加载 layer（无 util/SweetAlert），故用 layer.prompt 自带输入框。
        layer.prompt({
            formType: 0,
            maxlength: 6,
            title: "请输入验证器上的 6 位动态码"
        }, (val, idx) => {
            val = (val || "").trim();
            if (val === "") {
                return;
            }
            let li = layer.load(2, {shade: ['0.3', '#fff']});
            $.post("/user/api/security/fundVerify", {code: val}, r => {
                layer.close(li);
                if (!r || r.code !== 200) {
                    layer.msg((r && r.msg) ? r.msg : "验证失败");
                    return;
                }
                layer.close(idx);
                layer.msg("验证成功");
                typeof retry === 'function' && retry();
            }, "json").fail(() => {
                layer.close(li);
                layer.msg("网络错误");
            });
        });
    }, $post(url, data, done, error = null, cache = 0, cache_expire = 0, fundRetried = false) {
        if (cache == 1) {
            let cacheRes = acg.getCache(url + encodeURIComponent(JSON.stringify(data)));
            if (cacheRes) {
                typeof done === 'function' && done(cacheRes);
                return;
            }
        }

        let loaderIndex = layer.load(2, {shade: ['0.3', '#fff']});
        $.post(url, data, res => {
            layer.close(loaderIndex);
            //资金操作需二次验证：弹码→验证→重放一次原请求（fundRetried 防重放后再弹造成死循环）。
            if (res.code === 42002 && !fundRetried) {
                acg.fundVerify(() => acg.$post(url, data, done, error, cache, cache_expire, true));
                return;
            }
            if (res.code !== 200) {
                layer.msg(res.msg);
                typeof error === 'function' ? error(res) : layer.msg(res.msg);
                return;
            }

            if (cache == 1) {
                acg.setCache(url + encodeURIComponent(JSON.stringify(data)), res.data, cache_expire);
            }

            typeof done === 'function' && done(res.data, res);
        }).fail(acgRequestFailed(loaderIndex, error));
    }, $get(url, done, error = null, cache = 0, cache_expire = 0) {
        if (cache == 1) {
            let cacheRes = acg.getCache(url);
            if (cacheRes) {
                typeof done === 'function' && done(cacheRes);
                return;
            }
        }

        let loaderIndex = layer.load(2, {shade: ['0.3', '#fff']});
        $.get(url, res => {
            layer.close(loaderIndex);
            if (res.code !== 200) {
                typeof error === 'function' ? error(res) : layer.msg(res.msg);
                return;
            }

            if (cache == 1) {
                acg.setCache(url, res.data, cache_expire);
            }

            typeof done === 'function' && done(res.data, res);
        }).fail(acgRequestFailed(loaderIndex, error));
    }, Util: {
        arrayToObject(serializeArray) {
            let paramsToJSONObject = {};
            serializeArray.forEach(item => {
                if (item.name.match(RegExp(/\[\]/))) {
                    let name = item.name.replace("[]", "");
                    if (!paramsToJSONObject.hasOwnProperty(name)) {
                        paramsToJSONObject[name] = [];
                    }
                    paramsToJSONObject[name].push(item.value);
                } else {
                    //不再预编码 + 和 &（#852）：旧清洗管线的补偿，#833 后服务端只解一层，
                    //预编码会把 %2B/%26 原样落库
                    paramsToJSONObject[item.name] = item.value;
                }
            });
            return paramsToJSONObject;
        }, isPc() {
            var userAgentInfo = navigator.userAgent;
            var Agents = ["Android", "iPhone", "SymbianOS", "Windows Phone", "iPad", "iPod"];
            var flag = true;
            for (var v = 0; v < Agents.length; v++) {
                if (userAgentInfo.indexOf(Agents[v]) > 0) {
                    flag = false;
                    break;
                }
            }
            return flag;
        }, isIphone() {
            var ua = navigator.userAgent;
            var ipad = ua.match(/(iPad).*OS\s([\d_]+)/i), ipod = ua.match(/(iPod).*OS\s([\d_]+)/i);
            let result = !ipod && !ipad && ua.match(/(iPhone\sOS)\s([\d_]+)/i);
            return Boolean(result);
        }, isIpad() {
            var ua = navigator.userAgent;
            var ipad = ua.match(/(iPad).*OS\s([\d_]+)/i);
            return Boolean(ipad);
        }, isAndroid() {
            var ua = navigator.userAgent;
            var android = ua.match(/(Android)\s+([\d.]+)/i);
            return Boolean(android);
        }, isMobile() {
            return this.isAndroid() || this.isIphone();
        }, isAlipay() {
            var ua = navigator.userAgent;
            var alipay = ua.match(/(AlipayClient)/i);
            return Boolean(alipay);
        }, isWx() {
            var ua = navigator.userAgent;
            var wx = ua.match(/(MicroMessenger)/i);
            return Boolean(wx);
        }, device() {
            let device = 0;
            if (this.isAndroid()) {
                device = 1;
            } else if (this.isIphone()) {
                device = 2;
            } else if (this.isIpad()) {
                device = 3;
            }
            return device;
        }
    }, API: {
        secret(opt) {
            acg.$post("/user/api/index/secret", {
                tradeNo: acg.property.cache.order[opt.orderId].trade_no, password: opt.password
            }, res => {
                typeof opt.begin === 'function' && opt.begin(res);
                if (res.length == 0) {
                    typeof opt.empty === 'function' && opt.empty(res);
                    return;
                }
                typeof opt.success === 'function' && opt.success(res);
                acgQueryNote(opt.orderId, res.leave_message);
                typeof opt.yes === 'function' && opt.yes(res);
            }, opt.error);
        }, query(opt) {
            acg.$post("/user/api/index/query", {
                keywords: opt.keywords
            }, res => {
                typeof opt.begin === 'function' && opt.begin(res);

                if (res.total == 0) {
                    typeof opt.empty === 'function' && opt.empty(res);
                    return;
                }
                res?.list?.forEach(item => {
                    acg.property.cache.order[item.id] = item;
                    typeof opt.success === 'function' && opt.success(item);
                });
                typeof opt.yes === 'function' && opt.yes(res);
            }, opt.error);
        }, pay(opt) {
            acg.$get("/user/api/index/pay", res => {
                if (res.length == 0) {
                    typeof opt.empty === 'function' && opt.empty(res);
                    return;
                }
                acg.property.cache.payLimits = {};
                res.forEach(item => {
                    const limit = acgPayLimit(item);
                    limit && (acg.property.cache.payLimits[String(item.id)] = limit);
                    typeof opt.success === 'function' && opt.success(item);
                });
                typeof opt.yes === 'function' && opt.yes(res);
                acg.API.payLimitPaint();
            }, opt.error, acg.property.setting.cache, acg.property.setting.cache_expire);
        }, //按当前总价给主题拼好的支付按钮标上限额/置灰；按钮靠 data-acg-args 里的 id 对上支付方式
        payLimitPaint() {
            const cache = acg.property.cache;
            document.querySelectorAll('[data-acg-action="acg.API.tradePerform"]').forEach(el => {
                let id;
                try {
                    id = String(JSON.parse(el.getAttribute('data-acg-args'))[0]);
                } catch (e) {
                    return;
                }
                if (!el.hasAttribute('tabindex')) {
                    el.setAttribute('role', 'button');
                    el.setAttribute('tabindex', '0');
                    el.addEventListener('keydown', acgPayKey);
                }
                const limit = cache.payLimits[id];
                if (!limit) {
                    return;
                }
                let hint = el.querySelector('.acg-pay-limit');
                if (!hint) {
                    //图标后面的名称（含余额等后缀）原样挪进 .acg-pay-name，下面再挂一行限额说明
                    acgPayLimitStyle();
                    const label = document.createElement('span'), name = document.createElement('span');
                    label.className = 'acg-pay-label';
                    name.className = 'acg-pay-name';
                    const img = el.querySelector(':scope > img');
                    let node = img ? img.nextSibling : el.firstChild;
                    while (node) {
                        const next = node.nextSibling;
                        name.appendChild(node);
                        node = next;
                    }
                    hint = document.createElement('small');
                    hint.className = 'acg-pay-limit';
                    label.appendChild(name);
                    label.appendChild(hint);
                    el.appendChild(document.createTextNode(' '));
                    el.appendChild(label);
                    el.classList.add('acg-pay-limited');
                }
                const breach = acgPayBreach(limit, cache.payBase);
                el.classList.toggle('acg-pay-off', !!breach);
                breach ? el.setAttribute('aria-disabled', 'true') : el.removeAttribute('aria-disabled');
                breach ? el.setAttribute('title', acgPayReason(limit, breach)) : el.removeAttribute('title');
                hint.textContent = acgPayHint(limit, breach);
            });
        }, trade(opt) {
            acg.$post("/user/api/order/trade", opt.data, opt.success, opt.error);
        }, tradePerform(payId) {
            //超出单笔限额：直接说明原因、不去下单（询价进行中交给服务端判断）
            const limit = acg.property.cache.payLimits[String(payId)];
            const breach = acg.property.cache.payPricing ? null : acgPayBreach(limit, acg.property.cache.payBase);
            if (breach) {
                layer.msg(acgPayReason(limit, breach));
                return;
            }

            let arrayToObject = this.getPostData();

            arrayToObject.pay_id = payId;
            arrayToObject.device = acg.Util.device();

            acgForgetCheckout();
            acg.API.trade({
                data: arrayToObject, success: res => {
                    if (res.secret == null) {
                        acgRememberCheckout(res);
                        window.location.href = res.url;
                    } else {
                        acgSecretPopup(res);
                    }
                    acg.API.captcha(".captcha");
                }, error: () => {
                    acg.API.captcha(".captcha");
                }
            });
        },
        getFormData(element) {
            const formData = new FormData(
                element instanceof HTMLFormElement ? element : document.querySelector(element)
            );
            return Object.fromEntries(formData.entries());
        },
        getPostData() {
            const _item = acg.property.cache.item;
            let post = this.getFormData('.commodity-form');
            post["item_id"] = _item?.id;

            if (!this.isEmptyOrNotJson(_item?.config?.category)) {
                //商品分类
                post["race"] = $(`.sku-race.checked`).data("id");
            }

            //获取SKU
            if (!this.isEmptyOrNotJson(_item?.config?.sku)) {
                for (const name in _item?.config?.sku) {
                    const $sku = $(`.sku[data-sku="${acgSelector(name)}"].checked`);
                    post["sku"] = post["sku"] || {};
                    post["sku"][name] = $sku.data("value");
                }
            }

            //自选卡密
            let cardId = $('input[name=card_id]:checked').val();
            if (cardId > 0) {
                post['card_id'] = cardId;
            }

            return post;
        },
        tradeAmount(opt) {
            acg.$post("/user/api/index/valuation", this.getPostData(), res => {
                typeof opt.success === 'function' && opt.success(res);
            }, opt.error);

        }, tradeAmountPerform(instance) {
            let num = $("input[name=num]").val();
            if (num <= 0) {
                $("input[name=num]").val(1);
                num = 1;
            }
            let cardId = $('input[name=card_id]:checked').val();

            if (cardId > 0) {
                $("input[name=num]").val(1);
            }

            const seq = ++acg.property.cache.paySeq;
            acg.property.cache.payPricing = true;
            acg.API.tradeAmount({
                error: () => {
                    seq === acg.property.cache.paySeq && (acg.property.cache.payPricing = false);
                }, success: res => {
                    seq === acg.property.cache.paySeq && (acg.property.cache.payPricing = false);
                    acg.property.cache.payBase = Number(res.price);
                    acg.API.payLimitPaint();
                    $(instance).html(acgCurrencySymbol() + (res.price * $("input[name=num]").val()));
                    $('.price').html(acg.API.priceHtml(res.price));
                    if (res.hasOwnProperty("card_count")) {
                        let instance = $('.card_count');
                        if (acg.property.cache.inventoryHidden == 1) {
                            if (res.card_count <= 0) {
                                instance.addClass("card_count_empty").html(acgT("已售罄"));
                            } else if (res.card_count <= 5) {
                                instance.addClass("card_count_immediately").html(acgT("即将售罄"));
                            } else if (res.card_count <= 20) {
                                instance.addClass("card_count_general").html(acgT("一般"));
                            } else if (res.card_count > 20) {
                                instance.html(acgT("充足"));
                            }
                        } else {
                            instance.html(res.card_count);
                        }
                    }
                }
            });
        }, //获取分类
        category(opt) {
            acg.$get("/user/api/index/data", res => {
                if (res.length == 0) {
                    typeof opt.empty === 'function' && opt.empty(res);
                    return;
                }
                //接口返回的本来就是带 children 的整棵树，但 success 是逐个顶层节点回调的，
                //子级会被丢掉。想做多级分类的主题传 tree 拿整棵树自己渲染；
                //不传就还是老行为，其余主题一行都不用改。
                if (typeof opt.tree === 'function') {
                    opt.tree(res);
                } else {
                    res.forEach(item => {
                        typeof opt.success === 'function' && opt.success(item);
                    });
                }
                typeof opt.yes === 'function' && opt.yes();
            }, opt.error, acg.property.setting.cache, acg.property.setting.cache_expire);
        }, draftCard(opt) {
            let data = this.getPostData();
            data.page = opt.page;
            data.limit = opt.limit;
            acg.property.cache.cardPage = data.page;
            acg.$post("/user/api/index/card", data, res => {
                typeof opt.begin === 'function' && opt.begin(res);

                if (res?.total == 0) {
                    typeof opt.empty === 'function' && opt.empty(res);
                    return;
                }

                res?.list?.forEach(item => {
                    typeof opt.success === 'function' && opt.success(item);
                });
                typeof opt.yes === 'function' && opt.yes();
            }, opt.error);
        }, draftCardPerform(instance, commodityId, page, draft_premium) {
            acg.API.draftCard({
                commodityId: commodityId, page: page, limit: 5, begin: res => {
                    let next = acg.property.cache.cardPage + 1;
                    let prev = acg.property.cache.cardPage - 1;

                    if (prev <= 1) {
                        prev = 1;
                    }
                    $(instance).html('<table><tbody class="draftCard"></tbody></table> <div style="margin-top: 5px;" class="page-button"><button ' + (res.current_page <= 1 ? 'disabled' : '') + ' type="button" data-acg-action="acg.API.draftCardPerform" data-acg-args=\'["' + instance + '",' + commodityId + ',' + prev + ',"' + draft_premium + '"]\'>' + acgT("上一组") + '</button> <button ' + (res.current_page >= res.last_page ? 'disabled' : '') + ' type="button" data-acg-action="acg.API.draftCardPerform" data-acg-args=\'["' + instance + '",' + commodityId + ',' + next + ',"' + draft_premium + '"]\'>' + acgT("下一组") + '</button></div>');
                }, success: item => {
                    let premium = 0;

                    if (draft_premium > 0) {
                        premium = draft_premium;
                    }

                    if (item?.draft_premium > 0) {
                        premium = item.draft_premium;
                    }

                    $(instance).find(".draftCard").append('<tr><td><label><input type="checkbox" data-acg-change="acg.API.draftCardCheckbox" name="card_id" value="' + item.id + '"> ' + item.draft + (premium > 0 ? `<span class="card-premium">+${acgCurrencySymbol()}${premium}</span>` : '') + '</label></td></tr>');
                }
            });
        }, draftCardCheckbox(obj) {
            let state = $(obj).prop("checked");
            $('input[name=card_id]:checked').prop("checked", false);
            if (state === true) {
                $(obj).prop("checked", true);
            } else {
                $(obj).prop("checked", false);
            }
            acg.API.tradeAmountPerform('.trade_amount');
        }, //获取商品列表
        commoditys(opt) {
            if (opt.categoryId === "") {
                return;
            }
            acg.$get("/user/api/index/commodity?categoryId=" + opt.categoryId + (opt.keywords ? "&keywords=" + opt.keywords : "") + (opt.limit ? "&limit=" + opt.limit : "") + (opt.page ? "&page=" + opt.page : ""), (res, row) => {
                if (res.length == 0) {
                    typeof opt.empty === 'function' && opt.empty();
                    return;
                }
                res.forEach(item => {
                    typeof opt.success === 'function' && opt.success(item);
                });
                typeof opt.yes === 'function' && opt.yes();

                if (opt.limit) {
                    let totalPage = Math.ceil(row.total / opt.limit);
                    //上一页
                    typeof opt.prev === 'function' && opt.prev(totalPage, opt.page, opt.page <= 1 ? 1 : opt.page - 1);
                    //分页
                    typeof opt.pageRender === 'function' && this.getPage(opt.page, totalPage, opt.pageRender);
                    //下一页
                    typeof opt.next === 'function' && opt.next(totalPage, opt.page, opt.page >= totalPage ? totalPage : opt.page + 1);
                }

            }, opt.error, acg.property.setting.cache, acg.property.setting.cache_expire);
        },
        getPage(page, totalPage, done = null) {
            for (let i = 1; i <= totalPage; i++) {
                if (i == 2 && page - 6 > 1) {
                    i = page - 6;
                } else if (i == page + 6 && page + 6 < totalPage) {
                    i = totalPage - 1;
                } else {
                    typeof done === 'function' && done(totalPage, page, i);
                }
            }
        },
        //获取商品信息
        commodity(opt) {
            acg.property.cache.raceId = "";
            acg.property.cache.cardPage = 1;
            //换了商品，上一件的总价不能再拿来判断单笔限额
            acg.property.cache.payBase = null;
            acg.API.payLimitPaint();
            acg.$get("/user/api/index/commodityDetail?commodityId=" + opt.commodityId, res => {
                typeof opt.begin === 'function' && opt.begin(res);
                acg.property.cache.item = res;
                try {
                    localStorage.setItem("_item_id", res.id);
                } catch (e) {
                }
                acg.property.cache.currentCommodityId = opt.commodityId;
                opt.pay && $(opt.pay).show();
                if (opt.auto) {
                    for (const autoKey in opt.auto) {
                        let instance = $(opt.auto[autoKey]);
                        let value = res[autoKey];
                        if (autoKey == "share_url") {
                            instance.attr("data-clipboard-text", value + "#buy" );
                            instance.click(function () {
                                let clipboard = new ClipboardJS(opt.auto[autoKey]);
                                clipboard.on('success', function (e) {
                                    layer.msg(acgT("分享链接已经复制成功了，赶快发给好友吧！"));
                                });
                            });
                            continue;
                        } else if (autoKey == "delivery_way") {
                            if (value == 0) {
                                instance.html(acgT("自动发货")).addClass("delivery_way_auto");
                            } else {
                                instance.html(acgT("在线发货")).addClass("delivery_way_hand");
                            }
                            continue
                        } else if (autoKey == "lot_status") {
                            continue;
                        } else if (autoKey == "race") {
                            let lotHtml = $(opt.auto['lot_status']);

                            if (!this.isEmptyOrNotJson(res?.config?.category)) {
                                let content = instance.find("span");
                                let raceIndex = 0;
                                content.html("");
                                acg.property.cache.raceId = "";
                                for (let key in res?.config?.category) {
                                    if (raceIndex == 0) {
                                        acg.property.cache.raceId = key;
                                    }
                                    const price = res?.config?.category[key];
                                    content.append(`<span data-id="${acgAttr(key)}" class="race-click button-click sku-race ${raceIndex == 0 ? 'checked' : ''}">${acgT(key)}${price > 0 ? `<span class="badge-money">${acgCurrencySymbol()}${price}</span>` : ''}</span>`);
                                    raceIndex++;
                                }
                                let categoryWholesale = function () {
                                    //批发渲染
                                    let categoryWholesale = res?.config?.category_wholesale;
                                    if (categoryWholesale && categoryWholesale.hasOwnProperty(acg.property.cache.raceId)) {
                                        let rules = categoryWholesale[acg.property.cache.raceId];
                                        let ws = [];
                                        for (const ruleKey in rules) {
                                            ws[ruleKey] = rules[ruleKey];
                                        }
                                        let x = '';
                                        ws.forEach((money, num) => {
                                            x += '<div class="lot_string">' + acgT("一次性购买 {num} 张，单价自动调整为：{price}")
                                                .replace("{num}", num).replace("{price}", '<b>' + acgCurrencySymbol() + money + '</b>') + '</div>';
                                        });
                                        if (ws.length > 0) {
                                            lotHtml.html(x);
                                            lotHtml.show();
                                        } else {
                                            lotHtml.hide();
                                        }
                                    } else {
                                        lotHtml.hide();
                                    }
                                }
                                categoryWholesale();
                                const _this = this;
                                $('.sku-race').click(function () {
                                    acg.property.cache.raceId = $(this).attr("data-id");
                                    $('.sku-race').removeClass("checked");
                                    $(this).addClass("checked");
                                    acg.API.tradeAmountPerform('.trade_amount');
                                    categoryWholesale();
                                    _this.stock();
                                });

                                instance.show();
                            } else {
                                let wholesale = res?.config?.wholesale;
                                if (wholesale && Object.keys(wholesale).length > 0) {
                                    let ws = [];
                                    for (const ruleKey in wholesale) {
                                        ws[ruleKey] = wholesale[ruleKey];
                                    }
                                    let x = '';
                                    ws.forEach((money, num) => {
                                        x += '<div class="lot_string">' + acgT("一次性购买 {num} 张，单价自动调整为：{price}")
                                                .replace("{num}", num).replace("{price}", '<b>' + acgCurrencySymbol() + money + '</b>') + '</div>';
                                    });
                                    if (ws.length > 0) {
                                        lotHtml.show();
                                        lotHtml.html(x);
                                    } else {
                                        lotHtml.hide();
                                    }
                                } else {
                                    lotHtml.hide();
                                }
                                instance.hide();
                            }

                            continue;
                        } else if (autoKey == "sku") {

                            if (!this.isEmptyOrNotJson(res?.config?.sku)) {
                                for (const skuKey in res?.config?.sku) {
                                    let skuHtml = ``, i = 0;
                                    for (const typeKey in res?.config?.sku[skuKey]) {
                                        const price = res?.config?.sku[skuKey][typeKey];
                                        skuHtml += `<span data-sku="${acgAttr(skuKey)}" data-value="${acgAttr(typeKey)}" data-price="${acgAttr(price)}" class="race-click button-click sku ${i == 0 ? 'checked' : ''}">${acgT(typeKey)}${price > 0 ? `<span class="badge-money">+${acgCurrencySymbol()}${price}</span>` : ''}</span>`;
                                        i++;
                                    }
                                    instance.append(`<p class="general">${acgT(skuKey)}：<span>${skuHtml}</span></p>`);
                                }

                                const _this = this;

                                if (!this.isEmptyOrNotJson(res?.config?.sku)) {
                                    for (const name in res?.config?.sku) {
                                        const $sku = $(`.sku[data-sku="${acgSelector(name)}"]`);
                                        $sku.click(function () {
                                            $sku.removeClass("checked");
                                            $(this).addClass("checked");
                                            acg.API.tradeAmountPerform('.trade_amount');
                                            _this.stock();
                                        });
                                    }
                                }
                            }

                        } else if (autoKey == "contact_type") {
                            if (res.login) {
                                instance.parent().hide();
                                continue;
                            }
                            let contactType = [acgT("任意联系方式"), acgT("手机号"), acgT("邮箱"), acgT("QQ号")];
                            instance.attr("placeholder", acgT("请输入您的") + contactType[value]);
                            continue;
                        } else if (autoKey == "coupon") {
                            value == 0 ? instance.hide() : instance.show();
                            continue;
                        } else if (autoKey == "purchase_num") {
                            //
                            if (res.minimum > 0) {
                                instance.val(res.minimum).change();
                            }
                            continue;
                        } else if (autoKey == "captcha") {
                            if (res.trade_captcha == 1) {
                                instance.parents(".captcha_status").show();
                                acg.API.captcha(opt.auto[autoKey]);
                                instance.click(function () {
                                    acg.API.captcha(opt.auto[autoKey]);
                                });
                            } else {
                                instance.parents(".captcha_status").hide();
                            }
                            continue;
                        } else if (autoKey == "password_status") {
                            //查询密码
                            value == 0 ? instance.hide() : instance.show();
                            continue;
                        } else if (autoKey == "seckill_status") {
                            clearInterval(acg.property.cache.seckill);
                            if (value == 1) {
                                let timer = instance.find(".seckill_timer");
                                instance.show();
                                let start = new Date(res.seckill_start_time).getTime();
                                let end = new Date(res.seckill_end_time).getTime();
                                let now = new Date().getTime();
                                let fnEnd = () => {
                                    let langTime = acg.getLangTime(new Date().getTime(), end);
                                    timer.html("<span class='seckill_end_time'>" + acg.fillTime(acgT("还剩 {d} 天 {h} 时 {m} 分 {s} 秒结束"), langTime) + "</span>");
                                    if (langTime.days <= 0 && langTime.hours <= 0 && langTime.minutes <= 0 && langTime.seconds <= 0) {
                                        timer.html("<span class='seckill_end'>" + acgT("已结束") + "</span>");
                                        opt.pay && $(opt.pay).hide();
                                        clearInterval(acg.property.cache.seckill);
                                    }
                                };
                                let fnStart = () => {
                                    let langTime = acg.getLangTime(new Date().getTime(), start);
                                    timer.html("<span class='seckill_start_time'>" + acg.fillTime(acgT("{d} 天 {h} 时 {m} 分 {s} 秒后开始抢购"), langTime) + "</span>");
                                    $(`.pay-content`).hide();
                                    if (langTime.days <= 0 && langTime.hours <= 0 && langTime.minutes <= 0 && langTime.seconds <= 0) {
                                        clearInterval(acg.property.cache.seckill);
                                        opt.pay && $(opt.pay).show();
                                        fnEnd();
                                        acg.property.cache.seckill = setInterval(fnEnd, 1000);
                                    }
                                };
                                if (now >= start && now <= end) {
                                    opt.pay && $(opt.pay).show();
                                    fnEnd();
                                    //秒杀正在进行当中
                                    acg.property.cache.seckill = setInterval(fnEnd, 1000);
                                } else if (now < start) {
                                    opt.pay && $(opt.pay).hide();
                                    fnStart();
                                    acg.property.cache.seckill = setInterval(fnStart, 1000);
                                } else if (now > end) {
                                    opt.pay && $(opt.pay).hide();
                                    timer.html("<span class='seckill_end'>" + acgT("已结束") + "</span>");
                                }
                            } else {
                                instance.hide();
                            }
                            continue;
                        } else if (autoKey == "card") {
                            acg.property.cache.inventoryHidden = res.inventory_hidden;
                            if (res.delivery_way == 1 || res.shared) {
                                instance.addClass("card_count_unknown").html(acgT("未知"));
                                continue;
                            }
                            if (res.inventory_hidden == 1) {
                                if (res.card <= 0) {
                                    instance.addClass("card_count_empty").html(acgT("已售罄"));
                                } else if (res.card <= 5) {
                                    instance.addClass("card_count_immediately").html(acgT("马上卖完!"));
                                } else if (res.card <= 20) {
                                    instance.addClass("card_count_general").html(acgT("一般"));
                                } else if (res.card > 20) {
                                    instance.html(acgT("充足"));
                                }
                            } else {
                                instance.html(res.card);
                            }
                            continue;
                        } else if (autoKey == "purchase_count") {
                            if (res.purchase_count > 0) {
                                instance.html(acgT("该商品每人累计购买最多 {n} 个").replace("{n}", res.purchase_count));
                                instance.show();
                            } else {
                                instance.hide();
                            }
                            continue;
                        } else if (autoKey == "price") {
                            instance.html(acg.API.priceHtml(res.login ? res.user_price : res.price, false));
                            continue;
                        } else if (autoKey == "trade_amount") {
                            if (res.login) {
                                instance.html(acgCurrencySymbol() + res.user_price);
                            } else {
                                instance.html(acgCurrencySymbol() + res.price);
                            }
                            continue;
                        } else if (autoKey == "widget") {
                            if (!this.isEmptyOrNotJson(res.widget)) {
                                res.widget.forEach(widget => {
                                    if (widget.type == "text" || widget.type == "password" || widget.type == "number") {
                                        instance.append('<p>' + widget.cn + '：<input class="acg-input" type="' + acgAttr(widget.type) + '" name="' + acgAttr(widget.name) + '" placeholder="' + acgAttr(widget.placeholder) + '"></p>');
                                    } else if (widget.type == "select") {
                                        let html = '<p>' + widget.cn + '：<select name="' + acgAttr(widget.name) + '" style="border-radius: 5px;border: 1px dashed #80b9f594;width:auto;height: auto;display: inline-block;padding: 0 0;"><option value="">' + acgAttr(widget.placeholder) + '</option>';
                                        let dict = widget.dict.split(",");
                                        for (let i = 0; i < dict.length; i++) {
                                            let sp = dict[i].split("=");
                                            if (sp.length != 2) {
                                                continue;
                                            }
                                            html += '<option value="' + acgAttr(sp[1]) + '">' + acgAttr(sp[0]) + '</option>'
                                        }
                                        html += "</select></p>"
                                        instance.append(html);
                                    } else if (widget.type == "textarea") {
                                        instance.append('<p><textarea name="' + acgAttr(widget.name) + '" placeholder="' + acgAttr(widget.placeholder) + '" style="border-radius: 5px;border: 1px dashed #80b9f594;width: 100%;height: 100px;"></textarea></p>');
                                    } else if (widget.type == "checkbox") {
                                        let html = '<p>' + widget.cn + '：';
                                        let dict = widget.dict.split(",");
                                        for (let i = 0; i < dict.length; i++) {
                                            let sp = dict[i].split("=");
                                            if (sp.length != 2) {
                                                continue;
                                            }
                                            html += '<label style="margin-right: 10px;"><input name="' + acgAttr(widget.name) + '[]" type="checkbox" value="' + acgAttr(sp[1]) + '"> ' + sp[0] + '</label>';
                                        }
                                        html += '</p>';
                                        instance.append(html);
                                    } else if (widget.type == "radio") {
                                        let html = '<p>' + widget.cn + '：';
                                        let dict = widget.dict.split(",");
                                        for (let i = 0; i < dict.length; i++) {
                                            let sp = dict[i].split("=");
                                            if (sp.length != 2) {
                                                continue;
                                            }
                                            html += '<label style="margin-right: 10px;"><input name="' + acgAttr(widget.name) + '" type="radio" value="' + acgAttr(sp[1]) + '"> ' + sp[0] + '</label>';
                                        }
                                        html += '</p>';
                                        instance.append(html);
                                    } else if (widget.type == "custom") {
                                        //custom：由 JS 接管渲染的自定义组件容器（如插件注入的人机验证），无输入项、不参与下单校验
                                        let customName = String(widget.name || '').replace(/[^a-zA-Z0-9_-]/g, '');
                                        if (customName) {
                                            instance.append('<div class="acg-widget-custom acg-widget-custom-' + customName + '" data-widget-custom="' + customName + '"></div>');
                                        }
                                    }
                                });
                            } else {
                                instance.hide();
                            }
                            continue;
                        } else if (autoKey == "description") {
                            instance.html(value);
                            instance.find("img").click(function () {
                                let imageUrl = $(this).attr("src");
                                let img = new Image()
                                img.src = imageUrl;
                                img.onload = function () {
                                    if (img.width >= window.innerWidth) {
                                        img.width = window.innerWidth * 0.9;
                                    }
                                    if (img.height >= window.innerHeight) {
                                        img.height = window.innerHeight * 0.9;
                                    }
                                    layer.open({
                                        type: 1, title: false, closeBtn: 0, //不显示关闭按钮
                                        anim: 5, area: [img.width + "px", img.height + "px"], shadeClose: true, //开启遮罩关闭
                                        content: '<img  src="' + imageUrl + '" style="border-radius: 20px;width:' + img.width + 'px;height:' + img.height + 'px">'
                                    });
                                }
                            });
                            continue;
                        }
                        instance.html(value);
                    }
                }
                if (!res.login && opt.pay) {
                    $('.need-login').remove();
                    if (res.only_user == 1 || res.purchase_count > 0) {
                        $(opt.pay).hide();
                        $(opt.pay).after('<div class="need-login">' + acgT("该商品需要登录才能购买，{link}")
                            .replace("{link}", '<a href="/user/authentication/login?goto=' + res.share_url + '">' + acgT("现在登录") + '</a>') + '</div>');
                    } else {
                        $(opt.pay).show();
                    }
                }
                this.tradeAmountPerform(`.trade_amount`);
                this.stock();
                typeof opt.success === 'function' && opt.success(res);
            }, opt.error, acg.property.setting.cache, 10);
        }, captcha(obj) {
            $(obj).attr("src", "/user/captcha/image?action=trade&rand=" + Math.ceil(Math.random() * 10000000));
        },
        //单价 + 游客的会员价提示。估价刷新单价时也走这里，否则提示一闪就被覆盖（issue #1125）。
        //只有当前单价就是商品原价时提示才准：种类价、规格加价、批发价、优惠券对会员同样生效，
        //这些情况下会员实际付的也不是 user_price，不提示，免得误导。
        //settled=false 是打开商品时还没估价：有规格/批发配置的先不提示，等估价结果再定，避免一闪即逝
        priceHtml(price, settled = true) {
            const item = acg.property.cache.item || {};
            const memberPrice = Number(item.user_price);
            const current = Number(price);
            let html = acgCurrencySymbol() + price;
            const pending = !settled && !(this.isEmptyOrNotJson(item?.config?.sku) && this.isEmptyOrNotJson(item?.config?.wholesale));
            if (!item.login && !pending && this.isEmptyOrNotJson(item?.config?.category) && current === Number(item.price) && memberPrice > 0 && memberPrice < current) {
                html += ' <span class="price_tips">(' + acgT("会员价") + ':' + acgCurrencySymbol() + item.user_price + ') <a style="color: #6d97d5;" href="/user/authentication/login?goto=' + encodeURIComponent(item.share_url) + '" target="_blank">' + acgT("现在就去登录!") + '</a></span>';
            }
            return html;
        },
        isEmptyOrNotJson(val) {
            if (val === null || val === undefined) return true;

            if (typeof val === 'object') {
                if (Array.isArray(val) || Object.prototype.toString.call(val) === '[object Object]') {
                    return Object.keys(val).length === 0;
                }
            }

            // 不是对象类型，统统算 true
            return true;
        },
        stock() {
            const _item = acg.property.cache.item;
            const $itemStock = $(`.stock`), $payContent = $(`.pay-content`), $draftStatus = $(`.draft_status`);
            $.post("/user/api/index/stock", this.getPostData(), res => {
                if (res.data.stock_state <= 0) {
                    $itemStock.css('background', '#ff8383').html(acgT("无库存")).show();
                    //记一笔"这次是因为缺货才藏起来的"，切回有货的SKU时才知道该由谁负责恢复
                    $payContent.data("acgStockHidden", true).fadeOut(100);
                    $draftStatus.fadeOut(100);
                    return;
                }

                $itemStock.css('background', '#9259f378').html(acgT("库存") + ": " + res.data.stock).show();

                if (_item.draft_status == 1) {
                    $('input[name=card_id]:checked').prop("checked", false);
                    acg.API.draftCardPerform('.draft_status', null, 1, _item.draft_premium);
                    //预选卡密区在主题CSS里默认 display:none，只能靠这里显示出来
                    $draftStatus.fadeIn(150);
                }

                //付款区还会因为"需要登录才能购买"和"秒杀未开始/已结束"被隐藏，那两种不归这里管，
                //恢复前必须确认它们当前都不成立，否则切一下SKU就能把登录门槛和秒杀限制绕过去
                const payBlockedByOthers = $('.need-login').length > 0
                    || $('.seckill_start_time').length > 0
                    || $('.seckill_end').length > 0;

                //这行原来写在上面的 draft_status 分支里，于是非预选卡密的商品（绝大多数）
                //从无货SKU切回有货SKU后付款区再也回不来，只能刷新页面（#799）
                if ($payContent.data("acgStockHidden") && !payBlockedByOthers) {
                    $payContent.removeData("acgStockHidden");
                    $payContent.fadeIn(150);
                }
            });
        }
    },
}

/* 购买成功弹窗（自带样式，不依赖模板 CSS）。
   原来是一个 420x420 的死高度 + 裸 textarea：卡密只有一行时下面空一大片，
   而且长得像个输入框；买家想复制只能自己拖选。这里重做成：
   等宽代码块 + 复制/下载按钮 + 独立的「使用说明」区块，高度自适应。
   配色全部用 currentColor 和中性灰 rgba(127,127,127,x)，明暗两种模板皮肤下都成立。 */
function acgSecretStyle() {
    if (!document.getElementById('acg-secret-style')) {
        var st = document.createElement('style');
        st.id = 'acg-secret-style';
        st.textContent =
            '.acg-secret{display:flex;flex-direction:column;gap:14px;padding:18px 20px 20px;box-sizing:border-box;font-size:14px;}' +
            '.acg-secret__code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;line-height:1.75;' +
            'white-space:pre-wrap;word-break:break-all;padding:14px 16px;border-radius:10px;' +
            'background:rgba(127,127,127,.12);border:1px solid rgba(127,127,127,.22);' +
            'max-height:300px;overflow:auto;user-select:text;-webkit-user-select:text;}' +
            '.acg-secret__bar{display:flex;justify-content:flex-end;gap:10px;}' +
            '.acg-secret__btn{display:inline-flex;align-items:center;gap:6px;padding:7px 16px;border-radius:9px;cursor:pointer;' +
            'font-size:13px;line-height:1.4;color:inherit;background:transparent;border:1px solid rgba(127,127,127,.38);' +
            'transition:background .15s ease,border-color .15s ease;}' +
            '.acg-secret__btn:hover{background:rgba(127,127,127,.16);border-color:rgba(127,127,127,.6);}' +
            '.acg-secret__btn svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2;' +
            'stroke-linecap:round;stroke-linejoin:round;}' +
            '.acg-secret__note{border-radius:10px;padding:12px 14px;background:rgba(127,127,127,.10);' +
            'border-left:3px solid rgba(127,127,127,.45);}' +
            '.acg-secret__note-title{display:flex;align-items:center;gap:6px;font-size:12px;opacity:.7;margin-bottom:6px;}' +
            '.acg-secret__note-title svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:2;' +
            'stroke-linecap:round;stroke-linejoin:round;}' +
            '.acg-secret__note-body{font-size:13px;line-height:1.75;white-space:pre-line;word-break:break-word;max-height:180px;overflow:auto;}' +
            '.acg-secret__note-body p:last-child{margin-bottom:0;}' +
            // File rows come from acgDelivery (ready.js); same dialog layout as assets/user/js/treasure.js.
            '.acg-secret .acg-delivery{--acg-delivery-radius:10px;}' +
            '.acg-secret__btn:focus-visible{outline:2px solid currentColor;outline-offset:2px;}';
        document.head.appendChild(st);
    }
}

//发货留言是商家富文本，与购买记录页/查询页一致原样渲染；没配就整块不出现
function acgSecretNote(message) {
    var ICON_INFO = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
    return message
        ? '<div class="acg-secret__note"><div class="acg-secret__note-title">' + ICON_INFO + '<span>' +
          acgT('使用说明') + '</span></div><div class="acg-secret__note-body">' + message + '</div></div>'
        : '';
}

// Orders with a query password get the leave message only together with the card, while these themes
// print the one from the order list: show it above the card box.
function acgQueryNote(orderId, message) {
    var order = acg.property.cache.order[orderId];
    var view = $('.cardInfoView-' + orderId);
    view.children('.acg-secret__note').remove();
    if (message && !(order && order.leave_message)) {
        acgSecretStyle();
        view.prepend($(acgSecretNote(message)).css('margin', '6px 0 10px'));
    }
}

function acgSecretPopup(res) {
    acgSecretStyle();

    var secret = res.secret == null ? '' : String(res.secret);
    var esc = secret.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    var ICON_COPY = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
    var ICON_DOWN = '<svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
    var ICON_TEXT = '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>';
    var button = function (act, icon, label) {
        return '<button type="button" class="acg-secret__btn" data-acg-act="' + act + '">' + icon + '<span>' + acgT(label) + '</span></button>';
    };

    var note = acgSecretNote(res.leave_message);

    // File cards (needs ready.js): one row per file; "copy all" = text lines + clean links and the
    // .txt is only offered, as "下载文本", while text lines remain.
    var delivery = window.acgDelivery && window.acgDelivery.hasFile(secret) ? window.acgDelivery : null;
    var view = delivery ? {meta: res.delivery_files, textClass: 'acg-secret__code', layout: 'compact', scroll: true} : null;
    var body = '<div class="acg-secret__code">' + esc + '</div>';
    var bar = button('copy', ICON_COPY, '复制') + button('download', ICON_DOWN, '下载');
    var plain = secret;
    if (delivery) {
        var hasText = delivery.textOf(secret).trim() !== '';
        plain = delivery.plain(secret);
        // layer sizes the dialog from the markup it opens with; the live rows replace it in success.
        body = delivery.render(secret, view).outerHTML;
        bar = (hasText || delivery.files(secret).length > 1 ? button('copy', ICON_COPY, '复制全部') : '') +
            (hasText ? button('download', ICON_TEXT, '下载文本') : '');
    }

    layer.open({
        type: 1,
        title: acgT('您购买的卡密如下：'),
        //高度一律交给内容自己撑：卡密只有一行时不再留一大片空白。
        //手机端原本是 100%x100% 铺满全屏，一行卡密配一整屏空白，更难看
        area: [Math.min((window.innerWidth || 460) - 32, 460) + 'px', 'auto'],
        shadeClose: false,
        content: '<div class="acg-secret' + (delivery ? ' acg-secret--files' : '') + '">' + body +
            (bar ? '<div class="acg-secret__bar">' + bar + '</div>' : '') + note + '</div>',
        btn: ['<span style="color:white;">' + acgT('查看更多信息/下载') + '</span>'],
        success: function (layero) {
            if (delivery) {
                layero.find('.acg-secret > .acg-delivery').replaceWith(delivery.render(secret, view));
            }
            layero.find('[data-acg-act="copy"]').on('click', function () {
                var done = function () { layer.msg(acgT(delivery ? '已复制' : '卡密已复制')); };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(plain).then(done, function () { fallbackCopy(plain, done); });
                } else {
                    fallbackCopy(plain, done);
                }
            });
            layero.find('[data-acg-act="download"]').on('click', function () {
                var blob = new Blob([plain], {type: 'text/plain;charset=utf-8'});
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.href = url;
                a.download = (res.tradeNo || 'card') + '.txt';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            });
        },
        yes: function () {
            window.open('/user/personal/purchaseRecord?tradeNo=' + res.tradeNo);
        }
    });
}

//clipboard API 在 http 站点下不可用，退回选中+execCommand
function fallbackCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) {}
    document.body.removeChild(ta);
}

//acg 是 let 声明的，只存在于全局词法环境。旧的内联 onclick 顺作用域链能找到它，
//改成声明式绑定后由外部脚本从 window 逐级解析，找不到就静默失效，这里显式挂出去。
window.acg = acg;

acgWatchCheckout();
