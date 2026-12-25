(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api || !api.ui) return;

    var ui = api.ui;
    var el = ui.element;
    var STORE = '/admin/store/home';
    var NEWS_SHOWN = 3;
    var SHELF_PAGE = 3;
    var CHANNELS_SHOWN = 5;
    var KEYS = {
        newsFold: 'admin-dashboard-announcements-collapsed',
        newsRead: 'admin-dashboard-announcements-read',
        recommendFold: 'admin-dashboard-recommend-collapsed'
    };
    var PARTS = ['news', 'health', 'figures', 'todo', 'recommend', 'trend', 'detail'];
    var WAITING = {delivery: '?status=1&delivery=0', ticket: '?status=0', cash: '?status=0'};
    var palette = null;

    api.addIcons({external: 'M7.6 16.4 16.4 7.600M9.400 7.400h7.200v7.200'});

    function read(key) {
        try { return window.localStorage.getItem(key) || ''; } catch (error) { return ''; }
    }

    function write(key, value) {
        try { window.localStorage.setItem(key, value); } catch (error) { /* private mode: the choice lasts for this page only */ }
    }

    function button(className, content, run) {
        var node = el('button', className, content);
        node.type = 'button';
        node.addEventListener('click', run);
        return node;
    }

    function fill(template, values) {
        return String(template).replace(/\{(\w+)\}/g, function (match, key) {
            return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match;
        });
    }

    /** One line of facts that only breaks between them, never between a name and its number */
    function facts(parts) {
        return parts.join(' · ').split(' · ').reduce(function (line, part) {
            return line.concat(line.length ? ' · ' : [], el('span', 'admin-mobile-dash__fact', part));
        }, []);
    }

    /** Danger, warning, success or primary, whichever is nearest; nothing for greys */
    function toneOf(color) {
        palette = palette || document.createElement('canvas').getContext('2d');
        palette.fillStyle = '#000';
        palette.fillStyle = color;
        var parts = /^#(..)(..)(..)$/.exec(palette.fillStyle);
        if (!parts) return '';
        var rgb = parts.slice(1).map(function (part) { return parseInt(part, 16); });
        var high = Math.max.apply(null, rgb);
        var spread = high - Math.min.apply(null, rgb);
        if (spread < 40) return '';
        var hue = 60 * (high === rgb[0] ? ((rgb[1] - rgb[2]) / spread + 6) % 6 : (high === rgb[1] ? (rgb[2] - rgb[0]) / spread + 2 : (rgb[0] - rgb[1]) / spread + 4));
        return hue < 18 || hue >= 320 ? 'danger' : (hue < 65 ? 'warning' : (hue < 175 ? 'success' : 'primary'));
    }

    /** Text from the store is coloured for a white page; here its colours have to be readable in both themes */
    function ink(content) {
        content.querySelectorAll('[style]').forEach(function (node) {
            var tone = toneOf(node.style.color);
            node.style.color = tone ? 'var(--admin-mobile-' + tone + '-ink)' : '';
        });
        return content;
    }

    /* ---------- charts ---------- */

    // Monotone cubic: smooth between days and never below the lowest real value
    function curve(points) {
        var last = points.length - 1;
        var slope = [], tangent = [];
        for (var i = 0; i < last; i++) slope.push((points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0]));
        for (var k = 0; k <= last; k++) {
            if (k === 0) tangent.push(slope[0]);
            else if (k === last) tangent.push(slope[last - 1]);
            else tangent.push(slope[k - 1] * slope[k] <= 0 ? 0 : 2 / (1 / slope[k - 1] + 1 / slope[k]));
        }
        return points.reduce(function (path, point, index) {
            if (index === 0) return 'M' + point[0] + ' ' + point[1];
            var from = points[index - 1];
            var third = (point[0] - from[0]) / 3;
            return path + 'C' + [from[0] + third, from[1] + tangent[index - 1] * third, point[0] - third, point[1] - tangent[index] * third, point[0], point[1]]
                .map(function (value) { return Math.round(value * 10) / 10; }).join(' ');
        }, '');
    }

    function vector(name, attributes) {
        var node = document.createElementNS('http://www.w3.org/2000/svg', name);
        Object.keys(attributes || {}).forEach(function (key) { node.setAttribute(key, attributes[key]); });
        return node;
    }

    /** Press or slide along a chart to read one day; a slide lets go at once, a tap stays long enough to be read */
    function scrub(node, count, indexAt, show) {
        var active = -1;
        var start = null;
        var timer = 0;
        function set(index) {
            if (index === active) return;
            active = index;
            show(index);
        }
        function move(event) {
            var box = node.getBoundingClientRect();
            set(Math.max(0, Math.min(count - 1, indexAt((event.clientX - box.left) / box.width))));
        }
        function release(event) {
            if (!start) return;
            var slid = Math.abs(event.clientX - start.x) > 8;
            start = null;
            timer = window.setTimeout(function () { set(-1); }, slid ? 200 : 1800);
        }
        node.addEventListener('pointerdown', function (event) {
            if (event.button) return;
            window.clearTimeout(timer);
            start = {x: event.clientX};
            try { node.setPointerCapture(event.pointerId); } catch (error) { /* the pointer is already gone */ }
            move(event);
        });
        node.addEventListener('pointermove', function (event) { if (start) move(event); });
        node.addEventListener('pointerup', release);
        node.addEventListener('pointercancel', release);
        node.addEventListener('keydown', function (event) {
            var step = event.key === 'ArrowRight' ? 1 : (event.key === 'ArrowLeft' ? -1 : 0);
            if (!step) return;
            event.preventDefault();
            set(Math.max(0, Math.min(count - 1, active < 0 ? count - 1 : active + step)));
        });
        node.addEventListener('blur', function () { set(-1); });
        node.tabIndex = 0;
        node.setAttribute('role', 'img');
    }

    function lineChart(values, labels, spoken, show) {
        var WIDTH = 1000, HEIGHT = 84, TOP = 10, FLOOR = 72;
        var high = Math.max.apply(null, values.concat(0));
        var low = Math.min.apply(null, values.concat(0));
        var span = high - low || 1;
        var points = values.map(function (value, index) {
            return [index / (values.length - 1) * WIDTH, FLOOR - (value - low) / span * (FLOOR - TOP)];
        });
        var path = curve(points);
        var shade = 'admin-mobile-dash-shade';
        var gradient = vector('linearGradient', {id: shade, x1: 0, y1: 0, x2: 0, y2: 1});
        gradient.appendChild(vector('stop', {offset: 0, 'class': 'is-top'}));
        gradient.appendChild(vector('stop', {offset: 1, 'class': 'is-bottom'}));
        var picture = vector('svg', {viewBox: '0 0 ' + WIDTH + ' ' + HEIGHT, preserveAspectRatio: 'none', 'aria-hidden': 'true'});
        picture.appendChild(gradient);
        picture.appendChild(vector('path', {'class': 'is-area', d: path + 'V' + HEIGHT + 'H0Z', fill: 'url(#' + shade + ')'}));
        picture.appendChild(vector('path', {'class': 'is-line', d: path}));
        var mark = el('span', 'admin-mobile-line__mark', el('i'));
        var plot = el('div', 'admin-mobile-line__plot', [picture, mark]);
        var node = el('div', 'admin-mobile-line' + (high === 0 && low === 0 ? ' is-flat' : ''), [
            plot,
            el('div', 'admin-mobile-line__ends', [el('span', '', labels[0]), el('span', '', labels[1])])
        ]);
        scrub(plot, values.length, function (ratio) { return Math.round(ratio * (values.length - 1)); }, function (index) {
            node.classList.toggle('is-reading', index >= 0);
            if (index >= 0) {
                mark.style.left = points[index][0] / WIDTH * 100 + '%';
                mark.firstChild.style.top = points[index][1] / HEIGHT * 100 + '%';
            }
            show(index);
        });
        plot.setAttribute('aria-label', spoken);
        return node;
    }

    function barChart(values, labels, spoken, show) {
        var high = Math.max.apply(null, values.concat(0));
        var low = Math.min.apply(null, values.concat(0));
        var span = high - low || 1;
        var zero = -low / span * 100;
        var bars = values.map(function (value) {
            var bar = el('i', value < 0 ? 'is-loss' : (value === 0 ? 'is-zero' : ''));
            var size = Math.abs(value) / span * 100;
            if (value < 0) bar.style.top = 100 - zero + '%';
            else bar.style.bottom = zero + '%';
            bar.style.height = size + '%';
            return el('span', 'admin-mobile-bars__slot', bar);
        });
        var plot = el('div', 'admin-mobile-bars__plot', bars);
        var node = el('div', 'admin-mobile-bars' + (values.length > 7 ? ' is-dense' : ''), [
            plot,
            el('div', 'admin-mobile-bars__days', labels.map(function (label) { return el('span', '', label); }))
        ]);
        scrub(plot, values.length, function (ratio) { return Math.floor(ratio * values.length); }, function (index) {
            node.classList.toggle('is-reading', index >= 0);
            bars.forEach(function (bar, position) { bar.classList.toggle('is-active', position === index); });
            show(index);
        });
        plot.setAttribute('aria-label', spoken);
        return node;
    }

    /* ---------- the page ---------- */

    function create(host, tools) {
        var state = {};
        var series = {};
        var slots = {};
        var period = 0;
        var days = 7;
        var metric = 'profit';
        var channelsOpen = false;
        var root = null;

        var draw = {
            news: news, health: health, figures: figures, todo: todo, recommend: recommend, trend: trend, detail: detail
        };

        function periodName(value) {
            return [i18n('今日'), i18n('昨日'), i18n('本周'), i18n('本月'), i18n('全部')][value];
        }

        function part(name) {
            return state[name] || {status: 'loading'};
        }

        function stringMoney(value) { return tools.money(value); }

        // The sign and the currency mark step back so the figure itself leads
        function marked(text) {
            var symbol = tools.symbol();
            var at = text.indexOf(symbol);
            if (at < 0) return [text];
            return [text.slice(0, at), el('span', 'admin-mobile-money__mark', symbol), text.slice(at + symbol.length)];
        }

        function money(value) { return marked(tools.money(value)); }

        /** For a narrow column: long amounts are shortened the way the language does it, 123.46万 or 1.23M */
        function shortMoney(value) {
            var text = tools.money(value);
            if (text.length < 12) return text;
            var amount = Number(value) || 0;
            return (amount < 0 ? '-' : '') + tools.symbol() + new Intl.NumberFormat(document.documentElement.lang || 'zh-CN', {notation: 'compact', maximumFractionDigits: 2}).format(Math.abs(amount));
        }

        function pick(title, options, value, run) {
            var current = options.filter(function (option) { return option.value === value; })[0] || options[0];
            var node = button('admin-mobile-dash__pick', [el('span', '', current.label), api.iconNode('up-down')], function () {
                api.openActions({
                    id: 'dashboard-pick',
                    title: title,
                    actions: options.map(function (option) {
                        return {label: option.label, description: option.detail, checked: option.value === value, run: function () { if (option.value !== value) run(option.value); }};
                    })
                });
            });
            node.setAttribute('aria-label', title + ' ' + current.label);
            return node;
        }

        function periodPick() {
            return pick(i18n('统计周期'), [0, 1, 2, 3, 4].map(function (value) {
                return {value: value, label: periodName(value)};
            }), period, function (value) {
                period = value;
                tools.period(value);
                if ((value === 3 || value === 4) && !series[30]) tools.series(30);
                paint('figures');
                paint('detail');
            });
        }

        function failure(entry) {
            return ui.empty({
                icon: 'cloud-off',
                detail: entry.message,
                action: entry.retry ? {label: i18n('重新加载'), run: entry.retry} : null
            });
        }

        function ghost(count, className) {
            var rows = [];
            for (var i = 0; i < count; i++) rows.push(el('div', 'admin-mobile-row is-ghost' + (className ? ' ' + className : ''), [el('i'), el('i')]));
            rows.forEach(function (row) { row.setAttribute('aria-hidden', 'true'); });
            return rows;
        }

        function foldable(section, key, labels) {
            var folded = read(key) === '1';
            var body = section.querySelector('.admin-mobile-group');
            section.classList.add('admin-mobile-dash__foldable');
            var control = button('admin-mobile-dash__fold', api.iconNode('chevron-down'), function () {
                folded = !folded;
                write(key, folded ? '1' : '0');
                sync();
            });
            function sync() {
                section.classList.toggle('is-folded', folded);
                control.setAttribute('aria-expanded', String(!folded));
                control.setAttribute('aria-label', folded ? labels[0] : labels[1]);
                body.inert = folded;
            }
            section.querySelector('.admin-mobile-group__title').appendChild(control);
            sync();
            return section;
        }

        /* ---- announcements ---- */

        function newsKey(item) {
            return String(item.id || '') + '|' + tools.announcement(item.title).textContent.trim().slice(0, 80);
        }

        function readKeys() {
            try { return JSON.parse(read(KEYS.newsRead) || '[]') || []; } catch (error) { return []; }
        }

        function newsDate(item) {
            var match = /^(\d{4}-\d{2}-\d{2})/.exec(String(item.create_time || item.create_date || ''));
            return match ? tools.date(match[1]) : '';
        }

        function newsText(item) {
            var content = tools.announcement(item.title);
            return content.textContent.trim() ? ink(content) : i18n('公告');
        }

        function openNotice(item) {
            var date = newsDate(item);
            api.openSheet({
                id: 'dashboard-notice',
                title: i18n('公告'),
                content: el('div', 'admin-mobile-dash__notice', [el('p', '', newsText(item)), date ? el('time', '', date) : null])
            });
        }

        function newsRow(item) {
            var key = newsKey(item);
            var url = tools.url(item.url);
            var unread = readKeys().indexOf(key) < 0;
            function open() {
                if (!unread) return;
                unread = false;
                write(KEYS.newsRead, JSON.stringify(readKeys().concat(key).slice(-60)));
                node.classList.remove('is-unread');
                countUnread();
            }
            var node = ui.row({
                label: newsText(item),
                detail: newsDate(item),
                href: url || null,
                run: url ? null : function () { open(); openNotice(item); },
                next: !url,
                className: 'admin-mobile-dash__news' + (unread ? ' is-unread' : '')
            });
            if (url) {
                node.target = '_blank';
                node.rel = 'noopener noreferrer';
                node.appendChild(api.iconNode('external', 'admin-mobile-row__next is-external'));
                node.addEventListener('click', open);
            }
            return node;
        }

        function unreadText() {
            var known = readKeys();
            var count = (part('news').data || []).filter(function (item) { return known.indexOf(newsKey(item)) < 0; }).length;
            return count ? fill(i18n('{count} 条未读'), {count: count}) : '';
        }

        function countUnread() {
            var note = slots.news && slots.news.querySelector('[data-unread]');
            if (note) note.textContent = unreadText();
        }

        function news() {
            // Only the owner may read them
            if (part('overview').owner === false) return null;
            var entry = part('news');
            var items = entry.data || [];
            var rows;
            if (entry.status === 'loading') rows = ghost(2);
            else if (entry.status === 'error') rows = failure(entry);
            else if (!items.length) rows = ui.row({label: i18n('暂无公告'), className: 'is-quiet'});
            else {
                rows = items.slice(0, NEWS_SHOWN).map(newsRow);
                if (items.length > NEWS_SHOWN) rows.push(ui.row({label: i18n('查看全部'), link: true, next: true, value: String(items.length), run: function () {
                    api.openSheet({id: 'dashboard-news', page: true, title: i18n('官方公告'), content: ui.group({rows: items.map(newsRow)})});
                }}));
            }
            var unread = el('small', '', unreadText());
            unread.setAttribute('data-unread', '');
            return foldable(ui.group({title: i18n('官方公告'), aside: unread, rows: rows}), KEYS.newsFold, [i18n('展开官方公告'), i18n('收起官方公告')]);
        }

        /* ---- server settings that slow the whole site down ---- */

        function health() {
            var entry = state.health;
            if (!entry || !entry.items.length) return null;
            var close = button('admin-mobile-dash__close', api.iconNode('close'), function () {
                entry.dismiss();
                state.health = null;
                paint('health');
            });
            close.setAttribute('aria-label', i18n('关闭运行环境提示'));
            var section = ui.group({
                title: i18n('运行环境'),
                aside: i18n('影响全站速度'),
                rows: entry.items.map(function (item) {
                    var path = el('small', '', item.steps.map(function (step, index) {
                        return [index ? el('span', 'admin-mobile-dash__arrow', ' › ') : null, el(step.code ? 'code' : 'span', '', step.text)];
                    }));
                    var label = [item.label, item.meta ? el('span', '', item.meta) : null];
                    var node = ui.row({icon: 'bolt', label: label, wrap: true, className: 'admin-mobile-dash__health'});
                    node.querySelector('.admin-mobile-row__text').appendChild(path);
                    return node;
                })
            });
            section.querySelector('.admin-mobile-group__title').appendChild(close);
            return section;
        }

        /* ---- the headline: turnover of the chosen period ---- */

        // What a period is compared with. This week and all time have nothing to compare with
        function comparison() {
            var stats = part('overview').stats;
            var rule = {
                0: ['today', 'yesterday_until_now', i18n('较昨日同时段')],
                1: ['yesterday', 'day_before', i18n('较前日')],
                3: ['month', 'last_month_same', i18n('较上月同期')]
            }[period];
            if (!stats || !rule || !stats[rule[0]] || !stats[rule[1]]) return null;
            return {now: stats[rule[0]], then: stats[rule[1]], label: rule[2]};
        }

        function delta(now, then, format, amount) {
            var diff = Math.round((Number(now) || 0) * 100) - Math.round((Number(then) || 0) * 100);
            var base = Math.round((Number(then) || 0) * 100);
            if (!diff) return el('span', 'admin-mobile-delta', i18n('持平'));
            var percent = base > 0 ? Math.abs(diff) / base * 100 : Infinity;
            var ratio = percent < 1000 ? (percent >= 10 ? Math.round(percent) : percent.toFixed(1)) + '%' : '';
            return el('span', 'admin-mobile-delta ' + (diff > 0 ? 'is-up' : 'is-down'), [
                api.iconNode(diff > 0 ? 'up' : 'down', '', diff > 0 ? i18n('上升') : i18n('下降')),
                amount || !ratio ? format(Math.abs(diff) / 100) : null,
                ratio ? el('span', '', ratio) : null
            ]);
        }

        function figure(label, value, note) {
            return el('div', 'admin-mobile-figs__item', [el('span', '', label), el('strong', value.length > 9 ? 'is-long' : '', marked(value)), note ? el('small', '', note) : null]);
        }

        function footnote(data) {
            var turnover = Math.round((Number(data.turnover) || 0) * 100);
            var profit = Math.round((Number(data.profit) || 0) * 100);
            var buyers = Number(data.buyer_num) || 0;
            var last = period === 3 && part('overview').stats && part('overview').stats.last_month;
            return facts([
                fill(i18n('未付款 {count} 单'), {count: tools.count(data.unpaid_order_num)}),
                fill(i18n('利润率 {rate}'), {rate: turnover > 0 ? tools.percent(profit / turnover) : '—'}),
                fill(i18n('付款人数 {count}'), {count: tools.count(buyers)}),
                fill(i18n('人均消费 {amount}'), {amount: buyers > 0 ? tools.money(turnover / buyers / 100) : '—'}),
                last ? fill(i18n('上月利润 {amount}'), {amount: tools.money(last.profit)}) : ''
            ].filter(Boolean));
        }

        // This month shows its own days once there are enough of them to draw a line
        function lineDays() {
            var line = series[period > 2 ? 30 : 7];
            if (!line || period !== 3) return line;
            var month = line[line.length - 1].date.slice(0, 7);
            var own = line.filter(function (day) { return day.date.slice(0, 7) === month; });
            return own.length > 4 ? own : line;
        }

        function figures() {
            var entry = part('data');
            var data = entry.data;
            var line = lineDays();
            var against = comparison();
            var section;
            if (entry.status === 'error' && !data) {
                section = ui.group({title: i18n('经营数据'), aside: periodPick(), rows: failure(entry)});
                return section;
            }
            var label = el('span', '', i18n('成交额'));
            var big = el('strong', 'admin-mobile-dash__big', data ? money(data.turnover) : el('i', 'admin-mobile-ghost'));
            var note = el('p', 'admin-mobile-dash__against', against ? [against.label, delta(against.now.turnover, against.then.turnover, stringMoney, true)] : null);
            var chart = line ? lineChart(
                line.map(function (day) { return Number(day.turnover) || 0; }),
                [tools.shortDay(line[0].date), i18n('今日')],
                i18n('成交额') + ' ' + line.map(function (day) { return tools.shortDay(day.date) + ' ' + tools.money(day.turnover); }).join(', '),
                function (index) {
                    var day = index >= 0 ? line[index] : null;
                    label.textContent = day ? tools.fullDay(day.date) : i18n('成交额');
                    big.replaceChildren.apply(big, day ? money(day.turnover) : money(data ? data.turnover : 0));
                    card.classList.toggle('is-reading', !!day);
                }
            ) : el('div', 'admin-mobile-line is-loading');
            var card = el('div', 'admin-mobile-dash__headline', [
                el('div', 'admin-mobile-dash__caption', [label, el('small', '', entry.range || '')]),
                big, note, chart,
                el('div', 'admin-mobile-figs', data ? [
                    figure(i18n('利润'), shortMoney(data.profit), against ? delta(against.now.profit, against.then.profit, shortMoney) : null),
                    figure(i18n('成交订单'), tools.count(data.order_num), against ? delta(against.now.orders, against.then.orders, tools.count) : null),
                    figure(i18n('客单价'), shortMoney(data.avg_order), against ? delta(average(against.now), average(against.then), shortMoney) : null)
                ] : [figure(i18n('利润'), '—'), figure(i18n('成交订单'), '—'), figure(i18n('客单价'), '—')])
            ]);
            section = ui.group({title: i18n('经营数据'), aside: periodPick(), rows: card, note: data ? footnote(data) : null});
            section.classList.toggle('is-busy', entry.status === 'loading');
            section.setAttribute('aria-busy', String(entry.status === 'loading'));
            return section;
        }

        function average(stat) {
            return Number(stat.orders) > 0 ? Number(stat.turnover) / Number(stat.orders) : 0;
        }

        /* ---- waiting for someone ---- */

        function todo() {
            var entry = part('overview');
            var icons = {delivery: 'box', ticket: 'mail', cash: 'cash'};
            return ui.group({
                title: i18n('待处理'),
                rows: entry.status === 'error' ? failure(entry) : (!entry.todo ? ghost(3) : ['delivery', 'ticket', 'cash'].map(function (key) {
                    var item = entry.todo.filter(function (one) { return one.key === key; })[0];
                    return item && ui.row({
                        icon: icons[key],
                        label: item.label,
                        detail: item.sub,
                        badge: item.count > 0 ? tools.count(item.count) : null,
                        value: item.count > 0 ? null : '0',
                        href: item.href ? item.href + WAITING[key] : null,
                        next: !!item.href
                    });
                }))
            });
        }

        /* ---- from the store ---- */

        // Names and descriptions arrive as fragments, which empty themselves the first time they are used
        function wording(value) {
            return value instanceof window.Node ? ink(value.cloneNode(true)) : value;
        }

        function shelfItem(item) {
            var icon = el('span', 'admin-mobile-shelf__icon' + (item.lead ? ' is-lead' : ''));
            function plain() {
                icon.classList.toggle('is-blank', !item.lead);
                icon.replaceChildren(api.iconNode(item.lead ? 'crown' : (item.theme ? 'layers' : 'puzzle')));
            }
            if (item.icon) {
                var image = el('img');
                image.alt = '';
                image.loading = 'lazy';
                image.decoding = 'async';
                image.addEventListener('error', plain, {once: true});
                image.src = item.icon;
                icon.appendChild(image);
            } else plain();
            var node = el('a', 'admin-mobile-shelf__item', [
                icon,
                el('span', 'admin-mobile-shelf__text', [
                    item.kind ? el('small', '', [item.kind, item.fresh ? el('b', '', i18n('新上架')) : null]) : null,
                    el('strong', '', wording(item.name)),
                    item.description ? el('span', '', wording(item.description)) : null
                ]),
                el('span', 'admin-mobile-shelf__side', [el('span', 'admin-mobile-get', item.price), item.perk ? el('small', '', item.perk) : null])
            ]);
            node.href = STORE;
            if (item.title) node.title = item.title;
            node.addEventListener('click', item.open);
            return node;
        }

        function recommend() {
            var entry = part('recommend');
            if (entry.status === 'hidden') return null;
            var pages = [];
            (entry.items || []).forEach(function (item, index) {
                if (index % SHELF_PAGE === 0) pages.push([]);
                pages[pages.length - 1].push(shelfItem(item));
            });
            var section = ui.group({
                title: i18n('每日推荐'),
                aside: entry.date || ' ',
                rows: entry.status === 'loading' ? ghost(3, 'is-tall') : [
                    el('div', 'admin-mobile-shelf' + (pages.length > 1 ? ' is-paged' : ''), pages.map(function (page) { return el('div', 'admin-mobile-shelf__page', page); })),
                    ui.row({label: i18n('应用商店'), link: true, next: true, href: STORE})
                ]
            });
            if (entry.login === false) {
                var link = el('a', '', i18n('登录应用商店'));
                link.href = STORE;
                section.appendChild(el('p', 'admin-mobile-group__note', [i18n('登录后会排除你已购买的项目'), ' ', link]));
            }
            return foldable(section, KEYS.recommendFold, [i18n('展开每日推荐'), i18n('收起每日推荐')]);
        }

        /* ---- one figure per day ---- */

        function trend() {
            var entry = part('trend');
            var data = entry.data;
            var ranges = pick(i18n('时间范围'), [{value: 7, label: i18n('7 天')}, {value: 30, label: i18n('30 天')}], days, function (value) {
                days = value;
                tools.days(value);
            });
            if (entry.status === 'error') return ui.group({title: i18n('趋势'), aside: ranges, rows: failure(entry)});
            var counted = metric === 'orders';
            var format = counted ? tools.count : tools.money;
            var show = function (value) { return counted ? [tools.count(value)] : money(value); };
            var list = data ? data.days : [];
            var values = list.map(function (day) { return Number(day[metric]) || 0; });
            var range = list.length ? tools.day(list[0].date) + ' – ' + tools.day(list[list.length - 1].date) : '';
            var big = el('strong', '', data ? show(data.total && data.total[metric]) : el('i', 'admin-mobile-ghost'));
            var caption = el('small', '', range);
            var tabs = ui.segment({
                label: i18n('指标'),
                value: metric,
                items: [
                    {value: 'profit', label: i18n('利润')}, {value: 'turnover', label: i18n('成交额')},
                    {value: 'orders', label: i18n('订单')}, {value: 'recharge', label: i18n('充值')}
                ],
                onChange: function (value) {
                    metric = value;
                    chart();
                }
            });
            var stage = el('div', 'admin-mobile-dash__stage');
            var section = ui.group({title: i18n('趋势'), aside: ranges, rows: el('div', 'admin-mobile-dash__trend', [tabs, el('div', 'admin-mobile-dash__total', [big, caption]), stage])});

            function chart() {
                counted = metric === 'orders';
                format = counted ? tools.count : tools.money;
                values = list.map(function (day) { return Number(day[metric]) || 0; });
                big.replaceChildren.apply(big, data ? show(data.total && data.total[metric]) : [el('i', 'admin-mobile-ghost')]);
                if (!data) {
                    stage.replaceChildren(el('div', 'admin-mobile-bars is-loading'));
                    return;
                }
                var dense = list.length > 7;
                stage.replaceChildren(barChart(values, list.map(function (day, index) {
                    var back = list.length - 1 - index;
                    if (dense && back % 7) return '';
                    return back === 0 ? i18n('今日') : (dense ? tools.shortDay(day.date) : String(Number(day.date.slice(8))));
                }), list.map(function (day) { return tools.shortDay(day.date) + ' ' + format(day[metric]); }).join(', '), function (index) {
                    var day = index >= 0 ? list[index] : null;
                    big.replaceChildren.apply(big, show(day ? day[metric] : data.total && data.total[metric]));
                    caption.textContent = day ? tools.fullDay(day.date) : range;
                }));
                if (values.every(function (value) { return !value; })) stage.appendChild(el('p', 'admin-mobile-dash__none', i18n('暂无数据')));
            }
            chart();
            section.classList.toggle('is-busy', entry.status === 'loading');
            return section;
        }

        /* ---- where the money went, how it came in ---- */

        function flow(data) {
            var base = Math.round((Number(data.turnover) || 0) * 100);
            var profit = Math.round((Number(data.profit) || 0) * 100);
            var parts = [
                [i18n('利润'), 'profit'], [i18n('成本'), 'rent'], [i18n('支付手续费'), 'pay_cost'], [i18n('商户分成'), 'rebate_merchant'],
                [i18n('分站分成'), 'rebate_substation'], [i18n('推广佣金'), 'divide_amount']
            ].map(function (item, index) {
                var cents = Math.round((Number(data[item[1]]) || 0) * 100);
                return {label: index === 0 && profit < 0 ? i18n('亏损') : item[0], cents: Math.abs(cents), loss: index === 0 && cents < 0, tone: index};
            });
            var bar = el('div', 'admin-mobile-share', parts.filter(function (item) { return item.cents > 0 && !item.loss; }).map(function (item) {
                var piece = el('i');
                piece.setAttribute('data-tone', item.tone);
                piece.style.flexGrow = String(item.cents);
                return piece;
            }));
            bar.setAttribute('aria-hidden', 'true');
            return ui.group({
                title: i18n('利润构成'),
                aside: periodPick(),
                rows: [el('div', 'admin-mobile-dash__share', [
                    el('div', 'admin-mobile-dash__caption', [el('span', '', i18n('成交额')), el('strong', '', stringMoney(data.turnover))]),
                    base > 0 ? bar : el('div', 'admin-mobile-share is-empty')
                ])].concat(parts.map(function (item) {
                    var dot = el('i', 'admin-mobile-dash__dot');
                    dot.setAttribute('data-tone', item.loss ? 'loss' : item.tone);
                    return ui.row({
                        lead: dot,
                        label: item.label,
                        value: [base > 0 && item.cents ? el('small', '', tools.percent(item.cents / base)) : null, el('b', item.loss ? 'is-loss' : '', stringMoney(item.cents / 100))],
                        className: 'admin-mobile-dash__line' + (item.cents ? '' : ' is-zero')
                    });
                })),
                note: Number(data.cost) > 0 ? fill(i18n('含商户商品抽成 {amount}'), {amount: stringMoney(data.cost)}) : null
            });
        }

        function channelNotes(row, gateway) {
            var notes = [fill(i18n('{count} 笔'), {count: tools.count((Number(row.order_num) || 0) + (Number(row.recharge_num) || 0))})];
            if (Number(row.recharge_amount) > 0) notes.push(fill(i18n('订单 {order} · 充值 {recharge}'), {order: stringMoney(row.order_amount), recharge: stringMoney(row.recharge_amount)}));
            if (gateway && !row.is_balance) notes.push(fill(i18n('网关 {amount}'), {amount: tools.cny(row.gateway)}));
            return facts(notes);
        }

        function channels(data) {
            var rows = Array.isArray(data.channels) ? data.channels : [];
            var gateway = data.gateway_cny === true;
            var cents = function (row) { return Math.round((Number(row.total) || 0) * 100); };
            var sum = function (list, read) { return list.reduce(function (total, row) { return total + read(row); }, 0); };
            var total = sum(rows, cents);
            var outside = rows.filter(function (row) { return !row.is_balance; });
            var folds = outside.length > CHANNELS_SHOWN + 1;
            var lines = [];
            rows.forEach(function (row) {
                if (folds && !channelsOpen && outside.indexOf(row) >= CHANNELS_SHOWN) return;
                var share = total > 0 ? cents(row) / total : 0;
                var icon = tools.url(row.icon);
                var lead = icon ? el('img', 'admin-mobile-dash__channel') : el('span', 'admin-mobile-dash__channel', api.iconNode(row.is_balance ? 'wallet' : 'card'));
                if (icon) {
                    lead.alt = '';
                    lead.loading = 'lazy';
                    lead.addEventListener('error', function () { lead.replaceWith(el('span', 'admin-mobile-dash__channel', api.iconNode('card'))); }, {once: true});
                    lead.src = icon;
                }
                var line = ui.row({
                    lead: lead,
                    label: row.name || i18n('已删除的通道') + ' #' + tools.count(row.pay_id),
                    detail: channelNotes(row, gateway),
                    value: [el('b', '', stringMoney(row.total)), total > 0 ? el('small', '', tools.percent(share)) : null],
                    className: 'admin-mobile-dash__pay'
                });
                line.style.setProperty('--share', Math.max(0, Math.min(1, share)));
                lines.push(line);
            });
            if (folds) lines.splice(channelsOpen ? outside.length : CHANNELS_SHOWN, 0, ui.row({
                label: channelsOpen ? i18n('收起') : fill(i18n('其余 {count} 个通道'), {count: outside.length - CHANNELS_SHOWN}),
                link: true,
                center: true,
                run: function () {
                    channelsOpen = !channelsOpen;
                    paint('detail');
                }
            }));
            var notes = [];
            var balance = sum(rows.filter(function (row) { return row.is_balance; }), cents);
            if (rows.length > 1 && balance > 0) notes.push(fill(i18n('在线支付 {online} · 余额 {balance}'), {online: stringMoney((total - balance) / 100), balance: stringMoney(balance / 100)}));
            if (rows.length > 1 && gateway) notes.push(fill(i18n('网关 {amount}'), {amount: tools.cny(sum(outside, function (row) { return Math.round((Number(row.gateway) || 0) * 100); }) / 100)}));
            if (rows.length > 1) lines.push(ui.row({
                label: i18n('合计'),
                value: [el('b', '', stringMoney(total / 100)), el('small', '', fill(i18n('{count} 笔'), {count: tools.count(sum(rows, function (row) { return (Number(row.order_num) || 0) + (Number(row.recharge_num) || 0); }))}))],
                className: 'admin-mobile-dash__pay is-total'
            }));
            return ui.group({title: i18n('支付通道'), aside: periodPick(), rows: lines.length ? lines : ui.row({label: i18n('暂无收款'), className: 'is-quiet'}), note: notes.length ? facts(notes) : null});
        }

        function members(data) {
            return ui.group({
                title: i18n('会员与提现'),
                aside: periodPick(),
                rows: [
                    [i18n('新增会员'), 'user_register_num', true], [i18n('新开分站'), 'business', true], [i18n('会员充值'), 'recharge_amount'],
                    [i18n('提现打款'), 'cash_paid_out'], [i18n('兑现到余额'), 'cash_to_balance'], [i18n('提现手续费'), 'cash_fee_income']
                ].map(function (item) {
                    var amount = Number(data[item[1]]) || 0;
                    return ui.row({label: item[0], value: item[2] ? tools.count(amount) : stringMoney(amount), className: 'admin-mobile-dash__line' + (amount ? '' : ' is-zero')});
                })
            });
        }

        function detail() {
            var entry = part('data');
            if (entry.status === 'error' && !entry.data) return null;
            if (!entry.data) return ui.group({title: i18n('利润构成'), rows: ghost(4)});
            var sections = [flow(entry.data), channels(entry.data), members(entry.data)];
            sections.forEach(function (section) { section.classList.toggle('is-busy', entry.status === 'loading'); });
            return sections;
        }

        /* ---- drawing ---- */

        function paint(name) {
            if (!root) return;
            var content = draw[name]();
            slots[name].replaceChildren.apply(slots[name], [].concat(content || []));
            slots[name].hidden = !content;
        }

        function mount() {
            if (root || !api.isEnabled() || !host.parentNode) return;
            root = el('div', 'admin-mobile-dash');
            PARTS.forEach(function (name) {
                slots[name] = el('div', 'admin-mobile-dash__part');
                root.appendChild(slots[name]);
            });
            host.parentNode.insertBefore(root, host);
            PARTS.forEach(paint);
        }

        function unmount() {
            if (root) root.remove();
            root = null;
            slots = {};
        }

        document.addEventListener('admin:mobile:mount', mount);
        document.addEventListener('admin:mobile:unmount', unmount);
        mount();

        return {
            /** part: news | health | overview | data | trend | series | recommend */
            update: function (name, next) {
                // Keep the last answer on screen, dimmed, while a new one is on its way
                state[name] = next && next.status === 'loading' ? Object.assign({}, state[name], next) : next;
                if ((name === 'trend' || name === 'series') && next && next.data) series[next.data.days.length] = next.data.days;
                if (name === 'series' || (name === 'trend' && next.data)) paint('figures');
                if (name === 'overview') (next.owner === false ? ['news', 'figures', 'todo'] : ['figures', 'todo']).forEach(paint);
                else if (name === 'data') ['figures', 'detail'].forEach(paint);
                else if (name !== 'series') paint(name);
            },
            destroy: function () {
                document.removeEventListener('admin:mobile:mount', mount);
                document.removeEventListener('admin:mobile:unmount', unmount);
                unmount();
            }
        };
    }

    /** Called by controller/dashboard/index.js, which owns the requests, the money rules and the text filters */
    api.dashboard = {attach: create};
}(window, document));
