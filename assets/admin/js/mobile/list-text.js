(function (window, document) {
    'use strict';

    // Reads a table row for the mobile list: plain text, dates, states, pictures. Nothing here draws a list.
    var api = window.AdminMobile;
    if (!api) return;
    // Every date the shop stores is written in UTC+8, whatever zone the phone is in
    var STORE_OFFSET = 8 * 60 * 60 * 1000;
    var DAY = 24 * 60 * 60 * 1000;
    var SPANS = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
    var TIMESTAMP = /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+\-]\d{2}:\d{2})?/gi;
    var inert = document.createElement('template');
    var liveTimer = 0;
    var dateFormats = {};
    var moneyPattern = null;

    /** Legacy formatter HTML down to its text; template contents never load images or run scripts */
    function text(value) {
        inert.innerHTML = value == null ? '' : String(value);
        return (inert.content.textContent || '').trim();
    }

    function flat(value) {
        return String(value).replace(/\s+/g, ' ').trim();
    }

    function line(value) {
        return flat(text(value));
    }

    /* Dates */

    function emptyTime(value) {
        var normalized = String(value == null ? '' : value).trim();
        return !normalized ||
            normalized === '-' ||
            /^0+(?:\.0+)?$/.test(normalized) ||
            /^0000-00-00(?:[ T]00:00(?::00(?:\.0+)?)?)?$/.test(normalized);
    }

    function timestamp(value) {
        if (value instanceof Date) {
            var time = value.getTime();
            return Number.isFinite(time) ? time : null;
        }
        var normalized = String(value == null ? '' : value).trim();
        if (emptyTime(normalized)) return null;
        if (/^\d{10}$/.test(normalized)) return Number(normalized) * 1000;
        if (/^\d{13}$/.test(normalized)) return Number(normalized);

        var local = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?)?$/);
        if (local) {
            var parts = local.slice(1, 7).map(function (part) { return part === undefined ? 0 : Number(part); });
            var milliseconds = Number(String(local[7] || '').padEnd(3, '0').slice(0, 3)) || 0;
            var result = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5], milliseconds) - STORE_OFFSET;
            var check = new Date(result + STORE_OFFSET);
            if (
                check.getUTCFullYear() !== parts[0] ||
                check.getUTCMonth() !== parts[1] - 1 ||
                check.getUTCDate() !== parts[2] ||
                check.getUTCHours() !== parts[3] ||
                check.getUTCMinutes() !== parts[4] ||
                check.getUTCSeconds() !== parts[5]
            ) return null;
            return result;
        }

        if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+\-]\d{2}:\d{2})$/i.test(normalized)) {
            var parsed = Date.parse(normalized.replace(' ', 'T'));
            return Number.isFinite(parsed) ? parsed : null;
        }
        return null;
    }

    /** "3 天前" / "3 days ago", in the words of the browser */
    function relativeFrom(time) {
        var seconds = Math.trunc((time - Date.now()) / 1000);
        if (Math.abs(seconds) < 5) return i18n('刚刚');
        var span = SPANS.find(function (item) { return Math.abs(seconds) >= item[1]; });
        return new Intl.RelativeTimeFormat(language(), {numeric: 'always'}).format(Math.trunc(seconds / span[1]), span[0]);
    }

    function replaceTimes(value, format) {
        var normalized = String(value == null ? '' : value).trim();
        if (emptyTime(normalized)) return '-';
        var time = timestamp(value);
        if (Number.isFinite(time)) return format(time, normalized);
        return normalized.replace(TIMESTAMP, function (candidate) {
            if (emptyTime(candidate)) return '-';
            var found = timestamp(candidate);
            return Number.isFinite(found) ? format(found, candidate) : candidate;
        }) || '-';
    }

    function relative(value) {
        return replaceTimes(value, relativeFrom);
    }

    function language() {
        return (typeof getVar === 'function' && getVar('LANG')) || 'zh-cn';
    }

    /** "12月18日" / "Dec 18", with the year once it is not this one */
    function dateLabel(time, long) {
        var shop = new Date(time + STORE_OFFSET);
        var withYear = shop.getUTCFullYear() !== new Date(Date.now() + STORE_OFFSET).getUTCFullYear();
        var key = (withYear ? 'y' : '') + (long ? 'l' : 's');
        if (!dateFormats[key]) {
            var options = {timeZone: 'UTC', month: long ? 'long' : 'short', day: 'numeric'};
            if (withYear) options.year = 'numeric';
            try { dateFormats[key] = new Intl.DateTimeFormat(language(), options); } catch (error) { dateFormats[key] = new Intl.DateTimeFormat('zh-cn', options); }
        }
        return dateFormats[key].format(shop);
    }

    function dayNumber(time) {
        return Math.floor((time + STORE_OFFSET) / DAY);
    }

    /** Heading of the day a record belongs to; null for text that is not a date */
    function day(value) {
        var time = timestamp(value);
        if (!Number.isFinite(time)) return null;
        var number = dayNumber(time);
        var past = dayNumber(Date.now()) - number;
        return {key: String(number), label: past === 0 ? i18n('今天') : (past === 1 ? i18n('昨天') : dateLabel(time, true))};
    }

    function clock(time, seconds) {
        return new Date(time + STORE_OFFSET).toISOString().slice(11, seconds ? 19 : 16);
    }

    function hasClock(source) {
        return !/^\d{4}-\d{2}-\d{2}$/.test(String(source));
    }

    /** Full date for detail pages: 今天 18:42:07, 12月18日 09:30:00 */
    function moment(value) {
        return replaceTimes(value, function (time, source) {
            var past = dayNumber(Date.now()) - dayNumber(time);
            var date = past === 0 ? i18n('今天') : (past === 1 ? i18n('昨天') : dateLabel(time, false));
            return hasClock(source) ? date + ' ' + clock(time, true) : date;
        });
    }

    /** Shortest form that is still unambiguous: the hour for today, otherwise the day */
    function brief(value) {
        return replaceTimes(value, function (time, source) {
            var past = dayNumber(Date.now()) - dayNumber(time);
            if (past === 0 && hasClock(source)) return clock(time, false);
            return past === 0 ? i18n('今天') : (past === 1 ? i18n('昨天') : dateLabel(time, false));
        });
    }

    /** The day alone, for ranges */
    function date(value) {
        return replaceTimes(value, function (time) {
            var past = dayNumber(Date.now()) - dayNumber(time);
            return past === 0 ? i18n('今天') : (past === 1 ? i18n('昨天') : dateLabel(time, false));
        });
    }

    function hour(value) {
        var time = timestamp(value);
        return Number.isFinite(time) ? clock(time, false) : '';
    }

    function isTime(definition) {
        if (!definition || definition.relativeTime === false) return false;
        if (definition.relativeTime === true) return true;
        var name = String(definition.field || '').toLowerCase().split('.').pop();
        return /(?:^|_)(?:time|date|datetime|timestamp|at)$/.test(name) ||
            /(?:时间|日期|到期|最后动态|最近登录|上次登录)/.test(String(definition.label || definition.title || ''));
    }

    /* Relative dates keep counting while they are on screen */

    function stopLive() {
        window.clearInterval(liveTimer);
        liveTimer = 0;
    }

    function refreshLive() {
        var controls = document.querySelectorAll('[data-admin-mobile-live-text]');
        if (!controls.length) {
            stopLive();
            return;
        }
        if (document.hidden) return;
        controls.forEach(function (control) {
            if (typeof control.__adminMobileLiveTextUpdate === 'function') control.__adminMobileLiveTextUpdate();
        });
    }

    function live(control, update) {
        control.setAttribute('data-admin-mobile-live-text', '');
        control.__adminMobileLiveTextUpdate = function () {
            var next = update();
            if (control.textContent !== next) control.textContent = next;
        };
        control.__adminMobileLiveTextUpdate();
        if (!liveTimer) liveTimer = window.setInterval(refreshLive, 1000);
        return control;
    }

    /* Fields */

    function raw(row, field) {
        return String(field || '').split('.').reduce(function (value, part) {
            return value == null ? value : value[part];
        }, row);
    }

    function filled(value) {
        return value !== undefined && value !== null && value !== '' && value !== '-';
    }

    function visibleColumns(snapshot) {
        return (snapshot.columns || []).filter(function (column) {
            return column && column.visible !== false && column.field && column.type !== 'button' && !column.checkbox && !column.radio;
        });
    }

    function detailColumns(snapshot) {
        return (snapshot.columns || []).filter(function (column) {
            return column && column.field && column.field !== 'detail_view' && column.type !== 'button' && !Array.isArray(column.buttons) && !column.checkbox && !column.radio;
        });
    }

    function columnFor(columns, field) {
        return columns.find(function (column) { return column.field === field; });
    }

    function columnDefinition(column) {
        return column ? {field: column.field, label: text(column.title || column.field), __mobileColumn: true} : null;
    }

    /** recipe[name] as a list of {field, label, …}, whichever of the accepted shapes it was written in */
    function definitions(recipe, name) {
        var value = recipe && recipe[name];
        if (!value) return [];
        if (name === 'primary' && !Array.isArray(value)) {
            if (Array.isArray(value.fields)) return value.fields.map(function (field) { return typeof field === 'string' ? {field: field, label: value.label} : field; });
            value = [value];
        }
        return (Array.isArray(value) ? value : [value]).map(function (item) {
            return typeof item === 'string' ? {field: item, label: item} : item;
        }).filter(function (item) { return item && item.field; });
    }

    /** What a recipe hands back for a cell: text that may hold markup, or {text, literal: true} for words to show exactly as typed */
    function plain(source) {
        var literal = false;
        if (source && typeof source === 'object') {
            literal = source.literal === true;
            source = source.text;
        }
        if (!filled(source)) return '';
        return literal ? String(source).trim() : text(source);
    }

    /** One field as the page would print it: the recipe's own formatting, the table's formatter or its dictionary. May hold markup */
    function markup(context, definition, row, index) {
        var snapshot = context.snapshot;
        if (definition.literal === true && typeof definition.format !== 'function') return raw(row, definition.field);
        var column = columnFor(context.columns, definition.field);
        var custom = definition.__mobileColumn !== true && (typeof definition.formatter === 'function' || Object.prototype.hasOwnProperty.call(definition, 'dict'));
        var detail = snapshot.detail && typeof snapshot.detail.displayValue === 'function' ? snapshot.detail : null;
        var result;
        if ((custom || !column) && detail) {
            try { result = detail.displayValue(definition, row, index); } catch (error) {}
        }
        if (result === undefined && column && typeof snapshot.displayValue === 'function') {
            try { result = snapshot.displayValue(column, row, index); } catch (error) {}
        }
        if (result === undefined) result = raw(row, definition.field);
        if (typeof definition.formatter === 'function' && !detail) {
            try { result = definition.formatter(result, row, index); } catch (error) {}
        }
        if (typeof definition.format === 'function') {
            try { result = definition.format(result, row, index, snapshot); } catch (error) {}
        }
        return result;
    }

    /** The same as plain text; '-' when empty */
    function value(context, definition, row, index) {
        var result = markup(context, definition, row, index);
        if (definition.literal === true && typeof result !== 'object') result = {text: result, literal: true};
        result = plain(result) || '-';
        if (definition.relativeTime === true) return relative(result);
        return isTime(definition) ? moment(result) : result;
    }

    /** The name of a record: its plain column value unless the recipe formats it */
    function primaryValue(context, definition, row, index) {
        var source = raw(row, definition.field);
        var custom = typeof definition.format === 'function' || typeof definition.formatter === 'function' || Object.prototype.hasOwnProperty.call(definition, 'dict');
        if (!custom && source !== undefined && source !== null && typeof source !== 'object') {
            var name = text(source === '' ? '-' : source);
            return (isTime(definition) ? moment(name) : name) || '-';
        }
        return value(context, definition, row, index);
    }

    /** Names that carry their own styling (plugin titles) keep it, without links and line breaks */
    function inlineContent(target, definition, row, fallback) {
        var source = definition && definition.inlineHtml === true ? raw(row, definition.field) : null;
        if (source != null && typeof component !== 'undefined' && component && typeof component.sanitizeInlineHtml === 'function') {
            var template = document.createElement('template');
            template.innerHTML = component.sanitizeInlineHtml(source);
            template.content.querySelectorAll('a').forEach(function (link) { link.replaceWith.apply(link, Array.from(link.childNodes)); });
            template.content.querySelectorAll('br').forEach(function (node) { node.replaceWith(document.createTextNode(' ')); });
            if ((template.content.textContent || '').trim()) {
                target.replaceChildren(template.content);
                return;
            }
        }
        target.textContent = fallback || '-';
    }

    /** Rich text a page draws for its own detail view: no scripts, frames, handlers or script links */
    function sanitize(root) {
        root.querySelectorAll('script, iframe, object, embed, link, meta, base').forEach(function (node) { node.remove(); });
        var nodes = Array.from(root.querySelectorAll('*'));
        if (root.nodeType === 1) nodes.unshift(root);
        nodes.forEach(function (node) {
            Array.from(node.attributes || []).forEach(function (attribute) {
                var name = String(attribute.name || '').toLowerCase();
                // Browsers skip control characters and blanks inside a scheme, so "java\tscript:" is one too
                var address = String(attribute.value || '').replace(/[\u0000-\u0020]+/g, '');
                var unsafe = /^on/.test(name) || name === 'srcdoc' || name === 'formaction' || name === 'action' ||
                    (['href', 'src', 'xlink:href', 'data', 'poster'].indexOf(name) >= 0 && /^(?:javascript|vbscript):/i.test(address)) ||
                    (['href', 'src', 'xlink:href', 'data'].indexOf(name) >= 0 && /^data:/i.test(address) && !/^data:image\/(?:png|gif|jpe?g|webp|avif);/i.test(address));
                if (unsafe) node.removeAttribute(attribute.name);
            });
        });
        return root;
    }

    /* Parts of a row */

    /** What the recipe says about a field anywhere, else its column */
    function definitionOf(context, name) {
        var found = null;
        ['primary', 'status', 'metrics', 'summary', 'details'].some(function (group) {
            found = definitions(context.recipe, group).find(function (item) { return item.field === name && item.label !== item.field; }) || null;
            return !!found;
        });
        return found || columnDefinition(columnFor(context.allColumns || context.columns, name)) || {field: name, label: name};
    }

    /** One part of a row: a field name, a definition, or a function (row, index, snapshot) giving text or {text, tone, live} */
    function part(context, item, row, index) {
        if (item == null || item === false || item === '') return {text: ''};
        if (typeof item === 'function') {
            var result;
            try { result = item(row, index, context.snapshot); } catch (error) {}
            return Object.assign({}, result && typeof result === 'object' ? result : null, {text: flat(plain(result))});
        }
        var definition = typeof item === 'string' ? definitionOf(context, item) : item;
        if (typeof definition.show === 'function') {
            try { if (!definition.show(row)) return {text: ''}; } catch (error) {}
        }
        var content = flat(value(context, definition, row, index));
        if (content === '-') return {text: ''};
        return {
            text: content,
            tone: definition.tone ? tone(definition, content, row, index, context.snapshot) : '',
            live: definition.relativeTime === true ? function () { return flat(value(context, definition, row, index)); } : null
        };
    }

    /* Money and states */

    function escapePattern(source) {
        return String(source).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    function isMoney(source) {
        if (!moneyPattern) {
            var currency = typeof getVar === 'function' ? getVar('CURRENCY') : null;
            var symbol = currency && currency.symbol ? '(?:' + escapePattern(currency.symbol) + '|[￥¥$€£])' : '[￥¥$€£]';
            var code = 'cny|rmb|usd|usdt' + (currency && currency.code ? '|' + escapePattern(currency.code) : '');
            moneyPattern = new RegExp('^(?:[+\\-]?\\s*' + symbol + '|(?:' + code + ')\\b)', 'i');
        }
        return moneyPattern.test(String(source || '').trim());
    }

    function statusTone(source) {
        source = String(source || '').trim();
        if (/(?:未锁定|未冻结|未过期)/i.test(source)) return 'success';
        if (/^(?:锁定|冻结|过期)$/i.test(source) || /(?:已锁定|锁定中|已冻结|冻结中|已过期|locked|frozen|expired)/i.test(source)) return 'danger';
        if (/(?:(?:未|不|非)(?:启用|完成|开启|上线|上架|通过|支付|处理|正常|成功|在线|运行)|停用|关闭|失败|禁用|删除|拒绝|驳回|异常|下架|离线|disabled|inactive|failed|failure|closed|offline|error)/i.test(source)) return 'danger';
        if (/(?:等待|待处理|待审核|待支付|审核中|进行中|处理中|待启用|待发货|未发货|部分|pending|processing|review)/i.test(source)) return 'warning';
        if (/(?:成功|正常|启用|完成|开启|在线|运行中|上架|通过|已支付|已处理|已发货|enabled|active|running|success|completed|online|approved)/i.test(source)) return 'success';
        return 'neutral';
    }

    /** danger, warning, success or neutral, from the definition's own rule or the wording */
    function tone(definition, source, row, index, snapshot) {
        var result = definition && definition.tone;
        if (typeof result === 'function') {
            try { result = result(source, row, index, snapshot); } catch (error) { result = ''; }
        }
        if (result && typeof result === 'object') result = result[source] === undefined ? result.default : result[source];
        result = String(result || '').trim().toLowerCase();
        var aliases = {error: 'danger', critical: 'danger', positive: 'success', pending: 'warning', default: 'neutral', primary: 'neutral', info: 'neutral', muted: 'neutral'};
        result = aliases[result] || result;
        return ['danger', 'warning', 'success', 'neutral'].indexOf(result) >= 0 ? result : statusTone(source);
    }

    /* Pictures */

    function pictureSource(source) {
        if (Array.isArray(source)) source = source[0];
        if (source && typeof source === 'object') source = source.url || source.src || source.path || source.avatar || source.image;
        if (typeof source !== 'string') return '';
        source = source.trim();
        return /^(?:data:image\/|blob:|https?:\/\/|\/\/|\/)/i.test(source) ? source : '';
    }

    /** Payment methods the shop ships artwork for; anything else shows the picture its owner set */
    function paymentPicture(source) {
        var own = '';
        if (source && typeof source === 'object') {
            own = pictureSource(source.icon || source.logo || source.image);
            source = source.name || source.title || source.code || '';
        }
        var name = String(source || '').trim();
        if (/usdt/i.test(name)) return '/assets/common/images/usdt.png';
        if (/(?:支付宝|alipay)/i.test(name)) return '/assets/common/images/alipay.png';
        if (/(?:微信|wechat)/i.test(name)) return '/assets/user/images/cash/wechat.png';
        return own;
    }

    function mediaDefinition(recipe, row) {
        var configured = recipe && recipe.media;
        if (Array.isArray(configured)) configured = configured[0];
        if (configured) return typeof configured === 'string' ? {field: configured} : configured;
        var field = ['avatar', 'cover', 'image', 'icon', 'logo', 'thumb', 'thumbnail'].find(function (name) { return pictureSource(raw(row, name)); });
        return field ? {field: field} : null;
    }

    function mediaFields(definition) {
        var fields = definition && (definition.fields || definition.field) || [];
        return (Array.isArray(fields) ? fields : [fields]).filter(Boolean);
    }

    function fallbackIcon(recipe) {
        var type = (recipe && [recipe.id, recipe.pageType, recipe.workflow].filter(Boolean).join(' ')) || '';
        if (/user|member|manage/i.test(type)) return 'person';
        if (/category|group/i.test(type)) return 'folder';
        if (/coupon/i.test(type)) return 'coupon';
        if (/commodity|product|catalog|inventory|card/i.test(type)) return 'box';
        if (/bill|cash|payment|pay\b/i.test(type)) return 'wallet';
        if (/order|trade/i.test(type)) return 'receipt';
        if (/ticket|message/i.test(type)) return 'bubble';
        if (/plugin|store|application/i.test(type)) return 'puzzle';
        if (/file|media/i.test(type)) return 'doc';
        return 'list';
    }

    /** {source, thumb, icon, circle, name, preview} for the square at the start of a row */
    function media(recipe, row) {
        var definition = mediaDefinition(recipe, row);
        var pictured = !definition || typeof definition.show !== 'function' || definition.show(row);
        var source = '';
        var thumb = '';
        (pictured ? mediaFields(definition) : []).some(function (field) {
            var stored = raw(row, field);
            source = definition.type === 'payment' ? paymentPicture(stored) : pictureSource(stored);
            if (source && definition.thumbs === true) thumb = pictureSource(raw(row, field + '_thumb'));
            return Boolean(source);
        });
        var icon = definition && definition.icon;
        if (typeof icon === 'function') icon = icon(row);
        return {
            source: source,
            thumb: thumb,
            icon: icon || (definition && definition.fallbackIcon) || fallbackIcon(recipe),
            circle: !!(definition && definition.shape === 'circle'),
            name: definition && definition.name ? line(raw(row, definition.name)) : '',
            preview: !!(source && definition.preview !== false && definition.type !== 'payment')
        };
    }

    /** Thumbnail first, the original when that is missing, the icon underneath when both are */
    function picture(source, thumb, size) {
        var image = document.createElement('img');
        var original = thumb && thumb !== source ? source : '';
        image.alt = '';
        image.decoding = 'async';
        image.loading = 'lazy';
        image.width = size;
        image.height = size;
        image.addEventListener('load', function () { image.parentNode && image.parentNode.classList.add('has-image'); });
        image.addEventListener('error', function () {
            if (original) {
                image.src = original;
                original = '';
            } else image.remove();
        });
        image.src = thumb || source;
        return image;
    }

    function mediaNode(item, size, className) {
        var node = api.ui.element('span', className + (item.circle ? ' is-circle' : ''));
        if (item.circle && item.name && !item.source) node.appendChild(api.ui.avatar(item.name));
        else node.appendChild(api.iconNode(item.icon));
        if (item.source) node.appendChild(picture(item.source, item.thumb, size));
        return node;
    }

    /* A whole row */

    /** The name of a record; its number only where there is nothing better */
    function primaryColumn(columns) {
        var ending = function (pattern) { return columns.find(function (column) { return pattern.test(column.field); }); };
        return ending(/(?:^|\.)(?:name|title|username|trade_no)$/i) || ending(/(?:^|\.)id$/i) || columns[0];
    }

    /** "库存 12" for bare numbers, the words themselves for anything that explains itself */
    function labelled(definition) {
        return function (row, index, snapshot, context) {
            var found = part(context, definition, row, index);
            if (found.text && definition.compactLabel !== false && /^[\d.,\s%+\-/]+$/.test(found.text)) found.text = line(definition.compactLabel || definition.label || definition.field) + ' ' + found.text;
            return found;
        };
    }

    /** The switch or the button at the end of a row, under the names older recipes gave them */
    function controlOf(recipe) {
        var toggle = definitions(recipe, 'inlineSwitch')[0];
        var offer = recipe.cardCta;
        if (recipe.row && recipe.row.control !== undefined) return recipe.row.control;
        if (toggle) return {type: 'switch', field: toggle.field, label: toggle.label};
        if (!offer) return null;
        return function (row, index, snapshot) {
            return typeof offer.show !== 'function' || offer.show(row, index, snapshot) ? {type: 'button', label: i18n(line(offer.label || '查看')), action: offer.action} : {type: 'next'};
        };
    }

    /**
     * Where each field goes. A recipe says so in `row` {title, detail, value, state, time, icon, badge, control, mail}; whatever it
     * leaves out, and every list without a recipe, is filled from the older recipe fields or the visible columns.
     */
    function layout(context) {
        var recipe = context.recipe || {};
        var own = recipe.row || {};
        var primary = definitions(recipe, 'primary');
        var status = definitions(recipe, 'status');
        var metrics = definitions(recipe, 'metrics');
        var title = primary[0] || columnDefinition(primaryColumn(context.columns));
        var money = definitions(recipe, 'prominent')[0] || metrics.find(function (item) { return item.prominent === true; }) || null;
        var used = [title].concat(primary, status, metrics).filter(Boolean).map(function (item) { return item.field; });
        var others = context.columns.filter(function (column) {
            return used.indexOf(column.field) < 0 && ['switch', 'input', 'select', 'image'].indexOf(column.type) < 0;
        }).map(columnDefinition);
        var state = status[0];
        if (!recipe.id && !state) {
            state = context.columns.find(function (column) { return column.dict && /status|state/i.test(column.field); });
            state = state && columnDefinition(state);
        }
        var facts = metrics.length || recipe.autoMetrics === false ? metrics : others.filter(function (item) { return !isTime(item) && item.field !== 'id' && (!state || item.field !== state.field); });
        var first = definitions(recipe, 'subtitle')[0] || primary[1];
        var time = context.columns.concat(definitions(recipe, 'details')).find(function (item) { return /(?:^|\.)creat(?:e|ed)_(?:time|at)$/.test(item.field); }) || others.find(isTime);
        return {
            title: own.title || title,
            titleSource: own.title ? null : title,
            extra: own.extra ? [].concat(own.extra) : [],
            detail: own.detail ? [].concat(own.detail) : (first ? [first] : []).concat(status.slice(1), facts.filter(function (item) { return item !== money; }).map(labelled)),
            limit: own.detail ? Infinity : 2,
            value: own.value === undefined ? money : own.value,
            guess: own.value === undefined && !money && !own.detail,
            state: own.state === undefined ? state : own.state,
            time: own.time === undefined ? (time ? time.field : '') : own.time,
            icon: own.icon,
            badge: own.badge,
            mail: own.mail === true,
            control: controlOf(recipe)
        };
    }

    /** {title, detail [parts], value, state, time, icon, badge, control}: a row in the terms of the list, ready to paint */
    function describe(context, row, index) {
        var plan = context.layout;
        var settle = function (source) {
            if (typeof source !== 'function') return source || null;
            try { return source(row, index, context.snapshot); } catch (error) { return null; }
        };
        var read = function (item) {
            if (typeof item !== 'function') return part(context, item, row, index);
            return part(context, function () { return item(row, index, context.snapshot, context); }, row, index);
        };
        var title = plan.titleSource ? line(primaryValue(context, plan.titleSource, row, index)) : read(plan.title).text;
        var value = read(plan.value);
        var detail = plan.detail.map(read).filter(function (item) { return item.text && item.text !== title; });
        if (plan.guess && !value.text) {
            var money = detail.findIndex(function (item) { return isMoney(item.text); });
            if (money >= 0) value = detail.splice(money, 1)[0];
        }
        return {
            title: title && title !== '-' ? title : i18n('记录') + ' ' + (index + 1),
            detail: detail.slice(0, plan.limit),
            extra: plan.extra.map(read).filter(function (item) { return item.text; }),
            value: value,
            state: read(plan.state),
            time: plan.time ? raw(row, plan.time) : '',
            icon: settle(plan.icon),
            badge: settle(plan.badge),
            control: settle(plan.control)
        };
    }

    /* Trees */

    function treeClass(element, parent) {
        var found = element ? Array.from(element.classList).find(function (name) { return parent ? /^treegrid-parent-/.test(name) : /^treegrid-(?!parent-)/.test(name); }) : '';
        return found ? found.replace(parent ? 'treegrid-parent-' : 'treegrid-', '') : '';
    }

    function treeKey(source) {
        return source === null || source === undefined ? '' : String(source).trim();
    }

    /** Every row with its parent, children and depth, from the rendered tree or the rows' own parent ids; null for flat lists */
    function tree(context) {
        var recipe = context.recipe;
        if (!recipe || (recipe.pageType !== 'tree-list' && recipe.tree !== true)) return null;
        var elements = Array.from(context.element.querySelectorAll('tbody tr'));
        var byIndex = {};
        elements.forEach(function (element, position) {
            var index = parseInt(element.getAttribute('data-index'), 10);
            byIndex[Number.isNaN(index) ? position : index] = element;
        });
        var nodes = (context.snapshot.rows || []).map(function (row, index) {
            var element = byIndex[index] || elements[index] || null;
            var parent = [raw(row, 'pid'), raw(row, 'parent_id'), raw(row, 'parent.id')].find(function (source) { return source !== undefined; });
            return {
                index: index,
                id: treeKey(raw(row, 'id')),
                key: treeClass(element, false) || treeKey(raw(row, 'id')),
                parentKey: treeClass(element, true) || treeKey(parent),
                level: Math.max(element ? element.querySelectorAll('.treegrid-indent').length : 0, parseInt(raw(row, '_level'), 10) || 0),
                parent: null,
                children: [],
                depth: null
            };
        });
        var known = {};
        nodes.forEach(function (node) { if (node.id) known[node.id] = node; });
        nodes.forEach(function (node) { if (node.key) known[node.key] = node; });
        var depthOf = function (node, trail) {
            if (node.depth !== null) return node.depth;
            var parent = node.parentKey && known[node.parentKey];
            if (parent === node || trail.indexOf(parent) >= 0) parent = null;
            node.parent = parent || null;
            node.depth = Math.min(parent ? depthOf(parent, trail.concat(node)) + 1 : Math.max(node.level, 0), 9);
            return node.depth;
        };
        nodes.forEach(function (node) { depthOf(node, []); });
        nodes.forEach(function (node) { if (node.parent) node.parent.children.push(node); });
        return nodes;
    }

    /* Clipboard */

    function copy(content) {
        content = content == null ? '' : String(content).trim();
        if (!content) return false;
        var done = function () { message.success('已复制'); };
        var select = function () {
            var input = document.createElement('textarea');
            input.value = content;
            input.readOnly = true;
            input.className = 'admin-mobile-copy-source';
            // Focus may not leave an open panel, so the helper goes inside the one on top
            (Array.from(document.querySelectorAll('.admin-mobile-overlay.is-open')).pop() || document.body).appendChild(input);
            input.select();
            input.setSelectionRange(0, content.length);
            var copied = false;
            try { copied = document.execCommand('copy'); } catch (error) {}
            input.remove();
            if (copied) done();
            else message.error('复制失败');
        };
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') navigator.clipboard.writeText(content).then(done, select);
        else select();
        return true;
    }

    api.relativeTimeTimestamp = timestamp;
    api.formatRelativeTime = relative;
    /** {title, text: a line or several, action: the verb, danger, cancel}: a question asked in few words, run when it is confirmed */
    function ask(question, run) {
        var lines = [].concat(question.text || []).filter(Boolean);
        window.Swal.fire({
            titleText: question.title,
            html: lines.length ? api.ui.element('div', '', lines.map(function (item) { return api.ui.element('div', '', item); })) : '',
            showCancelButton: typeof run === 'function',
            cancelButtonText: i18n('取消'),
            confirmButtonText: question.action || i18n('确定'),
            didOpen: function (popup) { if (question.danger) popup.classList.add('is-destructive'); }
        }).then(function (result) {
            if (result.isConfirmed === true || result.value === true) {
                if (typeof run === 'function') run();
            } else if (typeof question.cancel === 'function') question.cancel();
        });
    }

    api.ask = ask;
    api.listText = {
        text: text,
        line: line,
        raw: raw,
        filled: filled,
        day: day,
        date: date,
        hour: hour,
        brief: brief,
        moment: moment,
        relative: relative,
        isTime: isTime,
        live: live,
        stopLive: stopLive,
        visibleColumns: visibleColumns,
        detailColumns: detailColumns,
        columnFor: columnFor,
        columnDefinition: columnDefinition,
        definitions: definitions,
        definitionOf: definitionOf,
        part: part,
        markup: markup,
        value: value,
        primaryValue: primaryValue,
        inlineContent: inlineContent,
        sanitize: sanitize,
        isMoney: isMoney,
        tone: tone,
        media: media,
        mediaFields: function (recipe, row) { return mediaFields(mediaDefinition(recipe, row)); },
        mediaNode: mediaNode,
        paymentPicture: paymentPicture,
        layout: layout,
        describe: describe,
        tree: tree,
        copy: copy
    };
}(window, document));
