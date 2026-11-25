/**
 * ST-Copilot-ported completion notification sounds + unfocused desktop notification.
 */

const { invoke } = window.__TAURI__.core;

export const NOTIFICATION_SOUNDS = [
    { id: 'none', label: 'None (Muted)' },
    { id: 'chime', label: 'Chime (ST-Copilot)' },
    { id: 'bell', label: 'Bell (ST-Copilot)' },
    { id: 'soft', label: 'Soft Ping (ST-Copilot)' },
    { id: 'digital', label: 'Digital Blip (ST-Copilot)' },
    { id: 'pop', label: 'Pop (ST-Copilot)' },
    { id: 'st_message', label: 'SillyTavern Message' },
];

const CUSTOM_SOUND_KEY = 'rt_custom_notification_sound_v1';
let sharedAudioCtx = null;

function ensureAudioContext() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
}

export function initNotificationAudioUnlock() {
    const unlock = () => {
        ensureAudioContext();
    };
    window.addEventListener('pointerdown', unlock, { passive: true, capture: true });
    window.addEventListener('keydown', unlock, { passive: true, capture: true });
}

export function getCustomNotificationSound() {
    try {
        const raw = localStorage.getItem(CUSTOM_SOUND_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export function saveCustomNotificationSound(name, dataUrl) {
    localStorage.setItem(CUSTOM_SOUND_KEY, JSON.stringify({ name, data: dataUrl }));
}

export function clearCustomNotificationSound() {
    localStorage.removeItem(CUSTOM_SOUND_KEY);
}

function synthCopilotSound(type, volume = 80) {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    const masterGain = ctx.createGain();
    masterGain.gain.value = Math.max(0, Math.min(1, Number(volume) / 100));
    masterGain.connect(ctx.destination);
    const now = ctx.currentTime;

    if (type === 'chime') {
        [523.25, 659.25, 783.99].forEach((freq, i) => {
            const o = ctx.createOscillator();
            o.type = 'sine';
            o.frequency.value = freq;
            const og = ctx.createGain();
            o.connect(og);
            og.connect(masterGain);
            og.gain.setValueAtTime(0, now + i * 0.12);
            og.gain.linearRampToValueAtTime(0.18, now + i * 0.12 + 0.02);
            og.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.5);
            o.start(now + i * 0.12);
            o.stop(now + i * 0.12 + 0.5);
        });
    } else if (type === 'bell') {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = 880;
        const og = ctx.createGain();
        o.connect(og);
        og.connect(masterGain);
        og.gain.setValueAtTime(0.25, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
        o.start(now);
        o.stop(now + 1.2);
    } else if (type === 'soft') {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = 660;
        const og = ctx.createGain();
        o.connect(og);
        og.connect(masterGain);
        og.gain.setValueAtTime(0, now);
        og.gain.linearRampToValueAtTime(0.15, now + 0.05);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        o.start(now);
        o.stop(now + 0.4);
    } else if (type === 'digital') {
        [440, 880].forEach((freq, i) => {
            const o = ctx.createOscillator();
            o.type = 'square';
            o.frequency.value = freq;
            const og = ctx.createGain();
            o.connect(og);
            og.connect(masterGain);
            og.gain.setValueAtTime(0.08, now + i * 0.07);
            og.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.12);
            o.start(now + i * 0.07);
            o.stop(now + i * 0.07 + 0.12);
        });
    } else if (type === 'pop') {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(600, now);
        o.frequency.exponentialRampToValueAtTime(200, now + 0.1);
        const og = ctx.createGain();
        o.connect(og);
        og.connect(masterGain);
        og.gain.setValueAtTime(0.22, now);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        o.start(now);
        o.stop(now + 0.15);
    }
}

export function playNotificationSound(soundId = 'chime', volume = 80) {
    if (!soundId || soundId === 'none') return;
    const gain = Math.max(0, Math.min(1, Number(volume ?? 80) / 100));

    if (soundId === 'custom') {
        const custom = getCustomNotificationSound();
        if (custom?.data) {
            try {
                const audio = new Audio(custom.data);
                audio.volume = gain;
                audio.play().catch(() => {});
            } catch { /* ignore */ }
            return;
        }
    }

    if (soundId === 'st_message') {
        try {
            const audio = new Audio('sounds/message.mp3');
            audio.volume = gain;
            audio.play().catch(() => {});
        } catch { /* ignore */ }
        return;
    }

    synthCopilotSound(soundId, volume);
}

export async function notifyReplyReady({ charName = '', preview = '', prefs = null } = {}) {
    const onlyUnfocused = prefs?.notify_only_unfocused !== false;
    const showDesktop = prefs?.notify_desktop !== false;
    const soundId = prefs?.notification_sound || 'chime';
    const volume = prefs?.notification_volume ?? 80;

    let focused = document.hasFocus() && !document.hidden;
    try {
        focused = await invoke('is_window_focused');
    } catch { /* fallback to document focus */ }

    if (onlyUnfocused && focused) return;

    playNotificationSound(soundId, volume);

    try {
        await invoke('notify_reply_ready', {
            charName,
            preview,
            showDesktop,
            onlyUnfocused,
        });
    } catch { /* ignore */ }
}
