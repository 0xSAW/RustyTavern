import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { placeFloating } from '../ui/floating.js';

const source = file => readFileSync(new URL('../ui/' + file, import.meta.url), 'utf8');
const app = source('app.js');
const menu = source('ui-rework.js');

test('Home saves and resets names independently from session titles', async () => {
    const prefs = { last_opened_chats: { 'a.png': 'session' }, chat_collection_names: { 'b.png': 'Other' } };
    const code = app.slice(app.indexOf('async function saveCollectionName'), app.indexOf('function getPrefs()'));
    let writes = 0;
    const save = vm.runInNewContext(code + '\nsaveCollectionName', {
        getPrefs: () => prefs, persistUiState: async () => { writes++; },
    });
    await save('a.png', '  Harbor  ');
    assert.equal(prefs.chat_collection_names['a.png'], 'Harbor');
    await save('a.png', '   ');
    assert.equal(Object.hasOwn(prefs.chat_collection_names, 'a.png'), false);
    assert.equal(prefs.chat_collection_names['b.png'], 'Other');
    assert.equal(prefs.last_opened_chats['a.png'], 'session');
    assert.equal(writes, 2);
});

test('A failed collection rename restores the previous name', async () => {
    const prefs = { chat_collection_names: { 'a.png': 'Old' } };
    const code = app.slice(app.indexOf('async function saveCollectionName'), app.indexOf('function getPrefs()'));
    const save = vm.runInNewContext(code + '\nsaveCollectionName', {
        getPrefs: () => prefs, persistUiState: async () => { throw Error('write failed'); },
    });
    await assert.rejects(save('a.png', 'New'), /write failed/);
    assert.equal(prefs.chat_collection_names['a.png'], 'Old');
});

test('A pending Home refresh leaves a newly opened solo or group chat intact', async () => {
    const start = menu.indexOf('async function renderMainMenu()');
    const code = menu.slice(start, menu.indexOf('\n}', start) + 2);
    for (const active of ['solo', 'group']) {
        let screen = 'home';
        const chat = { innerHTML: active };
        await vm.runInNewContext(code + '\nrenderMainMenu()', {
            document: { getElementById: () => chat },
            deps: { isOnWelcomeScreen: () => screen === 'home' },
            invoke: async () => { screen = active; return []; },
        });
        assert.equal(chat.innerHTML, active);
    }
});

test('Quick Memories fits after expansion, moving the sidebar and resizing', () => {
    const position = {};
    const win = { offsetWidth:440, offsetHeight:570, style:{setProperty(k,v){position[k]=v;}} };
    const nav = {'--nav-left':'64px','--nav-right':'0px'};
    globalThis.window = {
        visualViewport:{width:1000,height:600},
        getComputedStyle:()=>({getPropertyValue:key=>nav[key]}),
    };
    try {
        placeFloating(win,0,500);
        assert.deepEqual(position,{left:'72px',top:'22px'});
        nav['--nav-left']='0px';
        nav['--nav-right']='64px';
        win.offsetHeight=580;
        placeFloating(win,950,500);
        assert.deepEqual(position,{left:'488px',top:'12px'});
    } finally {
        delete globalThis.window;
    }
});
