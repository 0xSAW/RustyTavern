import { syncRange } from './ranges.js';
// UI text, message text and bubble geometry are independent profile preferences.
const scales = {
    interface_scale: [85, 200],
    chat_scale: [85, 250],
    bubble_scale: [65, 150],
};

export function scaleFor(key, value) {
    const [min, max] = scales[key];
    return Number.isFinite(value) && value > 0 ? Math.max(min, Math.min(max, value)) : 100;
}

export function shouldSend(event, review) {
    return event.key === 'Enter' && !event.defaultPrevented && !event.repeat &&
        !event.isComposing && event.keyCode !== 229 && !event.shiftKey && !event.altKey &&
        (!review || event.metaKey || event.ctrlKey);
}

// WebKit can report the final key of an input session with isComposing=false.
// Let the native editor handle it without triggering app shortcuts or submitting.
export function protectTextInput(host) {
    const composing = new WeakSet();
    host.addEventListener('compositionstart', e => composing.add(e.target), true);
    for (const type of ['compositionend', 'blur']) {
        host.addEventListener(type, e => composing.delete(e.target), true);
    }
    host.addEventListener('keydown', e => {
        if (e.isComposing || e.keyCode === 229 || composing.has(e.target)) e.stopPropagation();
    }, true);
}

export function applyAccessibility(prefs) {
    const root = document.documentElement;
    for (const key of Object.keys(scales)) {
        const value = scaleFor(key, prefs[key]);
        const input = document.getElementById(key);
        input.value = value;
        syncRange(input);
        root.style.setProperty('--' + key.replace('_', '-'), value / 100);
    }
    document.getElementById('review_before_send').checked = !!prefs.review_before_send;
}

export function bindAccessibility({ getPrefs, save, refresh, onError }) {
    function preview() {
        applyAccessibility(getPrefs());
        refresh();
    }
    function persist() {
        save().catch(onError);
    }
    for (const [key, [min, max]] of Object.entries(scales)) {
        const input = document.getElementById(key);
        input.min = min;
        input.max = max;
        // bindRanges updates the percentage during a drag. Reflow only on commit
        // so the track stays under the pointer, even across layout breakpoints.
        input.addEventListener('change', () => {
            getPrefs()[key] = input.valueAsNumber;
            preview();
            persist();
        });
    }
    document.querySelector('#review_before_send').addEventListener('change', e => {
        getPrefs().review_before_send = e.target.checked;
        refresh();
        persist();
    });
    document.querySelector('#rt-reset-sizes').addEventListener('click', () => {
        for (const key of Object.keys(scales)) getPrefs()[key] = 100;
        preview();
        persist();
    });
    preview();
}
