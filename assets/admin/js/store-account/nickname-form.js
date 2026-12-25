/* Nickname field for the profile editor: live counter, the store's character rules checked locally for
   instant feedback (the store stays authoritative), cooldown / attempts / lock states, and the review flow. */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.NicknameForm) return;

    const {h, mi, fill, uid, storeStamp, shortTime} = SA;

    const RESERVED_PARTS = ['官方', '客服', '管理員', '管理员', 'admin', 'official', '系統', '系统', 'staff', 'moderator', 'support'];
    const RESERVED_NAMES = ['root', 'system', '已註銷使用者', 'deleteduser'];
    const ALLOWED = /^[\p{L}\p{Nd}\p{M} _\-.·]+$/u;
    const MARK_RUN = /\p{M}{3,}/u;
    //与商店一致：会被正规化成别的字的写法不收（数学字母、字母式符号、连字与表现形式、拉丁字母加组合符号）
    const LOOKALIKE = /[\u2100-\u214F\uFB00-\uFDFF\uFE70-\uFEFF\u{1D400}-\u{1D7FF}]|[A-Za-z]\p{M}/u;
    const LETTER = /\p{L}/u;

    const tidy = value => String(value || '').trim().replace(/\s+/gu, ' ');
    const keyOf = value => tidy(value).normalize('NFKC').toLowerCase().replace(/[\s_\-.·]/gu, '');
    const length = value => Array.from(value).length;
    const RESERVED_PART_KEYS = RESERVED_PARTS.map(keyOf);
    const RESERVED_NAME_KEYS = RESERVED_NAMES.map(keyOf);

    // Shared by the nickname and avatar reviews (avatars add violence / hate).
    const categoryText = category => ({
        ad: i18n('广告或联系方式'),
        abuse: i18n('不友善的内容'),
        hate: i18n('不友善的内容'),
        sexual: i18n('色情低俗内容'),
        violence: i18n('血腥暴力内容'),
        gore: i18n('血腥暴力内容'),
        political: i18n('政治敏感内容'),
        impersonation: i18n('冒充官方或他人'),
        other: i18n('其他原因')
    })[category] || i18n('其他原因');

    /** Same rules as the store (§5); returns an error message or ''. */
    const check = (value, rules) => {
        const text = tidy(value);
        if (!text) return i18n('请输入昵称');
        const size = length(text);
        if (size < rules.min) return fill(i18n('昵称至少需要 {min} 个字'), {min: rules.min});
        if (size > rules.max) return fill(i18n('昵称最多 {max} 个字'), {max: rules.max});
        if (!ALLOWED.test(text) || MARK_RUN.test(text) || LOOKALIKE.test(text)) return i18n('昵称只能使用文字、数字、空格和 _ - . ·');
        if (!LETTER.test(text)) return i18n('昵称里至少要有一个文字');
        const key = keyOf(text);
        if (RESERVED_NAME_KEYS.includes(key) || RESERVED_PART_KEYS.some(part => part && key.includes(part))) return i18n('这个昵称不能使用');
        return '';
    };

    const untilText = stamp => {
        const days = Math.ceil((stamp - Date.now()) / 86400000);
        if (days <= 1) {
            const hours = Math.max(1, Math.ceil((stamp - Date.now()) / 3600000));
            return fill(i18n('{n} 小时后'), {n: hours});
        }
        return fill(i18n('{n} 天后'), {n: days});
    };

    class NicknameForm {
        constructor(profile, options) {
            this.options = options || {};
            this.profile = profile;
            this.reviewing = false;
            this.result = null;     // last review result shown under the field
            this.touched = false;
            this.lastSubmitted = '';
            this.timer = 0;
            this.build();
            this.update(profile);
        }

        build() {
            const id = uid('sa-nick');
            this.inputId = id;
            this.helpId = id + '-help';
            this.errorId = id + '-error';
            this.input = h('input', {
                id: id, class: 'sa-input__control', type: 'text', maxlength: '64', autocomplete: 'off', spellcheck: 'false',
                autocapitalize: 'off', enterkeyhint: 'done', 'aria-describedby': this.helpId + ' ' + this.errorId
            });
            this.counter = h('span', {class: 'sa-input__counter', 'aria-hidden': 'true'});
            this.submit = SA.dialog.button(i18n('提交审核'), {variant: 'primary', className: 'sa-nick__submit', type: 'submit', head: true});
            this.badge = h('span', {class: 'sa-field__badge', hidden: true});
            this.help = h('p', {class: 'sa-field__help', id: this.helpId});
            this.error = h('p', {class: 'sa-field__error', id: this.errorId, role: 'alert', hidden: true});
            this.meta = h('div', {class: 'sa-field__meta'});
            this.status = h('div', {class: 'sa-nick__status', 'aria-live': 'polite'});
            this.progress = h('div', {class: 'sa-nick__review', hidden: true},
                h('span', {class: 'sa-progress', 'aria-hidden': 'true'}, h('span')),
                h('span', {class: 'sa-nick__review-text', text: i18n('正在审核昵称，通常几秒钟就好')}));
            this.form = h('form', {class: 'sa-field sa-nick', novalidate: true},
                h('div', {class: 'sa-field__head'},
                    h('label', {class: 'sa-field__label', for: id, text: i18n('昵称')}),
                    this.badge),
                h('div', {class: 'sa-input-row'},
                    h('div', {class: 'sa-input'}, this.input, this.counter),
                    this.submit),
                this.error, this.help, this.progress, this.meta, this.status);
            this.element = this.form;
            if (SA.phone()) {
                // the button sits in the sheet's title bar, outside the form
                this.form.id = id + '-form';
                this.submit.setAttribute('form', this.form.id);
            }

            this.input.addEventListener('input', () => {
                this.touched = true;
                this.result = null;
                this.renderStatus();
                this.paintCounter();
                this.syncSubmit();
                window.clearTimeout(this.timer);
                const message = check(this.input.value, this.profile.rules);
                // Too short / empty is only reported on blur or submit; the rest shows after a short pause.
                if (!message || this.isShortError(message)) {
                    this.showError('');
                } else if (message !== this.error.textContent) {
                    this.timer = window.setTimeout(() => this.showError(message), 450);
                }
            });
            this.input.addEventListener('blur', () => {
                if (!this.touched || !tidy(this.input.value)) return;
                const message = check(this.input.value, this.profile.rules);
                if (message) this.showError(message);
            });
            this.form.addEventListener('submit', event => {
                event.preventDefault();
                this.send();
            });
        }

        isShortError(message) {
            return message === fill(i18n('昵称至少需要 {min} 个字'), {min: this.profile.rules.min}) || message === i18n('请输入昵称');
        }

        /* ---------- state ---------- */

        current() {
            return this.profile.nicknameState === 'active' ? this.profile.nickname : '';
        }

        blocked() {
            const p = this.profile;
            if (p.nicknameLocked) return 'locked';
            const next = storeStamp(p.nextChangeAt);
            if (Number.isFinite(next) && next > Date.now()) return 'cooldown';
            if (p.nicknameAttemptsLeft === 0) return 'attempts';
            return '';
        }

        isDirty() {
            const text = tidy(this.input.value);
            return this.touched && !this.reviewing && text !== tidy(this.current()) && text !== this.lastSubmitted;
        }

        update(profile) {
            this.profile = profile;
            if (!this.touched || tidy(this.input.value) === tidy(profile.nickname)) {
                this.input.value = this.current();
                this.touched = false;
            }
            this.paint();
        }

        paint() {
            const p = this.profile;
            const blocked = this.blocked();
            this.input.disabled = !!blocked && !this.reviewing;
            this.input.readOnly = this.reviewing;
            this.input.placeholder = p.alias ? fill(i18n('未设置时显示为 {alias}'), {alias: p.alias}) : i18n('输入昵称');

            const badge = p.nicknameState === 'active' ? ['is-ok', i18n('已生效')]
                : p.nicknameState === 'rejected' ? ['is-warn', i18n('未通过审核')]
                    : p.nicknameState === 'reset' ? ['is-muted', i18n('已被重置')] : null;
            this.badge.hidden = !badge;
            if (badge) {
                this.badge.className = 'sa-field__badge ' + badge[0];
                this.badge.textContent = badge[1];
            }

            this.help.hidden = !!blocked && !this.reviewing;
            this.help.replaceChildren(
                h('span', {text: fill(i18n('{min}–{max} 个字，可以用文字、数字、空格和 _ - . ·'), {min: p.rules.min, max: p.rules.max})}),
                h('span', {text: fill(i18n('提交后需要审核，通过后 {days} 天内不能再改'), {days: p.rules.cooldownDays})}));

            const meta = [];
            if (blocked === 'locked') {
                meta.push(h('span', {class: 'sa-meta is-warn'}, mi('lock'), i18n('昵称已被商店锁定，暂时不能修改')));
            } else if (blocked === 'cooldown') {
                const next = storeStamp(p.nextChangeAt);
                meta.push(h('span', {class: 'sa-meta'}, mi('schedule'),
                    fill(i18n('下次可修改：{time}（{left}）'), {time: shortTime(next), left: untilText(next)})));
            } else if (blocked === 'attempts') {
                meta.push(h('span', {class: 'sa-meta is-warn'}, mi('block'), i18n('今天的提交次数已用完，请明天再试')));
            } else if (p.nicknameAttemptsLeft !== null && p.nicknameAttemptsLeft <= 3) {
                meta.push(h('span', {class: 'sa-meta'}, mi('info'), fill(i18n('今天还可以提交 {n} 次'), {n: p.nicknameAttemptsLeft})));
            }
            this.meta.replaceChildren(...meta);
            this.meta.hidden = !meta.length;
            this.renderStatus();
            this.paintCounter();
            this.syncSubmit();
        }

        paintCounter() {
            const size = length(tidy(this.input.value));
            this.counter.textContent = size + '/' + this.profile.rules.max;
            this.counter.classList.toggle('is-over', size > this.profile.rules.max);
        }

        syncSubmit() {
            const text = tidy(this.input.value);
            const same = text === tidy(this.current());
            this.submit.disabled = this.reviewing || !!this.blocked() || !text || same;
        }

        showError(message) {
            this.error.textContent = message || '';
            this.error.hidden = !message;
            this.input.setAttribute('aria-invalid', message ? 'true' : 'false');
            this.form.classList.toggle('has-error', !!message);
        }

        renderStatus() {
            const p = this.profile;
            const r = this.result;
            const nodes = [];
            if (r && r.type === 'notice') {
                nodes.push(SA.dialog.callout('info', null, r.text, 'schedule'));
            } else if (r && r.type === 'approved') {
                nodes.push(SA.dialog.callout('success', i18n('昵称已生效'),
                    fill(i18n('现在大家看到的是「{name}」。'), {name: r.name})));
            } else if (r && r.type === 'rejected') {
                nodes.push(this.rejection(r.name, r.category, r.reason));
            } else if (!this.touched && p.nicknameState === 'rejected' && p.lastRejection) {
                nodes.push(this.rejection(p.lastRejection.nickname, p.lastRejection.category, p.lastRejection.reason));
            } else if (!this.touched && p.nicknameState === 'reset' && p.alias) {
                nodes.push(SA.dialog.callout('info', i18n('昵称已被商店重置'),
                    fill(i18n('现在大家看到的是 {alias}，可以重新设置一个昵称。'), {alias: p.alias})));
            } else if (!this.touched && p.nicknameState === 'none' && p.alias) {
                nodes.push(h('p', {class: 'sa-nick__note'}, mi('visibility'),
                    h('span', {text: fill(i18n('还没有昵称，大家现在看到的是 {alias}。'), {alias: p.alias})})));
            }
            this.status.replaceChildren(...nodes);
        }

        rejection(name, category, reason) {
            const alias = this.profile.alias;
            const lines = [h('p', {class: 'sa-callout__reason'},
                h('span', {class: 'sa-callout__tag', text: categoryText(category)}),
                reason ? h('span', {text: reason}) : null)];
            if (alias) lines.push(h('p', {text: fill(i18n('现在大家看到的是 {alias}，可以换一个昵称再试。'), {alias: alias})}));
            return SA.dialog.callout('warning', name ? fill(i18n('「{name}」没有通过审核'), {name: name}) : i18n('昵称没有通过审核'), lines, 'gpp_maybe');
        }

        /* ---------- review ---------- */

        setReviewing(value) {
            this.reviewing = value;
            this.progress.hidden = !value;
            this.form.classList.toggle('is-reviewing', value);
            SA.dialog.setLoading(this.submit, value, value ? i18n('审核中…') : i18n('提交审核'));
            this.paint();
        }

        send() {
            if (this.reviewing || this.blocked()) return;
            const name = tidy(this.input.value);
            const message = check(name, this.profile.rules);
            if (message) {
                this.showError(message);
                this.input.focus();
                return;
            }
            if (name === tidy(this.current())) return;
            this.showError('');
            this.result = null;
            this.lastSubmitted = name;
            this.setReviewing(true);
            if (this.options.onBusy) this.options.onBusy(true);
            SA.request('profileNickname', {nickname: name}).then(data => {
                const profile = data && data.profile ? SA.setProfile(data.profile) : this.profile;
                const approved = data && data.result === 'approved';
                this.touched = !approved;
                this.result = approved
                    ? {type: 'approved', name: profile.nickname || name}
                    : {type: 'rejected', name: name, category: String(data && data.category || ''), reason: SA.clean(data && data.reason, 120)};
                this.setReviewing(false);
                this.update(profile);
                this.finish(approved
                    ? fill(i18n('昵称「{name}」已生效'), {name: profile.nickname || name})
                    : fill(i18n('「{name}」没有通过审核'), {name: name}), approved ? 'success' : 'warning');
                if (!approved && this.input.isConnected) {
                    this.input.focus();
                    this.input.select();
                }
                if (approved && this.options.onApproved) this.options.onApproved(profile);
            }, error => {
                this.setReviewing(false);
                const text = SA.errorText(error);
                // The store being busy or the reviewer being down is not the name's fault: say so without marking the field invalid.
                if (text && (error.network || Number(error.code) === 503 || /稍后再试|稍後再試|暂时|暫時|太频繁|太頻繁|later|unavailable/i.test(text))) {
                    this.result = {type: 'notice', text: text};
                    this.renderStatus();
                } else if (text) {
                    this.showError(text);
                }
                if (this.options.onAnnounce && text) this.options.onAnnounce(text);
                if (!this.form.isConnected && text) SA.notify('error', text);
            }).finally(() => {
                if (this.options.onBusy) this.options.onBusy(false);
            });
        }

        finish(text, tone) {
            if (this.options.onAnnounce) this.options.onAnnounce(text);
            if (!this.form.isConnected) SA.notify(tone === 'success' ? 'success' : 'warning', text);
        }
    }

    /** One line for where the nickname is only listed: what stands in its way, or what others see instead. */
    const summary = profile => {
        const next = storeStamp(profile.nextChangeAt);
        if (profile.nicknameLocked) return i18n('昵称已被商店锁定，暂时不能修改');
        if (profile.nicknameState === 'rejected' && profile.lastRejection && profile.lastRejection.nickname) return fill(i18n('「{name}」没有通过审核'), {name: profile.lastRejection.nickname});
        if (profile.nicknameState === 'reset') return i18n('昵称已被商店重置');
        if (Number.isFinite(next) && next > Date.now()) return fill(i18n('下次可修改：{time}（{left}）'), {time: shortTime(next), left: untilText(next)});
        return profile.nicknameState !== 'active' && profile.alias ? fill(i18n('还没有昵称，大家现在看到的是 {alias}。'), {alias: profile.alias}) : '';
    };

    NicknameForm.summary = summary;
    NicknameForm.check = check;
    NicknameForm.categoryText = categoryText;
    NicknameForm.key = keyOf;
    SA.NicknameForm = NicknameForm;
})(window, document);
