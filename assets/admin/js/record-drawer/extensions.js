/**
 * 详情抽屉的插件扩充（RecordDrawer.extensions）：会员抽屉叫 user，商品抽屉叫 commodity。
 *
 * 插件在后端订阅 Hook::HACK_RECORD_DRAWER（0x2007），返回 Kernel\Plugin\Entity\Drawer('user' | 'commodity', JS 对象字面量)；
 * 后台页面把它下发成 getVar('HACK_RECORD_DRAWER')（和插件加表格列同一套），这里 eval 成对象，按插槽并进抽屉：
 *   actions  「更多」选单（手机版在 ⋯ 操作面板）。插件按钮不进主按钮列
 *   quick    快捷功能
 *   alerts   提醒条
 *   sections 「概览」分页末尾的区块
 *   tabs     新分页，排在核心分页后面
 * 每个插槽可以是数组，也可以是 (data, api) => 数组，按这条记录决定出不出现。
 * 插件的后端数据（订阅 ADMIN_API_USER_DETAIL / ADMIN_API_COMMODITY_DETAIL，放进 $ext['插件名']）就是 api.ext。
 * 插件代码抛错只让它自己那一块不出现，抽屉照常。
 */
window.RecordDrawer = window.RecordDrawer || {};
(function (RD) {
    'use strict';
    if (RD.extensions) return;

    const ui = () => RD.ui;
    const DEFAULT_ORDER = 100;
    let registry = null;

    function warn(plugin, error) {
        if (window.console && typeof console.warn === 'function') console.warn('[RecordDrawer] ' + (plugin || 'plugin') + ':', error);
    }

    function load() {
        if (registry) return registry;
        registry = [];
        const list = typeof getVar === 'function' ? getVar('HACK_RECORD_DRAWER') : null;
        (Array.isArray(list) ? list : []).forEach((item, index) => {
            if (!item || typeof item !== 'object' || typeof item.code !== 'string' || !item.code.trim()) return;
            const plugin = String(item.plugin || '') || 'plugin-' + index;
            try {
                const ext = evalResults(item.code);
                if (ext && typeof ext === 'object') registry.push({key: String(item.drawer || ''), plugin: plugin, ext: ext});
            } catch (error) {
                warn(plugin, error);
            }
        });
        return registry;
    }

    /** 插件回调出错：记到主控台、提示一句，不往外抛 */
    function guard(plugin, fn, fallback) {
        return function (...args) {
            try {
                return fn.apply(this, args);
            } catch (error) {
                warn(plugin, error);
                if (typeof message !== 'undefined' && typeof message.error === 'function') message.error(i18n('插件出错，请联系插件作者'));
                return fallback;
            }
        };
    }

    /** 插件给的内容：节点原样用，jQuery 对象取出节点，其余一律当文字（不当 HTML） */
    function toNodes(value) {
        if (value === null || value === undefined || value === false || value === '') return [];
        if (Array.isArray(value)) return value.flatMap(toNodes);
        if (value instanceof Node) return [value];
        if (window.jQuery && value instanceof window.jQuery) return value.get();
        return [document.createTextNode(String(value))];
    }

    const slug = value => String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48);

    function post(url, data) {
        return new Promise((resolve, reject) => {
            if (typeof util === 'undefined') {
                reject({msg: i18n('加载失败')});
                return;
            }
            util.post({
                url: url,
                data: data || {},
                loader: false,
                done: res => resolve(res && res.data),
                error: res => reject({msg: (res && res.msg) || i18n('加载失败')}),
                fail: () => reject({msg: i18n('网络错误，请稍后重试')})
            });
        });
    }

    /** 清单分页：插件的 load 可以回 {list, total} 或直接回数组 */
    function normalizePage(result) {
        const list = Array.isArray(result) ? result : (result && Array.isArray(result.list) ? result.list : []);
        const total = result && !Array.isArray(result) && Number.isFinite(Number(result.total)) ? Number(result.total) : null;
        return {list: list, total: total};
    }

    function tabPane(entry, item, data, api) {
        const host = document.createElement('div');
        const fail = error => {
            warn(entry.plugin, error);
            host.replaceChildren(ui().error((error && (error.msg || error.message)) || i18n('加载失败'), () => host.replaceWith(tabPane(entry, item, data, api))));
        };
        const emptyOptions = item.empty && typeof item.empty === 'object'
            ? {iconName: String(item.empty.icon || 'inbox'), title: String(item.empty.title || i18n('暂无记录')), text: item.empty.text ? String(item.empty.text) : ''}
            : {iconName: 'inbox', title: i18n('暂无记录')};
        try {
            if (typeof item.load === 'function' && typeof item.map === 'function') {
                host.replaceChildren(ui().skeleton());
                const map = row => {
                    try {
                        return item.map(row, api);
                    } catch (error) {
                        warn(entry.plugin, error);
                        return null;
                    }
                };
                //插件的 load 可以不回 total：翻页时沿用第一页知道的总数
                let knownTotal = null;
                const page = (number, limit) => Promise.resolve(item.load(number, limit, api)).then(normalizePage).then(result => {
                    if (result.total !== null) knownTotal = result.total;
                    return {list: result.list, total: knownTotal ?? result.list.length};
                });
                page(1, 10).then(({list, total}) => {
                    const foot = item.foot && item.foot.href && item.foot.label ? ui().footLink(String(item.foot.label), String(item.foot.href)) : null;
                    host.replaceChildren(...[
                        ui().rows(list, row => map(row) || {title: ui().DASH}, {total: total, limit: 10, load: page, empty: emptyOptions}),
                        list.length ? foot : null
                    ].filter(Boolean));
                }).catch(fail);
            } else if (typeof item.render === 'function') {
                const result = item.render(data, api);
                if (result && typeof result.then === 'function') {
                    host.replaceChildren(ui().skeleton());
                    result.then(value => host.replaceChildren(...toNodes(value))).catch(fail);
                } else {
                    const nodes = toNodes(result);
                    host.replaceChildren(...(nodes.length ? nodes : [ui().empty(emptyOptions)]));
                }
            } else {
                host.replaceChildren(ui().empty(emptyOptions));
            }
        } catch (error) {
            fail(error);
        }
        return host;
    }

    /**
     * 取这个抽屉、这条记录要并进来的插件项目
     * @param {string} key  抽屉名 user / commodity
     * @param {object} ctx  抽屉的 render(ctx)
     * @param {object} data 详情接口的数据（含 data.ext）
     * @param {object} hooks {openTab(value) → bool}：抽屉把切分页的方法交进来
     */
    function resolve(key, ctx, data, hooks = {}) {
        const result = {actions: [], quick: [], alerts: [], sections: [], tabs: []};
        const entries = load().filter(entry => entry.key === key);
        if (!entries.length) return result;

        const owner = !!(data && data.owner === true);
        const tabIds = new Set();
        const apis = new Map();
        const apiOf = entry => {
            if (!apis.has(entry)) {
                const own = value => 'ext-' + slug(entry.plugin) + '-' + slug(value);
                apis.set(entry, {
                    key: key,
                    id: ctx.id,
                    data: data,
                    ext: data && data.ext && typeof data.ext === 'object' ? data.ext[entry.plugin] : undefined,
                    owner: owner,
                    mobile: ctx.mobile === true,
                    ui: ui(),
                    post: post,
                    refresh: () => ctx.refresh(),
                    close: () => ctx.close(),
                    open: id => ctx.open(id),
                    openTab: value => typeof hooks.openTab === 'function' && hooks.openTab(tabIds.has(own(value)) ? own(value) : String(value))
                });
            }
            return apis.get(entry);
        };

        const collect = name => {
            const out = [];
            entries.forEach(entry => {
                let value = entry.ext[name];
                if (typeof value === 'function') {
                    try {
                        value = value(data, apiOf(entry));
                    } catch (error) {
                        warn(entry.plugin, error);
                        return;
                    }
                }
                [].concat(value || []).forEach(item => {
                    if (item && typeof item === 'object' && !item.hidden) out.push({entry: entry, item: item, seq: out.length});
                });
            });
            const orderOf = row => Number.isFinite(Number(row.item.order)) ? Number(row.item.order) : DEFAULT_ORDER;
            return out.sort((a, b) => (orderOf(a) - orderOf(b)) || (a.seq - b.seq));
        };
        const runOf = (entry, fn) => typeof fn === 'function' ? guard(entry.plugin, () => fn(data, apiOf(entry))) : undefined;
        const deny = item => item.ownerOnly === true && !owner;

        result.actions = collect('actions').map(({entry, item}) => ({
            label: String(item.label || ''),
            icon: String(item.icon || 'puzzle-piece'),
            mdIcon: String(item.mdIcon || 'extension'),
            tone: item.danger === true || item.tone === 'danger' ? 'danger' : undefined,
            disabled: item.disabled === true || deny(item),
            title: deny(item) ? i18n('仅站长可用') : (item.title ? String(item.title) : ''),
            href: item.href ? String(item.href) : undefined,
            external: item.external === true,
            run: runOf(entry, item.run)
        })).filter(action => action.label && (action.run || action.href));

        result.quick = collect('quick').map(({entry, item}) => {
            const base = {
                label: String(item.label || ''),
                icon: String(item.icon || 'puzzle-piece'),
                value: item.value instanceof Node ? item.value : (item.value === undefined || item.value === null ? undefined : String(item.value)),
                valueTone: item.valueTone ? String(item.valueTone) : undefined,
                title: item.title ? String(item.title) : undefined,
                disabled: item.disabled === true || deny(item)
            };
            if (item.copy !== undefined && item.copy !== null && String(item.copy) !== '') return Object.assign(base, {copy: String(item.copy)});
            if (item.href) return Object.assign(base, {href: String(item.href), external: item.external === true});
            if (typeof item.run === 'function') return Object.assign(base, {run: runOf(entry, item.run)});
            return null;
        }).filter(item => item && item.label);

        result.alerts = collect('alerts').map(({entry, item}) => ({
            tone: ['danger', 'warning', 'info'].includes(item.tone) ? item.tone : 'info',
            iconName: String(item.icon || 'circle-info'),
            title: String(item.title || ''),
            text: item.text ? String(item.text) : '',
            action: item.action && item.action.label && (typeof item.action.run === 'function' || item.action.href) ? {
                label: String(item.action.label),
                icon: String(item.action.icon || 'arrow-right'),
                href: item.action.href ? String(item.action.href) : undefined,
                external: item.action.external === true,
                run: runOf(entry, item.action.run)
            } : null
        })).filter(alert => alert.title);

        //区块每次画「概览」时现做，拿到的是新节点
        result.sections = collect('sections').map(({entry, item}) => () => {
            let body;
            try {
                if (Array.isArray(item.kv)) {
                    body = ui().kv(item.kv.filter(row => Array.isArray(row) && row.length).map(row => [
                        String(row[0] ?? ''),
                        row[1] instanceof Node ? row[1] : (row[1] === undefined ? null : row[1]),
                        row[2] && typeof row[2] === 'object' ? row[2] : {}
                    ]));
                } else if (typeof item.render === 'function') {
                    body = toNodes(item.render(data, apiOf(entry)));
                } else {
                    return null;
                }
            } catch (error) {
                warn(entry.plugin, error);
                return null;
            }
            return ui().section({title: String(item.title || ''), body: body});
        });

        result.tabs = collect('tabs').map(({entry, item}) => {
            const value = 'ext-' + slug(entry.plugin) + '-' + slug(item.value || item.label);
            if (tabIds.has(value)) return null;
            tabIds.add(value);
            return {
                value: value,
                label: String(item.label || ''),
                count: Number(item.count) > 0 ? Number(item.count) : undefined,
                pane: () => tabPane(entry, item, data, apiOf(entry))
            };
        }).filter(tab => tab && tab.label);

        return result;
    }

    /** 插件按钮并进「更多」：排在核心操作之后、最后一组（禁用、删除这类危险操作）之前，前后用分隔线隔开 */
    function mergeActions(list, extra) {
        if (!extra || !extra.length) return list;
        const cut = list.map(item => !!(item && item.divider)).lastIndexOf(true);
        if (cut < 0) return list.concat([{divider: true}], extra);
        return list.slice(0, cut).concat([{divider: true}], extra, list.slice(cut));
    }

    RD.extensions = {resolve: resolve, mergeActions: mergeActions};
})(window.RecordDrawer);
