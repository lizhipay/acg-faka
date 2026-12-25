/* Store account password dialogs: change (same endpoint and fields as the old popup: old_password, new_password, kick)
   and first-time set for accounts created with GitHub, which have no usable password yet (profileSetPassword). */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.passwordDialog) return;

    const {h, mi, uid} = SA;
    const MIN = 6;
    const MAX = 26;

    // On the phone: a row of the admin's own form (js/mobile/fields.js), with its error below the text.
    const phoneField = (mobile, label, input, extra) => {
        input.className = '';
        const node = h('div', {class: 'admin-mobile-field'},
            h('label', {class: 'admin-mobile-field__label required', for: input.id, text: label}),
            h('div', {class: 'admin-mobile-field__control'}, input, extra || null));
        return {node, input, error: {get hidden() { return !node.classList.contains('admin-mobile-field-invalid'); }}, set(message) {
            if (message) mobile.fields.setError(node, message);
            else mobile.fields.clearError(node);
        }};
    };

    const field = (label, input, extra) => {
        if (SA.phone()) return phoneField(SA.phone(), label, input, extra);
        const error = h('p', {class: 'sa-field__error', id: input.id + '-error', role: 'alert', hidden: true});
        input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), error.id].filter(Boolean).join(' '));
        const node = h('div', {class: 'sa-field'},
            h('div', {class: 'sa-field__head'}, h('label', {class: 'sa-field__label', for: input.id, text: label})),
            h('div', {class: 'sa-input'}, input, extra || null),
            error);
        return {node, input, error, set(message) {
            error.textContent = message || '';
            error.hidden = !message;
            input.setAttribute('aria-invalid', message ? 'true' : 'false');
            node.classList.toggle('has-error', !!message);
        }};
    };

    const revealButton = input => {
        const reveal = h('button', {type: 'button', class: 'sa-icon-btn sa-input__reveal', 'aria-label': i18n('显示密码'), 'aria-pressed': 'false', 'aria-controls': input.id}, mi('visibility'));
        reveal.addEventListener('click', () => {
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            reveal.setAttribute('aria-pressed', show ? 'true' : 'false');
            reveal.setAttribute('aria-label', show ? i18n('隐藏密码') : i18n('显示密码'));
            reveal.replaceChildren(mi(show ? 'visibility_off' : 'visibility'));
        });
        return reveal;
    };

    // The phone lays the rows out itself: `done` runs on Return in the last field. Returns the way to let go of them.
    const phoneRows = (form, done) => {
        const mobile = SA.phone();
        const rows = mobile ? mobile.fields.mount(form, {onReturn: done}) : null;
        return () => rows && rows.unmount();
    };

    const open = opener => {
        const mobile = SA.phone();
        const oldInput = h('input', {id: uid('sa-pw-old'), class: 'sa-input__control', type: 'password', autocomplete: 'current-password', 'data-autofocus': true, placeholder: i18n('请输入旧密码')});
        const newInput = h('input', {id: uid('sa-pw-new'), class: 'sa-input__control', type: 'password', autocomplete: 'new-password', maxlength: String(MAX), placeholder: i18n('6位字符以上')});
        const oldField = field(i18n('旧密码'), oldInput);
        const newField = field(i18n('新密码'), newInput, revealButton(newInput));
        const caution = i18n('旧密码输入错误超过') + '10' + i18n('次，将会永久封禁账户，请慎重操作。');
        const kickText = i18n('如果开启此功能，当您修改密码时，所有已登录服务器将被强制下线，必须使用新密码重新登录。建议仅在账号可能被他人盗用时使用，平时无需勾选。');

        const kickId = uid('sa-pw-kick');
        const kickSwitch = mobile ? mobile.ui.toggle({label: i18n('踢除其他登录')}) : null;
        const kick = kickSwitch ? kickSwitch.input : h('input', {id: kickId, type: 'checkbox', class: 'sa-switch__input', role: 'switch', 'aria-describedby': kickId + '-desc'});
        const kickRow = kickSwitch ? mobile.ui.group({rows: kickSwitch, note: kickText}) : h('div', {class: 'sa-switch-row'},
            h('div', {class: 'sa-switch-row__text'},
                h('label', {class: 'sa-field__label', for: kickId, text: i18n('踢除其他登录')}),
                h('p', {class: 'sa-field__help', id: kickId + '-desc', text: kickText})),
            h('label', {class: 'sa-switch', for: kickId}, kick, h('span', {class: 'sa-switch__track', 'aria-hidden': 'true'}, h('span', {class: 'sa-switch__thumb'}))));

        const general = h('div', {class: 'sa-pw__error', hidden: true});
        const enter = h('button', {type: 'submit', hidden: true, tabindex: '-1', 'aria-hidden': 'true'});
        if (mobile) oldField.node.append(h('small', {class: 'admin-mobile-form-help', text: caution}));
        const form = mobile
            ? h('form', {class: 'sa-pw', novalidate: true}, h('div', {class: 'admin-mobile-fields'}, oldField.node, newField.node), general, kickRow, enter)
            : h('form', {class: 'sa-pw', novalidate: true}, SA.dialog.callout('warning', null, caution), oldField.node, newField.node, kickRow, general, enter);

        const cancel = SA.dialog.button(i18n('取消'), {variant: 'text', dismiss: true, onClick: () => dlg.close()});
        const submit = SA.dialog.button(i18n('确认修改'), {variant: 'primary', head: true, onClick: () => send()});
        const release = phoneRows(form, () => send());
        let sending = false;

        const dlg = SA.dialog.open({
            title: mobile ? i18n('修改密码') : i18n('修改应用商店账户密码'),
            size: 'sm',
            className: 'sa-dlg--password',
            opener: opener,
            body: form,
            footer: [cancel, submit],
            onClose: release,
            canClose: () => {
                if (sending) return false;
                if (!oldInput.value && !newInput.value) return true;
                return SA.dialog.confirm({
                    title: i18n('放弃未保存的修改？'),
                    text: i18n('填写的密码不会保存。'),
                    okText: i18n('放弃'),
                    cancelText: i18n('继续编辑'),
                    danger: true
                });
            }
        });

        oldInput.addEventListener('input', () => oldField.set(''));
        newInput.addEventListener('input', () => {
            newField.set('');
            general.hidden = true;
        });
        form.addEventListener('submit', event => {
            event.preventDefault();
            send();
        });

        const validate = () => {
            let ok = true;
            if (!oldInput.value) {
                oldField.set(i18n('请输入旧密码'));
                ok = false;
            }
            const size = newInput.value.trim().length;
            if (!size) {
                newField.set(i18n('请输入新密码'));
                ok = false;
            } else if (size < MIN || size > MAX) {
                newField.set(i18n('新密码需要 6–26 个字符'));
                ok = false;
            }
            if (!ok) (oldField.error.hidden ? newInput : oldInput).focus();
            return ok;
        };

        function send() {
            if (sending || !validate()) return;
            sending = true;
            dlg.setBusy(true);
            SA.dialog.setLoading(submit, true, i18n('正在修改…'));
            general.hidden = true;
            SA.request('editPassword', {old_password: oldInput.value, new_password: newInput.value, kick: kick.checked ? 1 : 0}).then(() => {
                sending = false;
                dlg.setBusy(false);
                oldInput.value = '';
                newInput.value = '';
                dlg.close(true);
                SA.notify('success', i18n('密码已修改'));
            }, error => {
                sending = false;
                dlg.setBusy(false);
                SA.dialog.setLoading(submit, false, i18n('确认修改'));
                const text = SA.errorText(error);
                if (!text) return;
                // the phone's sheet can be put away while the answer is still on its way
                if (!form.isConnected) {
                    SA.notify('error', text);
                    return;
                }
                if (/旧密码|舊密碼|old password/i.test(text)) {
                    oldField.set(text);
                    oldInput.focus();
                    oldInput.select();
                } else if (/新密码|新密碼|new password/i.test(text)) {
                    newField.set(text);
                    newInput.focus();
                } else {
                    general.replaceChildren(mi('error_outline'), h('span', {text: text}));
                    general.hidden = false;
                }
                dlg.announce(text);
            });
        }
    };

    /** options: {onClose()} */
    const openSet = (opener, options) => {
        const o = options || {};
        const account = SA.state.account;
        const username = account && account.username ? account.username : '';
        const newInput = h('input', {id: uid('sa-pw-set'), class: 'sa-input__control', type: 'password', autocomplete: 'new-password', maxlength: String(MAX), 'data-autofocus': true, placeholder: i18n('6–26 个字符')});
        const againInput = h('input', {id: uid('sa-pw-again'), class: 'sa-input__control', type: 'password', autocomplete: 'new-password', maxlength: String(MAX), placeholder: i18n('再输入一次')});
        // a hidden username lets password managers file the new password under the right account
        const userField = username ? h('input', {type: 'text', name: 'username', autocomplete: 'username', value: username, hidden: true, tabindex: '-1', 'aria-hidden': 'true', readonly: true}) : null;
        const newField = field(i18n('新密码'), newInput, revealButton(newInput));
        const againField = field(i18n('确认新密码'), againInput);

        const intro = username
            ? h('p', {class: 'sa-pw__intro'},
                h('span', {text: i18n('这个账户还没有登录密码。设置后，可以用以下账号和密码登录应用商店：')}),
                h('span', {class: 'sa-pw__account'}, mi('person_outline'), h('bdi', {text: username})))
            : h('p', {class: 'sa-pw__intro'}, h('span', {text: i18n('这个账户还没有登录密码。设置后，可以用账号和密码登录应用商店。')}));
        const general = h('div', {class: 'sa-pw__error', hidden: true});
        const form = h('form', {class: 'sa-pw', novalidate: true},
            intro, userField, SA.phone() ? h('div', {class: 'admin-mobile-fields'}, newField.node, againField.node) : [newField.node, againField.node], general,
            h('button', {type: 'submit', hidden: true, tabindex: '-1', 'aria-hidden': 'true'}));

        const cancel = SA.dialog.button(i18n('取消'), {variant: 'text', dismiss: true, onClick: () => dlg.close()});
        const submit = SA.dialog.button(i18n('保存密码'), {variant: 'primary', head: true, onClick: () => send()});
        const release = phoneRows(form, () => send());
        let sending = false;

        const dlg = SA.dialog.open({
            title: SA.phone() ? i18n('设置密码') : i18n('设置应用商店账户密码'),
            size: 'sm',
            className: 'sa-dlg--password',
            opener: opener,
            body: form,
            footer: [cancel, submit],
            onClose: () => {
                release();
                if (typeof o.onClose === 'function') o.onClose();
            },
            canClose: () => {
                if (sending) return false;
                if (!newInput.value && !againInput.value) return true;
                return SA.dialog.confirm({
                    title: i18n('放弃未保存的修改？'),
                    text: i18n('填写的密码不会保存。'),
                    okText: i18n('放弃'),
                    cancelText: i18n('继续编辑'),
                    danger: true
                });
            }
        });

        newInput.addEventListener('input', () => {
            newField.set('');
            general.hidden = true;
        });
        againInput.addEventListener('input', () => againField.set(''));
        form.addEventListener('submit', event => {
            event.preventDefault();
            send();
        });

        const validate = () => {
            const size = Array.from(newInput.value).length;
            let target = null;
            if (!size) {
                newField.set(i18n('请输入新密码'));
                target = newInput;
            } else if (size < MIN || size > MAX) {
                newField.set(i18n('新密码需要 6–26 个字符'));
                target = newInput;
            } else if (!againInput.value) {
                againField.set(i18n('请再输入一次新密码'));
                target = againInput;
            } else if (againInput.value !== newInput.value) {
                againField.set(i18n('两次输入的密码不一致'));
                target = againInput;
            }
            if (target) target.focus();
            return !target;
        };

        function send() {
            if (sending || !validate()) return;
            sending = true;
            dlg.setBusy(true);
            SA.dialog.setLoading(submit, true, i18n('正在保存…'));
            general.hidden = true;
            SA.request('profileSetPassword', {password: newInput.value}).then(data => {
                sending = false;
                dlg.setBusy(false);
                newInput.value = '';
                againInput.value = '';
                if (SA.patchProfile) SA.patchProfile(Object.assign({}, data, {password_set: true}));
                dlg.close(true);
                SA.notify('success', i18n('密码已设置'));
            }, error => {
                sending = false;
                dlg.setBusy(false);
                SA.dialog.setLoading(submit, false, i18n('保存密码'));
                const text = SA.errorText(error);
                if (!text) return;
                if (!form.isConnected) {
                    SA.notify('error', text);
                    return;
                }
                if (/密码|密碼|password/i.test(text) && !/已设置|已設定|already/i.test(text)) {
                    newField.set(text);
                    newInput.focus();
                } else {
                    general.replaceChildren(mi('error_outline'), h('span', {text: text}));
                    general.hidden = false;
                }
                dlg.announce(text);
            });
        }
    };

    SA.passwordDialog = {open, openSet};
})(window, document);
