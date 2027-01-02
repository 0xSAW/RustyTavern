/** Completion notifications. */
const invoke = window.rtInvoke ?? window.__TAURI__.core.invoke;
const CUSTOM_SOUND_KEY = 'rt_custom_notification_sound_v1';
export const notificationSounds = ['drop', 'wood', 'crystal', 'bubbles', 'velvet', 'feather'];

export function resolveNotificationSound(id) {
    if (id === 'none' || id === 'custom' || notificationSounds.includes(id)) return id;
    return 'velvet';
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

export function playNotificationSound(soundId, volume = 80) {
    const id = resolveNotificationSound(soundId);
    if (id === 'none') return;
    const source = id === 'custom' ? getCustomNotificationSound()?.data : `sounds/${id}.wav`;
    if (!source) return;
    try {
        const audio = new Audio(source);
        audio.volume = Math.max(0, Math.min(1, Number(volume ?? 80) / 100));
        audio.play().catch(() => {});
    } catch { /* Audio playback may be unavailable. */ }
}

export async function notifyReplyReady({ prefs = null } = {}) {
    const onlyUnfocused = prefs?.notify_only_unfocused !== false;
    const id = resolveNotificationSound(prefs?.notification_sound);
    if (id === 'none') return;
    const volume = prefs?.notification_volume ?? 80;

    let focused = document.hasFocus() && !document.hidden;
    try {
        focused = await invoke('is_window_focused');
    } catch { /* fallback to document focus */ }

    if (onlyUnfocused && focused) return;

    playNotificationSound(id, volume);
}
