(function (window, document) {
    'use strict';

    var api = window.AdminMobile;
    if (!api) return;

    // Drawn on a 24-unit grid with round caps, one visual weight. Names in FILLED are solid shapes.
    var PATHS = {
        home: 'M12 3.1c-.35 0-.7.13-.97.36L3.7 9.7c-.45.38-.7.94-.7 1.52V19a2.2 2.2 0 0 0 2.2 2.2h3.6c.55 0 1-.45 1-1v-4.4c0-.55.45-1 1-1h2.4c.55 0 1 .45 1 1v4.4c0 .55.45 1 1 1h3.6A2.2 2.2 0 0 0 21 19v-7.78c0-.58-.25-1.14-.7-1.52l-7.33-6.24A1.5 1.5 0 0 0 12 3.1z',
        order: 'M6.4 2.6h11.2a2 2 0 0 1 2 2v15.7c0 .8-.9 1.26-1.56.8l-1.5-1.06a1 1 0 0 0-1.13-.02l-1.85 1.24a1 1 0 0 1-1.12 0l-1.85-1.24a1 1 0 0 0-1.13.02l-1.5 1.05c-.66.47-1.56 0-1.56-.8V4.6a2 2 0 0 1 2-2zM8.6 7.2a.95.95 0 0 0 0 1.9h6.8a.95.95 0 0 0 0-1.9zm0 4.3a.95.95 0 0 0 0 1.9h4.2a.95.95 0 0 0 0-1.9z',
        chat: 'M12 3.2c-5.3 0-9.6 3.55-9.6 7.95 0 2.5 1.4 4.72 3.56 6.17-.13 1.02-.54 2-1.22 2.86-.27.35 0 .84.44.78 1.9-.25 3.5-.98 4.7-1.98.68.1 1.39.16 2.12.16 5.3 0 9.6-3.56 9.6-7.96S17.3 3.2 12 3.2z',
        all: 'M5.4 3h3.4a2.4 2.4 0 0 1 2.4 2.4v3.4a2.4 2.4 0 0 1-2.4 2.4H5.4A2.4 2.4 0 0 1 3 8.8V5.4A2.4 2.4 0 0 1 5.4 3zm9.8 0h3.4A2.4 2.4 0 0 1 21 5.4v3.4a2.4 2.4 0 0 1-2.4 2.4h-3.4a2.4 2.4 0 0 1-2.4-2.4V5.4A2.4 2.4 0 0 1 15.2 3zM5.4 12.8h3.4a2.4 2.4 0 0 1 2.4 2.4v3.4A2.4 2.4 0 0 1 8.8 21H5.4A2.4 2.4 0 0 1 3 18.6v-3.4a2.4 2.4 0 0 1 2.4-2.4zm9.8 0h3.4a2.4 2.4 0 0 1 2.4 2.4v3.4a2.4 2.4 0 0 1-2.4 2.4h-3.4a2.4 2.4 0 0 1-2.4-2.4v-3.4a2.4 2.4 0 0 1 2.4-2.4z',
        'star-fill': 'M12 3.6l2.5 5.08 5.6.82-4.05 3.95.96 5.58L12 16.4l-5.01 2.63.96-5.58L3.9 9.5l5.6-.82L12 3.6Z',
        play: 'M8.4 5.3c-.86-.5-1.9.12-1.9 1.12v11.16c0 1 1.04 1.62 1.9 1.12l9.6-5.58a1.3 1.3 0 0 0 0-2.24z',
        search: 'M10.7 4.2a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5l4.8 4.8',
        back: 'M14.6 5 7.8 12l6.8 7',
        next: 'M9 5.4 15.6 12 9 18.6',
        'chevron-down': 'M5.4 9 12 15.6 18.6 9',
        'chevron-up': 'M5.4 15 12 8.4l6.6 6.6',
        'up-down': 'M8 9.4 12 5.4l4 4M8 14.6l4 4 4-4',
        more: 'M5.6 12h.01M12 12h.01M18.4 12h.01',
        filter: 'M4.2 7.4h15.6M7.2 12.2h9.6M10.2 17h3.6',
        plus: 'M12 4.8v14.4M4.8 12h14.4',
        minus: 'M4.8 12h14.4',
        close: 'M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8',
        check: 'M5 12.8l4.6 4.7L19 7.2',
        'check-circle': 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM8.4 12.2l2.5 2.5 4.7-5',
        'close-circle': 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6',
        circle: 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8z',
        up: 'M12 19V5.6M6.2 11.2 12 5.4l5.8 5.8',
        down: 'M12 5v13.4M6.2 12.8 12 18.6l5.8-5.8',
        store: 'M4.6 9.6v8.6a2 2 0 0 0 2 2h10.8a2 2 0 0 0 2-2V9.6M5.4 3.8h13.2l2 5a2.6 2.6 0 0 1-4.3 1.7 3 3 0 0 1-4.3 0 3 3 0 0 1-4.3 0 2.6 2.6 0 0 1-4.3-1.7zM9.6 20v-4.4a1.2 1.2 0 0 1 1.2-1.2h2.4a1.2 1.2 0 0 1 1.2 1.2V20',
        key: 'M15.2 3.8a5 5 0 1 1-3.3 8.75L4.8 19.6v.6h3v-2.2h2.2v-2.2h1.6M16.4 7.6h.01',
        box: 'M12 2.9l8 4.3v9.6l-8 4.3-8-4.3V7.2zM4.2 7.4 12 11.6l7.8-4.2M12 11.6v9.2',
        truck: 'M3 6.6h10.4v9.8M3 6.6v9a.8.8 0 0 0 .8.8h1.4M13.4 9.6h3.5c.5 0 .95.23 1.25.62L20.6 13.2c.26.34.4.75.4 1.17v1.23a.8.8 0 0 1-.8.8h-1.1M9.2 16.4h5.6M7.2 18.6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM16.9 18.6a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
        copy: 'M9.2 8.6h8.4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9.2a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM4.6 15.4V5.6a2 2 0 0 1 2-2h7.8',
        mail: 'M4.8 5.4h14.4a2 2 0 0 1 2 2v9.2a2 2 0 0 1-2 2H4.8a2 2 0 0 1-2-2V7.4a2 2 0 0 1 2-2zM3.4 7l8.6 6.2L20.6 7',
        trash: 'M4.4 6.6h15.2M9.4 6.4V4.6a1 1 0 0 1 1-1h3.2a1 1 0 0 1 1 1v1.8M6.4 6.8l.8 12a1.9 1.9 0 0 0 1.9 1.8h5.8a1.9 1.9 0 0 0 1.9-1.8l.8-12M10.2 10.6v6M13.8 10.6v6',
        download: 'M12 4v11.4M6.8 10.6l5.2 5.2 5.2-5.2M4.6 20h14.8',
        upload: 'M12 15.8V4.4M6.8 9.4 12 4.2l5.2 5.2M4.6 20h14.8',
        share: 'M12 14.6V3.8M7.8 8 12 3.8 16.2 8M6.4 11.4h-.6a1.8 1.8 0 0 0-1.8 1.8v5.6a1.8 1.8 0 0 0 1.8 1.8h12.4a1.8 1.8 0 0 0 1.8-1.8v-5.6a1.8 1.8 0 0 0-1.8-1.8h-.6',
        list: 'M8.4 6.4h11.2M8.4 12h11.2M8.4 17.6h11.2M4.5 6.4h.01M4.5 12h.01M4.5 17.6h.01',
        checklist: 'M11.4 6.6h8.2M11.4 12.4h8.2M11.4 18.2h8.2M3.8 6.6l1.4 1.4 2.8-3M3.8 12.4l1.4 1.4 2.8-3M3.8 18.2l1.4 1.4 2.8-3',
        receipt: 'M6.6 3.4h10.8a1.6 1.6 0 0 1 1.6 1.6v15.6l-2.33-1.5-2.34 1.5L12 19.1l-2.33 1.5-2.34-1.5L5 20.6V5a1.6 1.6 0 0 1 1.6-1.6zM8.8 8h6.4M8.8 11.8h4.4',
        wallet: 'M5.8 7.2h12.4a2 2 0 0 1 2 2v8.4a2 2 0 0 1-2 2H5.8a2.2 2.2 0 0 1-2.2-2.2V6.6a2.2 2.2 0 0 1 2.2-2.2h10.4v2.8M16.4 13.4h.01',
        cash: 'M4.4 6.4h15.2a1.6 1.6 0 0 1 1.6 1.6v8a1.6 1.6 0 0 1-1.6 1.6H4.4A1.6 1.6 0 0 1 2.8 16V8a1.6 1.6 0 0 1 1.6-1.6zM12 14.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8zM6.2 12h.01M17.8 12h.01',
        card: 'M4.8 5.2h14.4a2 2 0 0 1 2 2v9.6a2 2 0 0 1-2 2H4.8a2 2 0 0 1-2-2V7.2a2 2 0 0 1 2-2zM3 9.8h18M6.6 15h3.6',
        folder: 'M3.6 7.2a2 2 0 0 1 2-2h3.6l2 2.2h7.2a2 2 0 0 1 2 2v7.4a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2z',
        tag: 'M12.6 3.8h5.6a2 2 0 0 1 2 2v5.6c0 .5-.2 1-.6 1.4l-6.9 6.9a2 2 0 0 1-2.8 0l-5.6-5.6a2 2 0 0 1 0-2.8l6.9-6.9c.4-.4.9-.6 1.4-.6zM16 8h.01',
        coupon: 'M4.4 6.2h15.2a1.4 1.4 0 0 1 1.4 1.4v2a2.4 2.4 0 0 0 0 4.8v2a1.4 1.4 0 0 1-1.4 1.4H4.4A1.4 1.4 0 0 1 3 16.4v-2a2.4 2.4 0 0 0 0-4.8v-2a1.4 1.4 0 0 1 1.4-1.4zM14.4 7v1.6M14.4 11.2v1.6M14.4 15.4V17',
        percent: 'M6.4 17.6 17.6 6.4M7.8 9.8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM16.2 18.2a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
        gear: 'M12 8.9a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2zM10.3 3.6h3.4l.5 2.4 1.7 1 2.3-.8 1.7 3-1.8 1.6v2l1.8 1.6-1.7 3-2.3-.8-1.7 1-.5 2.4h-3.4l-.5-2.4-1.7-1-2.3.8-1.7-3 1.8-1.6v-2L4.1 9.2l1.7-3 2.3.8 1.7-1z',
        sliders: 'M4 7.4h8.4M17.2 7.4H20M4 16.6h2.8M11.6 16.6H20M14.8 9.8a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8zM9.2 19a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z',
        puzzle: 'M9.6 4.9a2.1 2.1 0 1 1 4.2 0v1.3h3.6a1.6 1.6 0 0 1 1.6 1.6v3h-1.1a2.2 2.2 0 1 0 0 4.4H19v3a1.6 1.6 0 0 1-1.6 1.6H6a1.6 1.6 0 0 1-1.6-1.6v-3h1.1a2.2 2.2 0 1 0 0-4.4H4.4v-3A1.6 1.6 0 0 1 6 6.2h3.6z',
        plug: 'M8.6 3.6v4M15.4 3.6v4M6.2 7.6h11.6v3.6a5.8 5.8 0 0 1-11.6 0zM12 17v3.6',
        link: 'M10.2 13.8a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.4 1.4M13.8 10.2a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.4-1.4',
        unlink: 'M10.4 6.6l2.8-1.9a4 4 0 0 1 5.5 5.5l-1.8 2.8M13.6 17.4l-2.8 1.9a4 4 0 0 1-5.5-5.5l1.8-2.8M4 4l16 16',
        globe: 'M12 3.4a8.6 8.6 0 1 0 0 17.2 8.6 8.6 0 0 0 0-17.2zM3.6 12h16.8M12 3.6c2.3 2.3 3.5 5.2 3.5 8.4s-1.2 6.1-3.5 8.4c-2.3-2.3-3.5-5.2-3.5-8.4s1.2-6.1 3.5-8.4z',
        translate: 'M3.75 5.75h9M8.25 3.75v2M11 5.75c-.75 3.6-3.35 6.45-6.75 7.75M6.25 8.5c1.05 2 2.75 3.55 4.75 4.5M12.75 20.25l3.5-8.5 3.5 8.5M13.85 17.6h4.8',
        bell: 'M12 3.6a5.6 5.6 0 0 1 5.6 5.6c0 4.4 1.6 5.9 2 6.5.3.5 0 1.1-.6 1.1H5c-.6 0-.9-.6-.6-1.1.4-.6 2-2.1 2-6.5A5.6 5.6 0 0 1 12 3.6zM9.9 19.6a2.3 2.3 0 0 0 4.2 0',
        shield: 'M12 3.2l7.2 2.6v5.4c0 4.4-2.9 7.7-7.2 9.6-4.3-1.9-7.2-5.2-7.2-9.6V5.8zM8.8 11.9l2.3 2.3 4.3-4.5',
        person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.6 20c.4-3.6 3.4-5.6 7.4-5.6s7 2 7.4 5.6',
        people: 'M9 11.75a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8ZM2.75 19.25c.8-3.05 3.3-4.75 6.25-4.75s5.45 1.7 6.25 4.75M16.25 11.25a2.9 2.9 0 1 0-.9-5.66M18 14.55c1.7.6 2.9 2.05 3.4 4.2',
        'person-plus': 'M10 11.75a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2ZM3.75 19.5c.85-3.25 3.4-5 6.25-5 1.35 0 2.6.35 3.65 1.05M18 13.25v6M15 16.25h6',
        admin: 'M10 11.6a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4zM3.6 19.4c.7-3.2 3.3-5 6.4-5h.6M17.2 12.6l3.4 1.25v2.35c0 2-1.3 3.5-3.4 4.4-2.1-.9-3.4-2.4-3.4-4.4v-2.35z',
        medal: 'M12 14.4a5.4 5.4 0 1 0 0-10.8 5.4 5.4 0 0 0 0 10.8zM8.4 13.2 7.2 20.6l4.8-2.4 4.8 2.4-1.2-7.4M12 7l.75 1.5 1.65.25-1.2 1.15.3 1.65L12 10.78l-1.5.77.3-1.65L9.6 8.75l1.65-.25z',
        crown: 'M4.2 8l3.9 3.2L12 5.2l3.9 6L19.8 8l-1.4 9.6H5.6zM5.8 20.4h12.4',
        half: 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM12 3.6v16.8M12.6 7.8h5.4M12.6 12h7.2M12.6 16.2h5.4',
        sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.8v1.8M12 19.4v1.8M2.8 12h1.8M19.4 12h1.8M5.5 5.5l1.3 1.3M17.2 17.2l1.3 1.3M18.5 5.5l-1.3 1.3M6.8 17.2l-1.3 1.3',
        moon: 'M19.5 14.6A7.75 7.75 0 0 1 9.4 4.5a7.75 7.75 0 1 0 10.1 10.1Z',
        display: 'M4.6 4.6h14.8a1.8 1.8 0 0 1 1.8 1.8v8.8a1.8 1.8 0 0 1-1.8 1.8H4.6a1.8 1.8 0 0 1-1.8-1.8V6.4a1.8 1.8 0 0 1 1.8-1.8zM12 17v3.2M8.4 20.4h7.2',
        phone: 'M8.25 3.25h7.5a1.5 1.5 0 0 1 1.5 1.5v14.5a1.5 1.5 0 0 1-1.5 1.5h-7.5a1.5 1.5 0 0 1-1.5-1.5V4.75a1.5 1.5 0 0 1 1.5-1.5ZM10.75 17.75h2.5',
        call: 'M7 3.75h2.75l1.5 4-2 1.5a10.5 10.5 0 0 0 5.5 5.5l1.5-2 4 1.5V17a2.25 2.25 0 0 1-2.25 2.25C10.6 19.25 4.75 13.4 4.75 6A2.25 2.25 0 0 1 7 3.75Z',
        logout: 'M13.6 4.2H7a2 2 0 0 0-2 2v11.6a2 2 0 0 0 2 2h6.6M10.6 12h9.6M16.4 8.2l3.8 3.8-3.8 3.8',
        lock: 'M7 10.75V8a5 5 0 0 1 10 0v2.75M6.25 10.75h11.5a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5H6.25a1.5 1.5 0 0 1-1.5-1.5v-6.5a1.5 1.5 0 0 1 1.5-1.5Z',
        unlock: 'M7 10.75V8a5 5 0 0 1 9.7-1.7M6.25 10.75h11.5a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5H6.25a1.5 1.5 0 0 1-1.5-1.5v-6.5a1.5 1.5 0 0 1 1.5-1.5Z',
        edit: 'M15.5 4.5l4 4L8.75 19.25H4.75v-4L15.5 4.5ZM13 7l4 4',
        compose: 'M14.75 3.75h-8.5a1.5 1.5 0 0 0-1.5 1.5v13.5a1.5 1.5 0 0 0 1.5 1.5h11.5a1.5 1.5 0 0 0 1.5-1.5v-8M19 3.75l1.25 1.25-7.5 7.5-2.25.75.75-2.25z',
        eye: 'M12 6.2c-4.7 0-8 3.8-9 5.8 1 2 4.3 5.8 9 5.8s8-3.8 9-5.8c-1-2-4.3-5.8-9-5.8zM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z',
        'eye-off': 'M9.9 6.4A9.2 9.2 0 0 1 12 6.2c4.7 0 8 3.8 9 5.8a13 13 0 0 1-2.5 3.2M6.3 8A13 13 0 0 0 3 12c1 2 4.3 5.8 9 5.8 1.5 0 2.9-.4 4.1-1M10.1 10.1a2.8 2.8 0 0 0 3.9 3.9M4 4l16 16',
        info: 'M12 20.75a8.75 8.75 0 1 0 0-17.5 8.75 8.75 0 0 0 0 17.5ZM12 11v5.25M12 7.75h.01',
        help: 'M12 20.75a8.75 8.75 0 1 0 0-17.5 8.75 8.75 0 0 0 0 17.5ZM9.7 9.5a2.4 2.4 0 1 1 3.5 2.15c-.75.4-1.2.9-1.2 1.75M12 16.4h.01',
        warning: 'M10.6 4.7 3.3 17.4a1.6 1.6 0 0 0 1.4 2.4h14.6a1.6 1.6 0 0 0 1.4-2.4L13.4 4.7a1.6 1.6 0 0 0-2.8 0zM12 9.6v4M12 16.6h.01',
        block: 'M12 20.75a8.75 8.75 0 1 0 0-17.5 8.75 8.75 0 0 0 0 17.5ZM5.8 5.8l12.4 12.4',
        clock: 'M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8zM12 7.6V12l3 2',
        history: 'M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4.75V9h4.25M12 8v4.25l2.75 1.75',
        calendar: 'M5.4 5.4h13.2a1.8 1.8 0 0 1 1.8 1.8v11a1.8 1.8 0 0 1-1.8 1.8H5.4a1.8 1.8 0 0 1-1.8-1.8v-11a1.8 1.8 0 0 1 1.8-1.8zM3.6 9.8h16.8M8 3.4v3.4M16 3.4v3.4',
        refresh: 'M19.4 11a7.6 7.6 0 0 0-13.6-3.6L4 9.4M4 4.8v4.6h4.6M4.6 13a7.6 7.6 0 0 0 13.6 3.6l1.8-2M20 19.2v-4.6h-4.6',
        swap: 'M4.6 8.2H19M15.8 5l3.2 3.2-3.2 3.2M19.4 15.8H5M8.2 12.6 5 15.8 8.2 19',
        undo: 'M9.75 6.25 4.5 11.5l5.25 5.25M4.75 11.5h9a5.75 5.75 0 0 1 5.75 5.75v1',
        sort: 'M7.4 5v13.6M4 15.2l3.4 3.4 3.4-3.4M16.6 19V5.4M13.2 8.8l3.4-3.4L20 8.8',
        move: 'M4.8 9.4h14.4M4.8 14.6h14.4',
        photo: 'M5.25 4.75h13.5a1.5 1.5 0 0 1 1.5 1.5v11.5a1.5 1.5 0 0 1-1.5 1.5H5.25a1.5 1.5 0 0 1-1.5-1.5V6.25a1.5 1.5 0 0 1 1.5-1.5ZM3.75 15.25l4.5-4.5 4.25 4.25 2.5-2.5 5.25 5.25M15.25 9.5a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5Z',
        film: 'M4.8 5h14.4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4.8a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM10 9.2v5.6l4.8-2.8z',
        music: 'M9.4 17.4V5.8l9.4-1.9v11.4M9.4 17.4a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM18.8 15.3a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
        doc: 'M7 3.6h6.6l5 5v9.8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5.6a2 2 0 0 1 2-2zM13.4 3.8v5h5M8.6 13h6.8M8.6 16.4h4.4',
        archive: 'M4.2 4.6h15.6a.8.8 0 0 1 .8.8v2.8a.8.8 0 0 1-.8.8H4.2a.8.8 0 0 1-.8-.8V5.4a.8.8 0 0 1 .8-.8zM4.8 9v8.6a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2V9M9.8 12.6h4.4',
        code: 'M8.2 7.4 3.6 12l4.6 4.6M15.8 7.4l4.6 4.6-4.6 4.6M13.6 5l-3.2 14',
        terminal: 'M4.8 4.8h14.4a2 2 0 0 1 2 2v10.4a2 2 0 0 1-2 2H4.8a2 2 0 0 1-2-2V6.8a2 2 0 0 1 2-2zM7 9.2 9.8 12 7 14.8M12.6 15h4',
        server: 'M5.2 4.4h13.6a1.6 1.6 0 0 1 1.6 1.6v4H3.6V6a1.6 1.6 0 0 1 1.6-1.6zM3.6 13.6h16.8v4.4a1.6 1.6 0 0 1-1.6 1.6H5.2A1.6 1.6 0 0 1 3.6 18zM3.6 10v3.6M20.4 10v3.6M7 7.4h.01M7 16.6h.01',
        cloud: 'M7 18.6a4.4 4.4 0 0 1-.6-8.76 6 6 0 0 1 11.5 1.06A3.9 3.9 0 0 1 17.4 18.6z',
        'cloud-off': 'M8.6 6.6a6 6 0 0 1 9.3 4.3 3.9 3.9 0 0 1 2.1 6.2M6.9 9.7A4.4 4.4 0 0 0 7 18.6h9.4M4 4l16 16',
        bolt: 'M13 3.4 5.6 13.4h5.2L10 20.6l8.4-10.8h-5.6z',
        chart: 'M5 19.2v-6.4M10 19.2V8.6M15 19.2v-8.8M20 19.2V4.8',
        pin: 'M9 3.8h6M10 3.8v5.8l-2.8 3.6h9.6L14 9.6V3.8M12 13.2v7.2',
        star: 'M12 3.6l2.5 5.08 5.6.82-4.05 3.95.96 5.58L12 16.4l-5.01 2.63.96-5.58L3.9 9.5l5.6-.82L12 3.6Z',
        heart: 'M12 19.8S4 15.2 4 9.6A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 8 2.2c0 5.6-8 10.2-8 10.2z',
        gift: 'M4 9h16v3.6H4zM5.4 12.6h13.2v6.2a1.4 1.4 0 0 1-1.4 1.4H6.8a1.4 1.4 0 0 1-1.4-1.4zM12 9v11.2M12 9S10.8 4.2 8.4 4.2a2 2 0 0 0-2 2.2C6.4 8.2 9 9 12 9zM12 9s1.2-4.8 3.6-4.8a2 2 0 0 1 2 2.2C17.6 8.2 15 9 12 9z',
        qr: 'M4.4 4.4h5.2v5.2H4.4zM14.4 4.4h5.2v5.2h-5.2zM4.4 14.4h5.2v5.2H4.4zM14.4 14.4h1.8v1.8M19.6 14.4v2.2M14.4 19.6h2.4M19.6 19.6h.01',
        scan: 'M4 8.4V6a2 2 0 0 1 2-2h2.4M15.6 4H18a2 2 0 0 1 2 2v2.4M20 15.6V18a2 2 0 0 1-2 2h-2.4M8.4 20H6a2 2 0 0 1-2-2v-2.4M4 12h16',
        tray: 'M3.5 13.5h4.2l1.4 2.5h5.8l1.4-2.5h4.2M5.6 5.5h12.8l2.1 8v4.25A2.25 2.25 0 0 1 18.25 20H5.75A2.25 2.25 0 0 1 3.5 17.75V13.5l2.1-8Z',
        bubbles: 'M14.5 9.75c0-3.2-2.9-5.75-6.4-5.75S1.75 6.55 1.75 9.75c0 1.6.7 3 1.85 4.05l-.6 2.45 2.75-1.3c.75.25 1.55.35 2.35.35 3.5 0 6.4-2.35 6.4-5.55ZM9.6 17.4c1.1 1.6 3.1 2.6 5.3 2.6.8 0 1.6-.1 2.35-.35l2.75 1.3-.6-2.45c1.15-1.05 1.85-2.45 1.85-4.05 0-2.4-1.6-4.45-3.95-5.3',
        bubble: 'M12 4.2c-4.9 0-8.8 3.2-8.8 7.2 0 2.3 1.3 4.3 3.3 5.6l-.9 3.2 3.5-1.9c.9.2 1.9.3 2.9.3 4.9 0 8.8-3.2 8.8-7.2S16.9 4.2 12 4.2z',
        paperclip: 'M19.25 11.25l-7.4 7.4a4.6 4.6 0 0 1-6.5-6.5l7.75-7.75a3.05 3.05 0 0 1 4.3 4.3l-7.7 7.7a1.5 1.5 0 0 1-2.15-2.1l7.05-7.05',
        flask: 'M9.8 3.8h4.4M10.6 3.8v5.6L5.4 18a1.7 1.7 0 0 0 1.5 2.5h10.2a1.7 1.7 0 0 0 1.5-2.5l-5.2-8.6V3.8M8 14.6h8',
        wand: 'M5 19 14.6 9.4M16.6 3.8l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7zM19 12l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5zM8.4 4.6l.45 1.15 1.15.45-1.15.45L8.4 7.8l-.45-1.15L6.8 6.2l1.15-.45z',
        layers: 'M12 3.8l8.4 4.4L12 12.6 3.6 8.2zM4.4 12.2 12 16.2l7.6-4M4.4 16l7.6 4 7.6-4',
        tree: 'M6 4.4v11.2a2 2 0 0 0 2 2h3.2M6 9.4h5.2M12.8 7h5.6a1.2 1.2 0 0 1 1.2 1.2v2.4a1.2 1.2 0 0 1-1.2 1.2h-5.6a1.2 1.2 0 0 1-1.2-1.2V8.2A1.2 1.2 0 0 1 12.8 7zM12.8 15.2h5.6a1.2 1.2 0 0 1 1.2 1.2v2.4a1.2 1.2 0 0 1-1.2 1.2h-5.6a1.2 1.2 0 0 1-1.2-1.2v-2.4a1.2 1.2 0 0 1 1.2-1.2z',
        power: 'M12 3.8v8M7.4 6.8a7.4 7.4 0 1 0 9.2 0',
        save: 'M6.2 4.2h9.4l4.2 4.2v9.4a2 2 0 0 1-2 2H6.2a2 2 0 0 1-2-2V6.2a2 2 0 0 1 2-2zM8 4.4v4.2h6.4V4.4M7.8 19.6v-5.8h8.4v5.8',
        book: 'M5 5.6A2 2 0 0 1 7 3.6h12v13.6H7.2A2.2 2.2 0 0 0 5 19.4zM5 19.4a1.6 1.6 0 0 0 1.6 1.6H19v-3.8',
        game: 'M7.6 7.4h8.8a4.6 4.6 0 0 1 4.5 3.7l.8 4.1a2.3 2.3 0 0 1-4 2l-1.9-2.1H8.2l-1.9 2.1a2.3 2.3 0 0 1-4-2l.8-4.1a4.6 4.6 0 0 1 4.5-3.7zM8 9.9v3M6.5 11.4h3M15 10.6h.01M17 12.4h.01',
        update: 'M12 20.4a8.4 8.4 0 1 0 0-16.8 8.4 8.4 0 0 0 0 16.8zM12 8v7.4M8.8 12.4l3.2 3.2 3.2-3.2'
    };
    var FILLED = {home: 1, order: 1, chat: 1, all: 1, 'star-fill': 1, play: 1};
    var HEAVY = {more: 'is-dots', back: 'is-heavy', next: 'is-heavy', close: 'is-heavy', check: 'is-heavy', plus: 'is-heavy', up: 'is-heavy'};

    // Material ligature names used across the admin and its plugins
    var MATERIAL = {
        add: 'plus', add_circle: 'plus', add_photo_alternate: 'photo', admin_panel_settings: 'admin', apps: 'all', archive: 'archive',
        arrow_back: 'back', arrow_downward: 'down', arrow_forward: 'next', arrow_upward: 'up', article: 'doc', attach_file: 'paperclip',
        backup: 'upload', bar_chart: 'chart', block: 'block', bolt: 'bolt', brightness_auto: 'half', bug_report: 'warning', build: 'gear', calendar_today: 'calendar',
        call: 'call', campaign: 'bell', cancel: 'close-circle', card_giftcard: 'gift', category: 'folder', chat: 'bubble', chat_bubble: 'bubble', check: 'check',
        check_box: 'check-circle', check_circle: 'check-circle', checklist: 'checklist', chevron_left: 'back', chevron_right: 'next', cleaning_services: 'trash', clear: 'close', clear_all: 'trash',
        close: 'close', cloud: 'cloud', cloud_download: 'download', cloud_off: 'cloud-off', cloud_upload: 'upload', code: 'code', confirmation_number: 'coupon', contacts: 'people',
        content_copy: 'copy', content_paste: 'copy', contrast: 'half', credit_card: 'card', dangerous: 'warning', dark_mode: 'moon', dashboard: 'home', 'delete': 'trash',
        delete_forever: 'trash', delete_outline: 'trash', delete_sweep: 'trash', description: 'doc', desktop_windows: 'display', discount: 'tag', dns: 'server', done: 'check',
        done_all: 'checklist', download: 'download', drag_handle: 'move', drag_indicator: 'move', edit: 'edit', edit_note: 'compose', email: 'mail', error: 'warning',
        error_outline: 'warning', event: 'calendar', expand_less: 'chevron-up', expand_more: 'chevron-down', extension: 'puzzle', favorite: 'heart', feedback: 'bubble',
        file_download: 'download', file_upload: 'upload', filter_alt: 'filter', filter_list: 'filter', flash_on: 'bolt', folder: 'folder', format_list_bulleted: 'list', forum: 'bubbles',
        g_translate: 'translate', gavel: 'shield', grid_view: 'all', group: 'people', groups: 'people', help: 'help', help_outline: 'help', history: 'history', home: 'home',
        image: 'photo', inbox: 'tray', info: 'info', insights: 'chart', install_desktop: 'download', inventory: 'box', inventory_2: 'box', key: 'key', language: 'globe', layers: 'layers',
        light_mode: 'sun', link: 'link', link_off: 'unlink', list: 'list', list_alt: 'list', local_offer: 'tag', local_shipping: 'truck', lock: 'lock', lock_open: 'unlock',
        login: 'logout', logout: 'logout', loyalty: 'tag', mail: 'mail', manage_accounts: 'person', manage_history: 'history', manage_search: 'search', mark_email_read: 'mail',
        mark_email_unread: 'mail', menu: 'list', menu_open: 'list', message: 'bubble', military_tech: 'medal', more_horiz: 'more', more_vert: 'more', movie: 'film', music_note: 'music',
        notifications: 'bell', notifications_active: 'bell', open_in_new: 'share', package_2: 'box', palette: 'half', password: 'key', payment: 'card', payments: 'cash',
        people: 'people', percent: 'percent', person: 'person', person_add: 'person-plus', phone: 'call', phone_iphone: 'phone', photo: 'photo', photo_library: 'photo',
        play_arrow: 'play', play_circle: 'play', power_settings_new: 'power', price_change: 'percent', privacy_tip: 'shield', psychology: 'wand', published_with_changes: 'refresh', push_pin: 'pin',
        qr_code: 'qr', qr_code_2: 'qr', qr_code_scanner: 'scan', receipt: 'receipt', receipt_long: 'receipt', redeem: 'gift', refresh: 'refresh', remove: 'minus',
        remove_circle: 'block', reorder: 'move', replay: 'undo', reply: 'undo', restart_alt: 'refresh', restore: 'history', rocket_launch: 'bolt', rule: 'checklist',
        save: 'save', savings: 'wallet', schedule: 'clock', science: 'flask', search: 'search', search_off: 'search', security: 'shield', select_all: 'checklist', sell: 'tag',
        send: 'up', settings: 'gear', settings_backup_restore: 'history', share: 'share', shield: 'shield', shopping_bag: 'store', shopping_cart: 'store', smart_display: 'film',
        smartphone: 'phone', sms: 'bubble', sort: 'sort', space_dashboard: 'home', star: 'star', store: 'store', storefront: 'store', subdirectory_arrow_right: 'tree',
        support_agent: 'chat', swap_horiz: 'refresh', swap_vert: 'sort', sync: 'refresh', sync_alt: 'refresh', sync_lock: 'refresh', system_update: 'update', system_update_alt: 'update',
        task_alt: 'check-circle', terminal: 'terminal', timer: 'clock', timeline: 'chart', today: 'calendar', token: 'key', toll: 'wallet', translate: 'translate', trending_up: 'chart', tune: 'sliders',
        undo: 'undo', unfold_more: 'up-down', update: 'update', upgrade: 'update', upload: 'upload', upload_file: 'upload', verified: 'check-circle', verified_user: 'shield', videocam: 'film', view_list: 'list',
        visibility: 'eye', visibility_off: 'eye-off', vpn_key: 'key', wallet: 'wallet', wallpaper: 'photo', warning: 'warning', warning_amber: 'warning', web: 'globe', workspace_premium: 'crown'
    };

    // Font Awesome shapes plugins put into the side menu, by the beginning of their name: ours -> theirs
    var AWESOME = {
        bell: 'bell bullhorn megaphone', bolt: 'bolt bolt-lightning fire rocket', book: 'book', box: 'box boxes boxes-stacked cube cubes warehouse', bubble: 'comment message paper-plane',
        bubbles: 'comments messages headset user-headset', calendar: 'calendar', card: 'credit-card id-card', chart: 'chart chart-mixed gauge signal wave-pulse', cloud: 'cloud', clock: 'clock timer hourglass stopwatch',
        code: 'code brackets-curly file-code', coupon: 'ticket tickets', crown: 'crown gem trophy', display: 'desktop display laptop browser window-maximize', doc: 'file blog newspaper memo note scroll clipboard feather',
        download: 'download', edit: 'pen pencil', eye: 'eye', film: 'film video clapperboard circle-play play', flask: 'flask vial', folder: 'folder', game: 'gamepad dice joystick',
        gear: 'gear gears cog sliders wrench screwdriver screwdriver-wrench toolbox', gift: 'gift gifts', globe: 'globe earth earth-asia earth-americas', heart: 'heart', help: 'circle-question question', history: 'clock-rotate-left timeline',
        info: 'circle-info info', key: 'key', layers: 'layer-group layers grid objects-column', link: 'link chain', list: 'list', lock: 'lock', mail: 'envelope inbox at', medal: 'medal award ranking-star', music: 'music record-vinyl headphones',
        people: 'users people user-group address-book', percent: 'percent badge-percent', person: 'user circle-user', phone: 'mobile phone', photo: 'image images camera photo-film palette', pin: 'location map', plug: 'plug', power: 'power-off',
        puzzle: 'puzzle-piece', qr: 'qrcode barcode', receipt: 'receipt file-invoice', refresh: 'rotate arrows-rotate arrow-rotate-right refresh sync repeat arrows-spin', search: 'magnifying-glass search', server: 'server database hard-drive',
        shield: 'shield user-shield fingerprint', star: 'star', store: 'store shop cart basket bag', swap: 'arrow-right-arrow-left right-left exchange shuffle retweet money-bill-transfer', tag: 'tag tags', terminal: 'terminal rectangle-terminal',
        translate: 'language', trash: 'trash broom eraser', tree: 'diagram-project sitemap folder-tree network-wired share-nodes circle-nodes code-branch', truck: 'truck', upload: 'upload', wallet: 'wallet coin coins sack sack-dollar piggy-bank bitcoin-sign money-bill hand-holding-dollar',
        wand: 'brain robot microchip wand wand-magic wand-magic-sparkles sparkles', warning: 'bug triangle-exclamation circle-exclamation'
    };

    // Font Awesome classes and button wording, tried in order
    var HINTS = [
        [/trash|broom|eraser|delete|删除|清空|清理|卸载/i, 'trash'],
        [/copy|clone|clipboard|复制/i, 'copy'],
        [/paper-plane|发送/i, 'up'],
        [/truck|shipping|box|package|cube|发货/i, 'box'],
        [/unlock|解锁|解封/i, 'unlock'],
        [/ban|封禁|禁用|拉黑/i, 'block'],
        [/lock|锁定/i, 'lock'],
        [/eye|查看|详情|预览/i, 'eye'],
        [/pen|pencil|edit|编辑|修改|重命名/i, 'edit'],
        [/user-plus/i, 'person-plus'],
        [/users|people|会员/i, 'people'],
        [/user|person/i, 'person'],
        [/key|password|密码|密钥|卡密/i, 'key'],
        [/upload|import|导入|上传/i, 'upload'],
        [/download|export|导出|下载/i, 'download'],
        [/rotate|refresh|sync|repeat|arrows-|同步|刷新|更新/i, 'refresh'],
        [/reply|undo|退款|撤销|恢复|还原/i, 'undo'],
        [/circle-check|check|确认|完成|通过|补单/i, 'check-circle'],
        [/xmark|times|close|关闭|驳回|拒绝/i, 'close-circle'],
        [/plus|add|新增|添加|创建/i, 'plus'],
        [/wallet|coin|money|yen|sack|余额|充值/i, 'wallet'],
        [/link-slash|unlink|解绑/i, 'unlink'],
        [/link|chain|绑定/i, 'link'],
        [/gear|cog|wrench|setting|配置|设置/i, 'gear'],
        [/image|photo|picture|图片/i, 'photo'],
        [/file|doc|log|日志/i, 'doc'],
        [/clock|history|time/i, 'clock'],
        [/envelope|mail|邮件/i, 'mail'],
        [/comment|message|chat|消息|工单/i, 'bubble'],
        [/sort|排序/i, 'sort'],
        [/percent|价/i, 'percent'],
        [/play|启动|启用|开启|上架/i, 'play'],
        [/stop|pause|停止|停用|下架/i, 'power'],
        [/vial|flask|test|测试/i, 'flask'],
        [/qrcode|二维码/i, 'qr'],
        [/tag|label|标签/i, 'tag'],
        [/star/i, 'star'],
        [/crown|gem/i, 'crown'],
        [/shield|安全/i, 'shield'],
        [/globe|网址|前台/i, 'globe'],
        [/code/i, 'code']
    ];

    function plain(value) {
        var text = String(value == null ? '' : value);
        if (text.indexOf('<') < 0) return text.trim();
        var template = document.createElement('template');
        template.innerHTML = text;
        var classes = Array.from(template.content.querySelectorAll('[class]')).map(function (node) { return node.getAttribute('class'); }).join(' ');
        return (classes + ' ' + (template.content.textContent || '')).replace(/\s+/g, ' ').trim();
    }

    /** Own name, Material ligature, Font Awesome class or button wording to a name in PATHS; '' when nothing fits */
    function resolve(name, label) {
        var value = plain(name);
        if (PATHS[value]) return value;
        if (Object.prototype.hasOwnProperty.call(MATERIAL, value)) return MATERIAL[value];
        var signature = value + ' ' + plain(label);
        for (var index = 0; index < HINTS.length; index++) {
            if (HINTS[index][0].test(signature)) return HINTS[index][1];
        }
        return '';
    }

    /** A font icon of a plugin's menu entry to a name in PATHS: Font Awesome by the shape it names, Material by its ligature; '' without a counterpart */
    function fromFont(node) {
        var ligature = (node.textContent || '').trim();
        if (ligature) return Object.prototype.hasOwnProperty.call(MATERIAL, ligature) ? MATERIAL[ligature] : '';
        var best = '';
        var found = '';
        Array.from(node.classList).forEach(function (name) {
            Object.keys(AWESOME).forEach(function (key) {
                AWESOME[key].split(' ').forEach(function (start) {
                    if (start.length > best.length && (name + '-').indexOf('fa-' + start + '-') === 0) {
                        best = start;
                        found = key;
                    }
                });
            });
        });
        return found;
    }

    /**
     * Inline SVG markup. Falls back to the Material glyph itself, so a plugin's own icon name still draws something.
     * The result only contains fixed paths and an escaped class name.
     */
    function icon(name, className, label) {
        var key = resolve(name, label);
        var extra = String(className || '').replace(/[^\w -]/g, '');
        if (!key) {
            var glyph = plain(name);
            if (!/^[a-z0-9_]{2,40}$/.test(glyph)) glyph = '';
            if (glyph) return '<span class="material-icons-outlined admin-mobile-icon' + (extra ? ' ' + extra : '') + '" aria-hidden="true">' + glyph + '</span>';
            key = 'circle';
        }
        return '<svg class="admin-mobile-icon' + (FILLED[key] ? ' is-fill' : '') + (HEAVY[key] ? ' ' + HEAVY[key] : '') + (extra ? ' ' + extra : '') +
            '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + PATHS[key] + '"/></svg>';
    }

    function iconNode(name, className, label) {
        var template = document.createElement('template');
        template.innerHTML = icon(name, className, label);
        return template.content.firstElementChild;
    }

    /** Modules bring the few shapes only they need: {name: 'path data'}; existing names stay as they are */
    function addIcons(paths) {
        Object.keys(paths || {}).forEach(function (name) {
            if (!PATHS[name] && /^[\d\s.,a-zA-Z-]+$/.test(paths[name])) PATHS[name] = paths[name];
        });
    }

    api.addIcons = addIcons;
    api.icon = icon;
    api.iconNode = iconNode;
    api.iconName = resolve;
    api.fontIcon = fromFont;
}(window, document));
