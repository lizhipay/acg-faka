(function (window, document) {
    'use strict';

    // How an app of the store looks on a phone: its row in a list, the shelves above the list and the facts on its page.
    // The controllers under controller/store keep the data, the requests and every action; storefront.js lends them here.
    var api = window.AdminMobile;
    if (!api) return;
    var ui = api.ui;
    var el = ui.element;
    var PAGE = 3;
    var ICONS = 6;
    // Where an installed app is looked after, by its type: the page, and the list that holds its record
    var MANAGED = [['/admin/plugin/index', 'list-admin-plugin'], ['/admin/pay/plugin', 'list-admin-pay-plugin'], ['/admin/config/index?section=theme']];
    var PLACE = 'store';
    var store = null;

    // By their Material names, the way emoji.js and media.js ask for them
    api.addIcons({
        broken_image: 'M5.6 4.6h12.8a2 2 0 0 1 2 2v10.8a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2V6.6a2 2 0 0 1 2-2zM7.4 7.8l9.2 8.4',
        hourglass_top: 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM12 7.4V12l3.2 2',
        zoom_in: 'M10.7 4.2a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5l4.8 4.8M10.7 8v5.4M8 10.7h5.4',
        zoom_out: 'M10.7 4.2a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5l4.8 4.8M8 10.7h5.4',
        sentiment_satisfied_alt: 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM9.1 10h.01M14.9 10h.01M8.4 14c.8 1.2 2.1 2 3.6 2s2.8-.8 3.6-2',
        keyboard: 'M5 6.2h14a2 2 0 0 1 2 2v7.6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8.2a2 2 0 0 1 2-2zM7 10h.01M10.3 10h.01M13.7 10h.01M17 10h.01M8.4 14.2h7.2',
        rotate_right: 'M5.4 10.4h8a1.6 1.6 0 0 1 1.6 1.6v7a1.6 1.6 0 0 1-1.6 1.6h-8A1.6 1.6 0 0 1 3.8 19v-7a1.6 1.6 0 0 1 1.6-1.6zM10.6 5.6h4.6a4.8 4.8 0 0 1 4.8 4.8v3.4M13.2 2.8l-2.8 2.8 2.8 2.8'
    });

    function count(value) {
        return Math.max(0, Math.trunc(Number(value) || 0));
    }

    /** Names and descriptions from the store may carry bold type and colour, nothing that can be pressed */
    function rich(tag, className, source) {
        var node = el(tag, className);
        api.listText.inlineContent(node, {field: 'text', inlineHtml: true}, {text: source}, api.listText.line(source));
        return node;
    }

    function icon(source, className) {
        var box = el('span', className);
        var plain = function () {
            box.classList.add('is-blank');
            box.replaceChildren(api.iconNode('puzzle'));
        };
        if (!source) {
            plain();
            return box;
        }
        var image = el('img');
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', plain, {once: true});
        image.src = source;
        box.appendChild(image);
        return box;
    }

    function button(className, content, run) {
        var node = el('button', className, content);
        node.type = 'button';
        node.addEventListener('click', function (event) {
            event.stopPropagation();
            run(node);
        });
        return node;
    }

    /** An installed app is looked after on another page: its record opens there, and the way back finds the store as it was */
    function manage(row) {
        var target = MANAGED[Number(row.type)] || MANAGED[0];
        var table = (api.fallback.current() || {}).table;
        var page = Array.from(document.querySelectorAll('.admin-mobile-overlay--store.is-open .admin-mobile-overlay__body')).pop();
        var typed = function (name) { return table && table.search ? table.search.$instance.find('[name="' + name + '"]').val() || '' : ''; };
        if (target[1]) window.jQuery(document).one('pjax:complete', function () { api.listDetail.keep(target[1], [{id: row.plugin_key}]); });
        api.listDetail.leave(target[0], PLACE, [{
            id: page ? Number(row.id) : 0,
            top: page ? page.scrollTop : 0,
            keywords: typed('keywords'),
            author: typed('author_id'),
            owner: table ? table.getState().value : ''
        }]);
    }

    /** The store writes "for good" as a date decades away; of any other date the day is enough */
    function term(value) {
        var day = /^(\d{4})-\d{2}-\d{2}/.exec(String(value || ''));
        if (!day) return String(value || '');
        return Number(day[1]) - new Date().getFullYear() > 30 ? i18n('永久') : day[0];
    }

    /** What the capsule beside an app says and does: {label, note, run}. offer comes from storefront.js commerce() */
    function capsule(row, offer) {
        var primary = offer && offer.primary;
        if (!primary) return null;
        if (primary.tone === 'installed') return {label: i18n('打开'), run: function () { manage(row); }};
        if (primary.tone !== 'buy') return {label: primary.tone === 'update' ? i18n('更新') : i18n('获取'), run: primary.run};
        if (offer.price.tone === 'exclusive') return {label: i18n('开通'), note: offer.price.text, run: primary.run};
        return {label: offer.price.text, note: offer.tags[offer.tags.length - 1] || '', run: primary.run};
    }

    /** The capsule with the remark under it */
    function offerNode(wanted, className) {
        return el('span', className, [button('admin-mobile-get', wanted.label, wanted.run), wanted.note ? el('small', '', wanted.note) : null]);
    }

    /* Shelves */

    function shelfItem(item, rank) {
        var text = [
            item.note ? el('small', '', item.fresh ? el('b', '', item.note) : item.note) : null,
            rich('strong', '', item.name),
            item.description ? rich('span', '', item.description) : null
        ];
        return el('div', 'admin-mobile-shelf__item', [
            icon(item.icon, 'admin-mobile-shelf__icon'),
            rank ? el('b', 'admin-mobile-shelf__rank', rank) : null,
            item.open ? button('admin-mobile-shelf__text', text, item.open) : el('span', 'admin-mobile-shelf__text', text),
            item.capsule ? offerNode(item.capsule, 'admin-mobile-shelf__side') : null
        ]);
    }

    function shelf(options) {
        var pages = [];
        options.items.forEach(function (item, index) {
            if (index % PAGE === 0) pages.push([]);
            pages[pages.length - 1].push(shelfItem(item, options.ranked ? index + 1 : 0));
        });
        var track = el('div', 'admin-mobile-shelf' + (pages.length > 1 ? ' is-paged' : ''), pages.map(function (rows) { return el('div', 'admin-mobile-shelf__page', rows); }));
        track.setAttribute('data-admin-mobile-shelf', options.id);
        var more = options.more ? button('admin-mobile-market__more', i18n('查看全部'), options.more) : null;
        if (more) more.setAttribute('aria-label', options.title + ' ' + i18n('查看全部'));
        return ui.group({title: options.title, aside: more, className: options.ranked ? 'is-ranked' : '', rows: track});
    }

    /* The enterprise plan */

    function planIcons(sources, total) {
        var shown = sources.slice(0, ICONS);
        if (shown.length < 3) return null;
        var row = el('div', 'admin-mobile-plan__icons', shown.map(function (source) { return icon(source, ''); }));
        if (total > shown.length) row.appendChild(el('span', 'is-more', '+' + (total - shown.length)));
        row.setAttribute('aria-hidden', 'true');
        return row;
    }

    function plan(options) {
        return el('section', 'admin-mobile-section', el('div', 'admin-mobile-group admin-mobile-plan', [
            planIcons(options.icons, options.total),
            el('small', 'admin-mobile-plan__kind', i18n('企业版')),
            el('h2', '', options.title),
            el('p', 'admin-mobile-plan__price', [el('strong', '', options.price), options.was ? el('s', '', options.was) : null]),
            options.save || options.credit ? el('p', 'admin-mobile-plan__save', [options.save, options.credit].filter(Boolean).map(function (text) { return el('span', '', text); })) : null,
            el('ul', '', options.perks.map(function (text) { return el('li', '', [api.iconNode('check'), el('span', '', text)]); })),
            button('admin-mobile-button admin-mobile-button--primary admin-mobile-button--wide', options.action, options.run),
            button('admin-mobile-button admin-mobile-button--wide', options.browse, options.show)
        ]));
    }

    /** Everything between the search row and the list; drawn again only when it says something else */
    function front(host, model) {
        var signature = JSON.stringify(model);
        if (host.__signature === signature) return;
        host.__signature = signature;
        var places = {};
        host.querySelectorAll('[data-admin-mobile-shelf]').forEach(function (track) { places[track.getAttribute('data-admin-mobile-shelf')] = track.scrollLeft; });
        host.replaceChildren.apply(host, [
            model.plan ? plan(model.plan) : null,
            model.member ? ui.group({rows: ui.row({icon: 'crown', label: i18n('企业版'), detail: model.member.text, wrap: true, next: true, run: model.member.show})}) : null
        ].concat(model.shelves.map(shelf), model.title ? el('h3', 'admin-mobile-group__title admin-mobile-market__all', model.title) : null).filter(Boolean));
        host.querySelectorAll('[data-admin-mobile-shelf]').forEach(function (track) { track.scrollLeft = places[track.getAttribute('data-admin-mobile-shelf')] || 0; });
    }

    /* The page of one app */

    function fact(item) {
        var content = [el('small', '', item.label), el('strong', '', item.value), el('span', '', item.caption || '')];
        return item.run ? button('admin-mobile-app__fact', content, item.run) : el('div', 'admin-mobile-app__fact', content);
    }

    function facts(items) {
        return el('div', 'admin-mobile-group admin-mobile-app__facts', items.map(fact));
    }

    function byline(source) {
        return el('p', 'admin-mobile-app__maker', [
            source.face,
            el('span', '', source.name),
            source.official && source.name !== i18n('官方') ? el('small', '', i18n('官方')) : null
        ]);
    }

    /**
     * The top of an app's page. {icon, name, maker: {face, name, official}, locked, offer (see capsule) or price: {text, note},
     * like, facts: [{label, value, caption, run}], description, demo, notes: {text, version}, rights, error: {text, run}};
     * name, like and description arrive as nodes
     */
    function product(host, model) {
        var offer = model.offer ? offerNode(model.offer, 'admin-mobile-app__offer')
            : model.price ? el('span', 'admin-mobile-app__offer', [el('b', '', model.price.text), model.price.note ? el('small', '', model.price.note) : null]) : null;
        var demo = model.demo ? ui.row({icon: 'globe', label: i18n('线上演示'), href: model.demo, next: true}) : null;
        if (demo) {
            demo.target = '_blank';
            demo.rel = 'noopener noreferrer nofollow';
        }
        var about = [
            model.description,
            demo,
            model.rights ? ui.row({icon: 'key', label: i18n('到期时间'), value: term(model.rights)}) : null,
            model.notes ? el('details', 'admin-mobile-app__notes', [
                el('summary', 'admin-mobile-row', [api.iconNode('update', 'admin-mobile-row__icon'), el('span', 'admin-mobile-row__text', el('strong', '', i18n('更新内容'))), el('span', 'admin-mobile-row__value', model.notes.version), api.iconNode('chevron-down', 'admin-mobile-row__next')]),
                el('p', '', model.notes.text)
            ]) : null
        ].filter(Boolean);
        host.className = 'admin-mobile-app';
        host.replaceChildren.apply(host, [
            el('header', 'admin-mobile-app__head', [
                icon(model.icon, 'admin-mobile-app__icon'),
                el('div', '', [
                    model.name,
                    model.maker ? byline(model.maker) : null,
                    model.locked ? el('p', 'admin-mobile-app__locked', [api.iconNode('lock'), i18n('私有')]) : null,
                    el('div', 'admin-mobile-app__acts', [offer, model.like])
                ])
            ]),
            model.error ? ui.empty({icon: 'cloud-off', title: i18n('加载失败'), detail: model.error.text, action: {label: i18n('重试'), run: model.error.run}}) : null,
            model.facts.length ? facts(model.facts) : null,
            about.length ? ui.group({title: i18n('简介'), rows: about}) : null
        ].filter(Boolean));
    }

    /** Beside the back button: the app's icon, its capsule once the large one has scrolled away, and what else can be done with it */
    function bar(sheet, model) {
        var head = sheet.querySelector('.admin-mobile-overlay__head');
        var heading = head.querySelector(':scope > div:not(.admin-mobile-overlay__trail)');
        var title = heading.querySelector('strong');
        var trail = head.querySelector('.admin-mobile-overlay__trail') || head.appendChild(el('div', 'admin-mobile-overlay__trail'));
        title.textContent = model.title;
        heading.classList.add('admin-mobile-app__bar');
        heading.replaceChildren(icon(model.icon, ''), title);
        var more = null;
        if (model.menu && model.menu.length) {
            more = el('button', '', api.iconNode('more'));
            more.type = 'button';
            more.setAttribute('aria-label', i18n('更多操作'));
            more.setAttribute('aria-haspopup', 'menu');
            more.addEventListener('click', function () { api.openActions({id: 'store-app', actions: model.menu, anchor: more}); });
        }
        trail.replaceChildren.apply(trail, [
            model.offer ? button('admin-mobile-get admin-mobile-app__get', model.offer.label, model.offer.run) : null,
            more ? el('span', 'admin-mobile-pill admin-mobile-glass', more) : null
        ].filter(Boolean));
    }

    /** The footer floats over the page, so the page ends above it, however tall it grows, and toasts stay clear of it */
    function fitFoot(sheet) {
        var foot = sheet.querySelector('.admin-mobile-overlay__foot');
        var root = document.documentElement;
        var watcher = new ResizeObserver(function () {
            var there = sheet.isConnected;
            root.toggleAttribute('data-admin-mobile-composer', there && !foot.hidden);
            if (there) [sheet, root].forEach(function (node) { node.style.setProperty('--composer', foot.offsetHeight + 'px'); });
            else {
                watcher.disconnect();
                root.style.removeProperty('--composer');
            }
        });
        watcher.observe(foot);
    }

    /* Licences */

    function wide(label, run) {
        return button('admin-mobile-button admin-mobile-button--primary admin-mobile-button--wide', label, run);
    }

    /** The store's list before it has answered */
    function waiting(label) {
        var rows = [];
        while (rows.length < 6) rows.push(el('span', '', [el('i'), el('b'), el('em')]));
        var node = el('div', 'admin-mobile-group admin-mobile-list-skeleton admin-mobile-market__wait', rows);
        node.setAttribute('role', 'status');
        node.setAttribute('aria-label', label);
        return node;
    }

    /**
     * Which licence to move to this machine. {title, confirm, load(done(records), fail(text)), name(record), run(id, sheet)};
     * a record is {id, server_ip, app_key, expire_date}
     */
    function licences(options) {
        var chosen = null;
        var rows = [];
        var host = el('div');
        var confirm = wide(options.confirm, function () { options.run(chosen, sheet); });
        confirm.disabled = true;
        var draw = function (records) {
            rows = records.map(function (record) {
                var facts = [['服务器IP', record.server_ip], ['授权指纹', record.app_key], ['到期时间', term(record.expire_date)]];
                var row = ui.row({
                    label: options.name ? options.name(record) : facts.shift()[1] || '-', wrap: true,
                    detail: el('dl', '', facts.map(function (fact) { return [el('dt', '', i18n(fact[0])), el('dd', '', fact[1] || '-')]; })),
                    control: api.iconNode('check', 'admin-mobile-buy__check'),
                    run: function () {
                        chosen = record.id;
                        confirm.disabled = false;
                        rows.forEach(function (item) { item.setAttribute('aria-checked', String(item === row)); });
                    }
                });
                row.setAttribute('role', 'radio');
                row.setAttribute('aria-checked', 'false');
                return row;
            });
            var group = ui.group({rows: rows.length ? rows : ui.empty({icon: 'key', title: i18n('暂无数据')})});
            if (rows.length) group.firstChild.setAttribute('role', 'radiogroup');
            host.replaceChildren(group);
        };
        var load = function () {
            host.replaceChildren(el('div', 'admin-mobile-load-state', el('span', 'admin-mobile-spinner')));
            options.load(draw, function (text) {
                host.replaceChildren(ui.group({rows: ui.empty({icon: 'cloud-off', title: i18n('加载失败'), detail: text, action: {label: i18n('重试'), run: load}})}));
            });
        };
        var sheet = api.openSheet({id: 'store-licences', title: options.title, className: 'admin-mobile-licences', content: host, footer: confirm});
        load();
    }

    /**
     * Everything bought that is not licensed here. {title, todo, manual: [{name, icon, plan, from, reason, pick(done)}],
     * run(progress(index, state, text)) → Promise, onClose}
     */
    function transfer(options) {
        var total = options.todo.length;
        var line = function (item) {
            return ui.row({
                lead: item.icon ? icon(item.icon, 'admin-mobile-licences__icon') : api.iconNode(item.plan ? 'crown' : 'puzzle', 'admin-mobile-row__icon'),
                label: item.name, detail: item.from ? i18n('原服务器') + ' ' + item.from : item.reason, wrap: true, next: Boolean(item.pick),
                run: item.pick ? function (event, node) {
                    item.pick(function () { node.remove(); });
                } : null
            });
        };
        var rows = options.todo.map(line);
        var states = rows.map(function (row) { return row.appendChild(el('span', 'admin-mobile-licences__state')); });
        var action = total ? wide(i18n('全部转到本机') + ' (' + total + ')', function () {
            action.disabled = true;
            options.run(function (index, state, text) {
                var mark = states[index];
                mark.replaceChildren(state === 'busy' ? el('span', 'admin-mobile-spinner') : api.iconNode(state === 'done' ? 'check-circle' : 'close-circle'));
                mark.setAttribute('data-state', state);
                if (text) rows[index].querySelector('small').textContent = text;
                action.textContent = (index + 1) + ' / ' + total;
                rows[index].scrollIntoView({block: 'nearest', behavior: api.motion.reduced() ? 'auto' : 'smooth'});
            }).then(function () {
                if (!sheet.element.isConnected) return;
                action.replaceWith(wide(i18n('完成'), function () { sheet.close(); }));
            });
        }) : null;
        var sheet = api.openSheet({
            id: 'store-transfer', title: options.title, className: 'admin-mobile-licences', footer: action, onClose: options.onClose,
            content: el('div', '', [
                total ? ui.group({title: i18n('将转移到本机'), aside: String(total), rows: rows, note: i18n('转移后，这些授权在原服务器上会失效。')}) : null,
                options.manual.length ? ui.group({title: i18n('需要手动处理'), aside: String(options.manual.length), rows: options.manual.map(line)}) : null
            ])
        });
    }

    /* What the store has to say, and what it asks first */

    /** {tone, icon, title, body: text, node or a list of them, role} */
    function callout(options) {
        var parts = [].concat(options.body || []).map(function (part) { return part instanceof window.Node ? part : el('p', '', String(part)); });
        var node = el('div', 'admin-mobile-group admin-mobile-callout', [
            api.iconNode(options.icon || 'info', 'admin-mobile-row__icon'),
            el('div', '', [options.title ? el('strong', '', options.title) : null, parts])
        ]);
        node.setAttribute('data-tone', options.tone || 'info');
        if (options.role) node.setAttribute('role', options.role);
        return node;
    }

    /** {title, name, text, ok, cancel, danger}: resolves to whether it was confirmed */
    function confirm(options) {
        var text = el('span', 'admin-mobile-dialog-text', [options.name ? [rich('b', '', options.name), '\n'] : null, options.text]);
        return window.Swal.fire({
            title: el('span', '', options.title).innerHTML,
            html: text,
            showCancelButton: true,
            confirmButtonText: el('span', '', options.ok || i18n('确认')).innerHTML,
            cancelButtonText: el('span', '', options.cancel || i18n('取消')).innerHTML,
            didOpen: function (popup) { popup.classList.toggle('is-destructive', !!options.danger); }
        }).then(function (result) { return result.isConfirmed === true; });
    }

    /* The list */

    function offerOf(row) {
        return store && store.offer ? store.offer(row) : null;
    }

    function rating(row) {
        var info = store && store.info ? store.info(row.id) : null;
        return info && count(info.rating_count) > 0 ? '★ ' + (Math.round((Number(info.rating) || 0) * 10) / 10).toFixed(1) : '';
    }

    function maker(row) {
        var user = row.user || {};
        return Number(user.official) === 1 ? i18n('官方') : {text: user.username || '', literal: true};
    }

    /** What an earlier purchase or the plan changes about the price */
    function remark(row) {
        var offer = offerOf(row);
        if (!offer) return '';
        if (row.owned === true && offer.price.tone === 'paid') return i18n('已订阅');
        var wanted = capsule(row, offer);
        return wanted && wanted.note || (offer.price.tone === 'owned' ? offer.price.text : '');
    }

    function field(name, label) {
        return {field: name, label: label};
    }

    api.registerRecipe({
        id: 'admin-store-home',
        title: '应用商店',
        pageType: 'store-list',
        match: {routes: ['/admin/store/home'], queryUrls: ['/admin/api/app/plugins']},
        primary: [{field: 'plugin_name', label: '软件名称', inlineHtml: true}, field('description', '简介')],
        media: {field: 'icon', shape: 'rounded', fallbackIcon: 'puzzle', preview: false},
        status: [],
        metrics: [],
        autoMetrics: false,
        search: {fields: ['keywords'], placeholder: i18n('搜索应用')},
        tabs: 'capsules',
        row: {
            detail: [field('description', '简介')],
            extra: [remark, rating, maker],
            value: null,
            state: null,
            time: '',
            control: function (row) {
                var wanted = capsule(row, offerOf(row));
                return wanted ? {type: 'button', label: wanted.label, action: 'capsule'} : null;
            }
        },
        // The page of the app with its comments; stores without them keep the plain record page
        openAction: 'operation:6',
        swipe: false,
        selection: false,
        details: [
            field('description', '简介'),
            field('user', '开发商'),
            field('type', '类型'),
            field('version', '版本'),
            {field: 'web_site', label: '演示地址', show: function (row) { return Boolean(row.web_site) && row.web_site !== '#'; }}
        ],
        actions: {
            primary: [{id: 'operation:0', label: '安装', icon: 'download'}, {id: 'operation:1', label: '更新', icon: 'refresh'}],
            more: [
                {id: 'operation:4', label: '购买', icon: 'cash'},
                {id: 'operation:7', label: '开通企业版', icon: 'crown'},
                {id: 'operation:5', label: '查看演示', icon: 'globe'},
                {id: 'operation:6', label: '评论', icon: 'chat'},
                {id: 'operation:2', label: '解绑', icon: 'unlink', danger: true},
                {id: 'operation:3', label: '卸载', icon: 'trash', danger: true}
            ],
            toolbar: [
                {selector: '.update-pro', icon: 'crown'},
                {selector: '.bind-pro', icon: 'link'},
                {selector: '.rebind-all', icon: 'refresh'}
            ]
        },
        workflow: 'owned-applications'
    });

    // The capsule in the list does what the store's own button does; opening an installed app is not one of those
    document.addEventListener('click', function (event) {
        var target = event.target.closest && event.target.closest('.store-content .admin-mobile-card-cta');
        var card = target && target.closest('.admin-mobile-data-card');
        var row = store && card && card.__entry && card.__entry.row;
        var wanted = row && capsule(row, offerOf(row));
        if (!wanted) return;
        event.preventDefault();
        event.stopPropagation();
        wanted.run();
    }, true);

    api.market = {
        /** The store page on screen lends {offer(row), info(id)}; returns the way to take them back */
        connect: function (source) {
            store = source;
            return function () { if (store === source) store = null; };
        },
        /** How "open" left the store, told once: {id, top, keywords, author, owner}; id is the app whose page was open */
        recall: function () { return (api.listDetail.recall(PLACE) || [])[0] || null; },
        capsule: capsule,
        offerNode: offerNode,
        front: front,
        product: product,
        facts: facts,
        bar: bar,
        fitFoot: fitFoot,
        waiting: waiting,
        licences: licences,
        transfer: transfer,
        callout: callout,
        confirm: confirm,
        icon: icon,
        rich: rich
    };
}(window, document));
