/**
 * ═══════════════════════════════════════════════════════════════════
 *  Shared two-pane lorebook entry editor
 *  - Used by Global Lorebooks (worlds/*.json) and by the character
 *    card's embedded `data.character_book`
 *  - Works on an intermediate "draft" shape so both on-disk formats keep
 *    their own field names; original entry objects are carried on the
 *    draft as `_src` so untouched fields (extensions, priority, name…)
 *    survive a round-trip.
 *  - `extra` carries every key the editor does not model, so a world entry
 *    copied into a card (or edited and saved back) keeps fields such as
 *    `use_regex`, `match_whole_words`, `group`, `depth` or `role`.
 * ═══════════════════════════════════════════════════════════════════
 */

/** Keys declared by a card `CharacterBookEntry` (anything else must travel in `extra`). */
const CARD_ENTRY_KEYS = new Set([
    'keys', 'content', 'extensions', 'enabled', 'insertion_order', 'case_sensitive',
    'name', 'priority', 'id', 'comment', 'selective', 'secondary_keys', 'constant', 'position',
]);

/** Keys declared by a `worlds/*.json` entry. */
const WORLD_ENTRY_KEYS = new Set([
    'uid', 'key', 'keysecondary', 'comment', 'content', 'constant', 'selective',
    'order', 'position', 'disable', 'case_sensitive',
]);

/** Drops keys the target format declares itself, so no field is written twice. */
function unknownKeys(extra, declared) {
    const out = {};
    for (const [key, value] of Object.entries(extra || {})) {
        if (!declared.has(key)) out[key] = value;
    }
    return out;
}

function mergeExtras(...sources) {
    const out = {};
    for (const source of sources) {
        if (source && typeof source === 'object' && !Array.isArray(source)) {
            Object.assign(out, source);
        }
    }
    return out;
}

export function newDraftEntry() {
    return {
        uid: Date.now() % 1000000,
        comment: 'New Entry',
        key: [],
        keysecondary: [],
        content: '',
        constant: false,
        selective: false,
        order: 100,
        position: 0,
        disable: false,
        case_sensitive: null,
        extra: {},
        _src: null,
    };
}

export function draftFromWorldEntry(entry, uid) {
    const e = entry || {};
    return {
        uid: Number(e.uid ?? uid ?? 0),
        comment: String(e.comment || ''),
        key: Array.isArray(e.key) ? [...e.key] : [],
        keysecondary: Array.isArray(e.keysecondary) ? [...e.keysecondary] : [],
        content: String(e.content || ''),
        constant: Boolean(e.constant),
        selective: Boolean(e.selective),
        order: Number.isFinite(Number(e.order)) ? Number(e.order) : 100,
        position: Number(e.position ?? 0) || 0,
        disable: Boolean(e.disable),
        case_sensitive: e.case_sensitive ?? null,
        // Rust flattens unknown keys inline, so the IPC payload carries them at the top level.
        extra: unknownKeys(e, WORLD_ENTRY_KEYS),
        _src: e,
    };
}

export function draftToWorldEntry(draft) {
    const src = draft._src || {};
    const declared = {
        uid: Number(draft.uid ?? src.uid ?? 0),
        key: [...draft.key],
        keysecondary: [...draft.keysecondary],
        comment: draft.comment,
        content: draft.content,
        constant: Boolean(draft.constant),
        selective: Boolean(draft.selective),
        order: Number.isFinite(Number(draft.order)) ? Number(draft.order) : 100,
        position: Number(draft.position) || 0,
        disable: Boolean(draft.disable),
        case_sensitive: draft.case_sensitive ?? null,
    };
    const out = {
        ...src,
        ...unknownKeys(mergeExtras(src.extra, draft.extra), WORLD_ENTRY_KEYS),
        ...declared,
    };
    delete out.extra;
    return out;
}

export function draftFromCardEntry(entry, idx) {
    const e = entry || {};
    return {
        uid: Number(e.id ?? idx ?? 0),
        comment: String(e.comment ?? e.name ?? ''),
        key: Array.isArray(e.keys) ? [...e.keys] : [],
        keysecondary: Array.isArray(e.secondary_keys) ? [...e.secondary_keys] : [],
        content: String(e.content || ''),
        constant: Boolean(e.constant),
        selective: Boolean(e.selective),
        order: Number.isFinite(Number(e.insertion_order)) ? Number(e.insertion_order) : 100,
        position: e.position === 'after_char' ? 1 : 0,
        disable: e.enabled === false,
        case_sensitive: e.case_sensitive ?? null,
        extra: unknownKeys(e, CARD_ENTRY_KEYS),
        _src: e,
    };
}

export function draftToCardEntry(draft, idx) {
    const src = draft._src || {};
    const extras = unknownKeys(mergeExtras(src.extra, draft.extra), CARD_ENTRY_KEYS);
    // A world entry's `extensions` object arrives as an unknown key; card entries declare it,
    // so fold it into the real field instead of writing the key twice.
    const extensions = mergeExtras(src.extensions, extras.extensions);
    delete extras.extensions;
    const declared = {
        keys: [...draft.key],
        content: draft.content,
        enabled: !draft.disable,
        insertion_order: Number.isFinite(Number(draft.order)) ? Number(draft.order) : 100,
        case_sensitive: draft.case_sensitive ?? null,
        id: Number(draft.uid ?? idx ?? 0),
        comment: draft.comment,
        selective: Boolean(draft.selective),
        secondary_keys: [...draft.keysecondary],
        constant: Boolean(draft.constant),
        position: Number(draft.position) === 1 ? 'after_char' : 'before_char',
        extensions,
    };
    const out = { ...src, ...extras, ...declared };
    delete out.extra;
    return out;
}

export function openLoreEntryEditor({ title, subtitle, entries, hint, notice, ui, onSave, book = null }) {
    const list = entries.map(d => ({ ...d }));
    let selectedIdx = list.length ? 0 : -1;
    const { esc, showDialog, closeDialog, showToast } = ui;

    const current = () => (selectedIdx >= 0 ? list[selectedIdx] : null);

    const shell = `
        <div class="ccm-dlg-content ccm-dlg-left rt-we-shell">
            <div class="rt-we-head">
                <div class="rt-we-head-text">
                    <h3>${title}</h3>
                    ${subtitle ? `<span class="rt-we-sub">${subtitle}</span>` : ''}
                </div>
                <span class="ccm-pill" id="rt-we-count"></span>
                <span class="rt-we-grow"></span>
                <button type="button" id="rt-we-add" class="ccm-btn-primary ccm-btn-sm-pad">＋ New Entry</button>
            </div>
            ${notice ? `<div class="rt-we-notice">${notice}</div>` : ''}
            <div class="lib-tools">
                <input id="lib-entry-search" class="ccm-field-input" type="search" placeholder="Find entry, key or text" aria-label="Search entries">
                ${book ? `<label>Tokens <input class="ccm-field-input" type="number" min="1" max="1000000" id="lib-budget" value="${Number(book.token_budget)||''}"></label>
                <label>Scan depth <input class="ccm-field-input" type="number" min="1" max="4294967295" id="lib-depth" value="${Number(book.scan_depth)||''}"></label>
                <select id="lib-recursion" class="ccm-field-input" aria-label="Book recursion">
                    <option value="inherit">Inherit recursion</option>
                    <option value="on" ${book.recursive_scanning===true?'selected':''}>Recursive</option>
                    <option value="off" ${book.recursive_scanning===false?'selected':''}>Direct only</option>
                </select>` : ''}
            </div>
            ${book ? '<small class="ccm-muted">Leave a number blank to inherit Library defaults in solo chats. Scan depth counts recent messages.</small>' : ''}
            <div class="rt-we-body">
                <aside class="rt-we-list" id="rt-we-list"></aside>
                <section class="rt-we-pane" id="rt-we-pane"></section>
            </div>
            <div class="rt-we-actions">
                <span class="ccm-muted rt-we-hint">${hint || ''}</span>
                <span class="rt-we-grow"></span>
                <button type="button" id="rt-we-cancel" class="ccm-btn-secondary">Cancel</button>
                <button type="button" id="rt-we-save" class="ccm-btn-primary">Save</button>
            </div>
        </div>
    `;

    const syncActive = () => {
        const item = current();
        if (!item) return;
        const q = (id) => document.getElementById(id);
        const extra = item.extra ??= {};
        for (const id of ['rt_requires','rt_until','rt_exclude']) {
            if (q(id)) extra[id] = q(id).value.trim();
        }
        if(q('rt_priority')) extra.rt_priority = Number.isSafeInteger(q('rt_priority').valueAsNumber) ? q('rt_priority').valueAsNumber : null;
        if(q('match_whole_words')) extra.match_whole_words=q('match_whole_words').checked;
        if(q('lib-case')) item.case_sensitive=q('lib-case').checked;
        if (q('rt-we-f-title')) item.comment = q('rt-we-f-title').value;
        if (q('rt-we-f-keys')) item.key = parseKeys(q('rt-we-f-keys').value);
        if (q('rt-we-f-keys2')) item.keysecondary = parseKeys(q('rt-we-f-keys2').value);
        if (q('rt-we-f-constant')) item.constant = Boolean(q('rt-we-f-constant').checked);
        if (q('rt-we-f-active')) item.disable = !q('rt-we-f-active').checked;
        if (q('rt-we-f-selective')) item.selective = Boolean(q('rt-we-f-selective').checked);
        if (q('rt-we-f-pos')) item.position = parseInt(q('rt-we-f-pos').value, 10) || 0;
        if (q('rt-we-f-order')) {
            const order = parseInt(q('rt-we-f-order').value, 10);
            item.order = Number.isFinite(order) ? order : 100;
        }
        if (q('rt-we-f-content')) item.content = q('rt-we-f-content').value;
    };

    const renderList = () => {
        const el = document.getElementById('rt-we-list');
        const countEl = document.getElementById('rt-we-count');
        if (!el) return;
        const active = list.filter(e => !e.disable).length;
        if (countEl) countEl.textContent = `${list.length} ${list.length === 1 ? 'entry' : 'entries'} · ${active} active`;
        if (!list.length) {
            el.innerHTML = '<div class="rt-we-empty ccm-muted">No entries yet — add one to get started.</div>';
            return;
        }
        el.innerHTML = list.map((e, idx) => {
            const query=document.getElementById('lib-entry-search').value.trim().toLowerCase();
            if(query && ![e.comment,e.content,...e.key,...e.keysecondary].join(' ').toLowerCase().includes(query))return '';
            const title = String(e.comment || '').trim() || `Entry #${idx + 1}`;
            const keys = e.key.slice(0, 3).map(String).join(', ');
            const moreKeys = e.key.length > 3 ? ` +${e.key.length - 3}` : '';
            return `
                <button type="button" class="rt-we-item ${idx === selectedIdx ? 'rt-we-item-on' : ''}" data-idx="${idx}">
                    <span class="rt-we-item-title">${esc(title)}</span>
                    <span class="rt-we-item-keys">${keys ? `${esc(keys)}${esc(moreKeys)}` : '<span class="rt-we-item-nokey">no keys</span>'}</span>
                    <span class="rt-we-item-badges">
                        ${e.constant ? '<span class="rt-we-badge rt-we-badge-const" title="Constant">C</span>' : ''}
                        <span class="rt-we-badge ${e.disable ? 'rt-we-badge-off' : 'rt-we-badge-on'}" title="${e.disable ? 'Disabled' : 'Active'}">${e.disable ? 'off' : 'active'}</span>
                    </span>
                </button>
            `;
        }).join('');
        el.querySelectorAll('.rt-we-item').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.idx);
                if (idx === selectedIdx) return;
                syncActive();
                selectedIdx = idx;
                renderList();
                renderPane();
            });
        });
    };

    const updateLen = () => {
        const el = document.getElementById('rt-we-len');
        const content = document.getElementById('rt-we-f-content')?.value || '';
        if (el) el.textContent = `${content.length} chars · ~${Math.ceil(content.length / 4)} tok`;
        const moveBtns = document.querySelectorAll('#rt-we-pane .rt-we-move');
        if (moveBtns.length === 2) {
            moveBtns[0].disabled = selectedIdx <= 0;
            moveBtns[1].disabled = selectedIdx >= list.length - 1;
        }
    };

    const renderPane = () => {
        const pane = document.getElementById('rt-we-pane');
        if (!pane) return;
        const e = current();
        if (!e) {
            pane.innerHTML = '<div class="rt-we-empty rt-we-empty-pane ccm-muted">Select an entry on the left, or add a new one.</div>';
            return;
        }
        const rules = {...e._src?.extensions,...e.extra};
        pane.innerHTML = `
            <div class="rt-we-grid">
                <label class="ccm-form-label rt-we-field-title">Title / Comment
                    <input type="text" id="rt-we-f-title" class="ccm-field-input" value="${esc(e.comment || '')}" placeholder="Short label shown in the entry list" />
                </label>
                <label class="ccm-form-label">Primary keys
                    <input type="text" id="rt-we-f-keys" class="ccm-field-input rt-af-code" value="${esc(e.key.join(', '))}" />
                </label>
                <label class="ccm-form-label">Secondary keys
                    <input type="text" id="rt-we-f-keys2" class="ccm-field-input rt-af-code" value="${esc(e.keysecondary.join(', '))}" placeholder="optional AND keys" />
                </label>
            </div>
            <div class="rt-we-flags">
                <label class="rt-check-row"><input type="checkbox" id="rt-we-f-constant" ${e.constant ? 'checked' : ''} /><span>Constant</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-we-f-active" ${!e.disable ? 'checked' : ''} /><span>Active</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-we-f-selective" ${e.selective ? 'checked' : ''} /><span>Selective</span></label>
                <label class="ccm-form-label rt-we-inline">Position
                    <select id="rt-we-f-pos" class="ccm-field-input">
                        <option value="0" ${e.position === 0 ? 'selected' : ''}>Before Char</option>
                        <option value="1" ${e.position === 1 ? 'selected' : ''}>After Char</option>
                    </select>
                </label>
                <label class="ccm-form-label rt-we-inline">Order
                    <input type="number" id="rt-we-f-order" class="ccm-field-input rt-we-order" value="${Number(e.order ?? 0)}" />
                </label>
            </div>
            <details class="lib-rules" ${rules.rt_priority!=null||rules.rt_requires||rules.rt_until||rules.rt_exclude||rules.match_whole_words?'open':''}>
                <summary>Activation rules</summary>
                <div class="rt-num-grid">
                    <label hidden style="display:none"><input class="ccm-field-input" id="rt_requires" maxlength="80" value="${esc(rules.rt_requires||'')}"></label>
                    <label hidden style="display:none"><input class="ccm-field-input" id="rt_until" maxlength="80" value="${esc(rules.rt_until||'')}"></label>
                </div>
                <label class="ccm-form-label">Priority (higher first)<input class="ccm-field-input" type="number" id="rt_priority" value="${esc(String(rules.rt_priority??''))}" placeholder="Use entry order"></label>
                <label class="ccm-form-label">Excluded keywords<input class="ccm-field-input" id="rt_exclude" value="${esc(rules.rt_exclude||'')}"></label>
                <div class="rt-we-flags">
                    <label class="rt-check-row"><input type="checkbox" id="match_whole_words" ${rules.match_whole_words?'checked':''}>Whole words</label>
                    <label class="rt-check-row"><input type="checkbox" id="lib-case" ${e.case_sensitive?'checked':''}>Case sensitive</label>
                </div>
            </details>
            <label class="ccm-form-label rt-we-content-label">Content
                <textarea id="rt-we-f-content" class="ccm-field-edit rt-we-content" placeholder="Lorebook entry content…">${esc(e.content || '')}</textarea>
            </label>
            <div class="rt-we-pane-foot">
                <span class="ccm-muted rt-we-len" id="rt-we-len"></span>
                <span class="rt-we-grow"></span>
                <button type="button" class="ccm-btn-xs rt-we-move" id="rt-we-up" title="Move entry up">↑ Move up</button>
                <button type="button" class="ccm-btn-xs rt-we-move" id="rt-we-down" title="Move entry down">↓ Move down</button>
                <button type="button" class="ccm-btn-xs ccm-btn-danger-ghost" id="rt-we-delete">🗑 Delete</button>
            </div>
        `;

        const q = (id) => document.getElementById(id);
        q('rt-we-f-title')?.addEventListener('input', () => { syncActive(); renderList(); });
        q('rt-we-f-keys')?.addEventListener('input', () => { syncActive(); renderList(); });
        q('rt-we-f-content')?.addEventListener('input', () => { syncActive(); updateLen(); });
        ['rt-we-f-keys2', 'rt-we-f-pos', 'rt-we-f-order'].forEach(id => {
            q(id)?.addEventListener('input', syncActive);
            q(id)?.addEventListener('change', syncActive);
        });
        q('rt-we-f-constant')?.addEventListener('change', () => { syncActive(); renderList(); });
        q('rt-we-f-active')?.addEventListener('change', () => { syncActive(); renderList(); });
        q('rt-we-f-selective')?.addEventListener('change', syncActive);
        q('rt-we-up')?.addEventListener('click', () => moveEntry(-1));
        q('rt-we-down')?.addEventListener('click', () => moveEntry(1));
        q('rt-we-delete')?.addEventListener('click', () => {
            syncActive();
            if (selectedIdx < 0 || selectedIdx >= list.length) return;
            list.splice(selectedIdx, 1);
            if (selectedIdx >= list.length) selectedIdx = list.length - 1;
            renderList();
            renderPane();
        });
        updateLen();
    };

    const moveEntry = (delta) => {
        syncActive();
        const next = selectedIdx + delta;
        if (selectedIdx < 0 || next < 0 || next >= list.length) return;
        const [moved] = list.splice(selectedIdx, 1);
        list.splice(next, 0, moved);
        selectedIdx = next;
        renderList();
        renderPane();
    };

    showDialog(shell, true, 'rt-dlg-xwide');
    const search=document.getElementById('lib-entry-search');
    search.oninput=()=>{syncActive();renderList();};

    document.getElementById('rt-we-add')?.addEventListener('click', () => {
        syncActive();
        search.value='';
        list.push(newDraftEntry());
        selectedIdx = list.length - 1;
        renderList();
        renderPane();
        document.getElementById('rt-we-f-title')?.focus();
    });

    document.getElementById('rt-we-cancel')?.addEventListener('click', () => closeDialog());
    document.getElementById('rt-we-save')?.addEventListener('click', async () => {
        syncActive();
        const btn = document.getElementById('rt-we-save');
        if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
        try {
            if (book) {
                const budget = document.getElementById('lib-budget');
                const depth = document.getElementById('lib-depth');
                if (!budget.reportValidity() || !depth.reportValidity()) throw Error('Check the book limits.');
                for (const [field, input] of [['token_budget', budget], ['scan_depth', depth]]) {
                    if (input.value) book[field] = input.valueAsNumber;
                    else delete book[field];
                }
                const mode = document.getElementById('lib-recursion').value;
                if (mode === 'inherit') delete book.recursive_scanning;
                else book.recursive_scanning = mode === 'on';
            }
            await onSave(list);
            closeDialog();
        } catch (err) {
            showToast(String(err), true);
            if (btn) { btn.disabled = false; btn.textContent = 'Save'; }
        }
    });

    renderList();
    renderPane();
}

function parseKeys(raw) {
    return String(raw || '').split(',').map(s => s.trim()).filter(Boolean);
}
