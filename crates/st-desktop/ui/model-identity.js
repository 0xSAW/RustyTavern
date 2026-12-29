import { MODEL_COLORS, MODEL_ICON_KEYS, modelMark, previewIcon, visualKey, primeModelLineage } from './icons.js';

export async function saveIcon(deps, key, value) {
    const prefs = deps.getPrefs();
    const previous = prefs.model_icons;
    const next = { ...previous };
    if (value) next[key] = value;
    else delete next[key];
    prefs.model_icons = next;
    try {
        await deps.saveUiState();
    } catch (error) {
        prefs.model_icons = previous;
        throw error;
    }
}

export async function thumbnail(file, size = 96, format = 'image/png') {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8388608)
        throw Error('Choose a PNG, JPG or WebP up to 8 MB.');
    const bitmap = await createImageBitmap(file);
    try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const side = Math.min(bitmap.width, bitmap.height);
        canvas.getContext('2d').drawImage(bitmap, (bitmap.width-side)/2, (bitmap.height-side)/2, side, side, 0, 0, size, size);
        return canvas.toDataURL(format,0.84);
    } finally {
        bitmap.close();
    }
}

// A draft lookup never changes the connected endpoint or the user's icon override.
export function previewLookup(read, invoke, paint, delay = 400) {
    let timer, revision = 0;
    return () => {
        clearTimeout(timer);
        const choice = read(), ticket = ++revision;
        if (!choice.model) return;
        timer = setTimeout(async () => {
            await primeModelLineage(choice.model, invoke, false, choice);
            if (revision === ticket && visualKey(read()) === visualKey(choice)) paint();
        }, delay);
    };
}

export function initIdentity(deps, read) {
    const el = id => document.getElementById('api-' + id);
    const editor = el('icon-editor'), toggle = el('edit-icon'), kind = el('icon-kind');
    const letters = el('letters'), brand = el('brand'), colors = el('swatches');
    let key, draft, revision = 0, pending = false;
    const stored = settings => deps.getPrefs()?.model_icons?.[visualKey(settings)];
    const icon = settings => previewIcon(settings, stored(settings));
    const paint = () => {
        el('icon-preview').innerHTML = previewIcon(read(), draft);
        el('mono').hidden = kind.value !== 'mono';
        brand.hidden = kind.value !== 'brand';
        el('upload').hidden = kind.value !== 'image';
        for (const btn of colors.children) btn.setAttribute('aria-pressed', Number(btn.value) === draft?.color);
    };
    function show(open) {
        editor.hidden = !open;
        toggle.setAttribute('aria-expanded', open);
        if (open) editor.scrollIntoView({block:'nearest'});
    }
    function reset() {
        const settings = read();
        revision++;
        pending = false;
        key = visualKey(settings);
        draft = structuredClone(stored(settings) || null);
        toggle.disabled = !settings.model;
        kind.value = draft?.kind || 'auto';
        letters.value = draft?.letters || modelMark(settings.model).letters;
        brand.value = draft?.brand || 'llama';
        el('image').value = '';
        show(false);
        paint();
    }
    for (const name of MODEL_ICON_KEYS.filter(k => k !== 'generic').sort())
        brand.add(new Option(name, name));
    MODEL_COLORS.forEach((color, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.value = index;
        btn.style.backgroundColor = color;
        btn.setAttribute('aria-label', 'Color ' + (index+1));
        btn.onclick = () => { draft.color = index; paint(); };
        colors.append(btn);
    });
    toggle.onclick = () => show(editor.hidden);
    kind.onchange = () => {
        revision++;
        pending = false;
        draft = null;
        if (kind.value === 'mono') {
            draft = modelMark(read().model);
            letters.value = draft.letters;
        } else if (kind.value === 'brand') draft = {kind:'brand', brand:brand.value};
        else if (kind.value === 'image') draft = {kind:'image', image:''};
        paint();
    };
    letters.oninput = () => {
        letters.value = Array.from(letters.value.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')).slice(0,2).join('');
        draft.letters = letters.value || modelMark(read().model).letters;
        paint();
    };
    brand.onchange = () => { draft.brand = brand.value; paint(); };
    el('image').onchange = async event => {
        const file = event.target.files[0];
        if (!file) return;
        const version = ++revision;
        pending = true;
        try {
            const image = await thumbnail(file);
            if (version !== revision) return;
            draft = {kind:'image', image};
            paint();
        } catch {
            deps.showToast('Choose a valid PNG, JPG or WebP up to 8 MB.', true);
        } finally {
            if (version === revision) pending = false;
            event.target.value = '';
        }
    };
    async function commit() {
        const settings = read();
        if (!settings.model || key !== visualKey(settings)) return;
        if (pending || (draft?.kind === 'image' && !draft.image)) throw Error('Choose an image first.');
        if (JSON.stringify(draft) !== JSON.stringify(stored(settings) || null))
            await saveIcon(deps, key, draft && {...draft});
    }
    return {reset, commit, icon, paint};
}
