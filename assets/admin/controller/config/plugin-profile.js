!function () {
    //插件效能分析：站长开始取样后，列出每个插件在钩子上平均让每次请求多花的时间（数据见 /admin/api/pluginProfile/*）
    const $button = $('.plugin-profile');
    if ($button.length === 0) {
        return;
    }

    const STYLE_ID = 'plugin-profile-style';
    if (!document.getElementById(STYLE_ID)) {
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
.pp{display:flex;flex-direction:column;height:100%;box-sizing:border-box;padding:4px 22px 18px;color:var(--md-on-surface);font-size:13px;line-height:1.6}
.pp-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 0 10px}
.pp-state{display:flex;align-items:center;gap:8px;font-weight:600;font-variant-numeric:tabular-nums}
.pp-dot{width:8px;height:8px;border-radius:50%;background:var(--md-on-surface-dis);flex:none}
.pp-state.is-on .pp-dot{background:var(--md-success);box-shadow:0 0 0 4px rgba(var(--md-success-rgb),.16)}
.pp-actions{display:flex;align-items:center;gap:8px}
.pp-actions select{height:32px;border:1px solid var(--md-divider);border-radius:var(--md-radius);background:var(--md-surface);color:var(--md-on-surface);padding:0 8px;font-size:13px}
.pp-hint{margin:0 0 14px;color:var(--md-on-surface-med)}
.pp-meta{display:flex;justify-content:space-between;gap:12px;padding:10px 0 8px;border-top:1px solid var(--md-divider);color:var(--md-on-surface-med);font-variant-numeric:tabular-nums}
.pp-scroll{flex:1 1 auto;min-height:0;overflow:auto;margin:0 -6px;padding:0 6px}
.pp-table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.pp-table th{position:sticky;top:0;background:var(--md-surface);z-index:1;font-weight:600;color:var(--md-on-surface-med);text-align:left;padding:8px 10px;border-bottom:1px solid var(--md-divider);white-space:nowrap}
.pp-table td{padding:9px 10px;border-bottom:1px solid var(--md-divider);vertical-align:top}
.pp-table tr:last-child td{border-bottom:0}
.pp-num{text-align:right;white-space:nowrap}
.pp-name{font-weight:600}
.pp-key{display:block;color:var(--md-on-surface-dis);font-size:12px;font-weight:400}
.pp-cost{display:flex;flex-direction:column;align-items:flex-end;gap:4px}
.pp-track{display:block;width:72px;height:4px;border-radius:2px;background:var(--md-surface-2);overflow:hidden}
.pp-fill{display:block;height:100%;border-radius:2px;background:var(--md-primary)}
.pp-fill.is-warn{background:var(--md-warning)}
.pp-fill.is-bad{background:var(--md-error)}
.pp-points{color:var(--md-on-surface-med);font-size:12px}
.pp-points span{display:block;white-space:nowrap}
.pp-empty{padding:28px 0 10px;text-align:center;color:var(--md-on-surface-med)}
html[data-admin-layout="mobile"] .pp{padding:4px 14px 18px}
html[data-admin-layout="mobile"] .pp-col-calls,html[data-admin-layout="mobile"] .pp-col-points{display:none}
`;
        document.head.appendChild(style);
    }

    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'}[c]));
    const ms = value => {
        const n = Number(value) || 0;
        return n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2);
    };
    const clock = ts => {
        if (!ts) return '';
        const d = new Date(ts * 1000);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const remain = until => {
        const s = Math.max(0, Math.round(until - Date.now() / 1000));
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };

    let index = null, timer = null, state = null;

    function render($root) {
        const on = Boolean(state && state.active);
        const plugins = (state && state.plugins) || [];
        $root.find('.pp-state').toggleClass('is-on', on);
        $root.find('.pp-state-text').text(on ? `${i18n('取样中')} · ${i18n('剩余')} ${remain(state.until)}` : i18n('未在取样'));
        $root.find('.pp-start, .pp-minutes').prop('hidden', on);
        $root.find('.pp-stop').prop('hidden', !on);
        $root.find('.pp-meta').prop('hidden', !state || !state.requests).find('.pp-meta-left')
            .text(state && state.requests ? i18n('已取样 {n} 次请求').replace('{n}', Number(state.requests).toLocaleString()) + (state.since ? ' · ' + i18n('自 {time} 起').replace('{time}', clock(state.since)) : '') : '');

        const $body = $root.find('tbody').empty();
        $root.find('.pp-empty').prop('hidden', plugins.length > 0);
        $root.find('.pp-scroll').prop('hidden', plugins.length === 0);
        const top = Math.max(...plugins.map(p => Number(p.per_request_ms) || 0), 0.001);
        plugins.forEach(p => {
            const per = Number(p.per_request_ms) || 0;
            const level = per >= 5 ? ' is-bad' : per >= 1 ? ' is-warn' : '';
            const points = (p.points || []).map(x => `<span>${esc(x.point)} · ${ms(x.ms)} ms</span>`).join('');
            $body.append(`<tr>
                <td><span class="pp-name">${esc(p.name || p.plugin)}</span><span class="pp-key">${esc(p.plugin)}</span></td>
                <td class="pp-num"><div class="pp-cost"><span>${ms(per)} ms</span><span class="pp-track"><span class="pp-fill${level}" style="width:${Math.max(4, Math.round(per / top * 100))}%"></span></span></div></td>
                <td class="pp-num">${ms(p.max_ms)} ms</td>
                <td class="pp-num pp-col-calls">${Number(p.calls || 0).toLocaleString()}</td>
                <td class="pp-points pp-col-points">${points}</td>
            </tr>`);
        });
    }

    function load($root) {
        util.post({
            url: '/admin/api/pluginProfile/status',
            loader: false,
            done: res => {
                state = res.data || null;
                render($root);
                schedule($root);
            }
        });
    }

    function schedule($root) {
        clearTimeout(timer);
        if (index === null || !state || !state.active) return;
        timer = setTimeout(() => {
            if (document.hidden) {
                schedule($root);
                return;
            }
            load($root);
        }, 4000);
    }

    function close() {
        clearTimeout(timer);
        timer = null;
        if (index !== null) layer.close(index);
        index = null;
    }

    $button.off('click.pluginProfile').on('click.pluginProfile', () => {
        const mobile = Boolean(window.AdminMobile && window.AdminMobile.isEnabled && window.AdminMobile.isEnabled());
        const html = `<div class="pp">
            <div class="pp-bar">
                <div class="pp-state" aria-live="polite"><span class="pp-dot" aria-hidden="true"></span><span class="pp-state-text"></span></div>
                <div class="pp-actions">
                    <select class="pp-minutes" aria-label="${esc(i18n('取样时长'))}">
                        <option value="5">5 ${esc(i18n('分钟'))}</option>
                        <option value="10" selected>10 ${esc(i18n('分钟'))}</option>
                        <option value="30">30 ${esc(i18n('分钟'))}</option>
                    </select>
                    <button type="button" class="btn btn-sm btn-primary pp-start">${esc(i18n('开始取样'))}</button>
                    <button type="button" class="btn btn-sm btn-light pp-stop" hidden>${esc(i18n('停止'))}</button>
                </div>
            </div>
            <p class="pp-hint">${esc(i18n('取样期间照常使用后台和前台，这里会列出每个插件平均让每次请求多花多少时间。数字越大，越值得先检查或停用那个插件。'))}</p>
            <div class="pp-meta" hidden><span class="pp-meta-left"></span></div>
            <div class="pp-scroll" hidden>
                <table class="pp-table">
                    <thead><tr>
                        <th>${esc(i18n('插件'))}</th>
                        <th class="pp-num">${esc(i18n('每次请求'))}</th>
                        <th class="pp-num">${esc(i18n('最慢一次'))}</th>
                        <th class="pp-num pp-col-calls">${esc(i18n('触发次数'))}</th>
                        <th class="pp-col-points">${esc(i18n('主要耗时位置'))}</th>
                    </tr></thead>
                    <tbody></tbody>
                </table>
            </div>
            <div class="pp-empty">${esc(i18n('还没有数据。开始取样后照常操作几分钟，再回来看。'))}</div>
        </div>`;

        index = layer.open({
            type: 1,
            title: i18n('插件效能分析'),
            content: html,
            //高度固定，表格在里面滚动：数据是打开后才载入的，auto 高度会把后来长出的列表切掉
            area: mobile ? ['100%', '80%'] : ['760px', Math.min(640, Math.round(window.innerHeight * 0.86)) + 'px'],
            anim: -1,
            skin: 'acg-dialog acg-motion' + (mobile ? ' acg-dialog--sheet' : ''),
            shadeClose: true,
            success: layero => {
                const $root = layero.find('.pp');
                $root.on('click', '.pp-start', () => util.post({
                    url: '/admin/api/pluginProfile/start',
                    data: {minutes: $root.find('.pp-minutes').val()},
                    loader: false,
                    done: () => load($root)
                }));
                $root.on('click', '.pp-stop', () => util.post({
                    url: '/admin/api/pluginProfile/stop',
                    loader: false,
                    done: () => load($root)
                }));
                load($root);
            },
            end: () => {
                clearTimeout(timer);
                timer = null;
                index = null;
            }
        });
        if (window.component && typeof component.dialogMotion === 'function') component.dialogMotion(index);
    });

    //pjax 换页时把弹窗和轮询一起收掉
    $(document).one('pjax:beforeReplace.pluginProfile', close);
}();
