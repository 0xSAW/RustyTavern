/**
 * ═══════════════════════════════════════════════════════════════════
 *  Context inspector — read-only view of the prompt provenance trace
 *  that the backend stores on every assistant reply
 *  (`extra.context_trace`, restored per swipe).
 *
 *  - Nothing here talks to Tauri; callers pass in the trace object and
 *    get back HTML strings, so the whole module is testable with jsdom.
 *  - Every field is treated as optional: a partial trace, an old chat
 *    with no trace, or a trace from a future version must never throw.
 *  - Field names mirror `st_domain::ContextTrace`
 *    (crates/st-domain/src/prompt.rs): mode, budget_tokens, used_tokens,
 *    sections[{id,tokens}], lore[{book,entry_uid,title,source,position,
 *    tokens,shortened}], dropped[{book,title,tokens,reason}],
 *    recalled[{title,score}].
 * ═══════════════════════════════════════════════════════════════════
 */

export const LORE_MODES = [
    {
        id: 'faithful',
        label: 'Faithful',
        desc: 'Keyword and constant triggers only — exactly what SillyTavern would inject.',
    },
    {
        id: 'balanced',
        label: 'Balanced',
        desc: 'Keywords first, then up to a few high-scoring entries recalled from the chat so far.',
    },
    {
        id: 'wide',
        label: 'Wide',
        desc: 'Balanced with a deeper scan and a larger lorebook budget — more recall, more tokens.',
    },
];

const MODE_IDS = new Set(LORE_MODES.map((m) => m.id));
const SOURCES = {
    canon: { label: 'Canon event', title: 'Matched keywords in this story branch' },
    keyword: { label: 'keyword', title: 'Matched a keyword in the recent chat' },
    constant: { label: 'constant', title: 'Always-on entry (constant)' },
    semantic: { label: 'semantic', title: 'Recalled by similarity, no keyword match' },
    recursive: { label: 'recursive', title: 'Pulled in by another entry’s text (recursion)' },
    unknown: { label: 'unknown', title: 'Origin not reported by the backend' },
};

const SECTION_LABELS = {
    main: 'System prompt',
    charDescription: 'Character description',
    charPersonality: 'Character personality',
    charExamples: 'Example dialogue',
    scenario: 'Scenario',
    personaDescription: 'Persona',
    worldInfoBefore: 'World info (before / persona)',
    worldInfoAfter: 'World info (after / description)',
    chatHistory: 'Chat history',
    jailbreak: 'Post-history instructions',
    quickMemories: 'Quick memories',
    pinnedMemories: 'Pinned memories',
    chatSummary: 'Story summary',
    canonEvents: 'Canon events',
    ragMemory: 'Recalled memories (RAG)',
    characterPrompt: 'Card system prompt',
};

/**
 * Backend hint that a finished reply reads like prompt text instead of a scene reply
 * (`extra.trace.suspect` = "echo" | "degenerate", absent otherwise). Observation only.
 */
const SUSPECT_NOTES = {
    echo: 'This reply looks like prompt text — it echoes your prompt back.',
    degenerate: 'This reply looks like a stray instruction, not a scene reply.',
};

export function normalizeSuspect(value) {
    const id = String(value ?? '').trim().toLowerCase();
    return SUSPECT_NOTES[id] ? id : null;
}

/**
 * Resolves the suspect tag for one swipe. Reads the shapes the backend may use —
 * per-swipe `traces[i]` / `context_traces[i]`, or a message-level `trace` object that only
 * describes the active swipe — and never guesses for a swipe that carries none.
 */
export function suspectForExtra(extra, swipeIndex = null, activeIndex = null) {
    const idx = Number.isInteger(swipeIndex) ? swipeIndex : null;
    const candidates = [];
    if (idx !== null) {
        candidates.push(extra?.traces?.[idx]?.suspect);
        candidates.push(extra?.context_traces?.[idx]?.suspect);
        candidates.push(Array.isArray(extra?.trace) ? extra.trace[idx]?.suspect : undefined);
        candidates.push(Array.isArray(extra?.suspects) ? extra.suspects[idx] : undefined);
    }
    const viewingActive = idx === null || activeIndex === null || idx === activeIndex;
    if (viewingActive) {
        candidates.push(Array.isArray(extra?.trace) ? undefined : extra?.trace?.suspect);
        candidates.push(extra?.context_trace?.suspect);
    }
    for (const candidate of candidates) {
        const suspect = normalizeSuspect(candidate);
        if (suspect) return suspect;
    }
    return null;
}

export function renderSuspectNote(suspect) {
    const id = normalizeSuspect(suspect);
    if (!id) return '';
    return `
        <div class="rt-ci-suspect" data-rt-suspect="${esc(id)}" role="note">
            <span class="rt-ci-suspect-tag">observation</span>
            <span>${esc(SUSPECT_NOTES[id])}</span>
        </div>`;
}

export function esc(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Coerces anything (missing key, string, garbage) to a known lore mode id. */
export function normalizeLoreMode(value) {
    const id = String(value ?? '').trim().toLowerCase();
    return MODE_IDS.has(id) ? id : 'faithful';
}

export function modeLabel(value) {
    const id = normalizeLoreMode(value);
    return LORE_MODES.find((m) => m.id === id)?.label || 'Faithful';
}

export function modeDescription(value) {
    const id = normalizeLoreMode(value);
    return LORE_MODES.find((m) => m.id === id)?.desc || '';
}

function toCount(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n);
}

function toText(value, fallback = '') {
    if (value === null || value === undefined) return fallback;
    return String(value);
}

function toList(value) {
    return Array.isArray(value) ? value : [];
}

function normalizeSource(value) {
    const id = String(value ?? '').trim().toLowerCase();
    return SOURCES[id] ? id : 'unknown';
}

function normalizePosition(value) {
    const raw = String(value ?? '').trim().toLowerCase();
    if (raw === 'post_history') return {id:raw,label:'story'};
    if (raw === 'before_char') return { id: 'before_char', label: 'before char' };
    if (raw === 'after_char') return { id: 'after_char', label: 'after char' };
    return { id: raw || 'unknown', label: raw ? raw.replace(/_/g, ' ') : 'unknown' };
}

export function sectionLabel(id) {
    const key = String(id ?? '');
    if (SECTION_LABELS[key]) return SECTION_LABELS[key];
    if (!key) return 'Unnamed section';
    const spaced = key
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .trim();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Defensive view of a raw `context_trace`. Returns `null` when the value
 * carries no usable information (missing, not an object, or an empty `{}`
 * as written by older code), so callers can say "no trace" honestly.
 */
export function normalizeTrace(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

    const sections = toList(raw.sections)
        .map((s) => ({
            id: toText(s?.id, 'unknown') || 'unknown',
            tokens: toCount(s?.tokens),
        }))
        .filter((s) => s.id !== 'unknown' || s.tokens > 0);

    const lore = toList(raw.lore).map((l) => ({
        book: toText(l?.book),
        entryUid: Number.isFinite(Number(l?.entry_uid)) ? Number(l.entry_uid) : null,
        title: toText(l?.title, 'Untitled entry') || 'Untitled entry',
        source: normalizeSource(l?.source),
        position: normalizePosition(l?.position),
        tokens: toCount(l?.tokens),
        shortened: Boolean(l?.shortened),
    }));

    const normalizeDropped = (d) => ({
        book: toText(d?.book),
        title: toText(d?.title, 'Untitled entry') || 'Untitled entry',
        tokens: toCount(d?.tokens),
        reason: toText(d?.reason, 'unknown') || 'unknown',
    });
    const dropped = toList(raw.dropped).map(normalizeDropped);
    const canonDropped = toList(raw.canon_dropped).map(normalizeDropped);

    const recalled = toList(raw.recalled).map((r) => {
        const score = Number(r?.score);
        return {
            title: toText(r?.title, 'Untitled entry') || 'Untitled entry',
            score: Number.isFinite(score) ? score : null,
        };
    });

    const budgetTokens = toCount(raw.budget_tokens);
    const usedTokens = toCount(raw.used_tokens);
    const promptTokens = toCount(raw.prompt_tokens);
    const historyTokens = toCount(raw.history_tokens);
    const mode = String(raw.mode ?? '').trim();

    const isEmpty =
        !sections.length &&
        !lore.length &&
        !dropped.length &&
        !canonDropped.length &&
        !recalled.length &&
        usedTokens === 0 &&
        budgetTokens === 0 &&
        promptTokens === 0 &&
        historyTokens === 0 &&
        !mode;
    if (isEmpty) return null;

    const loreTokens = lore.reduce((sum, l) => sum + l.tokens, 0);
    return {
        mode: mode ? normalizeLoreMode(mode) : null,
        suspect: normalizeSuspect(raw.suspect),
        books: toList(raw.books).filter(b => b?.book).map(b => ({
            name: toText(b.book), used: toCount(b.used_tokens), budget: toCount(b.budget_tokens),
            depth: toCount(b.scan_depth), recursive: b.recursive === true,
            budgetSource: toText(b.budget_source), depthSource: toText(b.depth_source),
            recursionSource: toText(b.recursion_source),
        })),
        rawMode: mode,
        budgetTokens,
        usedTokens,
        promptTokens,
        historyTokens,
        loreTokens,
        sections,
        lore,
        dropped,
        canonDropped,
        recalled,
        hasBudget: budgetTokens > 0,
        overBudget: budgetTokens > 0 && usedTokens > budgetTokens,
    };
}

/** Finds the trace of the newest assistant message, or null. */
export function latestAssistantTrace(messages) {
    const list = toList(messages);
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const msg = list[i];
        if (!msg || msg.is_user) continue;
        const trace = normalizeTrace(msg?.extra?.context_trace);
        if (trace) return { trace, index: i, message: msg };
    }
    return null;
}

function usageBar(trace) {
    const pct = trace.hasBudget
        ? Math.max(0, Math.min(100, Math.round((trace.usedTokens / trace.budgetTokens) * 100)))
        : 0;
    const warn = trace.overBudget || pct > 95 ? ' rt-ci-bar-warn' : '';
    return `
        <div class="rt-ci-bar${warn}" title="${esc(trace.usedTokens)} / ${esc(trace.budgetTokens)} lore tokens">
            <span style="width:${pct}%"></span>
        </div>`;
}

function entryRow(entry) {
    const src = SOURCES[entry.source] || SOURCES.unknown;
    const short = entry.shortened
        ? '<span class="rt-ci-flag" title="Re-sent as a shortened version because it fired recently">✂ shortened</span>'
        : '';
    const canon = entry.source === 'canon';
    const book = entry.book ? `<span class="${canon ? 'rt-ci-match' : 'rt-ci-book'}" title="${esc(entry.book)}">${canon ? 'Matched: ' : ''}${esc(entry.book)}</span>` : '';
    return `
        <div class="rt-ci-row" data-source="${esc(entry.source)}">
            <div class="rt-ci-row-main">
                <span class="rt-ci-name" title="${esc(entry.title)}">${esc(entry.title)}</span>
                <span class="rt-ci-badge rt-ci-badge-${esc(entry.source)}" title="${esc(src.title)}">${esc(src.label)}</span>
                ${short}
            </div>
            <div class="rt-ci-row-meta">
                ${book}
                <span class="rt-ci-pos">${esc(entry.position.label)}</span>
                <span class="rt-ci-tok">${entry.tokens.toLocaleString()} tok</span>
            </div>
        </div>`;
}

function droppedRow(item, canon = false) {
    return `
        <div class="rt-ci-row rt-ci-row-dropped">
            <div class="rt-ci-row-main">
                <span class="rt-ci-name" title="${esc(item.title)}">${esc(item.title)}</span>
                <span class="rt-ci-badge rt-ci-badge-drop">${esc(item.reason)}</span>
            </div>
            <div class="rt-ci-row-meta">
                ${item.book ? `<span class="${canon ? 'rt-ci-match' : 'rt-ci-book'}" title="${esc(item.book)}">${canon ? 'Matched: ' : ''}${esc(item.book)}</span>` : ''}
                <span class="rt-ci-tok">${item.tokens.toLocaleString()} tok required</span>
            </div>
        </div>`;
}

function recalledRow(item) {
    const score = item.score === null ? '—' : item.score.toFixed(2);
    return `
        <div class="rt-ci-row rt-ci-row-recalled">
            <div class="rt-ci-row-main">
                <span class="rt-ci-name" title="${esc(item.title)}">${esc(item.title)}</span>
            </div>
            <div class="rt-ci-row-meta"><span class="rt-ci-score">score ${esc(score)}</span></div>
        </div>`;
}

function sectionsTable(trace) {
    if (!trace.sections.length) {
        return '<div class="rt-ci-muted">The backend did not report a section breakdown for this turn.</div>';
    }
    const rows = [...trace.sections]
        .sort((a, b) => b.tokens - a.tokens)
        .map((s) => `
            <tr>
                <td>${esc(sectionLabel(s.id))}<span class="rt-ci-sec-id">${esc(s.id)}</span></td>
                <td class="rt-ci-num">${s.tokens.toLocaleString()}</td>
            </tr>`)
        .join('');
    const total = trace.sections.reduce((sum, s) => sum + s.tokens, 0);
    return `
        <table class="rt-ci-table rt-ci-sections">
            <thead><tr><th>Section</th><th class="rt-ci-num">Tokens</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><th>Sum of sections</th><td class="rt-ci-num">${total.toLocaleString()}</td></tr></tfoot>
        </table>`;
}

/**
 * The per-message inspector body.
 * `opts.title` / `opts.subtitle` are optional context lines (e.g. the
 * speaker's name and swipe position).
 */
/**
 * Traces of every swipe of one message, in swipe order. `extra.context_traces[i]` is the
 * backend's per-swipe array; `extra.context_trace` mirrors the active swipe and is used as a
 * fallback when only that flat key exists. Entries that carry no usable data stay `null` so the
 * UI can say "no trace" for that swipe instead of pretending it had zero lore.
 */
export function normalizeSwipeTraces(extra, activeIndex = 0, swipeCount = 1) {
    const list = Array.isArray(extra?.context_traces) ? extra.context_traces : [];
    const count = Math.max(list.length, swipeCount, 1);
    const active = Math.min(Math.max(0, activeIndex), count - 1);
    const traces = Array.from({ length: count }, (_, i) => normalizeTrace(list[i]));
    // The flat trace describes only the active swipe, even if another swipe has a trace.
    if (!traces[active]) traces[active] = normalizeTrace(extra?.context_trace);
    return traces;
}

/** Accepts either a raw trace (snake_case) or an already-normalised one. */
function coerceTrace(value) {
    if (!value || typeof value !== 'object') return null;
    if ('usedTokens' in value && Array.isArray(value.lore)) return value;
    return normalizeTrace(value);
}

function signed(value, suffix) {
    if (value === 0) return '0';
    return `${value > 0 ? '+' : '−'}${Math.abs(value).toLocaleString()}${suffix}`;
}

/** One row per swipe, with deltas measured against the swipe currently being inspected. */
export function renderSwipePanel(swipes, current, opts = {}) {
    const list = (Array.isArray(swipes) ? swipes : []).map(coerceTrace);
    const canDelete = opts.canDelete !== false;
    if (list.length < 2) return '';
    const currentIdx = Math.min(Math.max(0, Number(current) || 0), list.length - 1);
    const currentTrace = list[currentIdx] || null;

    const rows = list.map((trace, index) => {
        const isCurrent = index === currentIdx;
        const label = `Swipe ${index + 1}/${list.length}`;
        const delBtn = `<button type="button" class="rt-sw-del" data-rt-swipe-delete="${index}" title="Delete this swipe" aria-label="Delete swipe ${index + 1}"${canDelete ? '' : ' disabled'}>✕</button>`;
        if (!trace) {
            return `
                <div class="rt-sw-row${isCurrent ? ' rt-sw-row-current' : ''}" role="button" tabindex="0" data-rt-swipe-index="${index}">
                    <span class="rt-sw-name">${esc(label)}${isCurrent ? '<span class="rt-sw-tag">viewing</span>' : ''}</span>
                    <span class="rt-sw-meta rt-sw-missing">no trace stored for this swipe</span>
                    ${delBtn}
                </div>`;
        }
        const deltas = [];
        if (!isCurrent && currentTrace) {
            const tokDelta = trace.usedTokens - currentTrace.usedTokens;
            const entryDelta = trace.lore.length - currentTrace.lore.length;
            const dropDelta = trace.dropped.length - currentTrace.dropped.length;
            if (tokDelta !== 0) deltas.push(signed(tokDelta, ' tok'));
            if (entryDelta !== 0) deltas.push(signed(entryDelta, entryDelta === 1 || entryDelta === -1 ? ' entry' : ' entries'));
            if (dropDelta !== 0) deltas.push(signed(dropDelta, dropDelta === 1 || dropDelta === -1 ? ' dropped' : ' dropped'));
        }
        const modeBit = trace.mode && currentTrace && trace.mode !== currentTrace.mode
            ? ` · ${esc(modeLabel(trace.mode))}`
            : '';
        return `
            <div class="rt-sw-row${isCurrent ? ' rt-sw-row-current' : ''}" role="button" tabindex="0" data-rt-swipe-index="${index}">
                <span class="rt-sw-name">${esc(label)}${isCurrent ? '<span class="rt-sw-tag">viewing</span>' : ''}</span>
                <span class="rt-sw-meta">${trace.usedTokens.toLocaleString()} tok · ${trace.lore.length} entr${trace.lore.length === 1 ? 'y' : 'ies'} · ${trace.dropped.length} dropped${modeBit}</span>
                ${deltas.length ? `<span class="rt-sw-delta">${esc(deltas.join(' · '))} vs viewing</span>` : ''}
                ${delBtn}
            </div>`;
    }).join('');

    return `
        <div class="rt-sw" data-rt-swipes="${list.length}">
            <div class="rt-ci-sec-title">Swipes of this message (${list.length})</div>
            <div class="rt-sw-list">${rows}</div>
        </div>`;
}

function bookSettings(books) {
    if (!books?.length) return '';
    const rows = books.map(b => `
        <div class="rt-ci-muted">
            <strong>${esc(b.name)}</strong> · ${b.used} / ${b.budget || '∞'} tokens (${esc(b.budgetSource)})<br>
            Scan depth ${b.depth} (${esc(b.depthSource)}) · ${b.recursive ? 'Recursive' : 'Direct only'} (${esc(b.recursionSource)})
        </div>`).join('');
    return disclosure(`Lorebook settings (${books.length})`, rows);
}

export function renderTracePanel(rawTrace, opts = {}) {
    const trace = coerceTrace(rawTrace);
    const suspectNote = renderSuspectNote(opts.suspect ?? trace?.suspect ?? rawTrace?.suspect);
    if (!trace) {
        return `
            <div class="rt-ci">
                ${suspectNote}
                ${renderSwipePanel(opts.swipes, opts.swipeIndex, { canDelete: opts.canDeleteSwipe })}
                <div class="rt-ci-empty">
                    <strong>No context trace for this ${opts.swipeLabel || 'message'}.</strong>
                    <p>Replies store a trace only when they are generated with context tracking on.
                    Chats written before that existed — or swipes generated earlier — have none.
                    Regenerate (or swipe) this reply to capture one.</p>
                </div>
            </div>`;
    }

    const modeText = trace.mode ? modeLabel(trace.mode) : 'mode not recorded';
    const budgetText = trace.hasBudget ? trace.budgetTokens.toLocaleString() : null;
    const usedText = trace.usedTokens.toLocaleString();
    const canonHits = trace.lore.filter((entry) => entry.source === 'canon');
    const loreHits = trace.lore.filter((entry) => entry.source !== 'canon');
    const canonDropped = trace.canonDropped || [];
    const canonTokens = trace.sections.find((section) => section.id === 'canonEvents')?.tokens
        ?? canonHits.reduce((sum, entry) => sum + entry.tokens, 0);
    const headSub = [
        opts.subtitle ? esc(opts.subtitle) : '',
        `mode <strong>${esc(modeText)}</strong>`,
    ].filter(Boolean).join(' · ');

    const loreList = loreHits.length
        ? `<div class="rt-ci-list">${loreHits.map(entryRow).join('')}</div>`
        : '<div class="rt-ci-muted">No lorebook entries were injected into this turn.</div>';

    const canonList = canonHits.length
        ? `<div class="rt-ci-list">${canonHits.map(entryRow).join('')}</div>`
        : `<div class="rt-ci-muted">${canonTokens > 0
            ? 'Canon tokens were recorded, but event details are unavailable for this reply.'
            : 'No canon event was recorded as injected for this reply.'}</div>`;
    const canonDroppedBlock = canonDropped.length
        ? disclosure(`Canon events not injected (${canonDropped.length})`,
            `<div class="rt-ci-list">${canonDropped.map((item) => droppedRow(item, true)).join('')}</div>`)
        : '';
    const droppedBlock = trace.dropped.length
        ? disclosure(`Dropped lorebook entries (${trace.dropped.length})`,
            `<div class="rt-ci-list">${trace.dropped.map((item) => droppedRow(item)).join('')}</div>`)
        : '';

    const recalledBlock = trace.recalled.length
        ? disclosure(`Recalled candidates (${trace.recalled.length})`,
            `<div class="rt-ci-list">${trace.recalled.map(recalledRow).join('')}</div>`)
        : '';

    const overBudget = trace.overBudget
        ? `<div class="rt-ci-warn">Trace reports ${esc(usedText)} tokens against a ${esc(budgetText)} budget — the last assembly overspent.</div>`
        : '';

    return `
        <div class="rt-ci" data-rt-ci-mode="${esc(trace.mode || 'unknown')}">
            ${suspectNote}
            <div class="rt-ci-head">
                <div>
                    <div class="rt-ci-title">${esc(opts.title || 'Context for this reply')}</div>
                    <div class="rt-ci-sub">${headSub}</div>
                </div>
            </div>
            <div class="rt-ci-stats">
                ${stat('Prompt tokens (est.)', trace.promptTokens || null)}
                ${stat('Chat history', trace.historyTokens || trace.sections.find(s => s.id === 'chatHistory')?.tokens)}
                ${stat('Lore + canon', trace.usedTokens, budgetText ? ` / ${budgetText}` : '')}
                ${stat('Canon tokens', canonTokens)}
            </div>
            ${trace.hasBudget ? usageBar(trace) : ''}
            ${overBudget}
            ${disclosure(`Prompt sections (${trace.sections.length})`, sectionsTable(trace))}
            <div class="rt-ci-sec-title rt-ci-canon-title">Canon events injected (${canonHits.length})</div>
            ${canonList}
            ${canonDroppedBlock}
            ${renderSwipePanel(opts.swipes, opts.swipeIndex, { canDelete: opts.canDeleteSwipe })}
            <div class="rt-ci-sec-title">Lorebook entries injected (${loreHits.length})</div>
            ${bookSettings(trace.books)}
            ${loreList}
            ${droppedBlock}
            ${recalledBlock}
        </div>`;
}

function disclosure(title, body) {
    return `<details class="rt-ci-disclosure"><summary>${esc(title)}</summary><div class="rt-ci-disclosure-body">${body}</div></details>`;
}

function stat(label, value, suffix = '') {
    return `<div class="rt-ci-stat"><span>${esc(label)}</span><strong>${value == null ? '—' : value.toLocaleString()}${suffix ? `<small>${esc(suffix)}</small>` : ''}</strong></div>`;
}

/** Three-mode radio selector used inside Advanced Text Formatting. */
export function renderLoreModeSelector(rawMode) {
    const current = normalizeLoreMode(rawMode);
    return LORE_MODES.map((mode) => `
        <label class="rt-lore-mode-opt" data-mode="${esc(mode.id)}">
            <input type="radio" name="wi-lore-mode" value="${esc(mode.id)}" ${mode.id === current ? 'checked' : ''} />
            <span class="rt-lore-mode-body">
                <strong>${esc(mode.label)}</strong>
                <small>${esc(mode.desc)}</small>
            </span>
        </label>`).join('');
}

/** Compact "lore mode" note for the existing chat popovers. */
export function renderLoreModeNote(rawMode, { id = 'rt-lore-mode-link' } = {}) {
    const mode = normalizeLoreMode(rawMode);
    return `
        <div class="rt-cmode-line">
            <span>Lore mode: <strong>${esc(modeLabel(mode))}</strong> · ${esc(modeDescription(mode))}</span>
            <button type="button" class="rt-cmode-link" data-rt-lore-mode-link="${esc(id)}">Change</button>
        </div>`;
}

function keyFor(entry) {
    const uid = entry.entryUid === null || entry.entryUid === undefined ? '' : String(entry.entryUid);
    return `${entry.book}\u0000${uid}\u0000${entry.title}`;
}

function asTrace(value) {
    if (!value) return null;
    if (typeof value === 'object' && 'trace' in value) return normalizeTrace(value.trace);
    return normalizeTrace(value);
}

/**
 * Side-by-side diff of two simulated assemblies (same probe, two modes).
 * Accepts either `{trace, prompt_tokens, message_count}` results or bare traces.
 */
export function compareSimulations(left, right) {
    const a = asTrace(left);
    const b = asTrace(right);

    const summarize = (trace, raw) => ({
        present: Boolean(trace),
        mode: trace?.mode || null,
        usedTokens: trace?.usedTokens ?? 0,
        budgetTokens: trace?.budgetTokens ?? 0,
        promptTokens: toCount(raw && typeof raw === 'object' ? raw.prompt_tokens : 0),
        messageCount: toCount(raw && typeof raw === 'object' ? raw.message_count : 0),
        books: trace?.books || [],
        entries: trace ? trace.lore : [],
    });

    const sideA = summarize(a, left);
    const sideB = summarize(b, right);
    const mapA = new Map(sideA.entries.map((e) => [keyFor(e), e]));
    const mapB = new Map(sideB.entries.map((e) => [keyFor(e), e]));

    const onlyA = [];
    const both = [];
    for (const [key, entry] of mapA) {
        if (mapB.has(key)) both.push({ a: entry, b: mapB.get(key) });
        else onlyA.push(entry);
    }
    const onlyB = [];
    for (const [key, entry] of mapB) {
        if (!mapA.has(key)) onlyB.push(entry);
    }

    return {
        left: sideA,
        right: sideB,
        onlyLeft: onlyA,
        onlyRight: onlyB,
        both,
        identical: onlyA.length === 0 && onlyB.length === 0,
    };
}

function diffRow(entry, extra = '') {
    const src = SOURCES[entry.source] || SOURCES.unknown;
    return `
        <div class="rt-sim-row" data-source="${esc(entry.source)}">
            <div class="rt-ci-row-main">
                <span class="rt-ci-name" title="${esc(entry.title)}">${esc(entry.title)}</span>
                <span class="rt-ci-badge rt-ci-badge-${esc(entry.source)}">${esc(src.label)}</span>
                ${entry.shortened ? '<span class="rt-ci-flag">✂</span>' : ''}
            </div>
            <div class="rt-ci-row-meta">
                ${entry.book ? `<span class="rt-ci-book">${esc(entry.book)}</span>` : ''}
                <span class="rt-ci-pos">${esc(entry.position.label)}</span>
                <span class="rt-ci-tok">${entry.tokens.toLocaleString()} tok</span>
                ${extra}
            </div>
        </div>`;
}

function diffList(title, rows, emptyText, tone) {
    return `
        <div class="rt-sim-col rt-sim-col-${tone}">
            <div class="rt-sim-col-title">${esc(title)} <span class="rt-sim-count">${rows.length}</span></div>
            ${rows.length ? `<div class="rt-ci-list">${rows.join('')}</div>` : `<div class="rt-ci-muted">${esc(emptyText)}</div>`}
        </div>`;
}

/** Legible (not pretty) Faithful-vs-Balanced comparison for the dry-run panel. */
export function renderSimulationComparison(comparison, opts = {}) {
    if (!comparison) {
        return '<div class="rt-ci-empty">Nothing to compare yet — run the comparison first.</div>';
    }
    const { left, right, onlyLeft, onlyRight, both } = comparison;
    if (!left.present && !right.present) {
        return `<div class="rt-ci-empty"><strong>No trace came back.</strong>
            <p>The dry run returned no lorebook trace for either side — check that a character and at least one lorebook are active.</p></div>`;
    }

    const leftName = opts.leftName || modeLabel(left.mode);
    const rightName = opts.rightName || modeLabel(right.mode);

    const summary = (side, name, cls) => {
        const pct = side.budgetTokens > 0 ? Math.round((side.usedTokens / side.budgetTokens) * 100) : 0;
        const modeSub = side.mode ? `mode ${modeLabel(side.mode)} · ` : '';
        return `
            <div class="rt-sim-stat ${cls}">
                <div class="rt-sim-mode">${esc(name)}</div>
                <div class="rt-sim-big">${side.usedTokens.toLocaleString()}<span> / ${side.budgetTokens.toLocaleString()} tok</span></div>
                <div class="rt-sim-sub">${esc(modeSub)}${side.entries.length} entries · ${pct}% of budget</div>
                <div class="rt-sim-sub">${side.promptTokens ? `~${side.promptTokens.toLocaleString()} prompt tok · ` : ''}${side.messageCount || 0} messages</div>
                ${bookSettings(side.books)}
            </div>`;
    };

    const delta = right.usedTokens - left.usedTokens;
    const entryDelta = right.entries.length - left.entries.length;
    const entryText = entryDelta === 0
        ? 'same number of entries'
        : `${entryDelta > 0 ? '+' : '−'}${Math.abs(entryDelta)} entr${Math.abs(entryDelta) === 1 ? 'y' : 'ies'}`;
    const deltaText = delta === 0
        ? `Same lore tokens on both sides (${entryText}).`
        : `${rightName} costs ${delta > 0 ? '+' : '−'}${Math.abs(delta).toLocaleString()} lore tokens vs ${leftName} (${entryText}).`;

    const title = opts.title || `Dry run — ${leftName} vs ${rightName}`;
    const probe = opts.probe ? `<div class="rt-ci-sub">Probe: “${esc(opts.probe)}”</div>` : '';
    const note = opts.note ? `<div class="rt-ci-sub">${esc(opts.note)}</div>` : '';

    return `
        <div class="rt-sim" data-rt-sim="1">
            <div class="rt-ci-head">
                <div>
                    <div class="rt-ci-title">${esc(title)}</div>
                    ${probe}
                    ${note}
                </div>
            </div>
            <div class="rt-sim-stats">${summary(left, leftName, 'rt-sim-stat-a')}${summary(right, rightName, 'rt-sim-stat-b')}</div>
            <div class="rt-sim-delta">${esc(deltaText)}${comparison.identical ? ' Entry sets are identical.' : ''}</div>
            ${diffList(`Only in ${leftName}`, onlyLeft.map((e) => diffRow(e)), `Nothing fires only in ${leftName}.`, 'a')}
            ${diffList(`Only in ${rightName}`, onlyRight.map((e) => diffRow(e)), `Nothing fires only in ${rightName}.`, 'b')}
            ${diffList('In both', both.map(({ a, b }) => diffRow(a, b.tokens !== a.tokens ? `<span class="rt-ci-tok">(other: ${b.tokens.toLocaleString()} tok)</span>` : '')), 'No entries fire on both sides.', 'both')}
        </div>`;
}
