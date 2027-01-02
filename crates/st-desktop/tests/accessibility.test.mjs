import test from 'node:test';
import assert from 'node:assert/strict';
import { protectTextInput, scaleFor, shouldSend } from '../ui/accessibility.js';

test('scales are independent, bounded and compatible with older profiles', () => {
    for (const key of ['interface_scale', 'chat_scale', 'bubble_scale']) {
        for (const value of [undefined, null, 0, NaN, 'bad']) assert.equal(scaleFor(key, value), 100);
        assert.equal(scaleFor(key, 120), 120);
    }
    assert.equal(scaleFor('interface_scale', 300), 200);
    assert.equal(scaleFor('chat_scale', 300), 250);
    assert.equal(scaleFor('bubble_scale', 10), 65);
});

test('review leaves plain Enter to the editor and accepts Command or Control', () => {
    const enter = { key: 'Enter' };
    assert.ok(shouldSend(enter, false));
    assert.ok(!shouldSend(enter, true));
    for (const modifier of ['ctrlKey', 'metaKey']) {
        assert.ok(shouldSend({...enter, [modifier]: true}, true));
    }
    for (const prop of ['isComposing', 'repeat', 'shiftKey', 'altKey', 'defaultPrevented']) {
        assert.ok(!shouldSend({...enter, metaKey: true, [prop]: true}, true));
    }
    assert.ok(!shouldSend({...enter, keyCode: 229}, false));
});

test('native marked text keeps its default editing behavior across fields', () => {
    const handlers = {};
    protectTextInput({addEventListener(type, listener) { handlers[type] = listener; }});
    const target = {};
    let blocked = 0;
    const key = {target, key:'Enter', isComposing:false, stopPropagation() { blocked++; }};
    handlers.compositionstart({target});
    handlers.keydown(key);
    handlers.keydown({...key, target:{}});
    assert.equal(blocked, 1);
    handlers.compositionend({target});
    handlers.keydown(key);
    assert.equal(blocked, 1);
    handlers.compositionstart({target});
    handlers.blur({target});
    handlers.keydown(key);
    handlers.keydown({...key, keyCode:229});
    handlers.keydown({...key, isComposing:true});
    assert.equal(blocked, 3);
});
