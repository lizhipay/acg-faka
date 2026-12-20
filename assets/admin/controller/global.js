!function () {
    let _LatestVersion, _LocalVersion, _IsLatestVersion;

    function _LoadStoreUserInfo() {
        util.post({
            url: "/admin/api/app/service",
            loader: false,
            error: false,
            fail: false,
            done: res => {
                const $StoreText = $(`.store-text`);

                if (res?.data?.id <= 0) {
                    return;
                }


                let html = format.badge(`<i class="fa-duotone fa-regular fa-user"></i> ${res.data.username}`, 'a-badge-light edit-store-user');

                if (res.data.level === 0) {
                    html += format.badge(`<i class="fa-duotone fa-regular fa-crown"></i> ${i18n('專業版')}`, 'a-badge a-badge-primary hide-mobile store-level-badge');
                }

                if (res.data.level === 1) {
                    html += format.badge(`<i class="fa-duotone fa-regular fa-crown"></i> ${i18n('企業版')}`, 'a-badge a-badge-success store-level-badge');
                }

                if (res.data.developer == 1) {
                    html += format.badge(`<span class="material-icons-outlined md-top-pill__icon" aria-hidden="true">terminal</span> ${i18n('開發者')}`, 'a-badge a-badge-success hide-mobile store-dev-badge');
                    html += format.badge(`<span class="material-icons-outlined md-top-pill__icon" aria-hidden="true">account_balance_wallet</span> ${res.data.balance}`, 'a-badge a-badge-warning hide-mobile store-balance-badge');
                }

                $StoreText.html(format.badgeGroup(html));

                const openPasswordPopup = () => {
                    component.popup({
                        submit: '/admin/api/app/editPassword',
                        tab: [
                            {
                                name: `<i class="fa-duotone fa-regular fa-user-pen"></i> ${i18n('修改应用商店账户密码')}`,
                                form: [
                                    {
                                        title: false,
                                        name: "tips_page",
                                        type: "custom",
                                        complete: (form, dom) => {
                                            dom.html(`<div class="">
                  <div class="alert alert-warning d-flex align-items-center" role="alert">
                    <p class="mb-0">
                    <i class="fa-duotone fa-regular fa-circle-exclamation"></i> ${i18n('旧密码输入错误超过')}10${i18n('次，将会永久封禁账户，请慎重操作。')}
                    </p>
                  </div>`);
                                        }
                                    },
                                    {title: "旧密码", name: "old_password", type: "password", placeholder: "请输入旧密码"},
                                    {
                                        title: "新密码",
                                        name: "new_password",
                                        type: "input",
                                        placeholder: "6位字符以上"
                                    },
                                    {
                                        title: "踢除其他登录",
                                        name: "kick",
                                        tips: "如果开启此功能，当您修改密码时，所有已登录服务器将被强制下线，必须使用新密码重新登录。建议仅在账号可能被他人盗用时使用，平时无需勾选。",
                                        type: "switch",
                                        placeholder: "踢掉所有已登录服务器|保持现状"
                                    },
                                ]
                            }
                        ],
                        autoPosition: true,
                        height: "auto",
                        maxmin: false,
                        confirmText: `${util.icon("fa-duotone fa-regular fa-rotate")} ${i18n('确认修改')}`,
                        width: "320px"
                    });
                };

                //店铺账号模块（assets/admin/js/store-account）接管用户名标签：头像、未读红点、企业版/开发者标记、账号面板，
                //并移除上面带 store-*-badge 的等级、开发者、余额标签（余额改在账号面板里显示）；模块没载入时这些标签和旧的改密码弹窗照旧
                window.__acgStoreService = res.data;
                window.__acgStorePasswordPopup = openPasswordPopup;
                if (window.StoreAccount && typeof window.StoreAccount.mount === 'function') {
                    window.StoreAccount.mount(res.data);
                } else {
                    $(`.edit-store-user`).click(openPasswordPopup);
                }
            }
        });
    }

    function _HandleUpdate(isUpdate) {
        component.popup({
            submit: isUpdate ? () => {
                util.post("/admin/api/app/update", () => {
                    message.success("更新已完成");
                    setTimeout(() => {
                        window.location.reload();
                    }, 1500);
                });
            } : false,
            confirmText: `<i class="fa-duotone fa-regular fa-arrows-rotate"></i>${i18n('立即更新')}`,
            width: "620px",
            height: "720px",
            tab: [
                {
                    name: `<i class="fa-duotone fa-regular fa-code"></i> ${i18n('版本列表')}`,
                    form: [
                        {
                            title: false,
                            name: "custom",
                            type: "custom",
                            complete: (form, dom) => {
                                dom.html(`<div class="layui-timeline version-list"></div>`);
                                const $versionList = dom.find(".version-list");
                                util.post({
                                    url: "/admin/api/app/versions", done: res => {
                                        res.data.forEach(item => {
                                            let beta = item?.beta == 1 ? `<b class="text-primary">beta</b>` : "<b class='text-success'>stable</b>";

                                            $versionList.append(`<div class="layui-timeline-item">
                                                                        <i class="layui-icon layui-timeline-axis">&#xe63f;</i>
                                                                        <div class="layui-timeline-content">
                                                                          <h3 class="layui-timeline-title fs-5" style="color: ${item.version == _LocalVersion ? "#2fcf94" : "#f98ee7"};">${item.version} ${beta} ${item.version == _LocalVersion ? "←" : ''}</h3>
                                                                          <p>${item.content}</p>
                                                                          <p style="margin-top: 10px;color: #867d00;font-size: 12px;">source: <a class="text-primary" href="${item.update_url}" target="_blank">${item.version}.zip</a></p>
                                                                          <p class="fw-normal" style="font-size: 12px;color: #009a25;">${item.update_date}</p>
                                                                        </div>
                                                                      </div>`);
                                        });
                                    }
                                });

                            }
                        }
                    ]
                }
            ],
            maxmin: false,
            shadeClose: true
        });
    }

    function _LodLatest() {
        util.post({
            url: "/admin/api/app/latest",
            loader: false,
            done: res => {
                _LatestVersion = res.data.version;
                _LocalVersion = res.data.local;
                _IsLatestVersion = res.data.latest;

                $('.local-version').html(res.data.local);

                if (_IsLatestVersion) {
                    $('.latest-version').css("color", "green").html("[ Latest ]");
                } else {
                    $('.latest-version').css("color", "red").html(`[ ${i18n('更新')} v${res.data.version} ]`);
                    let cache = localStorage.getItem(res.data.version);
                    //第一次检测到版本，主动打开更新窗口
                    if (!cache) {
                        _HandleUpdate(true);
                        localStorage.setItem(res.data.version, true);
                    }
                }

                $('.latest-update').click(function () {
                    _HandleUpdate(!_IsLatestVersion);
                });
            },
            error: () => {
                $('.latest-update').css("color", "red").html(i18n("版本检查失败"));
            },
            fail: () => {
                $('.latest-update').css("color", "red").html(i18n("版本检查失败"));
            }
        });
    }

    function _LoadPluginUpdates() {
        $.get("/admin/api/app/getUpdates", res => {
            if (res.code != 200) {
                return;
            }

            if (res.data && Object.keys(res.data).length > 0) {
                localStorage.setItem("pluginVersions", JSON.stringify(res.data));
            }

            if (res.themePlugin > 0){
                $(`.theme-update`).html(`${res.themePlugin}${i18n('个更新')}`).show();
            }

            if (res.generalPlugin > 0){
                $(`.general-update`).html(`${res.generalPlugin}${i18n('个更新')}`).show();
            }

            if (res.payPlugin > 0){
                $(`.payPlugin-update`).html(`${res.payPlugin}${i18n('个更新')}`).show();
            }
        });
    }

    let _TicketBadgeAt = 0;

    function _LoadTicketBadge() {
        _TicketBadgeAt = Date.now();
        util.post({
            url: "/admin/api/ticket/badge",
            loader: false,
            error: false,
            fail: false,
            done: res => {
                const count = Math.max(0, Number(res?.data?.count || 0));
                $('.ticket-admin-badge')
                    .text(count > 99 ? '99+' : count)
                    .prop('hidden', count < 1)
                    .attr('aria-label', count > 0 ? `${i18n('有')} ${count} ${i18n('张工单等待处理')}` : i18n('没有待处理工单'));
            }
        });
    }

    function _AppServerSelect() {
        $('.app-server-select').change(function () {
            util.post("/admin/api/app/setServer", {server: $(this).val()}, res => {
                message.success(res.msg);
            });
        });
    }


    //侧栏高亮：pjax 拿到整页时以服务端渲染的高亮为准，只拿到容器片段时按地址推断（_MenuSyncFromPath）
    function _MenuLinks() {
        return Array.from(document.querySelectorAll('#kt_aside_menu a.menu-link[href]'));
    }

    function _MenuPath(href) {
        try {
            const url = new URL(href, window.location.href);
            return url.origin === window.location.origin ? url.pathname : null;
        } catch (e) {
            return null;
        }
    }

    function _MenuApply(isActive) {
        _MenuLinks().forEach(link => link.classList.toggle('active', isActive(link)));
        document.querySelectorAll('#kt_aside_menu .menu-item.menu-accordion').forEach(item => {
            item.classList.toggle('here', !!item.querySelector('a.menu-link.active'));
        });
    }

    function _MenuActiveFromHtml(html) {
        if (typeof html !== 'string') {
            return null;
        }
        const start = html.indexOf('id="kt_aside_menu"');
        if (start < 0) {
            return null;
        }
        const end = html.indexOf('id="kt_wrapper"', start);
        const block = html.slice(start, end > start ? end : html.length);
        const active = new Set();
        const tags = /<a\b[^>]*>/gi;
        let match;
        while ((match = tags.exec(block))) {
            const cls = /\sclass\s*=\s*(["'])(.*?)\1/i.exec(match[0]);
            const href = /\shref\s*=\s*(["'])(.*?)\1/i.exec(match[0]);
            if (cls && href && /(^|\s)menu-link(\s|$)/.test(cls[2]) && /(^|\s)active(\s|$)/.test(cls[2])) {
                active.add(_MenuPath(href[2].replace(/&amp;/g, '&')));
            }
        }
        return active;
    }

    //没有服务端高亮可参照时（pjax 只回容器片段、后退前进）按地址推：先找完全相同的菜单；
    //找不到时，若当前页与某个菜单在同一目录、且该目录只有这一个菜单（如 /admin/config/sms → 网站设置）就亮它，
    //目录下有多个菜单或没有菜单（如应用商店 /admin/store/home）就都不亮
    function _MenuSyncFromPath() {
        const path = window.location.pathname;
        const folder = value => value.slice(0, value.lastIndexOf('/') + 1);
        const links = _MenuLinks().map(link => ({link: link, path: _MenuPath(link.getAttribute('href'))})).filter(item => item.path);
        let hits = links.filter(item => item.path === path);
        if (!hits.length) {
            const siblings = links.filter(item => folder(item.path) === folder(path));
            hits = siblings.length === 1 ? siblings : [];
        }
        _MenuApply(link => hits.some(item => item.link === link));
    }

    //layui 的 form.render() 每调用一次就给 document 绑一个新的下拉框关闭函数，旧的永远解不掉，换页 40 次能堆出上百个。
    //记下这些函数，换页时只留最新的一个（它关闭的是页面上全部下拉框）
    function _TrackLayuiSelectClosers() {
        const form = window.layui && layui.form;
        if (!form || typeof form.render !== 'function' || form.render.__adminTracked) {
            return;
        }
        const closers = [];
        const documentClicks = () => ((($._data && $._data(document, 'events')) || {}).click || [])
            .filter(handle => !handle.selector && !handle.namespace)
            .map(handle => handle.handler);
        const render = form.render;
        const tracked = function () {
            const before = new Set(documentClicks());
            try {
                return render.apply(this, arguments);
            } finally {
                documentClicks().forEach(handler => before.has(handler) || closers.push(handler));
            }
        };
        tracked.__adminTracked = true;
        form.render = tracked;
        $(document).off('pjax:beforeReplace.adminLayuiSelect').on('pjax:beforeReplace.adminLayuiSelect', function () {
            while (closers.length > 1) {
                $(document).off('click', closers.shift());
            }
        });
    }

    //预取只认纯跳转的入口：侧栏菜单、顶栏、页面标签、手机底栏，以及显式标了 data-prefetch 的链接
    const _PrefetchLinks = '#kt_aside_menu a.menu-link[href], #kt_header a[href^="/admin/"], #kt_toolbar .md-tabs a[href], [data-admin-mobile-bottom-nav] a[href], a[data-admin-mobile-store][href], a[data-prefetch][href]';

    //鼠标停在入口上约 80ms、或按下的那一刻就先把那一页取回来，点下去时直接用（10 秒内有效、只用一次）。
    //页面上有没保存的输入、开着带表单的弹窗时不预取：保存之后那一页的内容可能就变了
    function _PjaxPrefetch() {
        if (typeof $.fn.pjaxPrefetch !== 'function') {
            return;
        }
        let dirty = false;
        $(document)
            .off('.adminPrefetch')
            .on('input.adminPrefetch change.adminPrefetch', '#pjax-container form, .layui-layer form', function (event) {
                if (event.originalEvent && event.originalEvent.isTrusted && !$(event.target).closest('.table-search').length) {
                    dirty = true;
                }
            })
            .on('admin:mobile:form-dirty.adminPrefetch', () => {
                dirty = true;
            })
            .on('admin:mobile:form-saved.adminPrefetch pjax:end.adminPrefetch', () => {
                dirty = false;
            })
            .off('.pjaxPrefetch')
            .pjaxPrefetch(_PrefetchLinks, {
                container: '#pjax-container',
                fragment: '#pjax-container',
                timeout: 8000,
                filter: link => !dirty
                    && !/\/api\//i.test(link.pathname)
                    && !document.querySelector('[data-admin-mobile-form-dirty], .layui-layer .layui-form')
            });
    }

    function _Pjax() {
        $(document).pjax('a[target!=_blank]', '#pjax-container', {fragment: '#pjax-container', timeout: 8000});
        //后退/前进不用 pjax 缓存的旧 DOM 快照：那份快照已经是渲染好的搜索栏和表格，脚本再跑一遍就叠出两份，
        //而且快照里的按钮没有事件。直接重新请求，和点菜单一样走完整的页面生命周期
        $.pjax.defaults.maxCacheLength = 0;
        //新旧内容安静地交叉淡入淡出（浏览器支持 View Transitions、系统没开「减少动态效果」时；样式见 material.css）
        $.pjax.defaults.viewTransition = true;
        _PjaxPrefetch();
        let menuSynced = false;
        $(document).on('pjax:send', function () {
            //换页不再盖全屏遮罩：超过 ~250ms 才在顶部出现一条细进度线，不挡操作
            Loading.progressStart();
            menuSynced = false;
            // 手机版:点菜单(pjax 导航)后自动收起侧栏抽屉；桌面态 aside 非 drawer-on,跳过
            var aside = document.querySelector('#kt_aside');
            if (aside && aside.classList.contains('drawer-on') && window.KTDrawer) {
                var drawer = KTDrawer.getInstance(aside);
                drawer && drawer.hide();
            }
        });
        $(document).on('pjax:success', function (event, data) {
            const active = _MenuActiveFromHtml(data);
            if (active) {
                _MenuApply(link => active.has(_MenuPath(link.getAttribute('href'))));
                menuSynced = true;
            }
        });
        $(document).on('pjax:complete', function (event, xhr, textStatus) {
            //点得快时上一个请求被中止，紧接着的新请求还在路上，进度条继续
            if (textStatus !== 'abort') {
                Loading.progressDone();
            }
        });
        $(document).on('pjax:end', function () {
            Loading.progressDone();
            menuSynced || _MenuSyncFromPath();
        });
        window.addEventListener('popstate', () => {
            _MenuSyncFromPath();
        });
        $(document).on('click.adminMenuActive', '#kt_aside_menu a.menu-link[href]', function (event) {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.which > 1 || this.target === '_blank' || !_MenuPath(this.getAttribute('href'))) {
                return;
            }
            const clicked = this;
            _MenuApply(link => link === clicked);
        });
    }

    function _TicketBadgeTimer(run) {
        if (window.__adminTicketBadgeTimer) {
            clearInterval(window.__adminTicketBadgeTimer);
            window.__adminTicketBadgeTimer = 0;
        }
        if (run) {
            window.__adminTicketBadgeTimer = setInterval(_LoadTicketBadge, 60000);
        }
    }

    //后台标签页不轮询工单角标；切回来时过期了就立刻刷新一次，再接着每分钟一次
    function _TicketBadgeVisibility() {
        if (document.hidden) {
            _TicketBadgeTimer(false);
            return;
        }
        if (Date.now() - _TicketBadgeAt >= 60000) {
            _LoadTicketBadge();
        }
        _TicketBadgeTimer(true);
    }

    _LoadStoreUserInfo();
    _LodLatest();
    _LoadPluginUpdates();
    _LoadTicketBadge();
    _AppServerSelect();
    _TrackLayuiSelectClosers();
    _Pjax();

    $(document).off('ticket:badge-refresh.admin').on('ticket:badge-refresh.admin', _LoadTicketBadge);
    $(document).off('visibilitychange.adminTicketBadge').on('visibilitychange.adminTicketBadge', _TicketBadgeVisibility);
    _TicketBadgeTimer(!document.hidden);
}();
