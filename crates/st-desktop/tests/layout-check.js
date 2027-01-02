// Runs only in the disposable --check-ui WebView.
(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const emit = window.__TAURI__.event.emit;
    function visible(el) {
        const {left, top, width, height, right, bottom} = el.getBoundingClientRect();
        if (!width || !height || left < -1 || top < -1 || right > innerWidth+1 || bottom > innerHeight+1) {
            throw Error(JSON.stringify([el.id || el.className, innerWidth, innerHeight, left, top, width, height]));
        }
    }
    try {
        await wait(300);
        const settings = document.getElementById('rm_extensions_block');
        const side = document.getElementById('ccm-opt-sidebar-pos');
        function checkSidebar(panel) {
            const right = side.value === 'right';
            const rect = panel.getBoundingClientRect();
            if (right !== document.body.classList.contains('ccm-sidebar-right') ||
                (right ? innerWidth - rect.right : rect.left) < 64)
                throw Error('Sidebar overlap '+[panel.id,side.value,rect.left,rect.right,innerWidth]);
            for (const btn of document.querySelectorAll('#ccm-sidebar .ccm-sb-btn')) {
                if (btn.offsetHeight) visible(btn);
            }
        }
        document.getElementById('ccm-sb-ext').click();
        await wait(300);
        const head = settings.querySelector('.rt-drag-handle');
        const fire = (element, type, x, y) => element.dispatchEvent(new PointerEvent(type, {clientX:x,clientY:y,button:0,bubbles:true}));
        fire(head, 'pointerdown', 220, 30);
        fire(window, 'pointermove', 1800, 1300);
        fire(window, 'pointerup', 1800, 1300);
        if (!settings.classList.contains('rt-is-dragged')) throw Error('Drag');
        for (const dims of [[820,560],[640,420],[720,900],[1100,465]]) {
            await emit('rt-test-resize', dims);
            await wait(400);
            if (Math.abs(innerWidth-dims[0])>3 || Math.abs(innerHeight-dims[1])>3)
                throw Error('Resize failed: '+[innerWidth,innerHeight]);
            for (const position of ['left','right']) {
                side.value = position;
                side.dispatchEvent(new Event('change'));
                await wait(250);
                checkSidebar(settings);
            }
            visible(settings);
            visible(settings.querySelector('.rt-drawer-close'));
            for (const tab of ['access','visuals','audio','ai']) {
                settings.querySelector('[data-set-tab="'+tab+'"]').click();
                if (tab === 'visuals') {
                    const slider = document.getElementById('interface_scale');
                    await Promise.all(slider.closest('.rt-set-pane').getAnimations().map(a => a.finished));
                    const rect = slider.getBoundingClientRect();
                    for (const percent of [110,150,200,85,100]) {
                        slider.value = percent;
                        slider.dispatchEvent(new Event('input'));
                        await wait(20);
                        const next = slider.getBoundingClientRect();
                        if (next.x !== rect.x || next.y !== rect.y || next.width !== rect.width)
                            throw Error('Slider moved during drag '+dims);
                    }
                }
                const main = settings.querySelector('.rt-set-main');
                if (main.clientHeight < 80 || main.scrollWidth > main.clientWidth + 2) throw Error('Settings overflow '+tab+' '+dims);
            }
        }
        settings.querySelector('.rt-drawer-reset-pos').click();
        settings.querySelector('.rt-drawer-close').click();
        const backgrounds = document.getElementById('Backgrounds');
        backgrounds.classList.remove('closedDrawer');
        backgrounds.classList.add('openDrawer');
        const brush = backgrounds.querySelector('.rt-drawer-head [data-settings-target]');
        if (!brush.querySelector('svg') || !brush.nextElementSibling.matches('.rt-drawer-close')) throw Error('Customize icon');
        if (document.querySelector('#rt-style option[value=""]').textContent !== 'Default') throw Error('Default narrative style');
        brush.click();
        await wait(300);
        if (!backgrounds.classList.contains('closedDrawer') || document.activeElement.id !== 'rt-opt-bg-dim') throw Error('Background shortcut');
        visible(document.activeElement);
        for (const panel of document.querySelectorAll('.drawer-content')) {
            settings.classList.add('closedDrawer');
            panel.classList.remove('closedDrawer');
            panel.classList.add('openDrawer');
            await wait(240);
            visible(panel);
            checkSidebar(panel);
            visible(panel.querySelector('.rt-drawer-close'));
            panel.classList.remove('openDrawer');
            panel.classList.add('closedDrawer');
        }
        await emit('rt-layout-result', 'PASS');
    } catch (e) {
        await emit('rt-layout-result', String(e));
    }
})();
