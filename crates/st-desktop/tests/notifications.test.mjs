import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let focused = false;
const played = [];
const storage = new Map();
globalThis.window = { rtInvoke: async () => focused };
globalThis.document = { hasFocus: () => focused, hidden: false };
globalThis.localStorage = {
    getItem: key => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
};
globalThis.Audio = class {
    constructor(src) { this.src = src; }
    async play() { played.push([this.src, this.volume]); }
};
const sounds = await import('../ui/notifications.js');

test('all six completion sounds preview and play the same local WAV', async () => {
    assert.deepEqual(sounds.notificationSounds, ['drop', 'wood', 'crystal', 'bubbles', 'velvet', 'feather']);
    for (const id of sounds.notificationSounds) {
        const src = 'sounds/' + id + '.wav';
        const wav = readFileSync(new URL('../ui/' + src, import.meta.url));
        assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
        assert.equal(wav.readUInt32LE(40), wav.length - 44);
        sounds.playNotificationSound(id, 35);
        await sounds.notifyReplyReady({ prefs: { notification_sound: id, notification_volume: 35 } });
        assert.deepEqual(played.splice(0), [[src, .35], [src, .35]]);
    }
});

test('missing and retired sounds use Velvet, respecting mute, focus and custom audio', async () => {
    await sounds.notifyReplyReady();
    await sounds.notifyReplyReady({ prefs: { notification_sound: 'retired' } });
    await sounds.notifyReplyReady({ prefs: { notification_sound: 'none' } });
    focused = true;
    await sounds.notifyReplyReady();
    assert.deepEqual(played.splice(0), Array(2).fill(['sounds/velvet.wav', .8]));
    const custom = 'data:audio/wav;base64,UklGRg==';
    sounds.saveCustomNotificationSound('sample.wav', custom);
    await sounds.notifyReplyReady({ prefs: { notification_sound: 'custom', notify_only_unfocused: false } });
    assert.deepEqual(played.splice(0), [[custom, .8]]);
    focused = false;
});
