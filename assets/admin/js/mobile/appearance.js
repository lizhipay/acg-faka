(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;
    var THEME_KEY = 'admin-theme';
    var GLASS_KEY = 'admin-mobile-glass';
    var GLASS_DEFAULT = 50;
    var themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    function read(key) {
        try { return window.localStorage.getItem(key); } catch (error) { return null; }
    }

    function save(key, value) {
        try { window.localStorage.setItem(key, value); } catch (error) {}
    }

    function theme() {
        var value = read(THEME_KEY) || 'auto';
        return ['auto', 'light', 'dark'].indexOf(value) >= 0 ? value : 'auto';
    }

    function glass() {
        var stored = read(GLASS_KEY);
        var value = stored === null || stored === '' ? GLASS_DEFAULT : Number(stored);
        return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : GLASS_DEFAULT;
    }

    function applyTheme(preference) {
        var dark = preference === 'dark' || (preference === 'auto' && themeMedia && themeMedia.matches);
        var root = document.documentElement;
        root.setAttribute('data-theme-pref', preference);
        root.setAttribute('data-theme', dark ? 'dark' : 'light');
        root.style.colorScheme = dark ? 'dark' : 'light';
        var tint = document.querySelector('meta[name="theme-color"][data-admin-mobile-theme-color]');
        if (tint) tint.setAttribute('content', dark ? '#000000' : '#f2f2f7');
    }

    function applyGlass(value) {
        if (value === GLASS_DEFAULT) document.documentElement.style.removeProperty('--admin-mobile-glass');
        else document.documentElement.style.setProperty('--admin-mobile-glass', String(value / 100));
    }

    function label() {
        return {auto: i18n('自动'), light: i18n('浅色'), dark: i18n('深色')}[theme()];
    }

    function themeChoices() {
        var list = api.ui.element('div', 'admin-mobile-looks');
        var choices = [['light', i18n('浅色')], ['dark', i18n('深色')], ['auto', i18n('自动')]];
        list.setAttribute('role', 'radiogroup');
        list.setAttribute('aria-label', i18n('外观'));
        choices.forEach(function (choice) {
            var button = api.ui.element('button', 'admin-mobile-look', [
                api.ui.element('span', 'admin-mobile-look__screen'),
                api.ui.element('span', '', choice[1]),
                api.ui.element('span', 'admin-mobile-look__mark', api.iconNode('check'))
            ]);
            button.type = 'button';
            button.setAttribute('role', 'radio');
            button.setAttribute('data-admin-mobile-theme', choice[0]);
            button.addEventListener('click', function () {
                save(THEME_KEY, choice[0]);
                applyTheme(choice[0]);
                mark(list);
                api.emit('admin:mobile:appearancechange', {theme: choice[0]});
            });
            list.appendChild(button);
        });
        mark(list);
        return list;
    }

    function mark(list) {
        var selected = theme();
        list.querySelectorAll('[data-admin-mobile-theme]').forEach(function (button) {
            button.setAttribute('aria-checked', button.getAttribute('data-admin-mobile-theme') === selected ? 'true' : 'false');
        });
    }

    function glassControl() {
        var demo = api.ui.element('div', 'admin-mobile-glass-demo', api.ui.element('span', 'admin-mobile-glass', i18n('玻璃质感')));
        demo.setAttribute('aria-hidden', 'true');
        var slider = api.ui.element('input', 'admin-mobile-slider');
        slider.type = 'range';
        slider.min = '0';
        slider.max = '100';
        slider.step = '5';
        slider.value = String(glass());
        slider.setAttribute('aria-label', i18n('玻璃质感'));
        var paint = function () { slider.style.setProperty('--value', slider.value + '%'); };
        slider.addEventListener('input', function () {
            var value = Number(slider.value);
            paint();
            applyGlass(value);
            save(GLASS_KEY, value);
        });
        paint();
        return [demo, api.ui.element('div', 'admin-mobile-glass-control', [
            api.ui.element('span', '', i18n('通透')), slider, api.ui.element('span', '', i18n('磨砂'))
        ])];
    }

    function open() {
        var content = document.createElement('div');
        content.appendChild(api.ui.group({title: i18n('外观'), rows: [themeChoices()]}));
        content.appendChild(api.ui.group({title: i18n('玻璃质感'), rows: glassControl()}));
        content.appendChild(api.ui.group({rows: [api.ui.row({
            icon: 'display',
            label: i18n('切换桌面版'),
            detail: i18n('可随时返回手机版'),
            run: function () { api.dismissAllThen(function () { api.setLayoutMode('desktop'); }); }
        })]}));
        return api.openSheet({id: 'appearance', title: i18n('显示'), content: content});
    }

    api.appearance = {
        apply: function () { applyTheme(theme()); applyGlass(glass()); },
        label: label,
        open: open,
        theme: theme
    };
    applyGlass(glass());
    if (themeMedia && themeMedia.addEventListener) themeMedia.addEventListener('change', function () {
        if (theme() === 'auto') applyTheme('auto');
    });
}(window, document));
