/**
 * ═══════════════════════════════════════════════════════════════════
 *  Per-Character & Global Background Manager (Ported from st-character-manager)
 * ═══════════════════════════════════════════════════════════════════
 */

const { invoke } = window.__TAURI__.core;

let getPrefsFn = null;
let saveUiStateFn = null;
let getActiveCharFn = null;
let showDialogFn = null;
let closeDialogFn = null;
let showToastFn = null;
let escFn = s => String(s ?? '');

let cachedBackgrounds = null;

export function getCharacterBackground(charFile) {
    if (!charFile || !getPrefsFn) return '';
    return getPrefsFn().character_backgrounds?.[charFile] || '';
}

export async function setCharacterBackground(charFile, fileNameOrEmpty) {
    if (!charFile || !getPrefsFn || !saveUiStateFn) return;
    const prefs = getPrefsFn();
    if (!prefs.character_backgrounds) prefs.character_backgrounds = {};
    if (fileNameOrEmpty) {
        prefs.character_backgrounds[charFile] = fileNameOrEmpty;
    } else {
        delete prefs.character_backgrounds[charFile];
    }
    await saveUiStateFn();
    await applyActiveCharacterBackground();
}

export function clearBackgroundsCache() {
    cachedBackgrounds = null;
}

export async function fetchSystemBackgrounds(force = false) {
    if (cachedBackgrounds && !force) return cachedBackgrounds;
    cachedBackgrounds = await invoke('list_backgrounds');
    return cachedBackgrounds;
}

export async function uploadSystemBackground(file) {
    const buf = await file.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buf));
    const item = await invoke('upload_background', { fileName: file.name, bytes });
    cachedBackgrounds = null;
    return item;
}

export async function applyActiveCharacterBackground() {
    const bgEl = document.getElementById('bg1');
    if (!bgEl || !getPrefsFn) return;
    const prefs = getPrefsFn();
    const activeChar = getActiveCharFn?.();
    const targetFile = (activeChar ? getCharacterBackground(activeChar.file_name) : '') || prefs.global_background || '';

    if (!targetFile) {
        bgEl.style.backgroundImage = '';
        return;
    }

    const list = await fetchSystemBackgrounds();
    const match = list.find(b => b.file_name === targetFile);
    bgEl.style.backgroundImage = match ? `url("${match.data_url}")` : '';
}

export async function openCharacterBackgroundPicker(char, onChanged = null) {
    if (!char || !showDialogFn) return;

    showDialogFn(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin-bottom:4px">🖼️ Background for ${escFn(char.name)}</h3>
            <p>Choose a background image to display whenever you chat with <strong>${escFn(char.name)}</strong>.</p>
            <div class="ccm-bg-picker-bar">
                <input type="text" id="ccm-bg-search" class="ccm-field-input" placeholder="Search backgrounds…" autocomplete="off" />
                <label class="ccm-btn-secondary ccm-bg-upload-lbl" title="Upload a new background image">
                    + Upload
                    <input type="file" id="ccm-bg-upload-inp" accept="image/*" style="display:none" />
                </label>
                <button id="ccm-bg-clear" class="ccm-btn-secondary" title="Use global background">Reset</button>
            </div>
            <div id="ccm-bg-picker-grid" class="ccm-bg-picker-grid">
                <div class="ccm-loading">Loading backgrounds…</div>
            </div>
            <div class="ccm-dlg-actions">
                <button id="ccm-bg-close" class="ccm-btn-secondary">Close</button>
            </div>
        </div>
    `, true);

    document.getElementById('ccm-bg-close').addEventListener('click', closeDialogFn);
    document.getElementById('ccm-bg-clear').addEventListener('click', async () => {
        await setCharacterBackground(char.file_name, '');
        showToastFn?.(`Cleared custom background for ${char.name}`);
        closeDialogFn();
        onChanged?.('');
    });

    const renderList = (images, query = '') => {
        const grid = document.getElementById('ccm-bg-picker-grid');
        if (!grid) return;
        const current = getCharacterBackground(char.file_name);
        const lq = query.trim().toLowerCase();
        const filtered = images.filter(img => !lq || img.file_name.toLowerCase().includes(lq));

        if (!filtered.length) {
            grid.innerHTML = `<div class="ccm-muted" style="grid-column:1/-1;padding:24px;text-align:center">No backgrounds</div>`;
            return;
        }

        grid.innerHTML = filtered.map(img => {
            const selected = img.file_name === current;
            const label = img.file_name.replace(/\.[^/.]+$/, '');
            return `
                <button type="button" class="ccm-bg-tile ${selected ? 'ccm-bg-selected' : ''}" data-file="${escFn(img.file_name)}">
                    <img src="${img.data_url}" alt="${escFn(label)}" loading="lazy" />
                    <span class="ccm-bg-tile-name">${escFn(label)}</span>
                    ${selected ? '<span class="ccm-bg-tile-check">✓</span>' : ''}
                </button>
            `;
        }).join('');

        grid.querySelectorAll('.ccm-bg-tile').forEach(btn => {
            btn.addEventListener('click', async () => {
                const file = btn.dataset.file;
                await setCharacterBackground(char.file_name, file);
                showToastFn?.(`Background set for ${char.name} ✓`);
                closeDialogFn();
                onChanged?.(file);
            });
        });
    };

    const images = await fetchSystemBackgrounds(true);
    renderList(images);

    const searchEl = document.getElementById('ccm-bg-search');
    searchEl?.addEventListener('input', () => renderList(images, searchEl.value));

    document.getElementById('ccm-bg-upload-inp')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const uploaded = await uploadSystemBackground(file);
        if (uploaded?.file_name) {
            await setCharacterBackground(char.file_name, uploaded.file_name);
            showToastFn?.(`Uploaded & set background for ${char.name} ✓`);
            closeDialogFn();
            onChanged?.(uploaded.file_name);
        } else {
            showToastFn?.('Failed to upload background', true);
        }
    });
}

export function initBackgroundManager({ getPrefs, saveUiState, getActiveChar, showDialog, closeDialog, showToast, esc }) {
    getPrefsFn = getPrefs;
    saveUiStateFn = saveUiState;
    getActiveCharFn = getActiveChar;
    showDialogFn = showDialog;
    closeDialogFn = closeDialog;
    showToastFn = showToast;
    escFn = esc;
}
