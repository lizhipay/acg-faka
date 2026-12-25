/* "Edit profile" dialog: avatar (crop + upload, reviewed by the store / remove), nickname (reviewed by the store)
   and the GitHub binding. Data comes from /admin/api/app/profile; every change refreshes the header chip through SA.setProfile. */
(function (window, document) {
    'use strict';

    const SA = window.StoreAccount;
    if (!SA || !SA.core || SA.profileEditor) return;

    const {h, mi, fill, state, avatar} = SA;
    let current = null;
    let reviewPending = false;     // an avatar sent for review whose answer has not arrived yet (survives closing the dialog)

    const open = opener => {
        if (current) {
            current.dialog.panel.focus();
            return;
        }
        SA.loadStyle('avatar-cropper');
        const ctx = {dialog: null, profile: state.profile, nick: null, cropper: null, crop: null, view: 'main', busy: 0, uploading: false, closed: false};
        current = ctx;

        const done = SA.dialog.button(i18n('完成'), {variant: 'tonal', dismiss: true, onClick: () => ctx.dialog.close()});
        ctx.dialog = SA.dialog.open({
            title: i18n('编辑个人资料'),
            size: 'md',
            className: 'sa-dlg--profile',
            opener: opener,
            body: loadingView(),
            footer: [done],
            canClose: () => canClose(ctx),
            onClose: () => {
                ctx.closed = true;
                if (ctx.cropper) ctx.cropper.destroy();
                ctx.cropper = null;
                unsubscribe();
                current = null;
            }
        });
        const unsubscribe = SA.on('profile', profile => {
            ctx.profile = profile;
            if (ctx.view === 'main') {
                paintAvatar(ctx);
                paintNickname(ctx);
                paintGithub(ctx);
            }
            if (ctx.nick && ctx.nick.profile !== profile && !ctx.nick.reviewing) ctx.nick.update(profile);
        });
        load(ctx);
    };

    const loadingView = () => SA.phone()
        ? h('div', {class: 'admin-mobile-load-state', 'aria-busy': 'true'}, h('span', {class: 'admin-mobile-spinner'}))
        : h('div', {class: 'sa-pe sa-pe--loading', 'aria-busy': 'true'},
            h('div', {class: 'sa-pe__row'}, h('span', {class: 'sa-skel__av sa-skel__av--lg'}), h('span', {class: 'sa-skel__lines'}, h('span'), h('span'))),
            h('div', {class: 'sa-skel__block'}));

    const load = ctx => {
        SA.request('profile').then(data => {
            if (!data || !data.profile) throw {msg: ''};
            ctx.profile = SA.setProfile(data.profile);
            if (data.unread !== undefined && SA.poller) {
                // /profile carries the unread count too; let the poller adopt it quietly
                window.dispatchEvent(new CustomEvent('acg:store-unread', {detail: {unread: SA.count(data.unread)}}));
            }
            showMain(ctx);
        }, error => {
            const again = () => {
                ctx.dialog.setView({title: i18n('编辑个人资料'), body: loadingView(), footer: []});
                load(ctx);
            };
            if (SA.phone()) {
                const kit = SA.phone().ui;
                ctx.dialog.setView({title: i18n('编辑个人资料'), body: kit.group({rows: kit.empty({
                    icon: 'cloud-off', title: i18n('个人资料暂时无法加载'), detail: SA.errorText(error, i18n('应用商店暂时连不上，请稍后再试')),
                    action: {label: i18n('重试'), run: again}
                })})});
                return;
            }
            const retry = SA.dialog.button(i18n('重试'), {variant: 'tonal', icon: 'refresh', onClick: again});
            ctx.dialog.setView({
                title: i18n('编辑个人资料'),
                body: h('div', {class: 'sa-pe'},
                    SA.dialog.callout('danger', i18n('个人资料暂时无法加载'), SA.errorText(error, i18n('应用商店暂时连不上，请稍后再试'))),
                    h('div', {class: 'sa-pe__retry'}, retry)),
                footer: [SA.dialog.button(i18n('关闭'), {variant: 'text', onClick: () => ctx.dialog.close(true)})]
            });
        });
    };

    /* ---------- main view ---------- */

    const showMain = ctx => {
        ctx.view = 'main';
        if (SA.phone()) {
            showMainPhone(ctx);
            return;
        }
        const p = ctx.profile;
        ctx.avatarBox = h('div', {class: 'sa-pe__avatar'});
        ctx.avatarActions = h('div', {class: 'sa-pe__avatar-actions'});
        ctx.avatarMeta = h('div', {class: 'sa-field__meta'});
        const avatarSection = h('section', {class: 'sa-pe__section sa-pe__section--avatar', 'aria-labelledby': ctx.dialog.titleId + '-av'},
            ctx.avatarBox,
            h('div', {class: 'sa-pe__avatar-main'},
                h('h3', {class: 'sa-pe__heading', id: ctx.dialog.titleId + '-av', text: i18n('头像')}),
                h('p', {class: 'sa-pe__sub'},
                    h('span', {text: i18n('显示在插件评论和通知里')}),
                    h('span', {text: i18n('上传后会自动审核，通常几秒钟')})),
                ctx.avatarActions,
                ctx.avatarMeta));
        if (!ctx.nick) {
            ctx.nick = new SA.NicknameForm(p, {
                onAnnounce: text => ctx.dialog.announce(text),
                onBusy: busy => ctx.dialog.panel.classList.toggle('is-reviewing', busy)
            });
        } else {
            ctx.nick.update(p);
        }
        const nickSection = h('section', {class: 'sa-pe__section sa-pe__section--nick'}, ctx.nick.element);
        // Older cached core.js knows nothing about GitHub: leave the section out rather than guess.
        ctx.githubBox = p.github && SA.github ? h('section', {class: 'sa-pe__section sa-pe__section--github', 'aria-labelledby': ctx.dialog.titleId + '-gh'}) : null;
        ctx.dialog.setView({
            title: i18n('编辑个人资料'),
            body: h('div', {class: 'sa-pe'}, avatarSection, nickSection, ctx.githubBox),
            footer: [SA.dialog.button(i18n('完成'), {variant: 'tonal', onClick: () => ctx.dialog.close()})]
        });
        paintAvatar(ctx);
        paintGithub(ctx);
    };

    /* ---------- main view on the phone: the picture on top, then a card each for the nickname and GitHub ---------- */

    const showMainPhone = ctx => {
        ctx.nick = null;
        ctx.avatarBox = h('div', {class: 'admin-mobile-store-account__face'});
        ctx.avatarActions = h('div', {class: 'admin-mobile-store-account__acts'});
        ctx.avatarMeta = h('div', {class: 'sa-field__meta'});
        ctx.nickBox = h('div', {class: 'admin-mobile-section'});
        ctx.githubBox = ctx.profile.github && SA.github ? h('div', {class: 'admin-mobile-section'}) : null;
        ctx.dialog.setView({
            title: i18n('编辑个人资料'),
            body: [
                h('div', {class: 'admin-mobile-store-account__hero'}, ctx.avatarBox, ctx.avatarActions, ctx.avatarMeta,
                    h('p', null, h('span', {text: i18n('显示在插件评论和通知里')}), h('span', {text: i18n('上传后会自动审核，通常几秒钟')}))),
                ctx.nickBox,
                ctx.githubBox
            ].filter(Boolean)
        });
        paintAvatar(ctx);
        paintNickname(ctx);
        paintGithub(ctx);
    };

    const paintNickname = ctx => {
        if (!ctx.nickBox || !ctx.nickBox.isConnected || !SA.phone()) return;
        const kit = SA.phone().ui;
        const p = ctx.profile;
        ctx.nickBox.replaceChildren(kit.group({
            rows: kit.row({label: i18n('昵称'), value: (p.nicknameState === 'active' && p.nickname) || p.alias, next: true, run: () => showNickname(ctx)}),
            note: SA.NicknameForm.summary(p)
        }));
    };

    const showNickname = ctx => {
        ctx.view = 'nickname';
        const form = ctx.nick = new SA.NicknameForm(ctx.profile, {
            onAnnounce: text => ctx.dialog.announce(text),
            onApproved: profile => {
                if (ctx.closed || ctx.nick !== form) return;
                showMain(ctx);
                SA.notify('success', fill(i18n('昵称「{name}」已生效'), {name: profile.nickname}));
            }
        });
        ctx.dialog.setView({
            title: i18n('昵称'),
            back: () => showMain(ctx),
            body: form.element,
            footer: [form.submit],
            dirty: () => form.isDirty()
        });
    };

    const phoneGithub = (ctx, kit) => {
        const gh = ctx.profile.github;
        const detail = gh.bound
            ? [h('bdi', {text: '@' + gh.login}), gh.boundAt ? h('span', {text: fill(i18n('绑定于 {date}'), {date: dateOnly(gh.boundAt)})}) : null]
            : i18n('绑定后可以用 GitHub 一键登录');
        const action = !gh.bound
            ? kit.row({label: i18n('绑定 GitHub'), link: true, center: true, run: (event, node) => bindGithub(ctx, node)})
            : ctx.profile.passwordSet
                ? kit.row({label: i18n('解除绑定'), danger: true, center: true, run: () => unbindGithub(ctx)})
                : kit.row({label: i18n('设置密码'), next: true, run: (event, node) => SA.passwordDialog.openSet(node)});
        return kit.group({
            rows: [kit.row({lead: githubAvatar(gh), label: i18n('GitHub 账号'), detail: detail, wrap: true}), action],
            note: gh.bound && !ctx.profile.passwordSet ? i18n('先设置密码才能解除绑定') : ''
        });
    };

    /* ---------- GitHub binding ---------- */

    const dateOnly = value => {
        const stamp = SA.storeStamp(value);
        if (!Number.isFinite(stamp)) return '';
        const d = new Date(stamp);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    };

    const githubAvatar = gh => {
        const node = h('span', {class: 'sa-pe__gh-av' + (gh.bound && gh.avatar ? '' : ' is-mark'), 'aria-hidden': 'true'});
        const showMark = () => {
            node.classList.add('is-mark');
            node.replaceChildren(SA.github.mark(20));
        };
        if (gh.bound && gh.avatar) {
            const img = h('img', {alt: '', src: gh.avatar, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false'});
            img.addEventListener('error', showMark, {once: true});
            node.append(img);
        } else {
            showMark();
        }
        return node;
    };

    const paintGithub = ctx => {
        const box = ctx.githubBox;
        if (!box || !box.isConnected || !ctx.profile || !ctx.profile.github) return;
        if (SA.phone()) {
            box.replaceChildren(phoneGithub(ctx, SA.phone().ui));
            return;
        }
        const gh = ctx.profile.github;
        const headingId = ctx.dialog.titleId + '-gh';
        const keep = box.contains(document.activeElement) ? document.activeElement.getAttribute('data-gh') : null;
        const sub = gh.bound
            ? h('p', {class: 'sa-pe__sub sa-pe__gh-who'},
                h('bdi', {class: 'sa-pe__gh-login', text: '@' + gh.login}),
                gh.boundAt ? h('span', {class: 'sa-pe__gh-date', text: SA.fill(i18n('绑定于 {date}'), {date: dateOnly(gh.boundAt)})}) : null)
            : h('p', {class: 'sa-pe__sub', text: i18n('绑定后可以用 GitHub 一键登录')});
        let action = null;
        let note = null;
        if (!gh.bound) {
            action = SA.dialog.button(i18n('绑定 GitHub'), {variant: 'tonal', className: 'sa-pe__gh-bind', onClick: event => bindGithub(ctx, event.currentTarget)});
            action.setAttribute('data-gh', 'bind');
            action.querySelector('.sa-btn__label').before(SA.github.mark(16, 'sa-btn__icon'));
        } else if (ctx.profile.passwordSet) {
            action = SA.dialog.button(i18n('解除绑定'), {variant: 'text', className: 'sa-btn--quiet-danger', onClick: () => unbindGithub(ctx)});
            action.setAttribute('data-gh', 'unbind');
        } else {
            const setPassword = h('button', {type: 'button', class: 'sa-link-btn sa-pe__gh-set', 'data-gh': 'set', text: i18n('设置密码')});
            setPassword.addEventListener('click', () => SA.passwordDialog.openSet(setPassword, {onClose: () => refocusGithub(ctx, setPassword)}));
            note = h('p', {class: 'sa-pe__gh-note'}, mi('lock'), h('span', {text: i18n('先设置密码才能解除绑定')}), setPassword);
        }
        const row = h('div', {class: 'sa-pe__gh'},
            githubAvatar(gh),
            h('div', {class: 'sa-pe__gh-main'},
                h('h3', {class: 'sa-pe__heading', id: headingId, text: i18n('GitHub 账号')}),
                sub),
            action);
        box.replaceChildren(...[row, note].filter(Boolean));
        if (keep) {
            const target = box.querySelector('[data-gh="' + keep + '"]') || box.querySelector('button');
            if (target) target.focus({preventScroll: true});
        }
    };

    // The control that opened a dialog is repainted away once GitHub / the password changes: land on what replaced it.
    const refocusGithub = (ctx, opener) => window.setTimeout(() => {
        if (opener.isConnected || !ctx.githubBox || !ctx.githubBox.isConnected) return;
        const target = ctx.githubBox.querySelector('button') || ctx.dialog.panel;
        target.focus({preventScroll: true});
    }, 0);

    const bindGithub = (ctx, button) => {
        if (!SA.github) return;
        SA.github.start({
            purpose: 'bind',
            opener: button,
            onClose: () => refocusGithub(ctx, button)
        });
    };

    const unbindGithub = ctx => {
        const login = ctx.profile && ctx.profile.github ? ctx.profile.github.login : '';
        SA.dialog.confirm({
            title: i18n('解除 GitHub 绑定？'),
            text: SA.fill(i18n('解除后不能再用 @{login} 登录这个账户，之后可以重新绑定。'), {login: login}),
            okText: i18n('解除绑定'),
            danger: true
        }).then(ok => {
            if (!ok) return;
            ctx.dialog.setBusy(true);
            SA.request('profileGithubUnbind').then(data => {
                SA.patchProfile(Object.assign({bound: false}, data));
                ctx.dialog.announce(i18n('已解除 GitHub 绑定'));
                SA.notify('success', i18n('已解除 GitHub 绑定'));
            }, error => {
                SA.notify('error', SA.errorText(error));
            }).finally(() => {
                ctx.dialog.setBusy(false);
                const target = ctx.githubBox && ctx.githubBox.querySelector('button');
                if (target) target.focus({preventScroll: true});
            });
        });
    };

    const paintAvatar = ctx => {
        if (!ctx.avatarBox || !ctx.avatarBox.isConnected) return;
        const p = ctx.profile;
        const account = state.account || {};
        const name = p.nickname || p.alias || account.username;
        ctx.avatarBox.replaceChildren(avatar({name: name, avatar: p.avatar, hue: account.hue}, SA.phone() ? 100 : 72));
        const locked = p.avatarLocked;
        const spent = p.avatarAttemptsLeft === 0;
        const keep = ctx.avatarActions.contains(document.activeElement) ? document.activeElement.getAttribute('data-av') : null;
        const change = SA.dialog.button(p.avatar ? i18n('更换头像') : i18n('上传头像'), {
            variant: 'tonal', icon: 'photo_camera', onClick: () => showCropper(ctx, true)
        });
        change.disabled = locked || spent || reviewPending;
        change.setAttribute('data-av', 'change');
        const nodes = [change];
        if (p.avatar && !locked) {
            const remove = SA.dialog.button(i18n('移除'), {variant: 'text', className: 'sa-btn--quiet-danger', onClick: () => removeAvatar(ctx)});
            remove.disabled = reviewPending;
            remove.setAttribute('data-av', 'remove');
            nodes.push(remove);
        }
        ctx.avatarActions.replaceChildren(...nodes);
        if (keep) {
            const target = ctx.avatarActions.querySelector('[data-av="' + keep + '"]:not([disabled])') || ctx.avatarActions.querySelector('button:not([disabled])') || ctx.dialog.panel;
            target.focus({preventScroll: true});
        }
        const meta = [];
        if (reviewPending) meta.push(h('span', {class: 'sa-meta sa-meta--pending'}, h('span', {class: 'sa-meta__pulse', 'aria-hidden': 'true'}), i18n('新头像正在审核…')));
        else if (locked) meta.push(h('span', {class: 'sa-meta is-warn'}, mi('lock'), i18n('头像已被商店锁定，暂时不能更换')));
        else if (spent) meta.push(h('span', {class: 'sa-meta is-warn'}, mi('block'), i18n('今天的更换次数已用完，请明天再试')));
        else if (p.avatarAttemptsLeft !== null && p.avatarAttemptsLeft <= 3) meta.push(h('span', {class: 'sa-meta'}, mi('info'), fill(i18n('今天还可以更换 {n} 次'), {n: p.avatarAttemptsLeft})));
        ctx.avatarMeta.replaceChildren(...meta);
        ctx.avatarMeta.hidden = !meta.length;
    };

    const removeAvatar = ctx => {
        SA.dialog.confirm({
            title: i18n('移除头像？'),
            text: i18n('移除后会显示文字头像，之后可以随时重新上传。'),
            okText: i18n('移除'),
            danger: true
        }).then(ok => {
            if (!ok) return;
            ctx.dialog.setBusy(true);
            SA.request('profileAvatarRemove').then(data => {
                if (data && data.profile) ctx.profile = SA.setProfile(data.profile);
                ctx.dialog.announce(i18n('头像已移除'));
                SA.notify('success', i18n('头像已移除'));
            }, error => {
                SA.notify('error', SA.errorText(error));
            }).finally(() => ctx.dialog.setBusy(false));
        });
    };

    /* ---------- cropper view ---------- */

    const categoryText = category => SA.NicknameForm && SA.NicknameForm.categoryText ? SA.NicknameForm.categoryText(category) : i18n('其他原因');

    // The reviewer being down, the store being busy or unreachable is not the picture's fault: say so in a neutral tone.
    const isUnavailable = (error, text) => !!(error && (error.network || Number(error.code) === 503))
        || /暂时无法使用|暫時無法使用|暂时无法连接|暫時無法連線|稍后再试|稍後再試|太频繁|太頻繁|unavailable|try again later/i.test(text || '');

    const showCropper = (ctx, pickNow) => {
        if (typeof window.AvatarCropper !== 'function') return;
        ctx.view = 'crop';
        const status = h('div', {class: 'sa-pe__crop-status', hidden: true});
        const cancel = SA.dialog.button(i18n('取消'), {variant: 'text', dismiss: true, onClick: () => {
            // Mid-review the picture is already with the store: closing just stops waiting here.
            if (ctx.uploading) ctx.dialog.close(true);
            else backToMain(ctx);
        }});
        const save = SA.dialog.button(i18n('保存头像'), {variant: 'primary', icon: 'check', className: 'sa-pe__save', head: true, onClick: () => upload(ctx)});
        save.disabled = true;
        ctx.crop = {status, cancel, save, rejected: ''};
        if (ctx.cropper) ctx.cropper.destroy();
        ctx.cropper = new window.AvatarCropper({
            output: 512,
            maxOutputBytes: 1024 * 1024,
            notice: i18n('保存后会自动审核，通常几秒钟。'),
            onChange: info => {
                // a new picture: the previous answer no longer applies
                if (info.ready) {
                    ctx.crop.rejected = '';
                    setCropStatus(ctx, null);
                }
                syncSave(ctx);
            },
            onAdjust: () => syncSave(ctx)
        });
        ctx.dialog.setView({
            title: i18n('更换头像'),
            back: () => leaveCropper(ctx),
            body: h('div', {class: 'sa-pe sa-pe--crop'}, ctx.cropper.element, status),
            footer: [cancel, save],
            dirty: () => !ctx.uploading && unsavedCrop(ctx)
        });
        if (SA.phone()) {
            // no picture chosen: nothing to crop, so back to the profile
            const cropper = ctx.cropper;
            cropper.input.addEventListener('cancel', () => {
                if (ctx.cropper === cropper && !cropper.hasImage()) backToMain(ctx);
            });
        }
        if (pickNow) ctx.cropper.pick();
        else ctx.cropper.drop.focus({preventScroll: true});
        window.requestAnimationFrame(() => {
            if (ctx.cropper && !ctx.cropper.hasImage()) ctx.cropper.drop.focus({preventScroll: true});
        });
    };

    // Save is offered when there is a picture, attempts are left, and the crop differs from the one just rejected.
    const syncSave = ctx => {
        const c = ctx.crop;
        if (!c || !ctx.cropper || ctx.uploading) return;
        const p = ctx.profile || {};
        const ready = ctx.cropper.hasImage();
        const unchanged = !!c.rejected && ctx.cropper.signature() === c.rejected;
        c.save.disabled = !ready || unchanged || p.avatarAttemptsLeft === 0 || !!p.avatarLocked;
        ctx.cropper.setTone(unchanged ? 'warn' : '');
    };

    const setCropStatus = (ctx, node) => {
        const box = ctx.crop && ctx.crop.status;
        if (!box) return;
        box.replaceChildren(...(node ? [node] : []));
        box.hidden = !node;
    };

    const setReviewing = (ctx, on) => {
        const c = ctx.crop;
        ctx.uploading = on;
        ctx.dialog.lockBack(on);
        ctx.dialog.panel.classList.toggle('is-reviewing', on);
        if (ctx.cropper) {
            ctx.cropper.lock(on);
            ctx.cropper.setStatus(on ? i18n('正在审核头像，通常几秒钟') : '');
            ctx.cropper.setTone(on ? 'review' : '');
        }
        SA.dialog.setLoading(c.save, on, on ? i18n('审核中…') : i18n('保存头像'));
        c.cancel.querySelector('.sa-btn__label').textContent = on ? i18n('关闭') : i18n('取消');
        if (!on) syncSave(ctx);
    };

    // On the phone the sheet can be put away mid-review: that only stops waiting here, the answer arrives as a notification.
    const leaveCropper = ctx => {
        if (SA.phone()) ctx.uploading = false;
        backToMain(ctx);
    };

    const backToMain = ctx => {
        if (ctx.uploading) return;
        const cropper = ctx.cropper;
        ctx.cropper = null;
        ctx.crop = null;
        // the phone's sheet slides away with the picture still in it
        if (cropper) SA.phone() ? window.setTimeout(() => cropper.destroy(), 600) : cropper.destroy();
        showMain(ctx);
        const target = ctx.avatarActions && ctx.avatarActions.querySelector('button:not([disabled])');
        (target || ctx.dialog.panel).focus({preventScroll: true});
    };

    // A profile on screen while the answer was pending shows "under review"; let it catch up.
    const repaintOtherEditor = ctx => {
        if (current && (current !== ctx || SA.phone()) && current.view === 'main') paintAvatar(current);
    };

    const upload = ctx => {
        if (!ctx.cropper || !ctx.cropper.hasImage() || ctx.uploading || reviewPending) return;
        const signature = ctx.cropper.signature();
        setCropStatus(ctx, null);
        setReviewing(ctx, true);
        ctx.dialog.panel.focus({preventScroll: true});
        ctx.dialog.announce(i18n('正在审核头像，通常几秒钟'));
        ctx.cropper.export().then(result => {
            // left before anything was sent: treat it as a cancel
            if (!inCropView(ctx)) throw {silent: true};
            reviewPending = true;
            return SA.request('profileAvatar', {image: result.dataUrl});
        }, () => {
            throw {msg: i18n('图片处理失败，请换一张图片或缩小范围后再试')};
        }).then(data => {
            reviewPending = false;
            const answer = data && typeof data === 'object' ? data : {};
            if (answer.profile) ctx.profile = SA.setProfile(answer.profile);
            // stores without avatar review send no `result`: the avatar was applied
            if (answer.result === 'rejected') rejected(ctx, signature, SA.clean(answer.category, 32), SA.clean(answer.reason, 120));
            else approved(ctx);
        }, error => {
            reviewPending = false;
            failed(ctx, error || {});
        }).finally(() => repaintOtherEditor(ctx));
    };

    const inCropView = ctx => !ctx.closed && ctx.view === 'crop' && !!ctx.crop;

    const approved = ctx => {
        if (inCropView(ctx)) {
            setReviewing(ctx, false);
            backToMain(ctx);
            ctx.dialog.announce(i18n('头像已更新'));
        }
        SA.notify('success', i18n('头像已更新'));
    };

    const rejected = (ctx, signature, category, reason) => {
        const label = categoryText(category);
        if (!inCropView(ctx)) {
            SA.notify('warning', fill(i18n('头像没有通过审核：{reason}'), {reason: reason || label}));
            return;
        }
        setReviewing(ctx, false);
        ctx.crop.rejected = signature;
        const spent = ctx.profile && ctx.profile.avatarAttemptsLeft === 0;
        const lines = [
            h('p', {class: 'sa-callout__reason'},
                h('span', {class: 'sa-callout__tag', text: label}),
                reason ? h('span', {text: reason}) : null),
            h('p', {text: spent ? i18n('当前头像没有变化。今天的更换次数已用完，请明天再试。') : i18n('当前头像没有变化，可以调整裁剪范围或换一张图片。')})
        ];
        let again = null;
        if (!spent) {
            again = SA.dialog.button(i18n('换一张图片'), {variant: 'tonal', icon: 'photo_library', className: 'sa-btn--compact', onClick: () => ctx.cropper && ctx.cropper.pick()});
            lines.push(h('div', {class: 'sa-callout__actions'}, again));
        }
        const callout = SA.dialog.callout('warning', i18n('头像没有通过审核'), lines, 'gpp_maybe');
        setCropStatus(ctx, callout);
        syncSave(ctx);
        reveal(ctx, callout, again);
        ctx.dialog.announce(fill(i18n('头像没有通过审核：{reason}'), {reason: reason || label}));
    };

    const failed = (ctx, error) => {
        if (error.silent) return;
        const text = SA.errorText(error, i18n('应用商店暂时连不上，请稍后再试'));
        const neutral = isUnavailable(error, text);
        if (!inCropView(ctx)) {
            if (text) SA.notify(neutral ? 'info' : 'error', text);
            return;
        }
        setReviewing(ctx, false);
        if (!text) return;
        const node = neutral
            ? SA.dialog.callout('info', null, [h('p', {text: text}), h('p', {class: 'sa-callout__sub', text: i18n('当前头像没有变化。')})], 'schedule')
            : h('div', {class: 'sa-pe__upload-error', role: 'alert'}, mi('error_outline'), h('span', {text: text}));
        setCropStatus(ctx, node);
        reveal(ctx, node, null);
        ctx.dialog.announce(text);
    };

    // Bring the answer into view (the sheet on phones is taller than the screen) and put focus somewhere useful.
    const reveal = (ctx, node, focusTarget) => {
        window.requestAnimationFrame(() => {
            if (!node.isConnected) return;
            node.scrollIntoView({block: 'nearest', behavior: SA.reducedMotion() ? 'auto' : 'smooth'});
            const target = focusTarget || (ctx.cropper && ctx.cropper.hasImage() ? ctx.cropper.stage : null);
            if (target) target.focus({preventScroll: true});
        });
    };

    /* ---------- leaving with unsaved work ---------- */

    const unsavedCrop = ctx => ctx.view === 'crop' && ctx.cropper && ctx.cropper.hasImage() && !(ctx.crop && ctx.crop.rejected && ctx.cropper.signature() === ctx.crop.rejected);

    const canClose = ctx => {
        // a picture under review is already with the store; its answer arrives as a notification
        if (ctx.uploading) return true;
        const croppedUnsaved = unsavedCrop(ctx);
        const nickDirty = ctx.nick && ctx.nick.isDirty();
        if (!croppedUnsaved && !nickDirty) return true;
        return SA.dialog.confirm({
            title: i18n('放弃未保存的修改？'),
            text: croppedUnsaved ? i18n('新头像还没有保存。') : i18n('昵称的修改还没有提交。'),
            okText: i18n('放弃'),
            cancelText: i18n('继续编辑'),
            danger: true
        });
    };

    SA.profileEditor = {open};
})(window, document);
