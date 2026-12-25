!function () {
    const namespace = '.mdStoreDeveloperController';
    let controllerActive = true;
    let table;
    if (typeof window.__mdStoreDeveloperDestroy === 'function') window.__mdStoreDeveloperDestroy();
    //pjax restores a cached copy of this page on Back: drop the previous visit's table and fix the toolbar highlight
    (() => {
        const node = document.getElementById('dev-plugin-table');
        const stale = node ? node.closest('.bootstrap-table') : null;
        if (stale) {
            const fresh = document.createElement('table');
            fresh.id = 'dev-plugin-table';
            stale.replaceWith(fresh);
        }
        const path = value => String(value || '').replace(/\/+$/, '');
        const links = Array.from(document.querySelectorAll('#kt_toolbar .md-tab[href]'));
        if (links.some(link => path(link.getAttribute('href')) === path(window.location.pathname))) {
            links.forEach(link => link.classList.toggle('active', path(link.getAttribute('href')) === path(window.location.pathname)));
        }
    })();
    const mobileAdminEnabled = () => Boolean(window.AdminMobile && window.AdminMobile.isEnabled && window.AdminMobile.isEnabled());
    const escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    const renderStoreInlineHtml = value => typeof component !== 'undefined' && typeof component.sanitizeInlineHtml === 'function'
        ? component.sanitizeInlineHtml(value)
        : escapeHtml(value);
    const storePlainText = value => typeof component !== 'undefined' && typeof component.plainInlineText === 'function'
        ? component.plainInlineText(value)
        : String(value ?? '').replace(/<[^>]*>/g, '').trim();
    //简介：和服务端同一套整理（统一换行、去控制字符、连续空行最多一行、去首尾空白），字数按字符算
    const DESCRIPTION_MAX = 255;
    const normalizeDescription = value => String(value ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\x00-\x09\x0B-\x1F\x7F-\x9F]/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    const textLength = value => Array.from(value).length;
    //自由文本走 base64：$_POST 的全局清洗会改掉尖括号和引号，WAF 也会把带 select、../ 之类的正文整条拦下
    const toBase64 = text => {
        const bytes = new TextEncoder().encode(text);
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000));
        }
        return window.btoa(binary);
    };
    //弹窗统一外观（dialog.js）：没加载到时弹窗照旧能用，只是少了标题区、行内校验和提交中状态
    const dialogApi = () => window.StoreDialog && typeof window.StoreDialog.decorate === 'function' ? window.StoreDialog : null;
    const decorateDialog = (index, unique, options) => {
        const api = dialogApi();
        return api ? api.decorate(index, Object.assign({unique: unique}, options || {})) : null;
    };
    const setDialogBusy = (index, on) => {
        const api = dialogApi();
        if (api && index !== undefined && index !== null) api.busy(index, on);
    };
    //手机的表单一律用右上角的勾送出
    const confirmWord = text => mobileAdminEnabled() ? i18n('提交') : text;
    const confirmAsk = options => {
        const api = dialogApi();
        if (api && typeof api.confirm === 'function') return api.confirm(options);
        return Promise.resolve(window.confirm([options?.title, options?.text].filter(Boolean).join('\n')));
    };
    //版本号和服务端打包时的检查一致（PluginPacker::syncVersion）
    const VERSION_PATTERN = /^[0-9]+(\.[0-9]+)*$/;
    const versionError = (value, required) => {
        const text = String(value ?? '').trim();
        if (!text) return required ? i18n('请填写版本号') : '';
        return VERSION_PATTERN.test(text) && text.length <= 32 ? '' : i18n('版本号应形如 1.0.4');
    };
    //价格：非负数，最多两位小数
    const priceError = (value, required) => {
        const text = String(value ?? '').trim();
        if (!text) return required ? i18n('请填写价格，免费填 0') : '';
        return /^\d{1,8}(\.\d{1,2})?$/.test(text) ? '' : i18n('价格格式不正确，最多两位小数');
    };
    const normalizeHttpUrl = value => {
        if (!value || value === '#') return null;
        const raw = String(value).trim();
        const source = raw.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw;
        try {
            const url = new URL(source, window.location.origin);
            return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
        } catch (error) {
            return null;
        }
    };
    // 审核意见是审核员写的、渲染在开发者后台，属于跨用户内容：
    // marked 输出后再过一遍白名单净化（同 editorv2 预览的标准），禁掉原生 HTML 与非 http 链接。
    const sanitizeMarkdownHtml = html => {
        const template = document.createElement('template');
        template.innerHTML = html;
        const allowTags = ['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'del', 's',
            'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr'];
        template.content.querySelectorAll('*').forEach(node => {
            const tag = node.tagName.toLowerCase();
            if (!allowTags.includes(tag)) {
                node.replaceWith(document.createTextNode(node.textContent || ''));
                return;
            }
            Array.from(node.attributes).forEach(attr => {
                const name = attr.name.toLowerCase();
                if (!['href', 'title'].includes(name) || name.startsWith('on')) node.removeAttribute(attr.name);
            });
            const href = node.getAttribute('href');
            if (href !== null) {
                try {
                    const parsed = new URL(href.replace(/[\u0000-\u0020\u007f-\u009f]/g, ''), window.location.href);
                    if (!['http:', 'https:'].includes(parsed.protocol)) node.removeAttribute('href');
                } catch (e) {
                    node.removeAttribute('href');
                }
            }
            if (tag === 'a') {
                node.setAttribute('rel', 'noopener noreferrer nofollow');
                if (node.getAttribute('href')) node.setAttribute('target', '_blank');
            }
        });
        return template.innerHTML;
    };
    const renderMarkdown = (src, done) => {
        const parse = () => {
            try {
                const renderer = new marked.Renderer();
                renderer.html = token => escapeHtml(typeof token === 'string' ? token : (token?.text ?? token?.raw ?? ''));
                done(sanitizeMarkdownHtml(marked.parse(String(src ?? ''), {gfm: true, breaks: true, renderer})));
            } catch (e) {
                done(`<p>${escapeHtml(src)}</p>`);
            }
        };
        if (typeof marked !== 'undefined') return parse();
        util.loadScripts('/assets/common/js/editor/markdown/marked.min.js', parse);
    };
    // 弹窗内 Markdown 排版（作用域限定在 .md-reject-reason）；内容变了就换掉旧的（pjax 换页不会重载 <head>）
    const ensureRejectReasonStyle = () => {
        const existing = document.getElementById('md-reject-reason-style');
        if (existing && existing.textContent === REJECT_REASON_CSS) return;
        const style = existing || document.createElement('style');
        style.id = 'md-reject-reason-style';
        style.textContent = REJECT_REASON_CSS;
        if (!existing) document.head.appendChild(style);
    };
    const REJECT_REASON_CSS = `
.md-reject-reason-body > :first-child { margin-top: 0; }
.md-reject-reason-body > :last-child { margin-bottom: 0; }
.md-reject-reason-body p { margin: 0 0 .6em; }
.md-reject-reason-body h1,.md-reject-reason-body h2,.md-reject-reason-body h3,
.md-reject-reason-body h4,.md-reject-reason-body h5,.md-reject-reason-body h6 { font-size: 15px; font-weight: 600; margin: .9em 0 .4em; color: inherit; }
.md-reject-reason-body ul,.md-reject-reason-body ol { margin: 0 0 .6em; padding-left: 1.5em; }
.md-reject-reason-body ul { list-style: disc; }
.md-reject-reason-body ol { list-style: decimal; }
.md-reject-reason-body li { margin: .15em 0; }
.md-reject-reason-body blockquote { margin: 0 0 .6em; padding: .4em .9em; border-left: 3px solid var(--md-primary,#1976d2); background: var(--md-hover-overlay,rgba(0,0,0,.04)); border-radius: 0 6px 6px 0; }
.md-reject-reason-body code { padding: .1em .35em; border-radius: 4px; background: var(--md-hover-overlay,rgba(0,0,0,.06)); font-family: ui-monospace,Menlo,Consolas,monospace; font-size: 12.5px; }
.md-reject-reason-body pre { margin: 0 0 .6em; padding: .7em .9em; border-radius: 8px; background: #0c0f14; color: #d7dee9; overflow-x: auto; }
.md-reject-reason-body pre code { padding: 0; background: transparent; color: inherit; }
.md-reject-reason-body table { border-collapse: collapse; margin: 0 0 .6em; font-size: 13px; }
.md-reject-reason-body th,.md-reject-reason-body td { border: 1px solid var(--md-divider,#e6edf5); padding: .3em .6em; }
.md-reject-reason-body th { background: var(--md-hover-overlay,rgba(0,0,0,.04)); font-weight: 600; }
.md-reject-reason-body hr { border: 0; border-top: 1px solid var(--md-divider,#e6edf5); margin: .8em 0; }
.md-reject-reason-body a { color: var(--md-primary,#1976d2); text-decoration: underline; text-underline-offset: 2px; }
.md-reject-reason { font-size: 14px; line-height: 1.75; word-break: break-word; color: var(--md-on-surface, rgba(0,0,0,.87)); }
.md-reject-reason__advice { display: flex; align-items: flex-start; gap: 8px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--md-divider,#e6edf5); color: var(--md-on-surface-med, rgba(0,0,0,.6)); font-size: 12.5px; line-height: 1.6; }
.md-reject-reason__advice .material-icons-outlined { flex: none; margin-top: 1px; font-size: 17px; }
.sd-callout .md-reject-reason-body { color: var(--md-on-surface, rgba(0,0,0,.87)); font-size: 13px; line-height: 1.7; }
.sd-callout .md-reject-reason__next { margin: 8px 0 0; font-size: 12.5px; }`;
    //弹窗里的审核意见提示块：意见是 Markdown（白名单净化后放进去），下面一行是下一步；返回给 renderMarkdown 的回调
    const reasonCallout = (dom, title, advice) => {
        ensureRejectReasonStyle();
        const body = $('<div class="md-reject-reason-body"></div>');
        const next = $('<p class="md-reject-reason__next"></p>').text(advice);
        const api = dialogApi();
        dom.empty().append(api && typeof api.callout === 'function'
            ? api.callout({tone: 'danger', icon: 'error_outline', title: title, body: [body[0], next[0]]})
            : $('<div class="sd-callout sd-callout--danger"></div>').append($('<strong></strong>').text(title), body, next));
        return html => body.html(html);
    };
    //表格里某个按钮对这一行可用时返回它（驳回原因弹窗底部的「重新提交」直接调这个按钮）
    const findAction = (title, row) => {
        if (!table || typeof table.getActions !== 'function') return null;
        return table.getActions().find(action => {
            if (!action.definition || action.definition.title !== title) return false;
            try {
                return action.show(row);
            } catch (error) {
                return false;
            }
        }) || null;
    };
    // 驳回原因弹窗：列表、卡片里只放入口，完整意见（可能多条、带格式）在弹窗里读；底部直接给出下一步
    const openRejectReason = row => {
        ensureRejectReasonStyle();
        const reason = String(row?.error_reason ?? '').trim();
        // 已上架 + 更新被驳回：驳回的是更新包，下一步是「更新插件」而不是「上传安装包」
        const isUpdateReject = Number(row?.status) === 1 && Number(row?.audit_review_status) === 3;
        const heading = isUpdateReject ? i18n('更新审核未通过') : i18n('审核未通过');
        const advice = isUpdateReject
            ? i18n('请按上述意见修改后再提交更新包；线上版本不受影响。')
            : i18n('请按上述意见修改后再提交，提交后将重新进入审核。');
        const next = findAction(isUpdateReject ? '更新插件' : '上传安装包', row);
        //等这个弹窗完全关掉再打开下一个（手机上两个底部面板不会抢同一条浏览记录）
        let pending = null;
        component.popup({
            submit: next ? (data, index) => {
                //手机：先把所有底部面板收掉、浏览记录退回去，再打开下一个面板
                const mobileApi = window.AdminMobile;
                if (mobileAdminEnabled() && mobileApi && typeof mobileApi.dismissAllThen === 'function') {
                    mobileApi.dismissAllThen(() => {
                        if (controllerActive && table) table.runAction(next.id, row);
                    });
                    return;
                }
                pending = next;
                layer.close(index);
            } : undefined,
            tab: [{
                name: `${util.icon('fa-duotone fa-regular fa-circle-xmark')} ${heading}`,
                form: [{
                    title: false,
                    name: 'reject_reason',
                    type: 'custom',
                    complete: (form, dom) => {
                        const body = $('<div class="md-reject-reason-body"></div>');
                        const tip = $('<div class="md-reject-reason__advice"><span class="material-icons-outlined" aria-hidden="true">tips_and_updates</span><span></span></div>');
                        tip.children().last().text(advice);
                        dom.empty().append($('<div class="md-reject-reason"></div>').append(body, tip));
                        //审核意见：marked 输出后再过白名单净化（sanitizeMarkdownHtml）
                        renderMarkdown(reason || i18n('审核未填写具体原因'), html => body.html(html));
                    }
                }]
            }],
            autoPosition: true,
            adaptiveHeight: true,
            maxmin: false,
            shadeClose: true,
            confirmText: next
                ? `${util.icon(isUpdateReject ? 'fa-duotone fa-regular fa-arrows-rotate' : 'fa-duotone fa-regular fa-cloud-arrow-up')} ${isUpdateReject ? i18n('更新插件') : i18n('重新提交审核')}`
                : undefined,
            renderComplete: (unique, index) => {
                const dialog = decorateDialog(index, unique, {icon: 'error_outline', tone: 'danger', title: heading, plugin: row, size: 'md', focus: false});
                if (dialog) dialog.secondary(i18n('关闭'));
            },
            end: () => {
                if (pending && controllerActive && table) table.runAction(pending.id, row);
            },
            width: '560px'
        });
    };
    const openExternal = value => {
        const url = normalizeHttpUrl(value);
        if (!url) return false;
        window.open(url.href, '_blank', 'noopener,noreferrer');
        return true;
    };
    const renderExternalLink = value => {
        const url = normalizeHttpUrl(value);
        return url ? `<a href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(value)}</a>` : escapeHtml(value || '-');
    };
    const renderPluginIdentity = item => {
        const icon = normalizeHttpUrl(item?.icon);
        const iconHtml = icon ? `<img src="${escapeHtml(icon.href)}" class="md-plugin__icon" alt="">` : '<span class="md-plugin__icon material-icons-outlined" aria-hidden="true">developer_mode</span>';
        return `<div class="md-plugin">${iconHtml}<span class="md-plugin__name">${renderStoreInlineHtml(item?.plugin_name || '')}</span></div>`;
    };
    table = new Table("/admin/api/app/developerPlugins", "#dev-plugin-table");
    //插件互动：每个插件名称下方显示评论、待处理、评分与未读，点开就是评论抽屉；商店不支持时整块不出现
    const social = window.StoreSocial && typeof window.StoreSocial.attach === 'function'
        ? window.StoreSocial.attach({scope: 'developer', table: table, host: '#dev-plugin-table', menu: row => phoneMenu(row)})
        : null;
    //手机：清单上方的收益、评论、AI 入口和应用自己的那一页由 js/mobile/developer.js 画；数据、请求和操作都还在这里
    const devRoot = document.getElementById('dev-center');
    const phone = devRoot && window.AdminMobile && AdminMobile.developer ? AdminMobile.developer.connect({
        root: devRoot,
        table: table,
        social: social,
        notices: opener => window.StoreSocial && window.StoreSocial.openNotices(opener),
        create: () => _Modal(),
        markdown: (text, done) => {
            ensureRejectReasonStyle();
            renderMarkdown(text, done);
        },
        demo: row => normalizeHttpUrl(row?.web_site)?.href || '',
        find: id => new Promise(resolve => util.post({
            url: '/admin/api/app/developerPlugins',
            data: {page: 1, limit: 200},
            loader: false,
            done: res => resolve((res?.data?.list || []).find(row => Number(row?.id) === id) || null),
            error: () => resolve(null),
            fail: () => resolve(null)
        }))
    }) : null;
    const phoneOn = () => phone && mobileAdminEnabled() ? phone : null;
    //手机上「评论」那一页的更多菜单
    const phoneMenu = row => {
        if (!row?.plugin_name || !table) return [];
        const titles = {'定价': 'tag', '上传安装包': 'upload', '更新插件': 'upload', '编辑简介': 'edit', '授权与私有': 'key', '查看演示': 'globe'};
        return Object.keys(titles).map(title => ({action: findAction(title, row), title: title})).filter(item => item.action).map(item => ({
            icon: titles[item.title],
            label: i18n(item.title),
            run: () => table && table.runAction(item.action.id, row)
        }));
    };
    //Tabs (devtabs.js): plugins / earnings / MCP. Without it every panel stays visible, one below another
    const tabs = window.StoreDevTabs && typeof window.StoreDevTabs.attach === 'function'
        ? window.StoreDevTabs.attach({root: '#dev-center', onLink: key => phone && phone.show(key === 'mcp' ? 'ai' : key)})
        : null;
    const openMcp = () => {
        if (tabs && tabs.select('mcp', {user: true, focus: true})) return;
        const card = document.getElementById('mcp-card');
        if (card) card.scrollIntoView({block: 'start', behavior: 'auto'});
    };
    //页面布局（页头、概况、状态胶囊、卡片视图）：devfront.js 在本文件之前加载；没加载到时就是原来的表格
    const front = window.StoreDevFront && typeof window.StoreDevFront.attach === 'function'
        ? window.StoreDevFront.attach({table: table, host: '#dev-plugin-table', social: social, create: () => _Modal(), ai: openMcp, phone: phone})
        : null;
    //Earnings & withdrawals (earnings.js, withdraw.js): attached to its tab panel after the service check
    let earnings = null;
    // 「查看原因」入口：表格行是动态渲染的，用委托绑定；按 data-id 从当前页数据里取整行
    $(document).off('click' + namespace, '.dev-reject-reason').on('click' + namespace, '.dev-reject-reason', function (e) {
        e.preventDefault();
        const id = String($(this).data('id'));
        const rows = (table && typeof table.getData === 'function') ? table.getData() : [];
        const row = rows.find(r => String(r.id) === id);
        if (row) openRejectReason(row);
    });
    const $StoreRoot = $('.store-content').first();
    const $StoreContent = $StoreRoot.parent();

    function showServiceState(type, title, copy, retry) {
        if (!controllerActive) return;
        const $container = $StoreRoot.find('#kt_content_container').first();
        if (!$container.length) return;

        $StoreContent.show();
        $container.children('.card, .dev-center').not('.admin-store-service-state').hide();
        if (mobileAdminEnabled()) {
            const ui = AdminMobile.ui;
            $container.children('.admin-store-service-state').remove();
            $container.prepend(ui.element('section', 'admin-store-service-state', type === 'loading'
                ? AdminMobile.market.waiting(title)
                : ui.group({rows: ui.empty({icon: 'cloud-off', title: i18n('加载失败'), detail: title, action: {label: i18n('重新加载'), run: retry}})})));
            return;
        }
        const loading = type === 'loading';
        const stateClass = loading ? '' : ' admin-mobile-load-state--error';
        const indicator = loading
            ? '<span class="admin-mobile-load-spinner" aria-hidden="true"></span>'
            : '<span class="material-icons-outlined" aria-hidden="true">cloud_off</span>';
        const button = typeof retry === 'function'
            ? '<button type="button" class="btn btn-light-primary admin-store-service-retry">' + i18n('重新加载') + '</button>'
            : '';
        let $state = $container.children('.admin-store-service-state').first();
        if (!$state.length) {
            $state = $('<section class="card mb-5 admin-store-service-state"></section>').prependTo($container);
        }
        $state.html(`<div class="card-body admin-mobile-load-state${stateClass}" role="${loading ? 'status' : 'alert'}" aria-live="polite">
            ${indicator}<strong>${escapeHtml(title)}</strong><small>${escapeHtml(copy)}</small>${button}
        </div>`).show();
        $state.find('.admin-store-service-retry')
            .off('click.mdStoreDeveloperRetry')
            .on('click.mdStoreDeveloperRetry', retry || $.noop);
    }

    function clearServiceState() {
        const $container = $StoreRoot.find('#kt_content_container').first();
        $container.children('.admin-store-service-state').remove();
        $container.children('.card, .dev-center').show();
    }

    //弹窗提交：同一个弹窗只提交一次；提交中主按钮转圈、不能再点（不再盖全屏加载层，弹窗里看得到进度）。
    //同一个插件的同一种提交在途时，重新打开的弹窗也不能再送一次（服务端打包没有锁）
    const inflight = new Set();
    const createSingleSubmit = (url, actionName, onDone) => {
        let submitting = false;
        return (data, index) => {
            if (!controllerActive) return;
            const key = url + '#' + String(data?.id ?? '');
            if (submitting || inflight.has(key)) {
                layer.msg(`${actionName}${i18n('正在提交，请勿重复操作')}`);
                return;
            }
            submitting = true;
            inflight.add(key);
            setDialogBusy(index, true);
            util.post({
                url: url,
                data: data,
                loader: !dialogApi(),
                done: res => {
                    inflight.delete(key);
                    if (!controllerActive) return;
                    if (index !== undefined && index !== null) layer.close(index);
                    message.success(res?.msg && res.msg !== 'success' ? (storePlainText(res.msg) || `${actionName}${i18n('成功')}`) : `${actionName}${i18n('成功')}`);
                    if (typeof onDone === 'function') onDone(res);
                },
                error: res => {
                    submitting = false;
                    inflight.delete(key);
                    setDialogBusy(index, false);
                    if (controllerActive) message.error(storePlainText(res?.msg) || `${actionName}${i18n('失败，请检查填写内容。')}`);
                },
                fail: () => {
                    submitting = false;
                    inflight.delete(key);
                    setDialogBusy(index, false);
                    if (controllerActive) message.error(`${i18n('网络异常，')}${actionName}${i18n('请求未完成。')}`);
                }
            });
        };
    };
    //会改变插件状态的提交（创建、传包、更新包）之后：刷新列表，概况和状态胶囊上的数量也重算
    const refreshAfterChange = () => {
        if (!controllerActive || !table) return;
        table.refresh();
        if (front) front.refreshCounts();
    };

    /**
     * 「服务端自动打包」说明块。
     *
     * 以前这里是一个必填的 zip 上传框，作者要自己压缩再传，翻车方式很多：
     * 忘了删 Config.php（等于把自己的密钥和启用状态发给所有买家）、
     * 把日志打进去、把插件文件夹本身也打进去、包内版本号和填的对不上被打回。
     * 现在默认由服务器从本机插件目录直接打，上传框降级成可选兜底。
     */
    const autoPackNotice = (dom, row, isUpdate) => {
        const dirMap = {0: 'app/Plugin/', 1: 'app/Pay/', 2: 'app/View/User/Theme/'};
        const dir = (dirMap[Number(row?.type)] || 'app/Plugin/') + (row?.plugin_key || '');
        const isTheme = Number(row?.type) === 2;

        const configLine = isTheme
            ? i18n('模版的 Config.php 是接口定义，会原样保留')
            : (isUpdate
                ? i18n('Config.php 整个剔除，不会覆盖用户站点的配置')
                : i18n('Config.php 清空为 return []; 不会带上本站密钥'));

        const settingLine = !isTheme ? '' : (isUpdate
            ? i18n('Setting.php 整个剔除，不会覆盖用户站点的模版设置')
            : i18n('Setting.php 原样打包，作为新站点的默认设置'));

        // 原本挂在「自带压缩包」上传框 tips 里的数据库说明；上传入口已移除，信息挪到这里
        const sqlLine = isUpdate
            ? i18n('需要改数据库时，把 update.sql 放在插件根目录（从最初版本累计、先检测再更改、不要写注释）')
            : i18n('需要建表时，把 install.sql 放在插件根目录（sql 文件中不要带注释）');

        const introLine = i18n('无需自己压缩，提交后直接从本机目录打包上传：');
        const rules = [settingLine, configLine, i18n('自动排除 runtime.log 等日志与运行态文件'), i18n('填写的版本号会写回插件的 Info，保证包内版本与提交一致'), sqlLine].filter(Boolean);
        //手机只留两行，其余收进「打包规则」
        if (phoneOn()) {
            const source = isUpdate
                ? i18n('从 {dir} 自动打包，不含 {file} 和日志').replace('{file}', isTheme ? 'Setting.php' : 'Config.php')
                : (isTheme ? i18n('从 {dir} 自动打包，不含日志') : i18n('从 {dir} 自动打包，包内 Config.php 为空，不含日志'));
            dom.empty().append(phoneOn().packing(
                [source.replace('{dir}', () => dir), isUpdate ? i18n('改数据库时附 update.sql') : i18n('建表时附 install.sql')],
                [introLine + dir].concat(rules)));
            return;
        }

        //目录名来自商店（插件标识），一律当文字放进去
        const intro = $('<p></p>').text(introLine).append($('<code></code>').text(dir));
        const list = $('<ul class="sd-checks"></ul>');
        rules.forEach(text => {
            const item = $('<li><span class="material-icons-outlined" aria-hidden="true">check</span><span></span></li>');
            item.children().last().text(text);
            list.append(item);
        });
        const api = dialogApi();
        if (api && typeof api.callout === 'function') {
            dom.empty().append(api.callout({tone: 'success', icon: 'inventory_2', title: i18n('服务器自动打包'), body: [intro[0], list[0]]}));
            return;
        }
        dom.empty().append($('<div class="sd-callout sd-callout--success"></div>')
            .append($('<strong class="sd-callout__title"></strong>').text(i18n('服务器自动打包')), intro, list));
    };

    //手机上要填的在前，打包说明放在最后
    const packField = (row, isUpdate) => ({
        title: false,
        name: 'auto_tips',
        type: 'custom',
        complete: (form, dom) => autoPackNotice(dom, row, isUpdate)
    });

    if (mobileAdminEnabled()) {
        showServiceState('loading', i18n('正在进入开发者中心'), i18n('正在核对账号权限并读取应用列表。'));
    } else {
        $StoreContent.hide();
    }

    //创建插件：分成「基本信息、售价与版本、介绍」三段；必填项和格式在弹窗里就地提示，长度规则和商店一致
    //（名称 4–32 字；标识 4–32 位、字母开头的字母数字下划线，商店会把首字母转大写；简介 255 字内、不收表情符号）。
    //商店创建时不收演示地址（一律存 "#"），这里就不再放这个栏位
    function _Modal() {
        component.popup({
            submit: createSingleSubmit('/admin/api/app/developerCreatePlugin', i18n('创建应用'), refreshAfterChange),
            tab: [
                {
                    name: `${util.icon("fa-duotone fa-regular fa-layer-plus")} ${i18n('创建插件')}`,
                    form: [
                        {
                            title: "插件图标",
                            name: "icon",
                            type: "image",
                            uploadUrl: '/admin/api/upload/send',
                            photoAlbumUrl: '/admin/api/upload/get',
                            placeholder: "120*120",
                            required: true,
                            width: 60
                        },
                        {
                            title: "插件名字",
                            name: "plugin_name",
                            required: true,
                            type: "input",
                            placeholder: "插件名称"
                        },
                        {
                            title: "插件标识",
                            name: "plugin_key",
                            required: true,
                            type: "input",
                            placeholder: "如 Invoice",
                            regex: {
                                value: '^[A-Za-z]+$',
                                message: i18n('插件标识仅支持英文字母')
                            }
                        },
                        {
                            title: "插件类型",
                            name: "type",
                            required: true,
                            type: "radio",
                            dict: "_store_plugin_type",
                            default: 0
                        },
                        {
                            title: "插件价格",
                            name: "price",
                            type: "input",
                            placeholder: "0"
                        },
                        {
                            title: "免费组",
                            name: "group",
                            type: "radio",
                            dict: [
                                {id: 0, name: "不启用"},
                                {id: 1, name: "专业版/企业版免费使用"},
                                {id: 2, name: "企业版免费使用"},
                            ],
                            default: 0
                        },
                        {
                            title: "版本号",
                            name: "version",
                            type: "input",
                            placeholder: "1.0.0",
                            required: true,
                            default: "1.0.0"
                        },
                        {
                            title: "插件简介",
                            name: "description",
                            type: "textarea",
                            placeholder: "一两句话说清楚插件能做什么",
                            required: true,
                            height: 96
                        },
                    ]
                },
            ],

            autoPosition: true,
            adaptiveHeight: true,
            maxmin: false,
            confirmText: confirmWord(`${util.icon("fa-duotone fa-regular fa-layer-plus")} ${i18n('创建插件')}`),
            renderComplete: (unique, index) => {
                const $form = $('.' + unique);
                $form.find('input[name="icon"]').attr({
                    inputmode: 'url',
                    autocomplete: 'off',
                    autocapitalize: 'none',
                    spellcheck: 'false',
                    maxlength: '2048'
                });
                $form.find('input[name="plugin_key"]').attr({
                    autocapitalize: 'none',
                    autocomplete: 'off',
                    spellcheck: 'false',
                    maxlength: '32'
                }).on('blur', function () {
                    //商店存的是首字母大写的标识，这里先转好，填的和存的、插件目录名才会一致
                    const text = this.value.trim();
                    if (text) this.value = text.charAt(0).toUpperCase() + text.slice(1);
                });
                $form.find('input[name="plugin_name"]').attr({autocomplete: 'off', maxlength: '32'});
                $form.find('input[name="version"]').attr({autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '32'});
                $form.find('input[name="price"]').attr({inputmode: 'decimal', autocomplete: 'off', maxlength: '16'});
                $form.find('textarea[name="description"]').attr('maxlength', '255');

                const dialog = decorateDialog(index, unique, {icon: 'add_box', title: i18n('创建插件'), size: 'lg', focus: 'plugin_name'});
                if (!dialog) return;
                dialog.section('icon', i18n('基本信息'));
                dialog.section('price', i18n('售价与版本'));
                //手机上简介自己的标题就在卡片上方，不再叠一层分区
                if (!phoneOn()) dialog.section('description', i18n('介绍'));
                dialog.help('plugin_key', i18n('4–32 位，英文字母开头，可用字母、数字、下划线；须和插件目录名一致'));
                dialog.help('price', i18n('单位为元，留空或填 0 即免费'));
                dialog.help('description', i18n('简介最多 255 个字'));
                dialog.validate([
                    {name: 'icon', check: value => String(value).trim() ? '' : i18n('请上传插件图标')},
                    {
                        name: 'plugin_name',
                        check: value => {
                            const length = textLength(String(value).trim());
                            if (!length) return i18n('请填写插件名称');
                            if (/[\u{10000}-\u{10FFFF}]/u.test(String(value))) return i18n('名称和简介不能包含表情符号');
                            return length >= 4 && length <= 32 ? '' : i18n('插件名称需为 4–32 个字');
                        }
                    },
                    {
                        name: 'plugin_key',
                        check: value => {
                            const text = String(value).trim();
                            if (!text) return i18n('请填写插件标识');
                            if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(text)) return i18n('插件标识需以英文字母开头，只能用字母、数字和下划线');
                            return text.length >= 4 && text.length <= 32 ? '' : i18n('插件标识需为 4–32 位');
                        }
                    },
                    {name: 'price', check: value => priceError(value, false)},
                    {name: 'version', check: value => String(value).trim() ? '' : i18n('请填写版本号')},
                    {
                        name: 'description',
                        check: value => {
                            const text = String(value).trim();
                            if (!text) return i18n('请填写插件简介');
                            if (/[\u{10000}-\u{10FFFF}]/u.test(text)) return i18n('名称和简介不能包含表情符号');
                            return textLength(text) <= 255 ? '' : i18n('简介最多 255 个字');
                        }
                    }
                ]);
            },
            width: "640px"
        });
    }

    const ensureDescriptionStyle = () => {
        if (document.getElementById('dev-desc-style')) return;
        const style = document.createElement('style');
        style.id = 'dev-desc-style';
        style.textContent = `
.dev-desc-foot{display:flex;align-items:flex-start;gap:12px;margin-top:8px;font-size:12px;line-height:1.6;color:var(--md-on-surface-med,rgba(0,0,0,.6))}
.dev-desc-tip{flex:1;min-width:0}
.dev-desc-count{flex:none;font-variant-numeric:tabular-nums}
.dev-desc-count.is-over{color:var(--md-error,#d32f2f);font-weight:700}`;
        document.head.appendChild(style);
    };

    //编辑简介：所有状态都能改；商店先做内容审核，没过或超过当天次数时原样显示商店给的原因
    function _EditDescription(row) {
        ensureDescriptionStyle();
        let submitting = false;
        let input = null;
        let counter = null;
        const sync = () => {
            if (!input || !counter) return;
            const length = textLength(normalizeDescription(input.value));
            counter.textContent = `${length}/${DESCRIPTION_MAX}`;
            counter.classList.toggle('is-over', length > DESCRIPTION_MAX);
        };
        component.popup({
            submit: (data, index) => {
                if (!controllerActive) return;
                if (submitting) {
                    layer.msg(i18n('正在保存，请稍候'));
                    return;
                }
                const text = normalizeDescription(data?.description);
                const length = textLength(text);
                if (length < 1) {
                    message.error(i18n('请输入简介'));
                    return;
                }
                if (length > DESCRIPTION_MAX) {
                    message.error(i18n('简介最多 255 个字'));
                    return;
                }
                submitting = true;
                setDialogBusy(index, true);
                util.post({
                    url: '/admin/api/app/developerDescriptionSet',
                    data: {id: row.id, description_b64: toBase64(text)},
                    loader: !dialogApi(),
                    done: res => {
                        submitting = false;
                        if (!controllerActive) return;
                        if (index !== undefined && index !== null) layer.close(index);
                        message.success(storePlainText(res?.msg) || i18n('简介已更新'));
                        const saved = typeof res?.data?.description === 'string' ? res.data.description : text;
                        if (!table || !table.updateRow(row, {description: saved})) table?.refresh();
                    },
                    error: res => {
                        submitting = false;
                        setDialogBusy(index, false);
                        if (controllerActive) message.error(storePlainText(res?.msg) || i18n('简介没有保存，请稍后重试'));
                    },
                    fail: () => {
                        submitting = false;
                        setDialogBusy(index, false);
                        if (controllerActive) message.error(i18n('网络异常，简介没有保存。'));
                    }
                });
            },
            tab: [
                {
                    name: `${util.icon("fa-duotone fa-regular fa-pen-to-square")} ${i18n('编辑简介')}`,
                    form: [
                        {
                            title: false,
                            name: "description",
                            type: "textarea",
                            height: 168,
                            default: String(row?.description ?? ''),
                            placeholder: "一两句话说清楚插件能做什么，可以换行"
                        }
                    ]
                }
            ],
            autoPosition: true,
            maxmin: false,
            height: "auto",
            confirmText: confirmWord(`${util.icon("fa-duotone fa-regular fa-floppy-disk")} ${i18n('保存简介')}`),
            renderComplete: (unique, index) => {
                const $area = $('.' + unique + ' textarea[name="description"]');
                input = $area.get(0) || null;
                if (!input) return;
                $area.attr({autocomplete: 'off', 'aria-describedby': unique + '-desc-tip'});
                const $foot = $(`<div class="dev-desc-foot" id="${unique}-desc-tip"><span class="dev-desc-tip"></span><span class="dev-desc-count" aria-live="polite"></span></div>`);
                $foot.find('.dev-desc-tip').text(i18n('最多 255 个字，可以换行；保存前商店会先审核内容。'));
                const $field = mobileAdminEnabled() ? $area.closest('.admin-mobile-field') : $area;
                ($field.length ? $field : $area).after($foot);
                counter = $foot.find('.dev-desc-count').get(0);
                $area.on('input', sync);
                sync();
                const dialog = decorateDialog(index, unique, {icon: 'edit_note', title: i18n('编辑简介'), plugin: row, size: 'md', focus: 'description'});
                if (dialog) {
                    dialog.validate([{
                        name: 'description',
                        check: value => {
                            const length = textLength(normalizeDescription(value));
                            if (length < 1) return i18n('请输入简介');
                            return length > DESCRIPTION_MAX ? i18n('简介最多 255 个字') : '';
                        }
                    }]);
                } else {
                    input.focus();
                    input.setSelectionRange(input.value.length, input.value.length);
                }
            },
            width: "560px"
        });
    }


    let mcpBusy = false;
    let mcpState = null;
    let mcpClient = 'claude-code';
    let mcpSnippets = {};
    let mcpHints = {};
    let mcpClaudeLink = '';

    //Claude 插件给的接入链接只认本站页面（服务端已经过滤过一次）
    const claudeLink = value => {
        const raw = String(value ?? '');
        if (!raw.startsWith('/') || raw.startsWith('//')) return '';
        try {
            const url = new URL(raw, window.location.origin);
            return url.origin === window.location.origin ? url.pathname + url.search + url.hash : '';
        } catch (error) {
            return '';
        }
    };

    // 客户端清单：id / 展示名 / 配置落点（代码窗标题栏展示）
    const MCP_CLIENTS = [
        {id: 'claude-code', name: 'Claude Code', file: 'Terminal'},
        {id: 'claude-desktop', name: 'Claude Desktop', file: 'claude_desktop_config.json'},
        {id: 'cursor', name: 'Cursor', file: '~/.cursor/mcp.json'},
        {id: 'cline', name: 'Cline', file: 'cline_mcp_settings.json'},
        {id: 'windsurf', name: 'Windsurf', file: '~/.codeium/windsurf/mcp_config.json'},
        {id: 'vscode', name: 'VS Code', file: '.vscode/mcp.json'},
        {id: 'codex', name: 'Codex', file: '~/.codex/config.toml'},
        {id: 'opencode', name: 'opencode', file: 'opencode.json'},
        {id: 'gemini-cli', name: 'Gemini CLI', file: '~/.gemini/settings.json'}
    ];

    function mcpCopyFallback(text, done) {
        const el = document.createElement('textarea');
        el.value = text;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.focus();
        el.select();
        try {
            document.execCommand('copy');
            done();
        } catch (e) {
            message.error(i18n('复制失败，请手动复制'));
        }
        document.body.removeChild(el);
    }

    function mcpCopy(text, btn) {
        if (!text) return;
        const done = () => {
            message.success(i18n('已复制'));
            // 按钮即时形变反馈：图标切成对勾，1.4s 后还原
            if (btn) {
                const $b = $(btn).addClass('copied');
                const $i = $b.find('i').first();
                const prev = $i.attr('class');
                $i.attr('class', 'fa-duotone fa-regular fa-check');
                setTimeout(() => {
                    if (!controllerActive) return;
                    $b.removeClass('copied');
                    $i.attr('class', prev);
                }, 1400);
            }
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(() => mcpCopyFallback(text, done));
        } else {
            mcpCopyFallback(text, done);
        }
    }

    // Claude Desktop / Codex 走 mcp-remote 桥接：mcp-remote 默认拒绝非本机明文 HTTP，http 站点要加 --allow-http。
    // 其余客户端原生支持 HTTP，直接 url+headers，无需 Node.js/桥接（各家字段名不同）。
    function buildMcpSnippets(url, key) {
        const isHttp = /^http:\/\//i.test(url);
        const remoteArgs = ['-y', 'mcp-remote', url];
        if (isHttp) remoteArgs.push('--allow-http');
        remoteArgs.push('--header', `X-Access-Key:${key}`);
        const headers = {'X-Access-Key': key};
        mcpSnippets = {
            'claude-code': `claude mcp add --transport http acg-faka ${url} --header "X-Access-Key: ${key}"`,
            'claude-desktop': JSON.stringify({mcpServers: {'acg-faka': {command: 'npx', args: remoteArgs}}}, null, 2),
            'cursor': JSON.stringify({mcpServers: {'acg-faka': {url: url, headers: headers}}}, null, 2),
            'cline': JSON.stringify({mcpServers: {'acg-faka': {type: 'streamableHttp', url: url, headers: headers}}}, null, 2),
            'windsurf': JSON.stringify({mcpServers: {'acg-faka': {serverUrl: url, headers: headers}}}, null, 2),
            'vscode': JSON.stringify({servers: {'acg-faka': {type: 'http', url: url, headers: headers}}}, null, 2),
            'codex': `[mcp_servers.acg-faka]\ncommand = "npx"\nargs = ${JSON.stringify(remoteArgs)}`,
            'opencode': JSON.stringify({'$schema': 'https://opencode.ai/config.json', mcp: {'acg-faka': {type: 'remote', url: url, enabled: true, headers: headers}}}, null, 2),
            'gemini-cli': JSON.stringify({mcpServers: {'acg-faka': {httpUrl: url, headers: headers}}}, null, 2)
        };
        const bridged = isHttp ? i18n('（明文 HTTP 已自动附带 --allow-http）') : '';
        mcpHints = {
            'claude-code': i18n('在终端运行这行命令，重启 Claude Code 后即可看到 acg-faka 工具。'),
            'claude-desktop': i18n('粘贴进 设置 → 开发者 → 编辑配置，保存后 Cmd+Q 完全退出并重新打开，需已安装 Node.js') + bridged,
            'cursor': i18n('保存到该文件（或项目内 .cursor/mcp.json），在 设置 → MCP 里确认开启即可。'),
            'cline': i18n('Cline 面板 → MCP Servers → Configure 打开该文件粘贴；type 必须是 streamableHttp。'),
            'windsurf': i18n('保存后在 Cascade 的 MCP 面板点刷新；注意字段名是 serverUrl。'),
            'vscode': i18n('保存到项目 .vscode/mcp.json，Copilot Chat 切到 Agent 模式即可使用。'),
            'codex': i18n('追加到该文件末尾，保存后重启 Codex，需已安装 Node.js') + bridged,
            'opencode': i18n('保存到项目 opencode.json 或 ~/.config/opencode/opencode.json，重启生效。'),
            'gemini-cli': i18n('合并进该文件的 mcpServers 字段，重启 Gemini CLI 生效。')
        };
    }

    function renderMcpKey() {
        const $key = $('#mcp-key');
        if (!$key.length) return;
        const hidden = $key.attr('data-hidden') !== '0';
        const key = String(mcpState?.access_key || '');
        $key.text(hidden ? '•'.repeat(Math.min(44, Math.max(24, key.length))) : key);
        $('#mcp-reveal i').attr('class', hidden ? 'fa-duotone fa-regular fa-eye' : 'fa-duotone fa-regular fa-eye-slash');
    }

    function renderMcpClients() {
        const $box = $('#mcp-clients');
        if (!$box.length) return;
        $box.empty();
        //一组切换按钮（aria-pressed），不用 tab 角色：手机端会把页面里的 tablist 当成页面标签页，挤掉「插件市场 / 开发者中心」
        MCP_CLIENTS.forEach(c => {
            $('<button type="button" class="mcp-client"></button>')
                .attr('data-client', c.id)
                .attr('aria-pressed', c.id === mcpClient ? 'true' : 'false')
                .toggleClass('active', c.id === mcpClient)
                .text(c.name)
                .appendTo($box);
        });
    }

    function updateMcpConfig() {
        const meta = MCP_CLIENTS.find(c => c.id === mcpClient) || MCP_CLIENTS[0];
        $('#mcp-config').text(mcpSnippets[mcpClient] || '');
        $('#mcp-config-file').text(meta.file);
        $('#mcp-config-hint').html(`${util.icon('fa-duotone fa-regular fa-circle-info')} ${escapeHtml(mcpHints[mcpClient] || '')}`);
    }

    //本站装了 Claude 插件才出现：没接入时一键接入，接入后直接打开；MCP 停用时提示先打开开关
    function renderMcpClaude(data) {
        const $row = $('#mcp-claude');
        if (!$row.length) return;
        const claude = data && data.claude && typeof data.claude === 'object' ? data.claude : null;
        mcpClaudeLink = claude && claude.installed ? claudeLink(claude.link) : '';
        if (!mcpClaudeLink) {
            $row.addClass('d-none');
            return;
        }
        const connected = Boolean(claude.connected);
        const paused = Boolean(data.configured) && !data.enabled;
        $row.removeClass('d-none').toggleClass('is-connected', connected).toggleClass('is-paused', paused);
        $('#mcp-claude-state').toggleClass('d-none', !connected);
        $('#mcp-claude-sub').text(paused
            ? i18n('MCP 接口已停用，打开右上角的开关后 Claude 才能调用')
            : (connected ? i18n('在 Claude 里直接开发、上架与管理插件') : i18n('接入后在 Claude 里直接开发、上架与管理插件，无需复制配置')));
        $('#mcp-claude-go-text').text(connected ? i18n('打开 Claude') : i18n('一键接入 Claude 插件'));
    }

    //手机的「AI 接入」页和上面的卡片用同一份状态、同一批操作
    function syncPhoneAi() {
        if (!phone || !controllerActive) return;
        const data = mcpState;
        const client = MCP_CLIENTS.find(item => item.id === mcpClient) || MCP_CLIENTS[0];
        const link = claudeLink(mcpClaudeLink);
        phone.ai(data ? {
            configured: Boolean(data.configured),
            enabled: Boolean(data.enabled),
            https: Boolean(data.https),
            url: String(data.url || ''),
            key: String(data.access_key || ''),
            clients: MCP_CLIENTS,
            client: client,
            snippet: mcpSnippets[client.id] || '',
            hint: mcpHints[client.id] || '',
            claude: link ? {connected: Boolean(data.claude?.connected), open: () => window.location.assign(link)} : null,
            choose: id => {
                mcpClient = id;
                renderMcpClients();
                updateMcpConfig();
                syncPhoneAi();
            },
            toggle: () => $('#mcp-toggle').trigger('click'),
            reset: () => $('#mcp-reset').trigger('click'),
            generate: () => $('#mcp-generate').trigger('click')
        } : null);
    }

    function renderMcp(data) {
        if (!controllerActive || !data) return;
        const $card = $('#mcp-card');
        if (!$card.length) return;
        //服务端拼的网址取自 Host 头，反向代理常把非标准端口丢掉（例如开发站 :1000），
        //所以协议、域名、端口一律用浏览器当前这个后台的实际网址，只沿用服务端给的路径
        if (data && data.url) {
            try {
                data.url = window.location.origin + new URL(String(data.url), window.location.origin).pathname;
            } catch (e) {
            }
        }
        mcpState = data;
        $card.show();
        if (front) front.ai({configured: Boolean(data.configured), enabled: Boolean(data.enabled)});
        if (tabs) {
            const tone = !data.configured ? 'none' : (data.enabled ? 'on' : 'off');
            tabs.available('mcp', true);
            tabs.status('mcp', tone, tone === 'on' ? i18n('运行中') : (tone === 'off' ? i18n('已停用') : i18n('未配置')));
        }
        renderMcpClaude(data);
        const configured = Boolean(data.configured);
        $('#mcp-unconfigured').toggleClass('d-none', configured);
        $('#mcp-configured').toggleClass('d-none', !configured);
        $('#mcp-https-warn').toggleClass('d-none', Boolean(data.https));
        $('#mcp-toggle').toggleClass('d-none', !configured).attr('aria-checked', data.enabled ? 'true' : 'false');

        const $status = $('#mcp-status');
        $status.removeClass('mcp-status--on');
        if (!configured) {
            $('#mcp-status-text').text(i18n('未配置'));
        } else if (data.enabled) {
            $status.addClass('mcp-status--on');
            $('#mcp-status-text').text(i18n('运行中'));
        } else {
            $('#mcp-status-text').text(i18n('已停用'));
        }

        if (configured) {
            buildMcpSnippets(String(data.url || ''), String(data.access_key || ''));
            renderMcpClients();
            updateMcpConfig();
            $('#mcp-url').text(String(data.url || ''));
            renderMcpKey();
        }
        syncPhoneAi();
    }

    function mcpUnavailable() {
        if (!controllerActive) return;
        $('#mcp-card').hide();
        if (front) front.ai(null);
        if (tabs) tabs.available('mcp', false);
        syncPhoneAi();
    }

    function loadMcp() {
        util.post({
            url: '/admin/api/mcp/info',
            loader: false,
            done: res => res?.data ? renderMcp(res.data) : mcpUnavailable(),
            error: mcpUnavailable,
            fail: mcpUnavailable
        });
    }

    function mcpAction(url) {
        if (mcpBusy) return;
        mcpBusy = true;
        util.post({
            url: url,
            done: res => {
                mcpBusy = false;
                if (!controllerActive) return;
                message.success(storePlainText(res?.msg) || i18n('操作成功'));
                renderMcp(res?.data);
            },
            error: res => {
                mcpBusy = false;
                if (controllerActive) message.error(storePlainText(res?.msg) || i18n('操作失败'));
                syncPhoneAi();
            },
            fail: () => {
                mcpBusy = false;
                if (controllerActive) message.error(i18n('网络异常，请求未完成。'));
                syncPhoneAi();
            }
        });
    }

    function initMcp() {
        const $card = $('#mcp-card');
        if (!$card.length) {
            if (tabs) tabs.available('mcp', false);
            return;
        }
        $card.show().off(namespace);
        $card.on('click' + namespace, '.mcp-client', function () {
            mcpClient = String($(this).data('client'));
            $('#mcp-clients .mcp-client').removeClass('active').attr('aria-pressed', 'false');
            $(this).addClass('active').attr('aria-pressed', 'true');
            updateMcpConfig();
        });
        $card.on('click' + namespace, '[data-copy]', function () {
            const kind = $(this).data('copy');
            const text = kind === 'config' ? (mcpSnippets[mcpClient] || '')
                : kind === 'url' ? String(mcpState?.url || '')
                    : String(mcpState?.access_key || '');
            mcpCopy(text, this);
        });
        $card.on('click' + namespace, '#mcp-reveal', function () {
            const $key = $('#mcp-key');
            $key.attr('data-hidden', $key.attr('data-hidden') !== '0' ? '0' : '1');
            renderMcpKey();
        });
        $card.on('click' + namespace, '#mcp-generate, #mcp-reset', function () {
            const isReset = this.id === 'mcp-reset';
            confirmAsk(isReset ? {
                title: i18n('重置访问秘钥'),
                text: i18n('旧秘钥会立即失效，已接入的 AI 工具需要重新配置。'),
                confirmText: i18n('重置秘钥'),
                icon: 'key',
                danger: true
            } : {
                title: i18n('生成访问秘钥'),
                text: i18n('生成后，按下方的步骤把配置复制到 AI 工具里即可。'),
                confirmText: i18n('生成访问秘钥'),
                icon: 'key'
            }).then(ok => {
                if (ok && controllerActive) mcpAction('/admin/api/mcp/reset');
            });
        });
        $card.on('click' + namespace, '#mcp-toggle', function () {
            mcpAction('/admin/api/mcp/toggle');
        });
        //Claude 是独立的全屏页面：整页跳转，不走 pjax
        $card.on('click' + namespace, '#mcp-claude-go', function () {
            const link = claudeLink(mcpClaudeLink);
            if (link) window.location.assign(link);
        });
        loadMcp();
    }

    //整页打开后台时右上角的商店账户（global.js）已经取过 /admin/api/app/service，结果在 window.__acgStoreService：
    //页面打开一分钟内（多半是 pjax 点进来）直接拿来用，不用再等一次；没有（未登录、还没取到、太久以前取的）就照旧自己取
    const requestService = handlers => {
        const shell = window.__acgStoreService;
        if (shell && typeof shell === 'object' && Number(shell.id) > 0 && performance.now() < 60000) {
            Promise.resolve().then(() => handlers.done({code: 200, data: shell}));
            return;
        }
        util.post(Object.assign({url: "/admin/api/app/service", loader: false}, handlers));
    };
    requestService({
        done: res => {
            if (!controllerActive) return;
            if (res?.data?.id <= 0 || res?.data?.developer == 0) {
                window.location.href = "/admin/store/home";
                return;
            }

            clearServiceState();
            $StoreContent.show();
            initMcp();
            table.setColumns([
                {
                    field: 'plugin_name', title: '应用名称', formatter: function (val, item) {
                        return renderPluginIdentity(item) + (social ? social.meta(item) : '');
                    }
                }
                ,
                {
                    field: 'plugin_key', title: '标识', formatter: value => escapeHtml(value || '-')
                }
                ,
                {
                    field: 'type', title: '类型', dict: '_store_plugin_type'
                }
                ,
                {
                    field: 'description', title: '简介', formatter: value => renderStoreInlineHtml(value || '-')
                },
                {
                    field: 'web_site', title: '演示地址', formatter: renderExternalLink
                },
                {
                    field: 'version', title: '版本', formatter: function (val, item) {
                        return '<span class="a-badge a-badge-secondary">' + escapeHtml(item?.version || '-') + '</span>';
                    }
                },
                {
                    field: 'price', title: '市场售价', formatter: function (val, item) {
                        if (item.price == 0) {
                            return format.badge(`${i18n('免费')}`, "a-badge-success");
                        }

                        let html = " <span class='a-badge a-badge-danger'>￥" + escapeHtml(item.price) + "</span> ";
                        //标价超过 9999 又给企业版用的，买家那边看不到价格，只显示「企业版专享」：作者这里照样看得到自己的定价，旁边注明
                        if (item.price > 9999 && (item.group == 1 || item.group == 2)) {
                            html += format.badge(`<i class="fa-duotone fa-regular fa-crown"></i> ${i18n('企业版专享')}`, "a-badge-warning");
                            return `<span class="a-badge-group nowrap">${html}</span>`;
                        }
                        if (item.group == 1) {
                            html += format.badge(`${i18n('专业版免费')}`, "a-badge-primary");
                            html += format.badge(`${i18n('企业版免费')}`, "a-badge-success");
                        }

                        if (item.group == 2) {
                            html += format.badge(`${i18n('企业版免费')}`, "a-badge-success");
                        }
                        return `<span class="a-badge-group nowrap">${html}</span>`;
                    }
                },
                {
                    // 不能同时写 dict 和 formatter：table.js 检测到 dict 会用自己的渲染器覆盖 formatter。
                    // 这里手动查同一份字典，好在驳回态下挂一个「查看原因」入口——
                    // 完整审核意见（多条、带 Markdown 格式）在弹窗里读，表格保持整洁。
                    field: 'status', title: '状态',
                    formatter: function (val, item) {
                        const badge = _Dict.result("_developer_plugin_status", val);
                        let html = badge !== undefined ? badge : escapeHtml(val);
                        // 单独成行 + 自身不折断：状态列很窄，跟徽标挤在一行会被从词中间断开
                        const reasonLink = `<div class="mt-1"><a href="#" data-acg-noop class="dev-reject-reason text-danger" data-id="${escapeHtml(item.id)}" style="font-size:12px;white-space:nowrap;">`
                            + `<i class="fa-duotone fa-regular fa-circle-info me-1"></i>${i18n('查看原因')}</a></div>`;
                        if (val == 2) {
                            html += reasonLink;
                        }
                        // audit_review_status 是全局审核状态：首次上架和更新包共用一个字段。
                        // 只有已上架(status=1)时它才表示"更新包"的审核进度，其它状态下与 status 同义，不重复展示。
                        if (val == 1) {
                            const review = Number(item.audit_review_status ?? 0);
                            if (review === 1) {
                                html += `<div class="mt-1">${format.badge(`${util.icon('fa-duotone fa-regular fa-hourglass-half')} ${i18n('更新审核中')}`, 'a-badge-warning')}</div>`;
                            } else if (review === 3) {
                                html += `<div class="mt-1">${format.badge(`${util.icon('fa-duotone fa-regular fa-circle-xmark')} ${i18n('更新被驳回')}`, 'a-badge-danger')}</div>` + reasonLink;
                            }
                            // review=2(更新已通过) 已合并进线上版本，无需额外标记；review=0 表示没有待审更新
                        }
                        return html;
                    }
                },
                {

                    field: 'operation', title: '', type: 'button', buttons: [
                        {
                            icon: 'fa-duotone fa-regular fa-circle-dollar',
                            title: "定价",
                            // 商店端 priceSet 不限制状态；驳回态也常需要顺手调价再重交
                            show: item => true,
                            class: "text-success",
                            click: (event, value, row, index) => {
                                component.popup({
                                    submit: createSingleSubmit('/admin/api/app/developerPluginPriceSet', i18n('更新定价'), () => table.refresh()),
                                    tab: [
                                        {
                                            name: `${util.icon("fa-duotone fa-regular fa-circle-dollar")} ${i18n('市场定价')}`,
                                            form: [
                                                {
                                                    title: "市场售价",
                                                    name: "price",
                                                    type: "input",
                                                    placeholder: "0",
                                                    required: true
                                                }
                                            ]
                                        },

                                    ],
                                    assign: row,
                                    autoPosition: true,
                                    maxmin: false,
                                    height: "auto",
                                    confirmText: confirmWord(`${util.icon('fa-duotone fa-regular fa-floppy-disk')} ${i18n('保存定价')}`),
                                    renderComplete: (unique, index) => {
                                        $('.' + unique + ' input[name="price"]').attr({
                                            inputmode: 'decimal',
                                            autocomplete: 'off',
                                            maxlength: '16'
                                        });
                                        const dialog = decorateDialog(index, unique, {icon: 'sell', title: i18n('市场定价'), plugin: row, size: 'sm', focus: 'price'});
                                        if (!dialog) return;
                                        //企业版能用的插件标价超过 9999 时，买家看到的是「企业版专享」（主人 12-16 定）
                                        dialog.help('price', [1, 2].includes(Number(row.group))
                                            ? i18n('单位为元，填 0 即免费；超过 9999 时商店显示为「企业版专享」')
                                            : i18n('单位为元，填 0 即免费'));
                                        dialog.validate([{name: 'price', check: value => priceError(value, true)}]);
                                    },
                                    width: "440px"
                                });
                            }
                        },
                        {
                            icon: 'fa-duotone fa-regular fa-cloud-arrow-up',
                            title: "上传安装包",
                            // 0=开发中 2=审核驳回：驳回后改好了必须能重交，否则插件成死局，
                            // 开发者只能删掉重建（plugin_key 还会被旧记录占着）。商店端 createKit 已放行 [0,2]
                            show: item => item.status == 0 || item.status == 2,
                            class: "text-primary",
                            click: (event, value, row, index) => {
                                const resubmit = row.status == 2;
                                const actionTitle = resubmit ? i18n('重新提交审核') : i18n('上传安装包');
                                component.popup({
                                    submit: createSingleSubmit('/admin/api/app/developerCreateKit', actionTitle, refreshAfterChange),
                                    tab: [
                                        {
                                            name: `${util.icon("fa-duotone fa-regular fa-cloud-arrow-up")} ${actionTitle}`,
                                            form: [
                                                {
                                                    title: false,
                                                    name: "reject_reason",
                                                    type: "custom",
                                                    hide: !resubmit,
                                                    complete: (form, dom) => {
                                                        if (!resubmit) return;
                                                        renderMarkdown(row.error_reason || i18n('未填写原因'),
                                                            reasonCallout(dom, i18n('上次审核未通过'), i18n('请按上述意见修改后再提交，提交后将重新进入审核。')));
                                                    }
                                                },
                                                ...(phoneOn() ? [] : [packField(row, false)]),
                                                {
                                                    title: "版本号",
                                                    name: "version",
                                                    type: "input",
                                                    default: row?.version || "",
                                                    placeholder: "如 1.0.0"
                                                },
                                                ...(phoneOn() ? [packField(row, false)] : []),
                                            ]
                                        },

                                    ],
                                    assign: row,
                                    autoPosition: true,
                                    adaptiveHeight: true,
                                    maxmin: false,
                                    confirmText: confirmWord(`${util.icon("fa-duotone fa-regular fa-cloud-arrow-up")} ${i18n('提交审核')}`),
                                    renderComplete: (unique, index) => {
                                        $('.' + unique + ' input[name="version"]').attr({
                                            autocapitalize: 'none',
                                            autocomplete: 'off',
                                            spellcheck: 'false',
                                            maxlength: '32'
                                        });
                                        const dialog = decorateDialog(index, unique, {icon: resubmit ? 'restart_alt' : 'cloud_upload', title: actionTitle, plugin: row, size: 'md', focus: 'version'});
                                        if (dialog) dialog.validate([{name: 'version', check: value => versionError(value, false)}]);
                                    },
                                    width: "560px"
                                });
                            }
                        },
                        {
                            icon: 'fa-duotone fa-regular fa-arrows-rotate',
                            title: "更新插件",
                            show: item => item.status == 1,
                            class: "text-primary",
                            click: (event, value, row, index) => {
                                const review = Number(row?.audit_review_status ?? 0);
                                component.popup({
                                    submit: createSingleSubmit('/admin/api/app/developerUpdatePlugin', i18n('上传更新包'), refreshAfterChange),
                                    tab: [
                                        {
                                            name: `${util.icon("fa-duotone fa-regular fa-cloud-arrow-up")} ${i18n('上传更新包')}`,
                                            form: [
                                                {
                                                    // 更新包审核状态提示：驳回时给出原因(Markdown)，审核中提醒再交会覆盖待审版本
                                                    title: false,
                                                    name: "review_notice",
                                                    type: "custom",
                                                    hide: review !== 1 && review !== 3,
                                                    complete: (form, dom) => {
                                                        if (review === 3) {
                                                            renderMarkdown(row.error_reason || i18n('未填写原因'),
                                                                reasonCallout(dom, i18n('上次更新审核未通过'), i18n('请按上述意见修改后再提交更新包；线上版本不受影响。')));
                                                        } else if (review === 1) {
                                                            const api = dialogApi();
                                                            const title = i18n('已有更新包正在审核中');
                                                            const text = i18n('现在再提交会覆盖待审的版本并重新排队；无需修改请等待审核结果。');
                                                            dom.empty().append(api && typeof api.callout === 'function'
                                                                ? api.callout({tone: 'warning', icon: 'hourglass_top', title: title, body: text})
                                                                : $('<div class="sd-callout sd-callout--warning"></div>').append($('<strong></strong>').text(title), $('<p></p>').text(text)));
                                                        }
                                                    }
                                                },
                                                ...(phoneOn() ? [] : [packField(row, true)]),
                                                {
                                                    title: "版本号",
                                                    name: "audit_version",
                                                    type: "input",
                                                    default: row?.version || "",
                                                    placeholder: "如 1.0.4",
                                                    required: true
                                                },
                                                {
                                                    title: "更新内容",
                                                    name: "audit_update_content",
                                                    type: "textarea",
                                                    height: 160,
                                                    placeholder: phoneOn() ? "必填" : "必填，否则会导致插件无法更新",
                                                    required: true
                                                },
                                                ...(phoneOn() ? [packField(row, true)] : []),
                                            ]
                                        },
                                    ],

                                    assign: row,
                                    autoPosition: true,
                                    adaptiveHeight: true,
                                    maxmin: false,
                                    confirmText: confirmWord(`${util.icon("fa-duotone fa-regular fa-cloud-arrow-up")} ${i18n('提交审核')}`),
                                    renderComplete: (unique, index) => {
                                        $('.' + unique + ' input[name="audit_version"]').attr({
                                            autocapitalize: 'none',
                                            autocomplete: 'off',
                                            spellcheck: 'false',
                                            maxlength: '32'
                                        });
                                        const dialog = decorateDialog(index, unique, {icon: 'upgrade', title: i18n('上传更新包'), plugin: row, size: 'lg', focus: 'audit_version'});
                                        if (dialog) {
                                            dialog.validate([
                                                {name: 'audit_version', check: value => versionError(value, true)},
                                                {name: 'audit_update_content', check: value => String(value).trim() ? '' : i18n('请填写更新内容')}
                                            ]);
                                        }
                                    },
                                    width: "620px"
                                });
                            }
                        },
                        {
                            icon: 'fa-duotone fa-regular fa-earth-asia text-primary',
                            class: 'admin-mobile-operation-only text-primary',
                            title: '查看演示',
                            show: row => mobileAdminEnabled() && Boolean(row.web_site) && row.web_site !== '#',
                            click: (event, value, row) => openExternal(row.web_site)
                        },
                        {
                            //必须排在最后：手机端按位置（operation:N）认操作，插在前面会把「查看演示」挤错位
                            //商店确认支持之前先藏着（ss-op），确认不支持就不再渲染
                            icon: 'fa-duotone fa-regular fa-comment',
                            title: '评论',
                            class: 'text-primary ss-op',
                            show: () => Boolean(social) && social.available() !== false,
                            click: (event, value, row) => social && social.open(row, event?.currentTarget)
                        },
                        {
                            //同样按位置认（operation:5），新按钮只能往后加
                            icon: 'fa-duotone fa-regular fa-pen-to-square',
                            title: '编辑简介',
                            class: 'text-primary',
                            show: () => true,
                            click: (event, value, row) => _EditDescription(row)
                        },
                        {
                            //手动授权、授权记录与私有模式（grants.js），同样按位置认（operation:6）
                            icon: 'fa-duotone fa-regular fa-key',
                            title: '授权与私有',
                            class: 'text-primary',
                            show: () => Boolean(window.StoreGrants),
                            click: (event, value, row) => window.StoreGrants && window.StoreGrants.open(row, {social: social, phone: phoneOn()})
                        },
                        {
                            //手机点一下清单打开的那一页（operation:7）
                            icon: 'fa-duotone fa-regular fa-circle-info',
                            class: 'admin-mobile-operation-only text-primary',
                            title: '详情',
                            show: () => Boolean(phoneOn()),
                            click: (event, value, row) => phone.open(row)
                        }
                    ]
                }
            ]);

            // 开发者中心列表搜索。接口收的是裸参数名（keyword/status/type/audit_review_status），
            // 不是本项目常见的 search-/equal- 前缀写法，所以这里直接用字段本名。
            table.setSearch([
                {
                    title: "关键字",
                    name: "keyword",
                    type: "input",
                    placeholder: "纯英文数字按标识搜索，否则按应用名称搜索"
                },
                //电脑上这两个下拉框由状态胶囊（devfront.js）代填，界面上藏起来；手机的筛选面板照常显示
                {title: "上架状态", name: "status", type: "select", dict: "_developer_plugin_status"},
                //电脑上和插件市场的下拉框一样，选完立刻生效；手机的筛选面板要按「应用」才生效，这里不抢先提交
                {
                    title: "插件类型", name: "type", type: "select", dict: "_store_plugin_type",
                    change: search => {
                        if (!mobileAdminEnabled()) search.submit();
                    }
                },
                {title: "更新审核状态", name: "audit_review_status", type: "select", dict: "_developer_plugin_audit_review_status"}
            ]);

            table.setPagination(20, [20, 50, 100, 200]);
            if (social) {
                table.onResponse(res => social.loaded(res));
                table.onComplete(() => social.painted());
            }
            //卡片视图、状态胶囊跟着表格每次画完一起更新
            if (front) table.onComplete(() => front.painted());
            if (phone) {
                table.onComplete(() => phone.painted());
                if (social) social.subscribe(() => phone.painted());
            }
            table.render();
            if (front) front.mount();
            //After the first load, a search or reload of the plugin list while another tab is open
            //(mobile search bar, create dialog) brings the list to the front
            let listLoaded = false;
            if (tabs) table.$table.on('admin:table:ready' + namespace + ' admin:table:update' + namespace, event => {
                const detail = event && (event.detail || (event.originalEvent && event.originalEvent.detail));
                const status = detail && detail.snapshot && detail.snapshot.status ? detail.snapshot.status.status : '';
                if (status === 'success' || status === 'error') listLoaded = true;
                else if (status === 'loading' && listLoaded && tabs.current() !== 'plugins') tabs.select('plugins', {user: true});
            });
            //Old stores without the withdrawal APIs: no card and no tab
            const earningsPanel = document.getElementById('dev-panel-earnings');
            if (earningsPanel && window.StoreEarnings && typeof window.StoreEarnings.attach === 'function') {
                earnings = window.StoreEarnings.attach({
                    host: earningsPanel,
                    phone: phone,
                    onState: (state, info) => {
                        if (!tabs || !controllerActive) return;
                        tabs.available('earnings', state !== 'unavailable');
                        const active = state === 'ready' && info && info.active ? info.active : null;
                        tabs.status('earnings', active ? 'wait' : null, active ? (active.status === 'processing' ? i18n('提现处理中') : i18n('提现待审核')) : '');
                    }
                });
            } else if (tabs) {
                tabs.available('earnings', false);
            }

            $('.developerCreatePlugin').off(namespace).on('click' + namespace, () => {
                _Modal();
            });
        },
        error: () => {
            if (!controllerActive) return;
            window.location.href = "/admin/store/home";
        },
        fail: () => {
            if (!controllerActive) return;
            showServiceState(
                'error',
                i18n('开发者中心暂时无法连接'),
                i18n('网络请求未完成，账号权限和应用数据都没有改变。'),
                () => window.location.reload()
            );
        }
    });

    function destroy() {
        if (!controllerActive) return;
        controllerActive = false;
        $('.developerCreatePlugin').off(namespace);
        $('#mcp-card').off(namespace);
        $('.admin-store-service-retry').off('click.mdStoreDeveloperRetry');
        $(document).off('click' + namespace, '.dev-reject-reason');
        $(document).off('pjax:beforeReplace' + namespace);
        if (window.StoreGrants && typeof window.StoreGrants.close === 'function') window.StoreGrants.close();
        if (earnings) earnings.destroy();
        earnings = null;
        if (window.StoreWithdraw && typeof window.StoreWithdraw.close === 'function') window.StoreWithdraw.close();
        if (window.StoreDialog && typeof window.StoreDialog.dispose === 'function') window.StoreDialog.dispose();
        if (front) front.destroy();
        if (phone) phone.destroy();
        if (tabs) tabs.destroy();
        if (social) social.destroy();
        if (table && table.$table) table.$table.off(namespace);
        if (table && !table.isDestroyed && typeof table.destroy === 'function') table.destroy();
        table = null;
        if (window.__mdStoreDeveloperDestroy === destroy) delete window.__mdStoreDeveloperDestroy;
    }

    window.__mdStoreDeveloperDestroy = destroy;
    $(document).off('pjax:beforeReplace' + namespace).one('pjax:beforeReplace' + namespace, destroy);
}();
