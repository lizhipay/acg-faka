(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api || !api.ui || !api.openSheet) return;

    var ui = api.ui;
    var el = ui.element;
    var SENDER = {user: 0, admin: 1, system: 2};
    var KIND = {resolved: 1, closed: 2};
    var STAMP_GAP = 5 * 60 * 1000;
    var SHOP_OFFSET = 8 * 60 * 60 * 1000;
    var DAY = 24 * 60 * 60 * 1000;
    var PULL = 62;
    var HOLD = 450;

    function button(className, content, label, run) {
        var node = el('button', className, content);
        node.type = 'button';
        if (label) node.setAttribute('aria-label', label);
        node.addEventListener('click', run);
        return node;
    }

    // Times are written in the shop's own zone; read as UTC they keep those digits whatever zone the phone is in
    function parseTime(value) {
        var match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value || ''));
        return match ? new Date(Date.UTC(+match[1], match[2] - 1, +match[3], +match[4], +match[5], +(match[6] || 0))) : null;
    }

    function dayOf(date) {
        return Math.floor(date.getTime() / DAY);
    }

    function format(date, parts) {
        parts.timeZone = 'UTC';
        return new Intl.DateTimeFormat(document.documentElement.lang || 'zh-CN', parts).format(date);
    }

    function clock(date) {
        return format(date, {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
    }

    function dayName(date) {
        var today = new Date(Date.now() + SHOP_OFFSET);
        var ago = dayOf(today) - dayOf(date);
        if (ago === 0 || ago === 1) {
            var name = new Intl.RelativeTimeFormat(document.documentElement.lang || 'zh-CN', {numeric: 'auto'}).format(-ago, 'day');
            return name.charAt(0).toUpperCase() + name.slice(1);
        }
        if (ago > 1 && ago < 7) return format(date, {weekday: 'long'});
        return format(date, date.getUTCFullYear() === today.getUTCFullYear() ? {month: 'long', day: 'numeric'} : {year: 'numeric', month: 'long', day: 'numeric'});
    }

    /** Dictionary labels come as badge markup; only the word is wanted here */
    function word(dictionary, value) {
        var holder = document.createElement('template');
        holder.innerHTML = String(typeof _Dict === 'undefined' ? '' : _Dict.result(dictionary, Number(value)) || '');
        return holder.content.textContent.trim();
    }

    // The reply is Markdown. Pictures at its end are shown as thumbnails, everything else stays text
    function splitReply(markdown) {
        var text = String(markdown || '');
        var images = [];
        var match;
        while ((match = /(?:^|\n)[ \t]*!\[[^\]]*\]\(([^)\s]+)\)\s*$/.exec(text))) {
            images.unshift(match[1]);
            text = text.slice(0, match.index);
        }
        return {text: text.replace(/\s+$/, ''), images: images};
    }

    function joinReply(text, images) {
        return [text].concat(images.map(function (url) { return '![](' + url + ')'; })).filter(function (part) { return part.trim(); }).join('\n\n');
    }

    /**
     * options: reply {get(), set(markdown)}, sanitize(html), url(value), preview(url), upload(file, handlers), send(), resolve(),
     *          earlier(), retry(), menu(), visit(href), editor {node, shown()}, onClose()
     */
    function open(options, preview) {
        var items = [];
        var images = [];
        var ticket = preview || {};
        var pinned = true;
        var room = 0;
        var unseen = 0;
        var history = 'none';
        var ready = false;
        var ended = false;
        var busy = false;
        var closed = false;
        var draft = null;
        var cleanups = [];

        /* ---------- parts ---------- */

        var who = button('admin-mobile-chat__who', '', i18n('工单资料'), function () { if (ready) openInfo(); });
        who.setAttribute('data-admin-mobile-overlay-title', '');
        var subject = el('div', 'admin-mobile-chat__subject');
        var top = el('div', 'admin-mobile-chat__top');
        var list = el('div', 'admin-mobile-chat__list');
        list.setAttribute('role', 'log');
        var note = el('p', 'admin-mobile-chat__note');
        note.hidden = true;
        var thread = el('div', 'admin-mobile-chat__thread', [top, subject, list, note]);

        var tray = el('div', 'admin-mobile-chat__tray');
        tray.hidden = true;
        var input = el('textarea');
        input.rows = 1;
        input.setAttribute('enterkeyhint', 'enter');
        input.setAttribute('aria-label', i18n('回复'));
        var hold = 0;
        var send = button('admin-mobile-chat__send', api.iconNode('up'), i18n('发送回复'), function () { submit(); });
        var plus = button('admin-mobile-round admin-mobile-glass', api.iconNode('plus'), i18n('展开回复工具'), function () { openTools(); });
        var picker = el('input');
        picker.type = 'file';
        picker.multiple = true;
        picker.accept = 'image/jpeg,image/png,image/webp';
        picker.hidden = true;
        var jump = button('admin-mobile-chat__jump admin-mobile-glass', '', i18n('新消息'), function () { toBottom(true); });
        jump.hidden = true;
        var end = el('p', 'admin-mobile-chat__ended');
        end.hidden = true;
        var composer = el('div', 'admin-mobile-chat__composer', [plus, el('div', 'admin-mobile-chat__field admin-mobile-glass', [tray, input, send]), picker]);

        var sheet = api.openSheet({
            id: 'chat',
            page: true,
            className: 'admin-mobile-chat',
            headerContent: who,
            content: thread,
            footer: el('div', '', [jump, end, composer]),
            actions: [{icon: 'more', label: i18n('工单操作'), menu: menu}],
            onClose: function () {
                closed = true;
                cleanups.splice(0).forEach(function (fn) { fn(); });
                options.onClose();
            }
        });
        if (!sheet) return null;
        var scroller = sheet.element.querySelector('.admin-mobile-overlay__body');
        var foot = sheet.element.querySelector('.admin-mobile-overlay__foot');
        var more = sheet.element.querySelector('.admin-mobile-overlay__trail');

        function menu() {
            return options.menu().concat();
        }

        /* ---------- who and what about ---------- */

        function person() {
            return ticket.user || {};
        }

        function drawHead() {
            var name = String(person().username || '');
            who.replaceChildren(ui.avatar(name, options.url(person().avatar)), el('span', 'admin-mobile-chat__name admin-mobile-glass', [el('strong', '', name || i18n('工单')), api.iconNode('next')]));
            input.placeholder = i18n('回复') + (name ? ' ' + name : '');
            more.hidden = !ready;
        }

        /** The goods or the order a ticket is about; href only while there is a record left to open */
        function relation() {
            var goods = ticket.commodity || {};
            var id = Number(goods.id);
            var about = {title: goods.name || ticket.commodity_name, image: options.url(goods.cover)};
            if (Number(ticket.type) === 0) return Object.assign(about, {
                kind: i18n('咨询商品'),
                icon: 'box',
                detail: id ? i18n('商品') + ' ID · ' + id : i18n('咨询商品'),
                href: id ? '/admin/commodity/index?view=' + id : ''
            });
            var order = ticket.order || {};
            var kind = Number(ticket.order_source) === 2 || ticket.order_source === 'guest' ? i18n('游客订单') : i18n('账号订单');
            about.number = order.trade_no || ticket.order_trade_no;
            return Object.assign(about, {
                title: about.title || about.number,
                kind: kind,
                icon: 'receipt',
                detail: kind,
                order: order,
                href: order.id ? '/admin/order/index?trade_no=' + encodeURIComponent(about.number) : ''
            });
        }

        /** Payment first, delivery only once it is paid */
        function progress(order) {
            if (Number(order.refund_status) === 1) return [i18n('已退款')];
            if (Number(order.status) !== 1) return [i18n('未支付')];
            return [i18n('已支付'), Number(order.delivery_status) === 1 ? i18n('已发货') : el('span', 'admin-mobile-tone--warning', i18n('待发货'))];
        }

        function follow(about) {
            if (about.href) options.visit(about.href);
            else openInfo();
        }

        function drawSubject() {
            var about = relation();
            var picture = about.image ? el('img') : el('span', '', api.iconNode(about.icon));
            if (about.image) {
                picture.alt = '';
                picture.src = about.image;
            }
            var facts = about.order && about.href ? [options.money(about.order.amount)].concat(progress(about.order)) : [about.kind];
            var detail = facts.reduce(function (line, fact) { return line.length ? line.concat(' · ', fact) : [fact]; }, []);
            var reference = about.title ? button('admin-mobile-chat__about', [picture, el('span', '', [el('strong', '', about.title), el('small', '', detail)]), api.iconNode('next')], '', function () { follow(about); }) : null;
            subject.replaceChildren.apply(subject, [
                el('strong', '', ticket.title || i18n('未命名工单')),
                el('small', '', [word('_ticket_type', ticket.type), word('_ticket_priority', ticket.priority)].filter(Boolean).join(' · ')),
                reference
            ].filter(Boolean));
        }

        function copyRow(label, value) {
            return ui.row({
                label: label,
                value: [value || '-', value ? api.iconNode('copy', 'admin-mobile-record__copy') : null],
                className: 'admin-mobile-chat__copy',
                run: value ? function () { api.listText.copy(value); } : null
            });
        }

        function timeRow(label, value) {
            return ui.row({label: label, value: api.listText.moment(value)});
        }

        /** Where the rest of the story is: the member, everything they bought, and what this ticket is about */
        function shortcuts(about) {
            var member = Number(person().id);
            var items = member ? [
                {label: i18n('会员详情'), icon: 'person', href: '/admin/user/index?view=' + member},
                {label: i18n('全部订单'), icon: 'list', href: '/admin/order/index?owner=' + member}
            ] : [];
            if (about.href) items.push({label: about.order ? about.kind : i18n('商品详情'), icon: about.icon, href: about.href});
            return items.length ? el('div', 'admin-mobile-record__tiles', items.map(function (item) {
                return button('', [api.iconNode(item.icon), el('span', '', item.label)], '', function () { options.visit(item.href); });
            })) : null;
        }

        function openInfo() {
            var about = relation();
            var order = about.order;
            var state = order && order.id ? progress(order) : [];
            var tone = {0: 'warning', 2: 'success'}[Number(ticket.status)];
            var proof = Number(ticket.type) === 1 ? options.url(ticket.proof_path || ticket.proof_url || (ticket.proof && ticket.proof.url)) : '';
            var groups = [
                el('div', 'admin-mobile-chat__card', [
                    ui.avatar(String(person().username || '?'), options.url(person().avatar)),
                    el('strong', '', person().username || i18n('未知用户')),
                    el('small', '', i18n('会员') + ' ID · ' + (person().id || '-'))
                ]),
                shortcuts(about),
                ui.group({rows: [
                    ui.row({label: ticket.title || i18n('未命名工单'), wrap: true, className: 'admin-mobile-chat__title'}),
                    ui.row({label: i18n('状态'), value: el('span', tone ? 'admin-mobile-tone--' + tone : '', word('_ticket_status', ticket.status))}),
                    ui.row({label: i18n('类型'), value: word('_ticket_type', ticket.type)}),
                    ui.row({label: i18n('优先级'), value: word('_ticket_priority', ticket.priority)}),
                    copyRow(i18n('工单编号'), ticket.ticket_no)
                ]}),
                ui.group({title: i18n('关联信息'), rows: [
                    ui.row({image: about.image || null, icon: about.image ? null : about.icon, label: about.title || (order ? i18n('未关联订单') : i18n('未关联商品')), detail: about.detail, wrap: true, next: !!about.href, run: about.href ? function () { follow(about); } : null}),
                    order && about.number ? copyRow(i18n('订单号'), about.number) : null
                ].concat(order ? [
                    order.amount !== undefined ? ui.row({label: i18n('订单金额'), value: el('span', 'admin-mobile-num', options.money(order.amount))}) : null,
                    order.card_num ? ui.row({label: i18n('购买数量'), value: String(order.card_num)}) : null,
                    order.id ? ui.row({label: i18n('支付状态'), value: state[0]}) : null,
                    state[1] ? ui.row({label: i18n('发货状态'), value: state[1]}) : null,
                    order.create_time ? timeRow(i18n('下单时间'), order.create_time) : null,
                    order.pay_time ? timeRow(i18n('支付时间'), order.pay_time) : null
                ] : [])}),
                ui.group({title: i18n('时间记录'), rows: [
                    timeRow(i18n('创建时间'), ticket.create_time),
                    timeRow(i18n('最后更新'), ticket.last_message_time || ticket.update_time)
                ]})
            ];
            if (proof) {
                var image = el('img');
                image.src = proof;
                image.alt = i18n('购买凭证');
                groups.splice(4, 0, ui.group({title: i18n('购买凭证'), rows: button('admin-mobile-chat__proof', image, i18n('点击查看原图'), function () { options.preview(proof); })}));
            }
            api.openSheet({id: 'chat-info', page: true, title: i18n('工单资料'), content: el('div', 'admin-mobile-chat-info', groups)});
        }

        /* ---------- messages ---------- */

        function photo(src, alt) {
            var image = el('img');
            image.alt = alt || i18n('图片');
            image.decoding = 'async';
            image.addEventListener('load', settle);
            image.src = src;
            return button('admin-mobile-chat__photo', image, i18n('预览工单图片'), function () { options.preview(src); });
        }

        function content(html) {
            var holder = document.createElement('template');
            holder.innerHTML = options.sanitize(html);
            var parts = [];
            var bubble = null;
            Array.prototype.slice.call(holder.content.childNodes).forEach(function (node) {
                if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) return;
                var pictures = node.nodeType !== Node.ELEMENT_NODE ? [] : (node.tagName === 'IMG' ? [node] : (node.tagName === 'P' ? Array.prototype.slice.call(node.querySelectorAll('img')) : []));
                if (pictures.length && !node.textContent.trim()) {
                    bubble = null;
                    pictures.forEach(function (image) {
                        var src = options.url(image.getAttribute('src'));
                        if (src) parts.push(photo(src, image.getAttribute('alt')));
                    });
                    return;
                }
                if (!bubble) parts.push(bubble = el('div', 'admin-mobile-chat__bubble'));
                bubble.appendChild(node);
            });
            parts.forEach(function (part) {
                part.querySelectorAll('.admin-mobile-chat__bubble img').forEach(function (image) {
                    image.addEventListener('load', settle);
                    image.addEventListener('click', function () { options.preview(options.url(image.getAttribute('src'))); });
                });
                part.querySelectorAll('table').forEach(function (table) {
                    var frame = el('div', 'admin-mobile-chat__table');
                    table.replaceWith(frame);
                    frame.appendChild(table);
                });
            });
            return parts;
        }

        function build(message) {
            var sender = Number(message.sender_type);
            var kind = Number(message.kind || 0);
            var time = parseTime(message.create_time);
            var item = {id: Number(message.id) || 0, mine: sender === SENDER.admin, time: time, event: sender === SENDER.system || kind === KIND.closed};
            if (item.event) {
                item.node = el('p', 'admin-mobile-chat__event', message.content || i18n('工单状态已更新'));
                return item;
            }
            item.node = el('div', 'admin-mobile-chat__row' + (item.mine ? ' is-mine' : ''), content(message.content));
            if (time) item.node.setAttribute('data-clock', clock(time));
            if (kind === KIND.resolved) item.after = el('p', 'admin-mobile-chat__event', word('_ticket_status', 2));
            return item;
        }

        // Times are written once per pause, and a run of messages from one side sits closer together
        function arrange() {
            var before = null;
            items.forEach(function (item) {
                var pause = item.time && (!before || !before.time || item.time - before.time > STAMP_GAP || dayOf(item.time) !== dayOf(before.time));
                if (pause && !item.stamp) item.stamp = el('time', 'admin-mobile-chat__time', dayName(item.time) + ' ' + clock(item.time));
                if (pause) list.insertBefore(item.stamp, item.node);
                else if (item.stamp) {
                    item.stamp.remove();
                    item.stamp = null;
                }
                item.node.classList.toggle('is-first', !before || pause || before.event || before.mine !== item.mine);
                if (item.after && item.after.previousSibling !== item.node) list.insertBefore(item.after, item.node.nextSibling);
                before = item;
            });
            receipt();
        }

        function receipt() {
            var old = list.querySelector('.admin-mobile-chat__receipt');
            if (old) old.remove();
            var last = items[items.length - 1];
            if (!last || !last.mine || last.event || last.after) return;
            var text = last.sending ? i18n('发送中…') : (last.receipt || '');
            if (text) list.insertBefore(el('p', 'admin-mobile-chat__receipt', text), last.node.nextSibling);
        }

        function append(messages, initial) {
            if (initial) {
                items = [];
                unseen = 0;
                list.replaceChildren();
            }
            var added = messages.map(build);
            added.forEach(function (item) {
                items.push(item);
                list.appendChild(item.node);
            });
            var last = items[items.length - 1];
            // How far the member has read is known only when the ticket is opened
            if (initial && last && last.mine) last.receipt = Number(ticket.user_unread) > 0 ? i18n('未读') : i18n('已读');
            arrange();
            if (initial) {
                list.classList.toggle('is-empty', !items.length);
                if (!items.length) list.appendChild(ui.empty({icon: 'bubble', title: i18n('还没有沟通记录')}));
                toBottom(false);
                return;
            }
            if (!added.length) return;
            added.forEach(function (item) { item.node.classList.add('is-new'); });
            if (pinned) toBottom(true);
            else {
                unseen += added.filter(function (item) { return !item.mine; }).length;
                drawJump();
            }
        }

        function prepend(messages) {
            var tail = scroller.scrollHeight - scroller.scrollTop;
            var first = list.firstChild;
            var added = messages.map(build);
            added.forEach(function (item) { list.insertBefore(item.node, first); });
            items = added.concat(items);
            arrange();
            scroller.scrollTop = scroller.scrollHeight - tail;
        }

        function drawHistory(state, text) {
            history = state;
            subject.hidden = state !== 'none' || !ready;
            top.replaceChildren();
            if (state === 'error') top.appendChild(button('admin-mobile-button', text, '', function () { options.earlier(); }));
            else if (state !== 'none') top.appendChild(el('span', 'admin-mobile-chat__spinner'));
        }

        /* ---------- scrolling ---------- */

        function settle() {
            if (!pinned || closed) return;
            room = scroller.scrollHeight - scroller.clientHeight;
            scroller.scrollTop = room;
        }

        function toBottom(smooth) {
            pinned = true;
            unseen = 0;
            room = scroller.scrollHeight - scroller.clientHeight;
            scroller.scrollTo({top: room, behavior: smooth && !api.motion.reduced() ? 'smooth' : 'auto'});
            drawJump();
        }

        function drawJump() {
            var far = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 320;
            jump.hidden = !unseen && !far;
            jump.classList.toggle('has-text', unseen > 0);
            jump.replaceChildren.apply(jump, unseen ? [el('span', '', i18n('新消息') + (unseen > 1 ? ' ' + unseen : '')), api.iconNode('down')] : [api.iconNode('chevron-down')]);
        }

        scroller.addEventListener('scroll', function () {
            // A picture that has just arrived moves the end away without anyone scrolling
            if (pinned && room !== scroller.scrollHeight - scroller.clientHeight) {
                settle();
                return;
            }
            pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;
            if (pinned) unseen = 0;
            drawJump();
            if (history === 'ready' && scroller.scrollTop < 260) options.earlier();
        }, {passive: true});

        // The keyboard, a growing reply and late pictures all change the room there is; the newest message stays in sight
        var watcher = new ResizeObserver(function () {
            sheet.element.style.setProperty('--composer', foot.offsetHeight + 'px');
            settle();
        });
        [scroller, foot, list].forEach(function (node) { watcher.observe(node); });
        cleanups.push(function () { watcher.disconnect(); });

        // Pull the conversation aside to read when each message was sent
        (function () {
            var start = null;
            var pulling = false;
            function release() {
                start = null;
                if (!pulling) return;
                pulling = false;
                list.classList.remove('is-pulled');
                list.style.removeProperty('--pull');
            }
            list.addEventListener('pointerdown', function (event) { start = {x: event.clientX, y: event.clientY}; });
            list.addEventListener('pointermove', function (event) {
                if (!start) return;
                var x = start.x - event.clientX;
                if (!pulling) {
                    if (Math.abs(event.clientY - start.y) > 10) start = null;
                    if (!start || x < 10) return;
                    pulling = true;
                    list.classList.add('is-pulled');
                }
                list.style.setProperty('--pull', -Math.min(PULL, Math.max(0, x - 10) * .7) + 'px');
            });
            ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (type) { list.addEventListener(type, release); });
        }());

        /* ---------- composer ---------- */

        function grow() {
            input.style.height = 'auto';
            input.style.height = Math.min(input.scrollHeight, 132) + 'px';
        }

        function drawSend() {
            var waiting = images.some(function (image) { return !image.url; });
            var empty = !input.value.trim() && !images.length;
            send.hidden = empty;
            send.disabled = busy || waiting;
        }

        function store() {
            options.reply.set(joinReply(input.value, images.filter(function (image) { return image.url; }).map(function (image) { return image.url; })));
            drawSend();
        }

        function drawTray() {
            tray.hidden = !images.length;
            tray.replaceChildren.apply(tray, images.map(function (image) { return image.node; }));
        }

        function thumb(image, src) {
            var picture = el('img');
            picture.alt = '';
            picture.src = src;
            image.node = el('span', 'admin-mobile-chat__thumb', [picture, el('i'), button('', api.iconNode('close'), i18n('移除图片'), function () {
                if (image.request) image.request.abort();
                images.splice(images.indexOf(image), 1);
                drawTray();
                store();
            })]);
            images.push(image);
        }

        /** Shows what the caller holds: after opening, after the full editor, after a reply that did not go out */
        function load() {
            var reply = splitReply(options.reply.get());
            input.value = reply.text;
            images = [];
            reply.images.forEach(function (url) { thumb({url: url}, options.url(url)); });
            drawTray();
            grow();
            drawSend();
        }

        function upload(file) {
            if (!file || !/^image\//.test(file.type)) return;
            var image = {url: ''};
            var source = URL.createObjectURL(file);
            cleanups.push(function () { URL.revokeObjectURL(source); });
            thumb(image, source);
            image.node.classList.add('is-uploading');
            image.request = options.upload(file, {
                progress: function (ratio) { image.node.style.setProperty('--done', ratio); },
                done: function (url) {
                    image.url = url;
                    image.request = null;
                    image.node.classList.remove('is-uploading');
                    if (images.indexOf(image) >= 0) store();
                },
                fail: function () {
                    if (images.indexOf(image) >= 0) images.splice(images.indexOf(image), 1);
                    if (closed) return;
                    drawTray();
                    drawSend();
                }
            });
            drawTray();
            drawSend();
        }

        function submit() {
            if (send.disabled || send.hidden) return;
            options.send();
        }

        function openTools() {
            api.openActions({
                id: 'chat-tools',
                title: i18n('回复'),
                anchor: plus,
                actions: [
                    {label: i18n('上传图片'), icon: 'photo', run: function () { picker.click(); }},
                    {label: 'Markdown', icon: 'compose', run: openEditor}
                ]
            });
        }

        function openEditor() {
            var home = options.editor.node.parentNode;
            var place = document.createComment('');
            home.insertBefore(place, options.editor.node);
            var sending = false;
            var editor = api.openSheet({
                id: 'chat-editor',
                fullScreen: true,
                title: i18n('回复'),
                className: 'admin-mobile-chat-editor',
                content: el('div', 'admin-mobile-fields', options.editor.node),
                primary: {icon: 'up', label: i18n('发送回复'), run: function (handle) {
                    sending = true;
                    handle.close();
                }},
                onClose: function () {
                    place.replaceWith(options.editor.node);
                    if (closed) return;
                    load();
                    if (sending) options.send();
                }
            });
            if (!editor) {
                place.remove();
                return;
            }
            // One pane at a time: the writing first, the finished text behind the eye
            var preview = editor.element.querySelector('[data-preview="on"] .ev2-preview-toggle');
            if (preview) preview.click();
            options.editor.shown();
        }

        input.addEventListener('input', function () {
            grow();
            store();
        });
        input.addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
                event.preventDefault();
                submit();
            }
        });
        input.addEventListener('paste', function (event) {
            var files = Array.prototype.slice.call(event.clipboardData ? event.clipboardData.files : []).filter(function (file) { return /^image\//.test(file.type); });
            if (!files.length) return;
            event.preventDefault();
            files.forEach(upload);
        });
        picker.addEventListener('change', function () {
            Array.prototype.slice.call(picker.files || []).forEach(upload);
            picker.value = '';
        });
        function openSend() {
            window.clearTimeout(hold);
            if (send.disabled) return;
            api.openActions({id: 'chat-send', title: i18n('发送回复'), anchor: send, actions: [
                {label: i18n('发送回复'), icon: 'up', run: submit},
                {label: i18n('回复并解决'), icon: 'check-circle', run: options.resolve}
            ]});
        }

        // The finger that opened the menu is still down: lifting it must not press what is underneath by then
        function muteLift() {
            var ends = ['pointerup', 'pointercancel'];
            var stop = function (event) {
                event.preventDefault();
                event.stopImmediatePropagation();
            };
            var release = function () {
                ends.forEach(function (type) { window.removeEventListener(type, release, true); });
                window.setTimeout(function () { window.removeEventListener('click', stop, true); }, 350);
            };
            window.addEventListener('click', stop, true);
            ends.forEach(function (type) { window.addEventListener(type, release, true); });
        }

        send.addEventListener('pointerdown', function (event) {
            // Sending must not take the keyboard away
            event.preventDefault();
            window.clearTimeout(hold);
            hold = window.setTimeout(function () {
                muteLift();
                openSend();
            }, HOLD);
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (type) {
            send.addEventListener(type, function () { window.clearTimeout(hold); });
        });
        send.addEventListener('contextmenu', function (event) {
            event.preventDefault();
            openSend();
        });
        cleanups.push(function () { window.clearTimeout(hold); });

        /* ---------- what the caller reports ---------- */

        function loading() {
            ready = false;
            ended = false;
            foot.hidden = true;
            note.hidden = true;
            drawHistory('none');
            drawHead();
            list.classList.remove('is-empty');
            list.replaceChildren.apply(list, [52, 34, 61].map(function (width, index) {
                var ghost = el('div', 'admin-mobile-chat__row is-first is-ghost' + (index === 1 ? ' is-mine' : ''), el('div', 'admin-mobile-chat__bubble'));
                ghost.firstChild.style.width = width + '%';
                return ghost;
            }));
        }

        var screen = {
            loading: loading,
            show: function (next) {
                ticket = next;
                ready = true;
                foot.hidden = false;
                drawHead();
                drawSubject();
                subject.hidden = history !== 'none';
            },
            append: append,
            prepend: prepend,
            history: drawHistory,
            compose: load,
            status: function (status, terminal) {
                ticket.status = status;
                ended = terminal;
                composer.hidden = terminal;
                end.hidden = !terminal;
                if (terminal) end.replaceChildren(api.iconNode(status === 2 ? 'check-circle' : 'lock'), el('span', '', status === 2 ? i18n('这张工单已经解决') : i18n('这张工单已经关闭')));
            },
            busy: function (value) {
                busy = value;
                drawSend();
            },
            /** Said below the last message while the conversation cannot be refreshed */
            trouble: function (text) {
                note.hidden = !text;
                note.textContent = text || '';
                settle();
            },
            failed: function (text) {
                ready = false;
                foot.hidden = true;
                drawHead();
                drawHistory('none');
                list.classList.add('is-empty');
                list.replaceChildren(ui.empty({icon: 'cloud-off', title: text, action: {label: i18n('重新加载'), run: options.retry}}));
            },
            /** The reply shows at once; it settles when the server has it, or goes back to the field when it has not */
            sending: function (html) {
                draft = options.reply.get();
                options.reply.set('');
                load();
                var item = build({sender_type: SENDER.admin, content: html});
                item.sending = true;
                item.node.classList.add('is-new', 'is-sending');
                items.push(item);
                list.appendChild(item.node);
                arrange();
                toBottom(true);
            },
            sent: function (message) {
                draft = null;
                var last = items[items.length - 1];
                var item = message ? build(message) : null;
                if (!last || !last.sending || !item) return;
                last.node.replaceWith(item.node);
                items[items.length - 1] = item;
                arrange();
                settle();
            },
            unsent: function () {
                var last = items[items.length - 1];
                if (last && last.sending) {
                    last.node.remove();
                    items.pop();
                    arrange();
                }
                options.reply.set([draft, options.reply.get()].filter(Boolean).join('\n\n'));
                draft = null;
                load();
            },
            info: openInfo,
            focus: function () { input.focus(); },
            close: function () { if (!closed) sheet.commit(); }
        };
        loading();
        return screen;
    }

    /** Called by controller/user/ticket.js, which owns the requests, the draft and the polling */
    api.chat = {open: open};
}(window, document));
