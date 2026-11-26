/**
 * ═══════════════════════════════════════════════════════════════════
 *  RustyTavern — SAW MODERN UI Application Shell
 *  Combines st-character-manager (Fullscreen Manager, Detail Tabs,
 *  Tags, Personas, Gallery, Dialogs) with RustyTavern Chat Engine.
 * ═══════════════════════════════════════════════════════════════════
 */

import {
    AUTHOR_TYPE,
    COLOR_MODE,
    initDialogueColorizer,
    getCharacterColorOverride,
    setCharacterColorOverride,
    resolveCharacterDialogueColor,
    getPersonaColorOverride,
    setPersonaColorOverride,
    resolvePersonaDialogueColor,
    clearAvatarColorCache,
    updateDialogueStyles,
    normalizeHex,
} from './dialogue-colorizer.js';
import {
    getCharacterBackground,
    openCharacterBackgroundPicker,
    applyActiveCharacterBackground,
    fetchSystemBackgrounds,
    initBackgroundManager,
} from './backgrounds-manager.js';
import {
    initStPanels,
    syncPanelsFromState,
    refreshPresetDropdowns,
    closeAllDrawers,
    toggleDrawer,
    extractChatPromptsFromPreset,
    applyChatPresetSettings,
    refreshTokenCounter,
    updateLastTokenUsage,
} from './st-panels.js';
import {
    initUiRework,
    applyUiReworkClasses,
    renderMainMenu,
    updateSidebarState,
    openZoomedAvatar,
} from './ui-rework.js';
import {
    initNotificationAudioUnlock,
    notifyReplyReady,
} from './notifications.js';
import { UI_ICONS, getProviderIconSvg } from './icons.js';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const VIEW = { GRID: 'grid', DETAIL: 'detail', GROUP_DETAIL: 'group_detail', PERSONA_DETAIL: 'persona_detail' };
const MODE = { CHARS: 'chars', GROUPS: 'groups', PERSONAS: 'personas' };
const TAB = { CHATS: 'chats', INFO: 'info', GALLERY: 'gallery', LORE: 'lore' };
const TAG_STATE = { UNDEFINED: 'UNDEFINED', SELECTED: 'SELECTED', EXCLUDED: 'EXCLUDED' };

const state = {
    settings: null,
    uiState: null,
    formatting: null,
    characters: [],
    personas: [],
    worlds: [],
    groups: [],
    // Active chat session
    activeChar: null,
    activeGroup: null,
    activeChatFile: null,
    transcript: null,
    pendingAttachments: [],
    activeTtsAudio: null,
    isGenerating: false,
    generatingAsSwipe: false,
    streamingText: '',
    isImpersonating: false,
    impersonateRaw: '',
    isSummarizing: false,
    summarizeRaw: '',
    autoModeActive: false,
    autoModeRemaining: 0,
    autoModeTotal: 0,
    genStartMs: 0,
    genTimerId: 0,
    // Fullscreen manager state
    currentView: VIEW.GRID,
    gridMode: MODE.CHARS,
    currentTab: TAB.CHATS,
    filterFavOnly: false,
    filterLoreOnly: false,
    gridSelectMode: false,
    gridSelectedChars: new Set(),
    selectedChar: null,
    selectedCard: null,
    selectedPersonaId: null,
    charChats: null,
    charGallery: null,
    detailChatSelectMode: false,
    detailSelectedChats: new Set(),
    editMode: false,
    tagEditorOpen: false,
    lightboxItems: [],
    lightboxIdx: 0,
};

// ─── Pure Helpers ────────────────────────────────────────────────

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function truncate(text, max) {
    if (!text || text.length <= max) return text || '';
    const cut = text.slice(0, max);
    const sp = cut.lastIndexOf(' ');
    return (sp > max * 0.5 ? cut.slice(0, sp) : cut) + '…';
}

function stripJsonl(name) {
    return String(name || '').replace(/\.jsonl?$/i, '');
}

function formatDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function tagHue(tag) {
    let h = 0;
    for (let i = 0; i < tag.length; i++) h = tag.charCodeAt(i) + ((h << 5) - h);
    return Math.abs(h) % 360;
}

function substituteCardMacros(text, charName = '') {
    const raw = String(text ?? '');
    if (!raw) return '';
    const charVal = charName || state.activeChar?.name || state.selectedChar?.name || 'Character';
    const userVal = getActivePersona()?.name || state.settings?.user_name || 'User';
    return raw
        .replace(/\{\{\s*char\s*\}\}|<(?:bot|char)>/gi, charVal)
        .replace(/\{\{\s*user\s*\}\}|<user>/gi, userVal);
}

function cleanCardPreview(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
}

function classifyMediaUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (/^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(clean)) return 'image';
    if (!/^https?:\/\//i.test(clean)) return 'none';
    const noQuery = clean.split(/[?#]/)[0].toLowerCase();
    if (/\.(mp4|webm|mov|m4v)$/.test(noQuery)) return 'video';
    if (
        /\.(png|jpe?g|gif|webp|avif|bmp|svg|apng)$/.test(noQuery)
        || /^https?:\/\/(?:media\d*\.giphy\.com\/media\/|media\.tenor\.com\/|i\.imgur\.com\/)/i.test(clean)
    ) {
        return 'image';
    }
    return 'link';
}

function buildReasoningPanelHtml(thoughtRaw, isStreamingBlock = false) {
    const body = String(thoughtRaw || '').trim();
    const autoExpand = Boolean(state.formatting?.reasoning_auto_expand);
    const words = body ? body.split(/\s+/).filter(Boolean).length : 0;
    const label = isStreamingBlock ? 'Thinking…' : 'Thought Process';
    const meta = isStreamingBlock ? 'streaming' : `${words} word${words === 1 ? '' : 's'}`;
    return `<details class="rt-think-box" ${(isStreamingBlock || autoExpand) ? 'open' : ''}>
        <summary class="rt-think-summary">
            <span>💭</span>
            <span>${label}</span>
            <span class="rt-think-meta">${meta}</span>
            <span class="rt-think-chev">▸</span>
        </summary>
        <div class="rt-think-body">${esc(body || '…')}</div>
    </details>`;
}

function sanitizeInlineColor(raw) {
    const clean = String(raw || '').trim();
    if (/^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,24}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*[\d.]+)?\s*\)|hsla?\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*[\d.]+)?\s*\))$/.test(clean)) {
        return clean;
    }
    return null;
}

function formatRichTextSegment(rawText, { streaming = false, allowDetails = true } = {}) {
    const mediaHtml = [];
    const stash = (html) => {
        const idx = mediaHtml.length;
        mediaHtml.push(html);
        return `@@RTMEDIA${idx}@@`;
    };
    const buildMediaTag = (url, altText = '') => {
        const kind = classifyMediaUrl(url);
        if (kind === 'video') {
            return `<div class="rt-msg-media-wrap"><video class="rt-msg-media" src="${esc(url)}" controls autoplay loop muted playsinline></video></div>`;
        }
        if (kind === 'image') {
            return `<div class="rt-msg-media-wrap"><img class="rt-msg-media" src="${esc(url)}" alt="${esc(altText || 'Image')}" loading="lazy" /></div>`;
        }
        return `<a class="rt-msg-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(altText || url)}</a>`;
    };

    let prepared = String(rawText ?? '');

    if (allowDetails) {
        // 0) Collapsible Reasoning / Think blocks (if Auto-Parse enabled)
        if (state.formatting?.reasoning_auto_parse !== false) {
            prepared = prepared.replace(/<(think|thought|reasoning)>([\s\S]*?)<\/\1>\s*/gi, (_, _tag, inner) => {
                return `${stash(buildReasoningPanelHtml(inner, false))}\n`;
            });
            const rPre = state.formatting?.reasoning?.prefix?.trim();
            const rSuf = state.formatting?.reasoning?.suffix?.trim();
            if (rPre && rSuf && !/^<(think|thought|reasoning)>$/i.test(rPre)) {
                const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const customRe = new RegExp(`${escRx(rPre)}([\\s\\S]*?)${escRx(rSuf)}\\s*`, 'g');
                prepared = prepared.replace(customRe, (_, inner) => `${stash(buildReasoningPanelHtml(inner, false))}\n`);
            }
            if (streaming) {
                prepared = prepared.replace(/<(think|thought|reasoning)>([\s\S]*)$/i, (_, _tag, inner) => {
                    return stash(buildReasoningPanelHtml(inner, true));
                });
            }
        }

        // 0b) Deployable <details><summary>...</summary>...</details> blocks
        const buildDetailsHtml = (attrs, summaryRaw, bodyRaw, forceOpen = false) => {
            const isOpen = forceOpen || /\bopen\b/i.test(attrs || '');
            const sumHtml = formatRichTextSegment(String(summaryRaw || '').trim(), { streaming: false, allowDetails: false });
            const bodyHtml = formatRichTextSegment(String(bodyRaw || '').trim(), { streaming: false, allowDetails: false });
            return `<details class="rt-msg-details" ${isOpen ? 'open' : ''}>
                <summary class="rt-msg-summary"><span>${sumHtml || 'Details'}</span><span class="rt-think-chev">▸</span></summary>
                <div class="rt-msg-details-body">${bodyHtml}</div>
            </details>`;
        };
        prepared = prepared.replace(
            /<details(\b[^>]*)>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>\s*/gi,
            (_, attrs, summary, body) => `${stash(buildDetailsHtml(attrs, summary, body, false))}\n`,
        );
        if (streaming) {
            prepared = prepared.replace(
                /<details(\b[^>]*)>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*)$/i,
                (_, attrs, summary, body) => stash(buildDetailsHtml(attrs, summary, body, true)),
            );
        }
    }

    // 1) Fenced code blocks & inline backtick code BEFORE quote/italic regexes
    prepared = prepared.replace(/```[^\n`]*\n([\s\S]*?)```/g, (_, code) => {
        return stash(`<pre class="rt-code-block"><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    });
    prepared = prepared.replace(/`([^`\n]+)`/g, (_, code) => {
        return stash(`<code class="rt-inline-code">${esc(code)}</code>`);
    });

    // 2) Markdown images (HTTPS + embedded data URLs), links & bare HTTP/HTTPS URLs
    prepared = prepared.replace(/!\[([^\]]*)\]\(((?:https?:\/\/|data:image\/[a-zA-Z0-9.+-]+;base64,)[^\s)]+)\)/gi, (_, alt, url) => {
        const kind = classifyMediaUrl(url);
        if (kind === 'video') return stash(`<div class="rt-msg-media-wrap"><video class="rt-msg-media" src="${esc(url)}" controls autoplay loop muted playsinline></video></div>`);
        return stash(`<div class="rt-msg-media-wrap"><img class="rt-msg-media" src="${esc(url)}" alt="${esc(alt || 'Image')}" loading="lazy" /></div>`);
    });
    prepared = prepared.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label, url) => {
        const kind = classifyMediaUrl(url);
        if (kind === 'image' || kind === 'video') return stash(buildMediaTag(url, label));
        return stash(`<a class="rt-msg-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`);
    });
    prepared = prepared.replace(/(^|[\s(>])(https?:\/\/[^\s<>"')\]}]+)/gi, (match, prefix, rawUrl) => {
        let url = rawUrl;
        let suffix = '';
        while (/[.,!?;:]$/.test(url)) {
            suffix = url.slice(-1) + suffix;
            url = url.slice(0, -1);
        }
        if (!/^https?:\/\/.+/.test(url)) return match;
        return `${prefix}${stash(buildMediaTag(url, url))}${suffix}`;
    });

    // 3) Inline HTML color overrides (<font color="..."> / <span style="color:...">) overriding Dialogue Colorizer
    const applyInlineMarkup = (str) => {
        const escaped = esc(str);
        const withQuotes = escaped.replace(/(&quot;(?:(?!&quot;)[^\n])+?&quot;|“[^”\n]+?”)/g, '<q>$1</q>');
        return withQuotes
            .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\*(.+?)\*/g, '<em>$1</em>')
            .replace(/~~(.+?)~~/g, '<del>$1</del>');
    };

    const wrapColorSpan = (rawColor, inner) => {
        const safe = sanitizeInlineColor(rawColor);
        if (!safe) return inner;
        return stash(`<span class="rt-inline-color" style="color:${esc(safe)} !important;--rt-inline-c:${esc(safe)}">${applyInlineMarkup(inner)}</span>`);
    };

    prepared = prepared.replace(
        /<font\b[^>]*\bcolor\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/font>/gi,
        (_, c1, c2, c3, inner) => wrapColorSpan(c1 || c2 || c3, inner),
    );
    prepared = prepared.replace(
        /<span\b[^>]*\bstyle\s*=\s*(?:"[^"]*\bcolor\s*:\s*([^;"']+)[^"]*"|'[^']*\bcolor\s*:\s*([^;"']+)[^']*')[^>]*>([\s\S]*?)<\/span>/gi,
        (_, c1, c2, inner) => wrapColorSpan(c1 || c2, inner),
    );
    if (streaming) {
        prepared = prepared.replace(
            /<font\b[^>]*\bcolor\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*)$/i,
            (_, c1, c2, c3, inner) => wrapColorSpan(c1 || c2 || c3, inner),
        );
    }

    const formatted = applyInlineMarkup(prepared);
    return formatted.replace(/@@RTMEDIA(\d+)@@/g, (_, idx) => mediaHtml[Number(idx)] ?? '');
}

function stripCensoredGenerationTags(raw) {
    let s = String(raw || '');
    s = s.replace(/<\/?s>|<\/?(?:eos|bos)>|\[\/?(?:EOS|BOS|PAD|SEP|CLS)\]|<\|im_end\|>|<\|im_start\|>(?:assistant|user|system)?|<\|eot_id\|>|<\|start_header_id\|>[^<]*<\|end_header_id\|>|<\|end_of_text\|>|<\|begin_of_text\|>|<end_of_turn>|<start_of_turn>(?:model|user)?|<\|endoftext\|>|<｜(?:end|begin)(?:▁| )of(?:▁| )sentence｜>|<\|(?:user|assistant|system)\|>|\[\/?INST\]|<<\/?SYS>>/gi, '');
    const inst = state.formatting?.instruct;
    if (inst) {
        const seqs = [
            inst.output_sequence,
            inst.output_suffix,
            inst.first_output_sequence,
            inst.last_output_sequence,
            inst.input_sequence,
            inst.input_suffix,
            inst.first_input_sequence,
            inst.last_input_sequence,
            inst.system_sequence,
            inst.system_suffix,
            inst.last_system_sequence,
            inst.stop_sequence,
            inst.story_string_prefix,
            inst.story_string_suffix,
        ];
        for (const seq of seqs) {
            const trimmed = String(seq || '').trim();
            if (trimmed.length >= 2 && s.includes(trimmed)) {
                s = s.split(trimmed).join('');
            }
        }
    }
    return s;
}

function renderMessageText(text, charName = '', { streaming = false } = {}) {
    const cleaned = stripCensoredGenerationTags(text);
    const macroText = substituteCardMacros(cleaned, charName);
    return formatRichTextSegment(macroText, { streaming, allowDetails: true });
}

async function fileToPngBytes(file) {
    if (file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')) {
        return Array.from(new Uint8Array(await file.arrayBuffer()));
    }
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const i = new Image();
            i.onload = () => resolve(i);
            i.onerror = reject;
            i.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 512;
        canvas.height = img.naturalHeight || 512;
        canvas.getContext('2d').drawImage(img, 0, 0);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
    } finally {
        URL.revokeObjectURL(url);
    }
}

function showToast(msg, isError = false) {
    let toast = document.getElementById('ccm-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'ccm-toast';
        document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.className = 'ccm-toast-show' + (isError ? ' ccm-toast-err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { toast.className = ''; }, 2600);
}

async function persistUiState() {
    await invoke('save_ui_state', { uiState: state.uiState });
}

function getPrefs() {
    return state.uiState.prefs;
}

const avatarBlobPool = new Map();
function internDataUrl(key, dataUrl) {
    if (!dataUrl || !dataUrl.startsWith('data:')) return dataUrl;
    const prev = avatarBlobPool.get(key);
    if (prev && prev.src === dataUrl) return prev.blobUrl;
    try {
        const comma = dataUrl.indexOf(',');
        if (comma === -1) return dataUrl;
        const meta = dataUrl.slice(5, comma);
        const mime = meta.split(';')[0] || 'image/png';
        const bin = atob(dataUrl.slice(comma + 1));
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        avatarBlobPool.set(key, { src: dataUrl, blobUrl });
        return blobUrl;
    } catch {
        return dataUrl;
    }
}

function internCollectionAvatars(items, keyField, prefix) {
    if (!Array.isArray(items)) return items;
    for (const item of items) {
        if (item && item[keyField] && item.avatar_data_url) {
            item.avatar_data_url = internDataUrl(`${prefix}:${item[keyField]}`, item.avatar_data_url);
        }
    }
    return items;
}

function getActivePersona() {
    return state.personas.find(p => p.is_active) || state.personas[0] || null;
}

// ─── Tag Helpers ─────────────────────────────────────────────────

async function ensureEmbeddedCardTags(saveIfChanged = false) {
    if (!Array.isArray(state.characters) || !state.uiState) return;
    if (!Array.isArray(state.uiState.tags)) state.uiState.tags = [];
    if (!state.uiState.tag_map || typeof state.uiState.tag_map !== 'object') state.uiState.tag_map = {};
    let changed = false;

    for (const ch of state.characters) {
        if (!Array.isArray(ch.tags) || !ch.tags.length) continue;
        if (!Array.isArray(state.uiState.tag_map[ch.file_name])) {
            state.uiState.tag_map[ch.file_name] = [];
        }
        const mapped = state.uiState.tag_map[ch.file_name];
        for (const raw of ch.tags) {
            const name = String(raw || '').trim();
            if (!name) continue;
            let tagObj = state.uiState.tags.find(t => t.name.toLowerCase() === name.toLowerCase());
            if (!tagObj) {
                tagObj = {
                    id: `tag_card_${tagHue(name)}_${name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 't'}`,
                    name,
                    filter_state: TAG_STATE.UNDEFINED,
                    create_date: Date.now(),
                };
                state.uiState.tags.push(tagObj);
                changed = true;
            }
            if (!mapped.includes(tagObj.id)) {
                mapped.push(tagObj.id);
                changed = true;
            }
        }
    }

    if (changed && saveIfChanged) {
        await persistUiState();
    }
}

function buildTagLookup() {
    const map = new Map();
    for (const t of state.uiState.tags || []) {
        if (t?.id && t?.name) map.set(t.id, t);
    }
    return map;
}

function getCharTags(char, tagById = null) {
    const mappedIds = state.uiState.tag_map?.[char.file_name] || [];
    const lookup = tagById || buildTagLookup();
    const out = [];
    const seen = new Set();
    for (const id of mappedIds) {
        const t = lookup.get(id);
        if (t && !seen.has(t.id)) {
            seen.add(t.id);
            out.push(t);
        }
    }
    return out;
}

function getTagState(t) {
    const st = t?.filter_state;
    return (st === TAG_STATE.SELECTED || st === TAG_STATE.EXCLUDED) ? st : TAG_STATE.UNDEFINED;
}

async function cycleTagState(tagId, quickExclude = false) {
    const tagObj = state.uiState.tags.find(t => t.id === tagId);
    if (!tagObj) return;
    const cur = getTagState(tagObj);
    tagObj.filter_state = quickExclude
        ? (cur === TAG_STATE.EXCLUDED ? TAG_STATE.UNDEFINED : TAG_STATE.EXCLUDED)
        : (cur === TAG_STATE.UNDEFINED ? TAG_STATE.SELECTED : (cur === TAG_STATE.SELECTED ? TAG_STATE.EXCLUDED : TAG_STATE.UNDEFINED));
    await persistUiState();
    renderTagbar();
    renderGrid();
}

async function clearAllTagStates() {
    for (const t of state.uiState.tags) t.filter_state = TAG_STATE.UNDEFINED;
    await persistUiState();
    renderTagbar();
    renderGrid();
}

function tagStyleAttr(t) {
    let s = `--chip-h:${tagHue(t.name)}`;
    if (t.color) s += `;background:${esc(t.color)};--chip-bg:${esc(t.color)}`;
    if (t.color2) s += `;color:${esc(t.color2)};--chip-fg:${esc(t.color2)}`;
    if (t.border_color) s += `;border-color:${esc(t.border_color)};--chip-bd:${esc(t.border_color)}`;
    return s;
}

function toggleTagOnChar(char, tagId) {
    const map = state.uiState.tag_map;
    if (!Array.isArray(map[char.file_name])) map[char.file_name] = [];
    const arr = map[char.file_name];
    const idx = arr.indexOf(tagId);
    if (idx === -1) arr.push(tagId);
    else arr.splice(idx, 1);
    persistUiState();
}

function createAndAssignTag(char, rawName) {
    const name = rawName.trim();
    if (!name) return false;
    let tag = state.uiState.tags.find(t => t.name.toLowerCase() === name.toLowerCase());
    if (!tag) {
        tag = {
            id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            filter_state: TAG_STATE.UNDEFINED,
            create_date: Date.now(),
        };
        state.uiState.tags.push(tag);
    }
    const map = state.uiState.tag_map;
    if (!Array.isArray(map[char.file_name])) map[char.file_name] = [];
    if (!map[char.file_name].includes(tag.id)) map[char.file_name].push(tag.id);
    persistUiState();
    return true;
}

// ─── Filtering & Sorting ─────────────────────────────────────────

function sorted(list) {
    const a = [...list];
    const sort = getPrefs().sort;
    if (sort === 'az') return a.sort((x, y) => (x.name || '').localeCompare(y.name || ''));
    if (sort === 'za') return a.sort((x, y) => (y.name || '').localeCompare(x.name || ''));
    if (sort === 'fav') {
        return a.sort((x, y) => (Number(Boolean(y.fav)) - Number(Boolean(x.fav))) || (x.name || '').localeCompare(y.name || ''));
    }
    return a;
}

function filteredChars(chars, q, tagById = null) {
    const lookup = tagById || buildTagLookup();
    const selectedIds = new Set();
    const excludedIds = new Set();
    for (const t of state.uiState.tags) {
        if (getTagState(t) === TAG_STATE.SELECTED) selectedIds.add(t.id);
        else if (getTagState(t) === TAG_STATE.EXCLUDED) excludedIds.add(t.id);
    }
    const lq = q ? q.toLowerCase() : '';

    return chars.filter(ch => {
        if (state.filterFavOnly && !ch.fav) return false;
        if (state.filterLoreOnly && !(ch.has_lorebook || ch.linked_world)) return false;

        const mappedIds = state.uiState.tag_map?.[ch.file_name] || [];
        for (const id of mappedIds) {
            if (excludedIds.has(id)) return false;
        }
        if (selectedIds.size > 0 && !mappedIds.some(id => selectedIds.has(id))) {
            return false;
        }
        if (lq) {
            if ((ch.name || '').toLowerCase().includes(lq)) return true;
            if ((ch.description || '').toLowerCase().includes(lq)) return true;
            if ((ch.creator || '').toLowerCase().includes(lq)) return true;
            return mappedIds.some(id => lookup.get(id)?.name.toLowerCase().includes(lq));
        }
        return true;
    });
}

// ═════════════════════════════════════════════════════════════════
//  CHAT SESSION & MESSAGE STREAM
// ═════════════════════════════════════════════════════════════════

function applyBackgroundFilters() {
    const prefs = getPrefs();
    const dimPct = Math.max(0, Math.min(90, Number(prefs.bg_dim ?? 35)));
    const blurPx = Math.max(0, Math.min(24, Number(prefs.bg_blur ?? 0)));
    const root = document.documentElement;
    root.style.setProperty('--rt-bg-dim', String((dimPct / 100).toFixed(2)));
    root.style.setProperty('--rt-bg-blur', `${blurPx}px`);
    root.style.setProperty('--rt-bg-scale', blurPx > 0 ? String((1 + blurPx * 0.0025).toFixed(4)) : '1');
}

function applyFeatureVisibility() {
    const prefs = getPrefs();
    document.body.classList.toggle('rt-hide-tts', prefs.enable_tts === false);
    document.body.classList.toggle('rt-hide-attach', prefs.enable_attach_image === false);
    document.body.classList.toggle('rt-hide-imggen', prefs.enable_image_gen === false);
}

function updateChatClock() {
    const el = document.getElementById('rt-chat-clock');
    if (!el) return;
    const prefs = getPrefs();
    const visible = prefs.show_clock !== false;
    el.classList.toggle('hidden', !visible);
    if (!visible) return;
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: !prefs.clock_24h,
    });
    el.innerHTML = `${UI_ICONS.clock}<span>${esc(timeStr)}</span>`;
}

function syncTopbarPersonaSelector() {
    const sel = document.getElementById('rt-chat-persona-select');
    const av = document.getElementById('rt-chat-persona-avatar');
    if (!sel) return;
    const active = getActivePersona();
    sel.innerHTML = (state.personas || []).map(p => (
        `<option value="${esc(p.avatar_id)}" ${p.avatar_id === active?.avatar_id ? 'selected' : ''}>${esc(p.name)}</option>`
    )).join('');
    if (av) {
        av.src = active?.avatar_data_url || state.activeChar?.avatar_data_url || '';
        av.style.display = av.src ? '' : 'none';
    }
}

function renderGroupTurnBar() {
    const bar = document.getElementById('rt-group-turn-bar');
    if (!bar) return;
    if (!state.activeGroup) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
        return;
    }
    const members = (state.activeGroup.members || [])
        .map(mf => state.characters.find(c => c.file_name === mf))
        .filter(Boolean);
    bar.classList.remove('hidden');
    bar.innerHTML = `
        ${members.map(m => `
            <button type="button" class="rt-group-chip" data-speaker="${esc(m.file_name)}" title="Prompt ${esc(m.name)} to reply">
                <img src="${m.avatar_data_url}" alt="${esc(m.name)}" />
                <span>${esc(truncate(m.name, 14))}</span>
            </button>
        `).join('')}
        <button type="button" id="rt-group-auto-turn" class="ccm-btn-xs rt-group-next-btn" title="Auto-select next speaker">▶ Next</button>
    `;
    bar.querySelectorAll('.rt-group-chip').forEach(btn => {
        btn.addEventListener('click', () => runGeneration(false, btn.dataset.speaker));
    });
    document.getElementById('rt-group-auto-turn')?.addEventListener('click', () => runGeneration(false, null));
}

function syncSummaryIndicator() {
    const dot = document.getElementById('rt-sum-dot');
    if (!dot) return;
    const meta = state.transcript?.header?.chat_metadata || {};
    const hasSum = Boolean(String(meta.summary || '').trim());
    const hasPinned = Array.isArray(meta.pinned_memories) && meta.pinned_memories.some(m => String(m || '').trim());
    dot.classList.toggle('hidden', !hasSum && !hasPinned);
}

function syncChatShellVisibility() {
    const inChat = Boolean((state.activeChar || state.activeGroup) && state.activeChatFile);
    document.getElementById('rt-chat-topbar').classList.toggle('hidden', !inChat);
    document.getElementById('form_sheld').classList.toggle('hidden', !inChat);
    if (!inChat) {
        document.getElementById('rt-scroll-bottom')?.classList.add('hidden');
        document.getElementById('rt-auto-popover')?.classList.add('hidden');
        renderMainMenu();
    } else {
        document.getElementById('ccm-main-menu')?.remove();
        syncTopbarPersonaSelector();
        renderGroupTurnBar();
        updateChatClock();
        syncSummaryIndicator();
    }
    updateSidebarState();
}

function updateScrollBottomPill() {
    const chatEl = document.getElementById('chat');
    const pill = document.getElementById('rt-scroll-bottom');
    if (!chatEl || !pill) return;
    const inChat = Boolean((state.activeChar || state.activeGroup) && state.activeChatFile);
    if (!inChat) {
        pill.classList.add('hidden');
        return;
    }
    const distFromBottom = chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight;
    pill.classList.toggle('hidden', distFromBottom < 200);
}

async function toggleFullscreenMode() {
    try {
        const next = await invoke('toggle_window_fullscreen');
        getPrefs().fullscreen_mode = Boolean(next);
        const chk = document.getElementById('rt-opt-fullscreen');
        if (chk) chk.checked = Boolean(next);
        await persistUiState();
    } catch { /* ignore in browser mode */ }
}

async function openChatSession(characterFile, chatFile) {
    let char = state.characters.find(c => c.file_name === characterFile);
    if (!char) {
        state.characters = await invoke('list_characters');
        char = state.characters.find(c => c.file_name === characterFile);
    }
    if (!char) return;

    state.activeGroup = null;
    state.activeChar = char;
    state.activeChatFile = chatFile;
    state.pendingAttachments = [];
    renderComposerAttachments();
    state.transcript = await invoke('load_chat', { characterFile, chatFile });

    document.getElementById('rt-chat-avatar').src = char.avatar_data_url;
    document.getElementById('rt-chat-char-name').textContent = char.name;
    document.getElementById('rt-chat-char-name').title = `${stripJsonl(chatFile)} · Click to view Character Card`;
    document.getElementById('rt-chat-file-name').textContent = '';

    syncChatShellVisibility();
    renderChatMessages();
    await applyActiveCharacterBackground();
    await updateDialogueStyles();
    await refreshTokenCounter();
    closeManager();
}

async function openGroupSession(group) {
    if (!group) return;
    let chatFile = group.chat_file;
    let transcript;
    if (chatFile) {
        try {
            transcript = await invoke('load_group_chat', { groupId: group.id, chatFile });
        } catch {
            chatFile = '';
        }
    }
    if (!chatFile) {
        const res = await invoke('create_group_chat', { groupId: group.id });
        chatFile = res[0];
        transcript = res[1];
        group.chat_file = chatFile;
        state.groups = await invoke('list_groups');
    }

    state.activeChar = null;
    state.activeGroup = group;
    state.activeChatFile = chatFile;
    state.pendingAttachments = [];
    renderComposerAttachments();
    state.transcript = transcript;

    const firstMember = state.characters.find(c => c.file_name === group.members?.[0]);
    document.getElementById('rt-chat-avatar').src = firstMember?.avatar_data_url || '';
    document.getElementById('rt-chat-char-name').textContent = `${group.name} (${group.members?.length || 0})`;
    document.getElementById('rt-chat-char-name').title = 'Click to configure Group Chat';
    document.getElementById('rt-chat-file-name').textContent = '';

    syncChatShellVisibility();
    renderChatMessages();
    await applyActiveCharacterBackground();
    await updateDialogueStyles();
    await refreshTokenCounter();
    closeManager();
}

function closeActiveChat() {
    stopAutoMode(false);
    state.activeChar = null;
    state.activeGroup = null;
    state.activeChatFile = null;
    state.transcript = null;
    state.pendingAttachments = [];
    renderComposerAttachments();
    syncSummaryIndicator();
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (state.activeTtsAudio) { state.activeTtsAudio.pause(); state.activeTtsAudio = null; }
    applyActiveCharacterBackground();
    syncChatShellVisibility();
    refreshTokenCounter();
}

function updateLiveGenerationStatus() {
    const elapsedSec = state.genStartMs ? Math.floor((performance.now() - state.genStartMs) / 1000) : 0;
    const prov = state.settings?.api_provider || '';
    const model = state.settings?.model || '';
    const icon = getProviderIconSvg(prov, model);
    const statusEl = document.getElementById('rt-gen-status');
    if (statusEl && state.isGenerating) {
        statusEl.innerHTML = `${icon}<span>${elapsedSec}s</span>`;
    }
    const streamTrace = document.querySelector('#streaming-bubble .rt-stream-trace');
    if (streamTrace && state.isGenerating) {
        streamTrace.innerHTML = `${icon}<span>${elapsedSec}s…</span>`;
    }
}

function setGenerating(active, statusText = '') {
    state.isGenerating = active;
    document.body.classList.toggle('rt-is-generating', active);
    if (!active && streamRenderRaf) {
        cancelAnimationFrame(streamRenderRaf);
        streamRenderRaf = 0;
    }
    if (state.genTimerId) {
        clearInterval(state.genTimerId);
        state.genTimerId = 0;
    }
    if (active) {
        state.genStartMs = performance.now();
        updateLiveGenerationStatus();
        state.genTimerId = setInterval(updateLiveGenerationStatus, 100);
    } else {
        state.genStartMs = 0;
    }
    document.getElementById('btn-send')?.classList.toggle('hidden', active);
    document.getElementById('btn-stop')?.classList.toggle('hidden', !active);
    const statusEl = document.getElementById('rt-gen-status');
    if (statusEl && !active) statusEl.textContent = statusText;
}

let streamRenderRaf = 0;
function scheduleStreamRender() {
    if (streamRenderRaf) return;
    streamRenderRaf = requestAnimationFrame(() => {
        streamRenderRaf = 0;
        if (!state.isGenerating) return;
        const draft = document.getElementById('streaming-bubble');
        if (!draft) return;
        draft.classList.remove('ccm-typing');
        draft.querySelector('.ccm-typing-dots')?.remove();
        const textEl = draft.querySelector('.mes_text');
        if (textEl) {
            const activeName = state.activeChar?.name || '';
            textEl.innerHTML = renderMessageText(state.streamingText, activeName, { streaming: true });
        }
        const chatEl = document.getElementById('chat');
        if (chatEl && (chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight) < 220) {
            chatEl.scrollTop = chatEl.scrollHeight;
        }
    });
}

function renderMessageTraceHtml(msg) {
    const ex = msg?.extra || {};
    if (ex.model) {
        const icon = getProviderIconSvg(ex.provider, ex.model);
        const estPrefix = ex.estimated ? '~' : '';
        const promptTok = Number(ex.prompt_tokens ?? 0);
        const compTok = Number(ex.completion_tokens ?? 0);
        const totalTok = Number(ex.total_tokens ?? (promptTok + compTok));
        const outTok = compTok > 0 ? compTok : totalTok;
        const elapsedMs = Number(ex.elapsed_ms ?? 0);
        const elapsedSec = Math.round(elapsedMs / 1000);
        const prov = ex.provider ? ` (${ex.provider})` : '';
        const title = `Model: ${ex.model}${prov}${elapsedMs > 0 ? `\nTime: ${elapsedSec}s` : ''}\nOutput: ${estPrefix}${outTok} tok`;
        return `<div class="mes-trace-row"><span class="mes-trace" title="${esc(title)}">${icon}<span>${estPrefix}${outTok} tok</span></span></div>`;
    }
    const textLen = String(msg?.mes || '').length;
    const estTok = textLen === 0 ? 0 : Math.ceil(textLen / 4) + 2;
    const title = `Estimated message tokens: ~${estTok}`;
    return `<div class="mes-trace-row"><span class="mes-trace mes-trace-muted" title="${esc(title)}">${getProviderIconSvg('', '')}<span>~${estTok} tok</span></span></div>`;
}

function resolveAssistantMsgSpeaker(msg) {
    if (state.activeChar) return state.activeChar;
    const cf = msg?.extra?.character_file;
    if (cf) {
        const byFile = state.characters.find(c => c.file_name === cf);
        if (byFile) return byFile;
    }
    if (msg?.name) {
        const byName = state.characters.find(c => c.name.toLowerCase() === msg.name.toLowerCase());
        if (byName) return byName;
    }
    const firstFile = state.activeGroup?.members?.[0];
    return state.characters.find(c => c.file_name === firstFile) || state.characters[0] || { name: msg?.name || 'Character', file_name: '', avatar_data_url: '' };
}

function stripThinkingTags(raw) {
    let s = String(raw || '');
    s = s.replace(/<(think|thought|reasoning)>[\s\S]*?<\/\1>\s*/gi, '');
    s = s.replace(/<(think|thought|reasoning)>[\s\S]*$/gi, '');
    return s.trimStart();
}

function resolveUserMsgPersona(msg) {
    const pid = msg?.extra?.persona_id;
    if (pid) {
        const byId = state.personas.find(p => p.avatar_id === pid);
        if (byId) return byId;
    }
    if (msg?.name) {
        const lower = msg.name.toLowerCase();
        const byName = state.personas.find(p => (p.name || '').toLowerCase() === lower);
        if (byName) return byName;
    }
    return getActivePersona();
}

function renderChatMessages({ preserveScroll = false } = {}) {
    const chatEl = document.getElementById('chat');
    if (!chatEl || !state.transcript || (!state.activeChar && !state.activeGroup)) return;
    const prevScrollTop = chatEl.scrollTop;

    const persona = getActivePersona();
    const isGroup = Boolean(state.activeGroup);
    const defaultSpeaker = state.activeChar || state.characters.find(c => c.file_name === state.activeGroup?.members?.[0]) || { name: state.activeGroup?.name || 'Group', file_name: '', avatar_data_url: '' };
    const userAvatar = persona?.avatar_data_url || defaultSpeaker.avatar_data_url;
    const msgTotal = state.transcript.messages.length;
    const frag = document.createDocumentFragment();

    state.transcript.messages.forEach((msg, index) => {
        const isUser = Boolean(msg.is_user);
        const msgPersona = isUser ? resolveUserMsgPersona(msg) : null;
        const speaker = isUser ? null : resolveAssistantMsgSpeaker(msg);
        const msgAvatar = isUser
            ? (msgPersona?.avatar_data_url || userAvatar)
            : (speaker?.avatar_data_url || defaultSpeaker.avatar_data_url);
        const macroCharName = isUser ? (defaultSpeaker.name || '') : (speaker?.name || msg.name || '');
        const isLastAssistant = !isUser && index === msgTotal - 1;
        const isInPlaceRegen = isLastAssistant && state.isGenerating && state.generatingAsSwipe;
        const authorUid = isUser
            ? (msgPersona ? `${AUTHOR_TYPE.PERSONA}|${msgPersona.avatar_id}` : '')
            : (speaker?.file_name ? `${AUTHOR_TYPE.CHAR}|${speaker.file_name}` : '');

        const swipes = msg.swipes || [];
        const swipeId = msg.swipe_id ?? 0;

        if (isInPlaceRegen) {
            const nextSwipeTotal = Math.max(1, swipes.length) + 1;
            const isTyping = !state.streamingText;
            const draft = document.createElement('div');
            draft.id = 'streaming-bubble';
            draft.className = `mes ccm-generating ${isTyping ? 'ccm-typing' : ''}`;
            draft.setAttribute('is_user', 'false');
            if (authorUid) draft.setAttribute('data-ccm-author', authorUid);
            draft.innerHTML = `
                <div class="mesAvatarWrapper">
                    <div class="avatar"><img src="${msgAvatar}" alt="${esc(msg.name)}" loading="lazy" decoding="async" /></div>
                </div>
                <div class="mes_block">
                    <div class="ch_name">
                        <span class="name_text">${esc(msg.name)}</span>
                        <div class="mes_buttons" style="opacity:0.75">
                            <span class="ccm-muted" style="font-size:0.75rem">${nextSwipeTotal}/${nextSwipeTotal}</span>
                        </div>
                    </div>
                    <div class="mes_text">${renderMessageText(state.streamingText, macroCharName, { streaming: true })}</div>
                    ${isTyping ? '<div class="ccm-typing-dots"><span></span><span></span><span></span></div>' : ''}
                    <div class="mes-trace-row"><span class="mes-trace rt-stream-trace">${getProviderIconSvg(state.settings?.api_provider, state.settings?.model)}<span>0s…</span></span></div>
                </div>
            `;
            frag.appendChild(draft);
            return;
        }

        const swipeControls = !isUser && swipes.length > 1
            ? `<button class="mes_btn" data-swipe="-1" title="Previous swipe">◀</button>
               <span class="ccm-muted" style="font-size:0.75rem">${swipeId + 1}/${swipes.length}</span>
               <button class="mes_btn" data-swipe="1" title="Next swipe">▶</button>`
            : '';
        const regenBtn = isLastAssistant && !state.isGenerating
            ? `<button class="mes_btn" data-action="regen" title="Redo / New Swipe">${UI_ICONS.regen}</button>`
            : '';
        const ttsBtn = !isUser
            ? `<button class="mes_btn" data-action="tts" title="Read aloud (TTS)">${UI_ICONS.tts}</button>`
            : '';
        const attachments = Array.isArray(msg.extra?.attachments) ? msg.extra.attachments : [];
        const attachmentsHtml = attachments.length
            ? `<div class="rt-msg-attachments">${attachments.map(a => `<img class="rt-msg-media rt-msg-att-img" src="${esc(a.data_url)}" alt="${esc(a.name || 'Attachment')}" loading="lazy" decoding="async" />`).join('')}</div>`
            : '';
        const isHidden = Boolean(msg.extra?.is_hidden);
        const ghostBtn = `<button class="mes_btn ${isHidden ? 'rt-ghost-active' : ''}" data-action="ghost" title="${isHidden ? 'Out of AI context (summarized / hidden) — Click to restore' : 'Exclude message from AI context'}">${UI_ICONS.ghost}</button>`;

        const row = document.createElement('div');
        row.className = isHidden ? 'mes rt-mes-hidden' : 'mes';
        row.setAttribute('is_user', String(isUser));
        row.setAttribute('is_system', String(Boolean(msg.is_system)));
        if (authorUid) row.setAttribute('data-ccm-author', authorUid);

        row.innerHTML = `
            <div class="mesAvatarWrapper">
                <div class="avatar"><img src="${msgAvatar}" alt="${esc(msg.name)}" loading="lazy" decoding="async" /></div>
            </div>
            <div class="mes_block">
                <div class="ch_name">
                    <span class="name_text">${esc(msg.name)}</span>
                    <div class="mes_buttons">
                        ${swipeControls}
                        ${ghostBtn}
                        ${ttsBtn}
                        ${regenBtn}
                        <button class="mes_btn" data-action="edit" title="Edit">${UI_ICONS.edit}</button>
                        <button class="mes_btn" data-action="delete" title="Delete">${UI_ICONS.del}</button>
                    </div>
                </div>
                <div class="mes_text">${attachmentsHtml}${renderMessageText(msg.mes, macroCharName)}</div>
                ${renderMessageTraceHtml(msg)}
            </div>
        `;

        row.querySelector('.avatar').addEventListener('click', () => {
            openZoomedAvatar(msgAvatar, substituteCardMacros(msg.name, macroCharName));
        });
        row.querySelectorAll('img.rt-msg-media').forEach(img => {
            img.addEventListener('click', () => {
                openLightbox([{ src: img.src, title: img.alt || 'Media', is_video: false }], 0);
            });
        });

        row.querySelector('[data-action="ghost"]')?.addEventListener('click', async () => {
            state.transcript = await invoke('toggle_message_hidden', {
                characterFile: isGroup ? null : state.activeChar.file_name,
                groupId: isGroup ? state.activeGroup.id : null,
                chatFile: state.activeChatFile,
                index,
            });
            renderChatMessages({ preserveScroll: true });
            await refreshTokenCounter();
        });
        row.querySelector('[data-action="tts"]')?.addEventListener('click', () => {
            speakAssistantText(substituteCardMacros(msg.mes, macroCharName));
        });
        row.querySelector('[data-action="regen"]')?.addEventListener('click', () => runGeneration(true));

        row.querySelectorAll('[data-swipe]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const dir = parseInt(btn.dataset.swipe, 10);
                state.transcript = isGroup
                    ? await invoke('switch_group_swipe', { groupId: state.activeGroup.id, chatFile: state.activeChatFile, index, direction: dir })
                    : await invoke('switch_swipe', { characterFile: state.activeChar.file_name, chatFile: state.activeChatFile, index, direction: dir });
                renderChatMessages();
                refreshTokenCounter();
            });
        });

        row.querySelector('[data-action="delete"]').addEventListener('click', async () => {
            state.transcript = isGroup
                ? await invoke('delete_group_message', { groupId: state.activeGroup.id, chatFile: state.activeChatFile, index })
                : await invoke('delete_message', { characterFile: state.activeChar.file_name, chatFile: state.activeChatFile, index });
            renderChatMessages();
            refreshTokenCounter();
        });

        row.querySelector('[data-action="edit"]').addEventListener('click', () => {
            const textEl = row.querySelector('.mes_text');
            const textarea = document.createElement('textarea');
            textarea.className = 'ccm-field-edit';
            textarea.rows = Math.max(3, msg.mes.split('\n').length + 1);
            textarea.value = msg.mes;

            const actions = document.createElement('div');
            actions.className = 'ccm-dlg-actions';
            actions.style.justifyContent = 'flex-end';
            actions.innerHTML = `
                <button type="button" class="ccm-btn-sm" data-cancel>Cancel</button>
                <button type="button" class="ccm-btn-primary ccm-btn-sm-pad" data-save>Save</button>
            `;
            textEl.replaceWith(textarea);
            row.querySelector('.mes_block').appendChild(actions);

            actions.querySelector('[data-cancel]').addEventListener('click', renderChatMessages);
            actions.querySelector('[data-save]').addEventListener('click', async () => {
                state.transcript = isGroup
                    ? await invoke('edit_group_message', { groupId: state.activeGroup.id, chatFile: state.activeChatFile, index, newContent: textarea.value })
                    : await invoke('edit_message', { characterFile: state.activeChar.file_name, chatFile: state.activeChatFile, index, newContent: textarea.value });
                renderChatMessages();
                refreshTokenCounter();
            });
        });

        frag.appendChild(row);
    });

    if (state.isGenerating && !state.generatingAsSwipe) {
        const isImp = Boolean(state.isImpersonating);
        const persona = getActivePersona();
        const draftName = isImp ? (persona?.name || state.settings?.user_name || 'User') : defaultSpeaker.name;
        const draftAvatar = isImp
            ? (persona?.avatar_data_url || defaultSpeaker.avatar_data_url)
            : defaultSpeaker.avatar_data_url;
        const draftAuthor = isImp
            ? (persona ? `${AUTHOR_TYPE.PERSONA}|${persona.avatar_id}` : '')
            : (defaultSpeaker.file_name ? `${AUTHOR_TYPE.CHAR}|${defaultSpeaker.file_name}` : '');
        const draft = document.createElement('div');
        draft.id = 'streaming-bubble';
        const isTyping = !state.streamingText;
        draft.className = `mes ccm-generating ${isTyping ? 'ccm-typing' : ''}`;
        draft.setAttribute('is_user', isImp ? 'true' : 'false');
        if (draftAuthor) {
            draft.setAttribute('data-ccm-author', draftAuthor);
        }
        draft.innerHTML = `
            <div class="mesAvatarWrapper">
                <div class="avatar"><img src="${draftAvatar}" alt="${esc(draftName)}" loading="lazy" decoding="async" /></div>
            </div>
            <div class="mes_block">
                <div class="ch_name"><span class="name_text">${esc(draftName)}</span></div>
                <div class="mes_text">${renderMessageText(state.streamingText, defaultSpeaker.name, { streaming: true })}</div>
                ${isTyping ? '<div class="ccm-typing-dots"><span></span><span></span><span></span></div>' : ''}
                <div class="mes-trace-row"><span class="mes-trace rt-stream-trace">${getProviderIconSvg(state.settings?.api_provider, state.settings?.model)}<span>0s…</span></span></div>
            </div>
        `;
        frag.appendChild(draft);
    }

    chatEl.replaceChildren(frag);
    if (preserveScroll) {
        chatEl.scrollTop = prevScrollTop;
    } else {
        chatEl.scrollTop = chatEl.scrollHeight;
    }
    updateDialogueStyles();
    updateScrollBottomPill();
}

async function runGeneration(asSwipe = false, speakerFile = null) {
    if ((!state.activeChar && !state.activeGroup) || !state.activeChatFile || state.isGenerating) return;
    const isGroup = Boolean(state.activeGroup);
    const msgs = state.transcript?.messages || [];
    const lastIsAssistant = Boolean(msgs.length && !msgs[msgs.length - 1].is_user);
    state.generatingAsSwipe = Boolean(asSwipe && lastIsAssistant);
    state.streamingText = '';
    setGenerating(true, '0.0s');
    renderChatMessages();

    let succeeded = false;
    try {
        state.transcript = isGroup
            ? await invoke('generate_group_reply', {
                groupId: state.activeGroup.id,
                chatFile: state.activeChatFile,
                speakerFile,
                asSwipe,
            })
            : await invoke('generate_reply', {
                characterFile: state.activeChar.file_name,
                chatFile: state.activeChatFile,
                asSwipe,
            });
        succeeded = true;
    } catch (err) {
        showToast(String(err), true);
    } finally {
        state.generatingAsSwipe = false;
        state.streamingText = '';
        setGenerating(false, '');
    }

    renderChatMessages();
    await refreshTokenCounter();
    if (succeeded) {
        const lastBot = document.querySelector('#chat .mes[is_user="false"]:last-of-type');
        lastBot?.classList.add('ccm-mes-complete');
        setTimeout(() => lastBot?.classList.remove('ccm-mes-complete'), 650);
        const lastMsg = state.transcript?.messages?.[state.transcript.messages.length - 1];
        const prefs = getPrefs();
        notifyReplyReady({
            charName: lastMsg?.name || state.activeChar?.name || state.activeGroup?.name || '',
            preview: lastMsg?.mes || '',
            prefs,
        });
        if (prefs.tts_auto_play && prefs.enable_tts !== false && lastMsg?.mes) {
            speakAssistantText(substituteCardMacros(lastMsg.mes, lastMsg.name || state.activeChar?.name || ''));
        }
    }
}

function renderComposerAttachments() {
    const strip = document.getElementById('rt-composer-attachments');
    if (!strip) return;
    if (!state.pendingAttachments.length) {
        strip.classList.add('hidden');
        strip.innerHTML = '';
        return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML = state.pendingAttachments.map((att, idx) => `
        <div class="rt-att-chip" title="${esc(att.name)}">
            <img src="${esc(att.data_url)}" alt="${esc(att.name)}" />
            <button type="button" class="rt-att-del" data-idx="${idx}" title="Remove">✕</button>
        </div>
    `).join('');
    strip.querySelectorAll('.rt-att-del').forEach(btn => {
        btn.addEventListener('click', () => {
            state.pendingAttachments.splice(Number(btn.dataset.idx), 1);
            renderComposerAttachments();
        });
    });
}

async function optimizeImageFile(file) {
    if (!file || file.type === 'image/gif' || file.size <= 600 * 1024) {
        return { name: file.name || `image_${Date.now()}.png`, bytes: [...new Uint8Array(await file.arrayBuffer())] };
    }
    try {
        const bmp = await createImageBitmap(file);
        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
        if (scale === 1 && file.size <= 1.2 * 1024 * 1024) {
            bmp.close();
            return { name: file.name, bytes: [...new Uint8Array(await file.arrayBuffer())] };
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bmp.width * scale));
        canvas.height = Math.max(1, Math.round(bmp.height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        bmp.close();
        const blob = await new Promise(res => canvas.toBlob(res, 'image/webp', 0.88))
            || await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.88));
        if (!blob) {
            return { name: file.name, bytes: [...new Uint8Array(await file.arrayBuffer())] };
        }
        const stem = (file.name || 'image').replace(/\.[^.]+$/, '');
        return {
            name: `${stem}.webp`,
            bytes: [...new Uint8Array(await blob.arrayBuffer())],
        };
    } catch {
        return { name: file.name || `image_${Date.now()}.png`, bytes: [...new Uint8Array(await file.arrayBuffer())] };
    }
}

async function attachComposerFiles(fileList) {
    const prefs = getPrefs();
    if (prefs.enable_attach_image === false) return;
    const targetCharFile = state.activeChar?.file_name || state.activeGroup?.members?.[0];
    if (!targetCharFile) return;
    const files = [...(fileList || [])].filter(f => f && f.type.startsWith('image/'));
    if (!files.length) return;
    for (const file of files) {
        if (file.size > 20 * 1024 * 1024) {
            showToast(`"${file.name}" exceeds 20 MB limit`, true);
            continue;
        }
        try {
            const { name, bytes } = await optimizeImageFile(file);
            const res = await invoke('upload_chat_image', {
                characterFile: targetCharFile,
                imageName: name,
                bytes,
            });
            state.pendingAttachments.push({ name: res.name, data_url: res.data_url });
        } catch (err) {
            showToast(`Attach failed: ${err}`, true);
        }
    }
    renderComposerAttachments();
}

async function speakAssistantText(rawText) {
    const prefs = getPrefs();
    if (prefs.enable_tts === false) return;
    const plain = String(rawText || '')
        .replace(/<(think|thought|reasoning)>[\s\S]*?<\/\1>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!plain) return;

    if (state.activeTtsAudio) {
        state.activeTtsAudio.pause();
        state.activeTtsAudio = null;
        return;
    }
    if (window.speechSynthesis?.speaking) {
        window.speechSynthesis.cancel();
        return;
    }

    if (prefs.tts_provider === 'api') {
        try {
            const dataUrl = await invoke('synthesize_chat_tts', {
                text: plain,
                voice: prefs.tts_voice || 'alloy',
                ttsEndpoint: prefs.tts_endpoint || null,
            });
            const audio = new Audio(dataUrl);
            audio.playbackRate = Math.max(0.5, Math.min(2.0, Number(prefs.tts_rate ?? 1.0)));
            state.activeTtsAudio = audio;
            audio.onended = () => { state.activeTtsAudio = null; };
            audio.onerror = () => { state.activeTtsAudio = null; };
            await audio.play();
            return;
        } catch (err) {
            showToast(`API TTS fallback to System: ${err}`, true);
        }
    }

    if (window.speechSynthesis) {
        const utter = new SpeechSynthesisUtterance(plain);
        utter.rate = Math.max(0.5, Math.min(2.0, Number(prefs.tts_rate ?? 1.0)));
        const wanted = String(prefs.tts_voice || '').trim().toLowerCase();
        if (wanted) {
            const match = window.speechSynthesis.getVoices().find(v => v.name.toLowerCase().includes(wanted));
            if (match) utter.voice = match;
        }
        window.speechSynthesis.speak(utter);
    }
}

async function runImagineGeneration(prompt) {
    if (!state.activeChar || !state.activeChatFile || state.isGenerating) return;
    setGenerating(true, 'Generating image…');
    try {
        state.transcript = await invoke('generate_chat_image', {
            characterFile: state.activeChar.file_name,
            chatFile: state.activeChatFile,
            prompt,
            imageEndpoint: null,
            imageModel: null,
        });
        renderChatMessages();
        await refreshTokenCounter();
    } catch (err) {
        showToast(`Image generation failed: ${err}`, true);
    } finally {
        setGenerating(false, '');
    }
}

function updateAutoModeUi() {
    const btn = document.getElementById('btn-auto-mode');
    const badge = document.getElementById('rt-auto-badge');
    if (!btn || !badge) return;
    btn.classList.toggle('rt-auto-active', state.autoModeActive);
    if (state.autoModeActive) {
        const done = Math.max(0, state.autoModeTotal - state.autoModeRemaining);
        badge.textContent = `${done}/${state.autoModeTotal}`;
        badge.classList.remove('hidden');
        btn.title = `Auto-Mode active (${state.autoModeRemaining} turns left) — Click to stop`;
    } else {
        badge.textContent = '';
        badge.classList.add('hidden');
        btn.title = 'Auto-Mode (automatic User + Char replies)';
    }
}

function stopAutoMode(notify = false) {
    const wasActive = state.autoModeActive;
    state.autoModeActive = false;
    state.autoModeRemaining = 0;
    state.autoModeTotal = 0;
    updateAutoModeUi();
    if (wasActive && notify) {
        showToast('Auto-Mode stopped');
    }
}

async function runImpersonate({ intoComposer = true } = {}) {
    const isGroup = Boolean(state.activeGroup);
    if ((!state.activeChar && !isGroup) || !state.activeChatFile || state.isGenerating) return '';
    const composer = document.getElementById('send_textarea');
    if (intoComposer && composer) {
        composer.value = '';
        composer.style.height = 'auto';
    }
    state.isImpersonating = true;
    state.impersonateRaw = '';
    state.streamingText = '';
    setGenerating(true, 'Impersonating…');
    renderChatMessages();
    let generated = '';
    try {
        generated = await invoke('impersonate_user', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
        });
        if (intoComposer && composer && generated) {
            composer.value = generated;
            composer.style.height = 'auto';
            composer.style.height = `${Math.min(180, composer.scrollHeight)}px`;
            composer.focus();
        }
    } catch (err) {
        showToast(String(err), true);
        generated = '';
    } finally {
        state.isImpersonating = false;
        state.impersonateRaw = '';
        state.streamingText = '';
        setGenerating(false, '');
        renderChatMessages();
    }
    return generated;
}

async function startAutoMode(totalMessages) {
    const total = Math.max(1, Math.min(100, parseInt(totalMessages, 10) || 5));
    const isGroup = Boolean(state.activeGroup);
    const startChatFile = state.activeChatFile;
    if ((!state.activeChar && !isGroup) || !startChatFile || state.isGenerating) return;

    state.autoModeActive = true;
    state.autoModeTotal = total;
    state.autoModeRemaining = total;
    updateAutoModeUi();
    showToast(`Auto-Mode started (${total} messages) ⚡`);

    try {
        while (state.autoModeActive && state.autoModeRemaining > 0) {
            if (state.activeChatFile !== startChatFile || (!state.activeChar && !state.activeGroup)) break;

            const msgs = state.transcript?.messages || [];
            const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
            const isUserTurn = !lastMsg || !lastMsg.is_user;

            if (isUserTurn) {
                const userText = await runImpersonate({ intoComposer: false });
                if (!state.autoModeActive || !userText || !userText.trim()) break;
                if (state.activeChatFile !== startChatFile) break;

                state.transcript = isGroup
                    ? await invoke('append_group_user_message', {
                        groupId: state.activeGroup.id,
                        chatFile: state.activeChatFile,
                        content: userText.trim(),
                        attachments: null,
                    })
                    : await invoke('append_user_message', {
                        characterFile: state.activeChar.file_name,
                        chatFile: state.activeChatFile,
                        content: userText.trim(),
                        attachments: null,
                    });
                renderChatMessages();
                await refreshTokenCounter();
            } else {
                const beforeLen = msgs.length;
                await runGeneration(false);
                const afterMsgs = state.transcript?.messages || [];
                const afterLast = afterMsgs.length ? afterMsgs[afterMsgs.length - 1] : null;
                if (afterMsgs.length <= beforeLen || !afterLast || afterLast.is_user) {
                    break;
                }
            }

            state.autoModeRemaining = Math.max(0, state.autoModeRemaining - 1);
            updateAutoModeUi();

            if (state.autoModeActive && state.autoModeRemaining > 0) {
                await new Promise(r => setTimeout(r, 400));
            }
        }
    } finally {
        const completed = state.autoModeActive && state.autoModeRemaining === 0;
        stopAutoMode(false);
        if (completed) {
            showToast(`Auto-Mode finished (${total}/${total} messages) ✓`);
        }
    }
}

function openSummarizerModal() {
    const isGroup = Boolean(state.activeGroup);
    if ((!state.activeChar && !isGroup) || !state.activeChatFile) return;
    const msgs = state.transcript?.messages || [];
    const activeCount = msgs.filter(m => !m.extra?.is_hidden).length;
    const hiddenCount = msgs.length - activeCount;
    const meta = state.transcript?.header?.chat_metadata || {};
    const curSummary = String(meta.summary || '');
    let pinnedList = Array.isArray(meta.pinned_memories)
        ? meta.pinned_memories.map(m => String(m || '').trim()).filter(Boolean)
        : [];

    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3>📖 Chat Memory &amp; Summarizer</h3>
            <div class="rt-sum-head-row">
                <span class="ccm-muted" style="font-size:0.82rem">
                    Active: <strong>${activeCount}</strong> · Hidden (👻): <strong>${hiddenCount}</strong>
                </span>
                <span id="rt-mem-total-tok" class="rt-sum-tok-pill">Memory: … tok</span>
            </div>

            <div class="rt-pin-section">
                <div class="rt-pin-head">
                    <span>📌 Pinned Memories (Always Remembered)</span>
                    <span id="rt-pin-tok-pill" class="rt-sum-tok-pill">0 tok</span>
                </div>
                <div id="rt-pin-list" class="rt-pin-list"></div>
                <div class="rt-pin-add-row">
                    <input type="text" id="rt-pin-inp" class="ccm-field-input" placeholder="Add a specific fact/memory the AI must always remember…" />
                    <button type="button" id="rt-pin-add-btn" class="ccm-btn-primary ccm-btn-xs" style="height:34px;white-space:nowrap">＋ Add</button>
                </div>
            </div>

            <div class="rt-pin-head" style="margin-bottom:6px">
                <span>📝 Story Summary</span>
                <span id="rt-sum-tok-pill" class="rt-sum-tok-pill">0 tok</span>
            </div>
            <textarea id="rt-sum-text" class="ccm-field-edit" rows="5" style="width:100%;box-sizing:border-box;resize:vertical" placeholder="No summary yet. Generate one below or write your own story memory…">${esc(curSummary)}</textarea>

            <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin:12px 0">
                <label class="ccm-form-label" style="flex:1;min-width:160px">Keep recent messages in context
                    <input type="number" id="rt-sum-keep" class="ccm-field-input" min="0" max="50" value="0" title="0 = summarize and hide all messages up to this point" />
                </label>
                <button type="button" id="rt-sum-run" class="ccm-btn-primary" style="height:38px;white-space:nowrap">✨ Summarize Context Now</button>
            </div>
            <div class="ccm-dlg-actions" style="justify-content:space-between;flex-wrap:wrap;margin-top:12px">
                <button type="button" id="rt-sum-clear" class="ccm-btn-sm ccm-btn-danger-ghost">Clear Summary</button>
                <div style="display:flex;gap:8px">
                    <button type="button" id="rt-sum-close" class="ccm-btn-secondary">Close</button>
                    <button type="button" id="rt-sum-save" class="ccm-btn-primary">Save Summary</button>
                </div>
            </div>
        </div>
    `, true);

    const textEl = document.getElementById('rt-sum-text');
    const keepEl = document.getElementById('rt-sum-keep');
    const runBtn = document.getElementById('rt-sum-run');
    const pinListEl = document.getElementById('rt-pin-list');
    const pinInp = document.getElementById('rt-pin-inp');
    const pinTokEl = document.getElementById('rt-pin-tok-pill');
    const sumTokEl = document.getElementById('rt-sum-tok-pill');
    const totalTokEl = document.getElementById('rt-mem-total-tok');

    let tokTimer = 0;
    const updateMemoryTokenPills = async () => {
        const pinText = pinnedList.length ? pinnedList.map(m => `- ${m}`).join('\n') : '';
        const sumText = (textEl?.value || '').trim();
        try {
            const [pinTok, sumTok] = await Promise.all([
                pinText ? invoke('count_text_tokens', { text: pinText }) : Promise.resolve(0),
                sumText ? invoke('count_text_tokens', { text: sumText }) : Promise.resolve(0),
            ]);
            if (pinTokEl) pinTokEl.textContent = `${pinTok} tok`;
            if (sumTokEl) sumTokEl.textContent = `${sumTok} tok`;
            if (totalTokEl) {
                const maxCtx = state.settings?.max_context_tokens || 4096;
                totalTokEl.textContent = `Memory: ${pinTok + sumTok} tok · Max Ctx: ${maxCtx.toLocaleString()}`;
            }
        } catch { /* ignore */ }
    };

    const persistPinned = async () => {
        state.transcript = await invoke('update_pinned_memories', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
            memories: pinnedList,
        });
        syncSummaryIndicator();
        await refreshTokenCounter();
        await updateMemoryTokenPills();
    };

    const renderPinnedList = () => {
        if (!pinListEl) return;
        if (!pinnedList.length) {
            pinListEl.innerHTML = `<div class="ccm-muted" style="font-size:0.79rem;padding:2px 0">No pinned memories yet.</div>`;
            return;
        }
        pinListEl.innerHTML = pinnedList.map((m, i) => `
            <div class="rt-pin-item">
                <span>• ${esc(m)}</span>
                <button type="button" class="rt-pin-del" data-pin-idx="${i}" title="Remove memory">✕</button>
            </div>
        `).join('');
        pinListEl.querySelectorAll('.rt-pin-del').forEach(btn => {
            btn.addEventListener('click', async () => {
                const idx = Number(btn.dataset.pinIdx);
                pinnedList.splice(idx, 1);
                renderPinnedList();
                await persistPinned();
            });
        });
    };

    const addPinnedMemory = async () => {
        const val = (pinInp?.value || '').trim();
        if (!val) return;
        pinnedList.push(val);
        if (pinInp) pinInp.value = '';
        renderPinnedList();
        await persistPinned();
        showToast('Pinned memory added ✓');
    };

    renderPinnedList();
    updateMemoryTokenPills();

    document.getElementById('rt-pin-add-btn')?.addEventListener('click', addPinnedMemory);
    pinInp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            addPinnedMemory();
        }
    });
    textEl?.addEventListener('input', () => {
        clearTimeout(tokTimer);
        tokTimer = setTimeout(updateMemoryTokenPills, 180);
    });

    document.getElementById('rt-sum-close')?.addEventListener('click', () => {
        if (state.isSummarizing) invoke('abort_generation').catch(() => {});
        state.isSummarizing = false;
        closeDialog();
    });

    document.getElementById('rt-sum-save')?.addEventListener('click', async () => {
        state.transcript = await invoke('update_chat_summary', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
            summary: textEl?.value || '',
        });
        syncSummaryIndicator();
        await refreshTokenCounter();
        closeDialog();
        showToast('Chat memory updated ✓');
    });

    document.getElementById('rt-sum-clear')?.addEventListener('click', async () => {
        if (textEl) textEl.value = '';
        state.transcript = await invoke('update_chat_summary', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
            summary: '',
        });
        syncSummaryIndicator();
        await refreshTokenCounter();
        await updateMemoryTokenPills();
        showToast('Story summary cleared');
    });

    runBtn?.addEventListener('click', async () => {
        if (state.isSummarizing || state.isGenerating) return;
        const keepLastN = Math.max(0, parseInt(keepEl?.value || '0', 10) || 0);
        if (textEl) {
            textEl.value = '';
            textEl.placeholder = 'Thinking & summarizing…';
        }
        state.summarizeRaw = '';
        state.isSummarizing = true;
        runBtn.disabled = true;
        runBtn.textContent = 'Summarizing…';
        try {
            state.transcript = await invoke('summarize_chat', {
                characterFile: isGroup ? null : state.activeChar.file_name,
                groupId: isGroup ? state.activeGroup.id : null,
                chatFile: state.activeChatFile,
                keepLastN,
                customPrompt: null,
            });
            if (textEl) {
                textEl.value = state.transcript?.header?.chat_metadata?.summary || '';
            }
            syncSummaryIndicator();
            renderChatMessages();
            await refreshTokenCounter();
            await updateMemoryTokenPills();
            showToast('Context summarized & older messages hidden 👻');
        } catch (err) {
            showToast(String(err), true);
            if (textEl && !textEl.value) textEl.value = curSummary;
        } finally {
            state.isSummarizing = false;
            state.summarizeRaw = '';
            if (textEl) textEl.placeholder = 'No summary yet. Generate one below or write your own story memory…';
            runBtn.disabled = false;
            runBtn.textContent = '✨ Summarize Context Now';
        }
    });
}

async function sendMessage() {
    const composer = document.getElementById('send_textarea');
    const content = composer.value.trim();
    const hasAtt = state.pendingAttachments.length > 0;
    const isGroup = Boolean(state.activeGroup);
    if ((!content && !hasAtt) || (!state.activeChar && !isGroup) || !state.activeChatFile || state.isGenerating) return;

    if (!isGroup && content.startsWith('/imagine ') && content.length > 9 && getPrefs().enable_image_gen !== false) {
        const imgPrompt = content.slice(9).trim();
        composer.value = '';
        composer.style.height = 'auto';
        await runImagineGeneration(imgPrompt);
        return;
    }

    const attachments = state.pendingAttachments.slice();
    state.pendingAttachments = [];
    renderComposerAttachments();
    composer.value = '';
    composer.style.height = 'auto';
    state.transcript = isGroup
        ? await invoke('append_group_user_message', {
            groupId: state.activeGroup.id,
            chatFile: state.activeChatFile,
            content: content || '(attached image)',
            attachments: attachments.length ? attachments : null,
        })
        : await invoke('append_user_message', {
            characterFile: state.activeChar.file_name,
            chatFile: state.activeChatFile,
            content: content || '(attached image)',
            attachments: attachments.length ? attachments : null,
        });
    renderChatMessages();
    await runGeneration(false);
}

// ═════════════════════════════════════════════════════════════════
//  FULLSCREEN CHARACTER / PERSONA MANAGER (#ccm-fs)
// ═════════════════════════════════════════════════════════════════

function buildContainer() {
    if (document.getElementById('ccm-fs')) return;

    const root = document.createElement('div');
    root.id = 'ccm-fs';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.innerHTML = `
        <div id="ccm-fs-shell">
            <div id="ccm-view-grid" class="ccm-view ccm-view-active">
                <header id="ccm-grid-topbar">
                    <div class="ccm-topbar-left">
                        <span class="ccm-logo-icon" id="ccm-grid-logo">📚</span>
                        <div class="ccm-mode-switch" id="ccm-mode-switch">
                            <button id="ccm-mode-chars" class="ccm-mode-btn ccm-mode-active">
                                Characters <span id="ccm-grid-count" class="ccm-pill">0</span>
                            </button>
                            <button id="ccm-mode-groups" class="ccm-mode-btn">
                                Groups <span class="ccm-pill">0</span>
                            </button>
                        </div>
                        <div id="ccm-persona-heading" class="ccm-persona-heading" style="display:none">
                            <h2 class="ccm-heading">Personas</h2>
                            <span id="ccm-persona-count" class="ccm-pill">0</span>
                        </div>
                    </div>
                    <div class="ccm-topbar-right">
                        <div class="ccm-search-wrap">
                            <svg class="ccm-si" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                                <circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/>
                            </svg>
                            <input id="ccm-search" type="text" placeholder="Search… (/)" autocomplete="off" spellcheck="false" />
                            <button id="ccm-search-clear" class="ccm-search-clear" style="display:none">✕</button>
                        </div>
                        <button id="ccm-filter-fav" class="ccm-toggle-pill">★ Favorites</button>
                        <button id="ccm-filter-lore" class="ccm-toggle-pill">📖 Lorebook</button>
                        <button id="ccm-filter-tags-btn" class="ccm-toggle-pill">🏷️ Tags</button>
                        <select id="ccm-sort">
                            <option value="az">Name A → Z</option>
                            <option value="za">Name Z → A</option>
                            <option value="fav">Favorites First</option>
                            <option value="recent">Default Order</option>
                        </select>
                        <div class="ccm-cols-group" title="Cards per row (2–12)">
                            <button class="ccm-ibtn" id="ccm-cols-m">−</button>
                            <span id="ccm-cols-n" class="ccm-cols-lbl"></span>
                            <button class="ccm-ibtn" id="ccm-cols-p">+</button>
                        </div>
                        <div class="ccm-divider"></div>
                        <button class="ccm-toggle-pill" id="ccm-grid-select-btn">☑ Select</button>
                        <button class="ccm-btn-accent" id="ccm-btn-create">+ New</button>
                        <button class="ccm-btn-ghost" id="ccm-btn-import">📥 Import</button>
                        <button class="ccm-ibtn ccm-btn-close" id="ccm-close" title="Close (Esc)">✕</button>
                    </div>
                </header>
                <nav id="ccm-tagbar" aria-label="Tag filters"></nav>
                <div id="ccm-grid-bulkbar" class="ccm-grid-bulkbar" style="display:none">
                    <div class="ccm-bulkbar-left">
                        <span id="ccm-bulk-count" class="ccm-bulk-count">0 selected</span>
                        <button id="ccm-bulk-all" class="ccm-btn-xs">Select All Visible</button>
                        <button id="ccm-bulk-none" class="ccm-btn-xs">Clear</button>
                    </div>
                    <div class="ccm-bulkbar-right">
                        <button id="ccm-bulk-tag" class="ccm-btn-ghost" disabled>🏷️ Manage Tags</button>
                        <button id="ccm-bulk-del" class="ccm-btn-ghost ccm-btn-danger-ghost" disabled>🗑️ Delete Selected</button>
                        <button id="ccm-bulk-done" class="ccm-btn-xs">Done</button>
                    </div>
                </div>
                <div id="ccm-grid-scroll"><div id="ccm-grid"></div></div>
                <div id="ccm-grid-dropzone" class="ccm-grid-dropzone">
                    <div class="ccm-dropzone-inner">
                        <span>📥</span>
                        <strong>Drop character card(s) to import</strong>
                        <small>Supports PNG &amp; JSON</small>
                    </div>
                </div>
            </div>

            <div id="ccm-view-detail" class="ccm-view">
                <header id="ccm-detail-topbar">
                    <div class="ccm-topbar-left">
                        <button class="ccm-ibtn" id="ccm-back" title="Back (Esc)">←</button>
                        <div class="ccm-breadcrumb">
                            <span class="ccm-muted ccm-bc-link" id="ccm-bc-root">Characters</span>
                            <span class="ccm-muted">/</span>
                            <h2 id="ccm-detail-name" class="ccm-heading"></h2>
                        </div>
                        <span id="ccm-detail-meta" class="ccm-muted"></span>
                    </div>
                    <div class="ccm-topbar-right">
                        <button class="ccm-btn-ghost" id="ccm-act-duplicate">Duplicate</button>
                        <button class="ccm-btn-ghost" id="ccm-act-export">Export</button>
                        <button class="ccm-btn-ghost ccm-btn-danger-ghost" id="ccm-act-delete">Delete</button>
                        <button class="ccm-ibtn ccm-btn-close" id="ccm-detail-close" title="Close">✕</button>
                    </div>
                </header>
                <div id="ccm-detail-body">
                    <aside id="ccm-detail-left"></aside>
                    <section id="ccm-detail-right">
                        <div id="ccm-detail-tabs" class="ccm-tabs" role="tablist"></div>
                        <div id="ccm-detail-panel" class="ccm-detail-panel"></div>
                    </section>
                </div>
            </div>

            <div id="ccm-view-persona" class="ccm-view">
                <header id="ccm-per-topbar">
                    <div class="ccm-topbar-left">
                        <button class="ccm-ibtn" id="ccm-per-back" title="Back (Esc)">←</button>
                        <div class="ccm-breadcrumb">
                            <span class="ccm-muted ccm-bc-link" id="ccm-per-bc-root">Personas</span>
                            <span class="ccm-muted">/</span>
                            <h2 id="ccm-per-name" class="ccm-heading"></h2>
                        </div>
                        <span id="ccm-per-meta" class="ccm-muted"></span>
                    </div>
                    <div class="ccm-topbar-right">
                        <button class="ccm-btn-ghost ccm-btn-danger-ghost" id="ccm-per-delete">Delete</button>
                        <button class="ccm-ibtn ccm-btn-close" id="ccm-per-close" title="Close">✕</button>
                    </div>
                </header>
                <div id="ccm-per-body">
                    <aside id="ccm-per-left"></aside>
                    <section id="ccm-per-right" class="ccm-detail-panel"></section>
                </div>
            </div>
        </div>

        <input type="file" id="ccm-file-import" accept=".png,.json" multiple style="display:none" />
        <input type="file" id="ccm-file-avatar" accept="image/*" style="display:none" />
        <input type="file" id="ccm-file-persona-avatar" accept="image/*" style="display:none" />
    `;
    document.body.appendChild(root);

    if (!document.getElementById('ccm-dialog')) {
        const dlg = document.createElement('div');
        dlg.id = 'ccm-dialog';
        dlg.className = 'ccm-dialog-hidden';
        dlg.innerHTML = `<div class="ccm-dialog-backdrop"></div><div class="ccm-dialog-box" id="ccm-dialog-box"></div>`;
        document.body.appendChild(dlg);
    }
    if (!document.getElementById('ccm-lightbox')) {
        const lb = document.createElement('div');
        lb.id = 'ccm-lightbox';
        lb.className = 'ccm-dialog-hidden';
        lb.innerHTML = `
            <div class="ccm-dialog-backdrop" id="ccm-lb-backdrop"></div>
            <button class="ccm-lb-nav ccm-lb-prev" id="ccm-lb-prev">‹</button>
            <div id="ccm-lb-stage"></div>
            <button class="ccm-lb-nav ccm-lb-next" id="ccm-lb-next">›</button>
            <button class="ccm-ibtn ccm-btn-close ccm-lb-close" id="ccm-lb-close">✕</button>
        `;
        document.body.appendChild(lb);
    }
    wireContainerEvents();
}

function wireContainerEvents() {
    document.getElementById('ccm-close').addEventListener('click', closeManager);
    document.getElementById('ccm-detail-close').addEventListener('click', closeManager);
    document.getElementById('ccm-per-close').addEventListener('click', closeManager);
    document.getElementById('ccm-back').addEventListener('click', goToGrid);
    document.getElementById('ccm-bc-root').addEventListener('click', goToGrid);
    document.getElementById('ccm-per-back').addEventListener('click', goToGrid);
    document.getElementById('ccm-per-bc-root').addEventListener('click', goToGrid);

    document.getElementById('ccm-mode-chars').addEventListener('click', () => switchGridMode(MODE.CHARS));
    document.getElementById('ccm-mode-groups').addEventListener('click', () => switchGridMode(MODE.GROUPS));

    const searchEl = document.getElementById('ccm-search');
    const clearBtn = document.getElementById('ccm-search-clear');
    let timer;
    searchEl.addEventListener('input', () => {
        clearBtn.style.display = searchEl.value ? '' : 'none';
        clearTimeout(timer);
        timer = setTimeout(renderGrid, 100);
    });
    clearBtn.addEventListener('click', () => {
        searchEl.value = '';
        clearBtn.style.display = 'none';
        renderGrid();
        searchEl.focus();
    });

    document.getElementById('ccm-filter-fav').addEventListener('click', (e) => {
        state.filterFavOnly = !state.filterFavOnly;
        e.currentTarget.classList.toggle('ccm-toggle-on', state.filterFavOnly);
        renderGrid();
    });
    document.getElementById('ccm-filter-lore').addEventListener('click', (e) => {
        state.filterLoreOnly = !state.filterLoreOnly;
        e.currentTarget.classList.toggle('ccm-toggle-on', state.filterLoreOnly);
        renderGrid();
    });
    document.getElementById('ccm-filter-tags-btn').addEventListener('click', () => {
        getPrefs().show_tag_bar = !getPrefs().show_tag_bar;
        persistUiState();
        renderTagbar();
    });
    document.getElementById('ccm-sort').addEventListener('change', (e) => {
        getPrefs().sort = e.target.value;
        persistUiState();
        renderGrid();
    });

    const stepCols = (delta) => {
        const prefs = getPrefs();
        const next = Math.max(2, Math.min(12, (prefs.columns || 4) + delta));
        if (next === prefs.columns) return;
        prefs.columns = next;
        persistUiState();
        applyCols();
        syncPanelsFromState();
        renderGrid();
    };
    document.getElementById('ccm-cols-m').addEventListener('click', () => stepCols(-1));
    document.getElementById('ccm-cols-p').addEventListener('click', () => stepCols(1));

    // Bulk selection
    document.getElementById('ccm-grid-select-btn').addEventListener('click', () => {
        state.gridSelectMode = !state.gridSelectMode;
        if (!state.gridSelectMode) state.gridSelectedChars.clear();
        updateGridBulkBar();
        renderGrid();
    });
    document.getElementById('ccm-bulk-done').addEventListener('click', () => {
        state.gridSelectMode = false;
        state.gridSelectedChars.clear();
        updateGridBulkBar();
        renderGrid();
    });
    document.getElementById('ccm-bulk-none').addEventListener('click', () => {
        state.gridSelectedChars.clear();
        updateGridBulkBar();
        renderGrid();
    });
    document.getElementById('ccm-bulk-all').addEventListener('click', () => {
        const q = document.getElementById('ccm-search')?.value ?? '';
        for (const ch of filteredChars(state.characters, q)) state.gridSelectedChars.add(ch.file_name);
        updateGridBulkBar();
        renderGrid();
    });
    document.getElementById('ccm-bulk-del').addEventListener('click', showBulkDeleteCharsDialog);
    document.getElementById('ccm-bulk-tag').addEventListener('click', showBulkTagCharsDialog);

    // Drag & drop import
    const gridViewEl = document.getElementById('ccm-view-grid');
    let dragDepth = 0;
    const isFileDrag = (e) => e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files');
    gridViewEl.addEventListener('dragenter', (e) => {
        if (state.gridMode !== MODE.CHARS || !isFileDrag(e)) return;
        e.preventDefault();
        dragDepth++;
        gridViewEl.classList.add('ccm-drag-over');
    });
    gridViewEl.addEventListener('dragover', (e) => {
        if (state.gridMode !== MODE.CHARS || !isFileDrag(e)) return;
        e.preventDefault();
    });
    gridViewEl.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) gridViewEl.classList.remove('ccm-drag-over');
    });
    gridViewEl.addEventListener('drop', async (e) => {
        if (state.gridMode !== MODE.CHARS || !isFileDrag(e)) return;
        e.preventDefault();
        dragDepth = 0;
        gridViewEl.classList.remove('ccm-drag-over');
        if (e.dataTransfer?.files?.length) await importCardFiles(e.dataTransfer.files);
    });

    // Grid delegation
    const gridEl = document.getElementById('ccm-grid');
    gridEl.addEventListener('click', async (e) => {
        const card = e.target.closest('.ccm-card');
        if (!card) return;

        if (state.gridMode === MODE.GROUPS) {
            const gid = card.dataset.groupid;
            const grp = state.groups.find(g => g.id === gid);
            if (!grp) return;
            if (e.target.closest('.ccm-card-quick-edit')) {
                e.stopPropagation();
                openGroupEditorModal(grp);
                return;
            }
            if (e.target.closest('.ccm-card-quick-del')) {
                e.stopPropagation();
                await invoke('delete_group', { groupId: grp.id });
                state.groups = await invoke('list_groups');
                if (state.activeGroup?.id === grp.id) closeActiveChat();
                showToast(`Deleted group "${grp.name}"`);
                renderGrid();
                return;
            }
            openGroupSession(grp);
            return;
        }

        if (state.gridMode === MODE.PERSONAS) {
            const pid = card.dataset.personaid;
            const useBtn = e.target.closest('.ccm-card-use');
            if (useBtn && pid) {
                e.stopPropagation();
                await invoke('set_active_persona', { avatarId: pid });
                await refreshPersonasAndSettings();
                showToast('Active persona switched ✓');
                renderGrid();
                return;
            }
            if (pid) goToPersonaDetail(pid);
            return;
        }

        const fileName = card.dataset.file;
        const char = state.characters.find(c => c.file_name === fileName);
        if (!char) return;

        if (state.gridSelectMode) {
            if (state.gridSelectedChars.has(fileName)) state.gridSelectedChars.delete(fileName);
            else state.gridSelectedChars.add(fileName);
            updateGridBulkBar();
            renderGrid();
            return;
        }

        const favBtn = e.target.closest('.ccm-card-fav');
        if (favBtn) {
            e.stopPropagation();
            const updated = await invoke('set_character_favorite', { fileName, fav: !char.fav });
            Object.assign(char, updated);
            renderGrid();
            return;
        }
        if (e.target.closest('.ccm-card-quick-edit')) {
            e.stopPropagation();
            goToDetail(char, { edit: true });
            return;
        }
        if (e.target.closest('.ccm-card-quick-del')) {
            e.stopPropagation();
            showDeleteCharDialog(char);
            return;
        }
        goToDetail(char);
    });

    // Create & Import
    document.getElementById('ccm-btn-create').addEventListener('click', () => {
        if (state.gridMode === MODE.PERSONAS) showCreatePersonaDialog();
        else if (state.gridMode === MODE.GROUPS) openGroupEditorModal(null);
        else showCreateCharacterDialog();
    });
    document.getElementById('ccm-btn-import').addEventListener('click', showImportDialog);
    document.getElementById('ccm-file-import').addEventListener('change', async (e) => {
        const files = e.target.files;
        if (files?.length) await importCardFiles(files);
        e.target.value = '';
    });

    document.getElementById('ccm-file-avatar').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !state.selectedChar) return;
        try {
            const pngBytes = await fileToPngBytes(file);
            const updated = await invoke('replace_character_avatar', {
                fileName: state.selectedChar.file_name,
                pngBytes,
            });
            clearAvatarColorCache(updated.file_name, AUTHOR_TYPE.CHAR);
            await refreshCharacters();
            state.selectedChar = state.characters.find(c => c.file_name === updated.file_name) || updated;
            showToast('Character image updated ✓');
            renderDetailLeft();
            if (state.activeChar?.file_name === updated.file_name) {
                state.activeChar = updated;
                document.getElementById('rt-chat-avatar').src = updated.avatar_data_url;
                renderChatMessages();
            }
        } catch (err) {
            showToast(`Failed to replace image: ${err}`, true);
        }
    });

    document.getElementById('ccm-file-persona-avatar').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !state.selectedPersonaId) return;
        const per = state.personas.find(p => p.avatar_id === state.selectedPersonaId);
        if (!per) return;
        const pngBytes = await fileToPngBytes(file);
        await invoke('save_persona', {
            profile: {
                avatar_id: per.avatar_id,
                name: per.name,
                title: per.title,
                description: per.description,
                position: per.position,
                depth: per.depth,
                role: per.role,
                lorebook: per.lorebook,
                connections: per.connections || [],
            },
            avatarBytes: pngBytes,
        });
        clearAvatarColorCache(per.avatar_id, AUTHOR_TYPE.PERSONA);
        await refreshPersonasAndSettings();
        showToast('Persona image updated ✓');
        renderPersonaDetail();
    });

    document.getElementById('ccm-act-duplicate').addEventListener('click', () => state.selectedChar && showDuplicateDialog(state.selectedChar));
    document.getElementById('ccm-act-export').addEventListener('click', () => state.selectedChar && showExportDialog(state.selectedChar));
    document.getElementById('ccm-act-delete').addEventListener('click', () => state.selectedChar && showDeleteCharDialog(state.selectedChar));
    document.getElementById('ccm-per-delete').addEventListener('click', () => state.selectedPersonaId && showDeletePersonaDialog(state.selectedPersonaId));

    document.getElementById('ccm-lb-backdrop').addEventListener('click', closeLightbox);
    document.getElementById('ccm-lb-close').addEventListener('click', closeLightbox);
    document.getElementById('ccm-lb-prev').addEventListener('click', () => stepLightbox(-1));
    document.getElementById('ccm-lb-next').addEventListener('click', () => stepLightbox(1));

    document.addEventListener('keydown', onKeyDown, true);
    const handleMouseBack = (e) => {
        if (e.button === 3) {
            e.preventDefault();
            e.stopPropagation();
            if (e.type === 'mouseup') navigateBackOneStep();
        }
    };
    window.addEventListener('mousedown', handleMouseBack, true);
    window.addEventListener('mouseup', handleMouseBack, true);
    window.addEventListener('auxclick', handleMouseBack, true);
}

function navigateBackOneStep() {
    if (document.getElementById('rt-color-popover')) {
        closeColorPopover();
        return true;
    }
    const lb = document.getElementById('ccm-lightbox');
    if (lb && !lb.classList.contains('ccm-dialog-hidden')) {
        closeLightbox();
        return true;
    }
    const dlg = document.getElementById('ccm-dialog');
    if (dlg && !dlg.classList.contains('ccm-dialog-hidden')) {
        closeDialog();
        return true;
    }
    if (document.querySelector('#top-settings-holder .drawer-content.openDrawer')) {
        closeAllDrawers(null);
        updateSidebarState();
        return true;
    }
    const fs = document.getElementById('ccm-fs');
    if (fs?.classList.contains('ccm-open')) {
        if (state.currentView === VIEW.DETAIL) {
            if (state.editMode) {
                state.editMode = false;
                renderDetailView();
            } else {
                goToGrid();
            }
        } else if (state.currentView === VIEW.PERSONA_DETAIL) {
            goToGrid();
        } else if (state.gridSelectMode) {
            state.gridSelectMode = false;
            state.gridSelectedChars.clear();
            updateGridBulkBar();
            renderGrid();
        } else {
            closeManager();
        }
        return true;
    }
    if (state.activeChatFile) {
        closeActiveChat();
        return true;
    }
    return false;
}

function onKeyDown(e) {
    if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreenMode();
        return;
    }
    const lb = document.getElementById('ccm-lightbox');
    if (lb && !lb.classList.contains('ccm-dialog-hidden')) {
        if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
        else if (e.key === 'ArrowLeft') stepLightbox(-1);
        else if (e.key === 'ArrowRight') stepLightbox(1);
        return;
    }
    if (e.key === 'Escape') {
        if (navigateBackOneStep()) {
            e.preventDefault();
            e.stopPropagation();
        }
        return;
    }
    const fs = document.getElementById('ccm-fs');
    if (fs?.classList.contains('ccm-open') && e.key === '/' && state.currentView === VIEW.GRID && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        document.getElementById('ccm-search')?.focus();
    }
}

async function importCardFiles(fileList) {
    let imported = 0;
    for (const file of fileList) {
        const lower = file.name.toLowerCase();
        try {
            if (lower.endsWith('.png')) {
                const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
                await invoke('import_character_png', { fileName: file.name, bytes });
                imported++;
            } else if (lower.endsWith('.json')) {
                const jsonStr = await file.text();
                await invoke('import_character_json', { jsonStr });
                imported++;
            }
        } catch (err) {
            showToast(`Failed ${file.name}: ${err}`, true);
        }
    }
    if (imported > 0) {
        await refreshCharacters();
        showToast(`Imported ${imported} character${imported > 1 ? 's' : ''} ✓`);
        renderTagbar();
        renderGrid();
    }
}

function openManager(initialMode = null) {
    buildContainer();
    closeAllDrawers(null);
    document.getElementById('ccm-fs').classList.add('ccm-open');
    document.getElementById('ccm-sort').value = getPrefs().sort || 'az';
    applyCols();
    state.editMode = false;
    state.tagEditorOpen = false;
    if (initialMode && Object.values(MODE).includes(initialMode)) {
        switchGridMode(initialMode, false);
    }
    goToGrid();
    updateSidebarState();
    requestAnimationFrame(() => document.getElementById('ccm-search')?.focus());
}

function closeManager() {
    closeColorPopover();
    document.getElementById('ccm-fs')?.classList.remove('ccm-open');
    state.editMode = false;
    state.tagEditorOpen = false;
    state.gridSelectMode = false;
    state.gridSelectedChars.clear();
    state.charGallery = null;
    state.charChats = null;
    state.selectedCard = null;
    state.lightboxItems = [];
    updateSidebarState();
}

function switchGridMode(mode, rerender = true) {
    state.gridMode = mode;
    const isPersona = mode === MODE.PERSONAS;
    if (mode !== MODE.CHARS) {
        state.gridSelectMode = false;
        state.gridSelectedChars.clear();
    }
    document.getElementById('ccm-mode-chars').classList.toggle('ccm-mode-active', mode === MODE.CHARS);
    document.getElementById('ccm-mode-groups').classList.toggle('ccm-mode-active', mode === MODE.GROUPS);
    document.getElementById('ccm-mode-switch').style.display = isPersona ? 'none' : '';
    document.getElementById('ccm-persona-heading').style.display = isPersona ? '' : 'none';
    document.getElementById('ccm-grid-logo').textContent = isPersona ? '🎭' : '📚';
    document.getElementById('ccm-filter-lore').style.display = mode === MODE.CHARS ? '' : 'none';
    document.getElementById('ccm-filter-tags-btn').style.display = mode === MODE.CHARS ? '' : 'none';
    document.getElementById('ccm-filter-fav').style.display = mode === MODE.CHARS ? '' : 'none';
    document.getElementById('ccm-grid-select-btn').style.display = mode === MODE.CHARS ? '' : 'none';
    document.getElementById('ccm-btn-import').style.display = mode === MODE.CHARS ? '' : 'none';
    document.getElementById('ccm-btn-create').style.display = '';
    document.getElementById('ccm-btn-create').textContent = isPersona ? '+ New Persona' : (mode === MODE.GROUPS ? '+ New Group' : '+ New');
    updateGridBulkBar();
    if (rerender) {
        renderTagbar();
        renderGrid();
    }
}

function showView(viewId) {
    for (const id of ['ccm-view-grid', 'ccm-view-detail', 'ccm-view-persona']) {
        document.getElementById(id)?.classList.toggle('ccm-view-active', id === viewId);
    }
}

function goToGrid() {
    state.currentView = VIEW.GRID;
    state.editMode = false;
    state.tagEditorOpen = false;
    showView('ccm-view-grid');
    renderTagbar();
    renderGrid();
}

async function goToDetail(char, { edit = false } = {}) {
    buildContainer();
    state.selectedChar = char;
    state.selectedCard = await invoke('get_character', { fileName: char.file_name });
    state.currentView = VIEW.DETAIL;
    state.currentTab = edit ? TAB.INFO : TAB.CHATS;
    state.editMode = Boolean(edit);
    state.tagEditorOpen = Boolean(edit);
    state.detailChatSelectMode = false;
    state.detailSelectedChats.clear();
    state.charChats = null;
    state.charGallery = null;

    showView('ccm-view-detail');
    renderDetailView();

    const [chats, gallery] = await Promise.all([
        invoke('list_chats', { characterFile: char.file_name }),
        invoke('get_character_gallery', { fileName: char.file_name }),
    ]);
    if (state.currentView !== VIEW.DETAIL || state.selectedChar?.file_name !== char.file_name) return;
    state.charChats = chats;
    state.charGallery = gallery;
    renderDetailTabs();
    renderDetailTabPanel();
}

function goToPersonaDetail(avatarId) {
    state.selectedPersonaId = avatarId;
    state.currentView = VIEW.PERSONA_DETAIL;
    showView('ccm-view-persona');
    renderPersonaDetail();
}

function applyCols() {
    const g = document.getElementById('ccm-grid');
    const cols = getPrefs().columns || 4;
    if (g) {
        g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
        g.classList.toggle('ccm-grid-dense', cols >= 7);
        g.classList.toggle('ccm-grid-ultra', cols >= 10);
    }
    const l = document.getElementById('ccm-cols-n');
    if (l) l.textContent = String(cols);
}

function updateGridBulkBar() {
    const selectBtn = document.getElementById('ccm-grid-select-btn');
    const bar = document.getElementById('ccm-grid-bulkbar');
    if (selectBtn) selectBtn.classList.toggle('ccm-toggle-on', state.gridSelectMode);
    if (!bar) return;
    if (!state.gridSelectMode || state.gridMode !== MODE.CHARS) {
        bar.style.display = 'none';
        return;
    }
    bar.style.display = '';
    const count = state.gridSelectedChars.size;
    document.getElementById('ccm-bulk-count').textContent = `${count} selected`;
    const delBtn = document.getElementById('ccm-bulk-del');
    const tagBtn = document.getElementById('ccm-bulk-tag');
    delBtn.disabled = count === 0;
    delBtn.textContent = count > 0 ? `🗑️ Delete (${count})` : '🗑️ Delete Selected';
    tagBtn.disabled = count === 0;
}

function renderTagbar() {
    const bar = document.getElementById('ccm-tagbar');
    const toggleBtn = document.getElementById('ccm-filter-tags-btn');
    if (!bar) return;
    if (state.gridMode !== MODE.CHARS) {
        bar.style.display = 'none';
        return;
    }

    const tags = state.uiState.tags || [];
    const counts = new Map();
    for (const ch of state.characters) {
        for (const id of state.uiState.tag_map?.[ch.file_name] || []) {
            counts.set(id, (counts.get(id) || 0) + 1);
        }
    }
    const selected = tags.filter(t => getTagState(t) === TAG_STATE.SELECTED);
    const excluded = tags.filter(t => getTagState(t) === TAG_STATE.EXCLUDED);
    const hasFilters = selected.length > 0 || excluded.length > 0;

    toggleBtn.classList.toggle('ccm-toggle-on', Boolean(getPrefs().show_tag_bar || hasFilters));
    toggleBtn.classList.toggle('ccm-toggle-has-exc', excluded.length > 0);
    toggleBtn.textContent = hasFilters
        ? `🏷️ Tags · ${[selected.length ? `${selected.length} ✓` : '', excluded.length ? `${excluded.length} ✕` : ''].filter(Boolean).join(' · ')}`
        : `🏷️ Tags (${tags.length})`;

    if (!getPrefs().show_tag_bar && !hasFilters) {
        bar.style.display = 'none';
        return;
    }
    bar.style.display = '';
    const frag = document.createDocumentFragment();

    const manageBtn = document.createElement('button');
    manageBtn.type = 'button';
    manageBtn.className = 'ccm-chip ccm-chip-manage';
    manageBtn.textContent = '⚙️ Manage Tags';
    manageBtn.addEventListener('click', () => showTagManagerDialog());
    frag.appendChild(manageBtn);

    if (hasFilters) {
        const clr = document.createElement('button');
        clr.type = 'button';
        clr.className = 'ccm-chip ccm-chip-clear';
        clr.textContent = `✕ Clear (${selected.length + excluded.length})`;
        clr.addEventListener('click', clearAllTagStates);
        frag.appendChild(clr);
    } else if (tags.length) {
        const allChip = document.createElement('span');
        allChip.className = 'ccm-chip ccm-chip-on ccm-chip-static';
        allChip.textContent = 'All';
        frag.appendChild(allChip);
    }

    for (const t of tags) {
        const st = getTagState(t);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ccm-chip' + (st === TAG_STATE.SELECTED ? ' ccm-chip-inc' : st === TAG_STATE.EXCLUDED ? ' ccm-chip-exc' : '');
        if (t.color) b.style.setProperty('--chip-bg', t.color);
        if (t.color2) b.style.setProperty('--chip-fg', t.color2);
        if (t.border_color) b.style.setProperty('--chip-bd', t.border_color);
        b.style.setProperty('--chip-h', tagHue(t.name));
        const mark = st === TAG_STATE.SELECTED ? '<span class="ccm-chip-mark">✓</span>' : st === TAG_STATE.EXCLUDED ? '<span class="ccm-chip-mark">✕</span>' : '';
        b.innerHTML = `${mark}<span class="ccm-chip-lbl">${esc(t.name)}</span><span class="ccm-chip-n">${counts.get(t.id) || 0}</span>`;
        b.addEventListener('click', () => cycleTagState(t.id, false));
        b.addEventListener('contextmenu', (e) => { e.preventDefault(); cycleTagState(t.id, true); });
        frag.appendChild(b);
    }

    bar.replaceChildren(frag);
}

function renderGrid() {
    const grid = document.getElementById('ccm-grid');
    if (!grid) return;
    const q = document.getElementById('ccm-search')?.value ?? '';
    const prefs = getPrefs();

    if (state.gridMode === MODE.GROUPS) {
        let groups = [...(state.groups || [])];
        if (q) {
            const lq = q.toLowerCase();
            groups = groups.filter(g => g.name.toLowerCase().includes(lq) || g.scenario_override?.toLowerCase().includes(lq));
        }
        document.getElementById('ccm-grid-count').textContent = String(groups.length);
        if (!groups.length) {
            grid.innerHTML = `<div class="ccm-empty"><p>No Group Chats yet</p><p class="ccm-muted">Click <strong>+ New Group</strong> above to gather characters and personas into a scene.</p></div>`;
            return;
        }
        const frag = document.createDocumentFragment();
        for (const grp of groups) {
            const members = (grp.members || []).map(mf => state.characters.find(c => c.file_name === mf)).filter(Boolean);
            const isActive = state.activeGroup?.id === grp.id;
            const thumbs = members.slice(0, 4).map(m => `<img src="${m.avatar_data_url}" alt="${esc(m.name)}" loading="lazy" decoding="async" />`).join('');
            const card = document.createElement('article');
            card.className = 'ccm-card ccm-group-card' + (isActive ? ' ccm-card-active' : '');
            card.tabIndex = 0;
            card.dataset.groupid = grp.id;
            card.innerHTML = `
                <div class="ccm-card-img-w">
                    <div class="ccm-group-stack">${thumbs || ''}</div>
                    <div class="ccm-card-grad"></div>
                    ${isActive ? '<span class="ccm-badge">Active</span>' : ''}
                    <div class="ccm-card-actions">
                        <button class="ccm-card-act ccm-card-quick-edit" title="Edit group">✎</button>
                        <button class="ccm-card-act ccm-card-act-del ccm-card-quick-del" title="Delete group">🗑️</button>
                    </div>
                </div>
                <div class="ccm-card-info">
                    <h3 class="ccm-card-name">${esc(grp.name)}</h3>
                    <p class="ccm-card-desc">${esc(members.map(m => m.name).join(', ') || 'No members')} · ${esc(grp.activation_strategy || 'natural')}</p>
                </div>
            `;
            frag.appendChild(card);
        }
        grid.replaceChildren(frag);
        return;
    }

    if (state.gridMode === MODE.PERSONAS) {
        let list = [...state.personas];
        if (q) {
            const lq = q.toLowerCase();
            list = list.filter(p => p.name.toLowerCase().includes(lq) || p.title.toLowerCase().includes(lq) || p.description.toLowerCase().includes(lq));
        }
        document.getElementById('ccm-persona-count').textContent = String(list.length);
        if (!list.length) {
            grid.innerHTML = `<div class="ccm-empty"><p>No personas</p></div>`;
            return;
        }
        const compact = (prefs.columns || 4) >= 10;
        const frag = document.createDocumentFragment();
        for (const p of list) {
            const customColor = getPersonaColorOverride(p.avatar_id);
            const desc = (!compact && prefs.show_desc) ? truncate(p.description, 100) : '';
            const card = document.createElement('article');
            card.className = 'ccm-card' + (p.is_active ? ' ccm-card-active' : '') + (prefs.overlay_style ? ' ccm-card-ov' : '');
            card.tabIndex = 0;
            card.dataset.personaid = p.avatar_id;
            card.innerHTML = `
                <div class="ccm-card-img-w">
                    <img class="ccm-card-img" src="${p.avatar_data_url}" alt="${esc(p.name)}" loading="lazy" draggable="false" />
                    <div class="ccm-card-grad"></div>
                    ${p.is_active ? '<span class="ccm-badge">Active</span>' : ''}
                    ${p.is_default ? '<span class="ccm-badge-lore" title="Default Persona">★</span>' : ''}
                    ${customColor ? `<span class="ccm-badge-color" style="background:${esc(customColor)}"></span>` : ''}
                    ${!p.is_active ? `<button class="ccm-card-use">Use</button>` : ''}
                </div>
                <div class="ccm-card-info">
                    <h3 class="ccm-card-name">${esc(p.name)}</h3>
                    ${p.title ? `<span class="ccm-card-subtitle">${esc(p.title)}</span>` : ''}
                    ${desc ? `<p class="ccm-card-desc">${esc(desc)}</p>` : ''}
                </div>
            `;
            frag.appendChild(card);
        }
        grid.replaceChildren(frag);
        return;
    }

    const tagById = buildTagLookup();
    const chars = filteredChars(sorted(state.characters), q, tagById);
    const total = state.characters.length;
    document.getElementById('ccm-grid-count').textContent = chars.length !== total ? `${chars.length} / ${total}` : `${chars.length}`;

    if (!chars.length) {
        grid.innerHTML = `<div class="ccm-empty"><p>No matches</p></div>`;
        return;
    }

        const compactMeta = (prefs.columns || 4) >= 10;
    const frag = document.createDocumentFragment();
    for (const char of chars) {
        const isActive = state.activeChar?.file_name === char.file_name;
        const isSel = state.gridSelectMode && state.gridSelectedChars.has(char.file_name);
        const tags = compactMeta ? [] : getCharTags(char, tagById).slice(0, 3);
        const rawDesc = char.description || char.personality || char.first_mes || '';
        const showDesc = prefs.show_desc !== false;
        const desc = (!compactMeta && showDesc)
            ? truncate(cleanCardPreview(substituteCardMacros(rawDesc, char.name)), 105)
            : '';
        const card = document.createElement('article');
        card.className = 'ccm-card'
            + (isActive ? ' ccm-card-active' : '')
            + (isSel ? ' ccm-card-selected' : '')
            + (prefs.overlay_style ? ' ccm-card-ov' : '');
        card.tabIndex = 0;
        card.dataset.file = char.file_name;
        card.innerHTML = `
            <div class="ccm-card-img-w">
                <img class="ccm-card-img" src="${char.avatar_data_url}" alt="${esc(char.name)}" loading="lazy" decoding="async" draggable="false" />
                <div class="ccm-card-grad"></div>
                ${isActive ? '<span class="ccm-badge">Active</span>' : ''}
                ${(char.has_lorebook || char.linked_world) ? '<span class="ccm-badge-lore" title="Has Lorebook">📖</span>' : ''}
                ${state.gridSelectMode
                    ? `<span class="ccm-select-check ${isSel ? 'ccm-select-checked' : ''}">${isSel ? '✓' : ''}</span>`
                    : `<div class="ccm-card-actions">
                           <button class="ccm-card-fav ${char.fav ? 'ccm-fav-on' : ''}" title="${char.fav ? 'Unfavorite' : 'Favorite'}">★</button>
                           <button class="ccm-card-act ccm-card-quick-edit" title="Edit character">✎</button>
                           <button class="ccm-card-act ccm-card-act-del ccm-card-quick-del" title="Delete character">🗑️</button>
                       </div>`}
            </div>
            <div class="ccm-card-info">
                <h3 class="ccm-card-name">${esc(char.name)}</h3>
                ${desc ? `<p class="ccm-card-desc">${esc(desc)}</p>` : ''}
                ${tags.length ? `<div class="ccm-card-tags">${tags.map(t => `<span class="ccm-tag" style="${tagStyleAttr(t)}">${esc(t.name)}</span>`).join('')}</div>` : ''}
            </div>
        `;
        frag.appendChild(card);
    }
    grid.replaceChildren(frag);
}

// ─── Detail View ─────────────────────────────────────────────────

function renderDetailView() {
    if (!state.selectedChar || !state.selectedCard) return;
    const char = state.selectedChar;
    document.getElementById('ccm-detail-name').textContent = char.name;
    document.getElementById('ccm-detail-meta').textContent =
        [char.creator ? `by ${char.creator}` : '', char.character_version ? `v${char.character_version}` : '', `${char.spec.toUpperCase()}`].filter(Boolean).join(' · ');

    renderDetailLeft();
    renderDetailTabs();
    renderDetailTabPanel();
}

function renderDetailLeft() {
    const left = document.getElementById('ccm-detail-left');
    const char = state.selectedChar;
    const assigned = getCharTags(char);
    const bgFile = getCharacterBackground(char.file_name);

    left.innerHTML = `
        <div class="ccm-pv-hero">
            <img class="ccm-pv-img" src="${char.avatar_data_url}" alt="${esc(char.name)}" draggable="false" />
            <button id="ccm-pv-change-img" class="ccm-pv-img-btn">🖼️ Change Image</button>
        </div>
        <div class="ccm-pv-sidebar-body">
            <div class="ccm-pv-cta-row">
                <button id="ccm-pv-newchat" class="ccm-btn-primary">+ New Chat</button>
                <button id="ccm-pv-fav" class="ccm-btn-secondary ${char.fav ? 'ccm-fav-btn-on' : ''}">
                    ${char.fav ? '★ Favorited' : '☆ Favorite'}
                </button>
            </div>
            <button id="ccm-pv-edit" class="ccm-btn-secondary ccm-btn-wide ${state.editMode ? 'ccm-btn-editing' : ''}">
                ${state.editMode ? '✎ Editing Card (Click to Cancel)' : '✎ Edit Card & Greetings'}
            </button>

            <div class="ccm-pv-tagblock">
                <div class="ccm-pv-taghead">
                    <span class="ccm-pv-label">Tags</span>
                    <div style="display:flex;gap:6px">
                        <button id="ccm-tag-colors-btn" class="ccm-btn-xs">⚙️ Tag Colors</button>
                        <button id="ccm-tag-manage-btn" class="ccm-btn-xs">${state.tagEditorOpen ? 'Done' : '+ Edit Tags'}</button>
                    </div>
                </div>
                <div class="ccm-d-tags">
                    ${assigned.length
                        ? assigned.map(t => `
                            <span class="ccm-tag ccm-tag-lg" style="${tagStyleAttr(t)}">
                                ${esc(t.name)}
                                ${state.tagEditorOpen ? `<button class="ccm-tag-x" data-tid="${esc(t.id)}">×</button>` : ''}
                            </span>`).join('')
                        : '<span class="ccm-muted" style="font-size:0.8rem">No tags assigned</span>'}
                </div>
                ${state.tagEditorOpen ? `
                <div class="ccm-tag-picker">
                    <div class="ccm-tag-add-row">
                        <input id="ccm-tag-new-input" type="text" placeholder="Create or add tag…" />
                        <button id="ccm-tag-new-btn" class="ccm-btn-sm">Add</button>
                    </div>
                    <div class="ccm-tag-pool">
                        ${(state.uiState.tags || [])
                            .filter(t => !assigned.some(a => a.id === t.id))
                            .map(t => `<button class="ccm-chip ccm-tag-pick" data-tid="${esc(t.id)}" style="${tagStyleAttr(t)}">+ ${esc(t.name)}</button>`)
                            .join('')}
                    </div>
                </div>` : ''}
            </div>

            <div class="ccm-pv-colorblock">
                <div class="ccm-pv-taghead">
                    <span class="ccm-pv-label">💬 Dialogue Color</span>
                    <span id="ccm-dc-badge" class="ccm-dc-source"></span>
                </div>
                <div class="ccm-dc-preview">
                    <span class="ccm-muted">*glances over.*</span>
                    <q id="ccm-dc-quote">Like this in chat.</q>
                </div>
                <div class="ccm-dc-controls">
                    <button type="button" id="ccm-dc-picker" class="ccm-dc-swatch" title="Pick dialogue color"></button>
                    <input type="text" id="ccm-dc-hex" class="ccm-dc-hex" placeholder="#e18a24" maxlength="7" />
                    <button type="button" id="ccm-dc-auto" class="ccm-btn-xs">Auto</button>
                </div>
            </div>

            <div class="ccm-pv-colorblock">
                <div class="ccm-pv-taghead">
                    <span class="ccm-pv-label">🖼️ Chat Background</span>
                    <button id="ccm-pv-bg-pick" class="ccm-btn-xs">${bgFile ? 'Change' : 'Choose'}</button>
                </div>
                <div id="ccm-pv-bg-box">
                    <span class="ccm-muted" style="font-size:0.8rem">${bgFile ? esc(bgFile.replace(/\.[^/.]+$/, '')) : 'Using global background'}</span>
                </div>
            </div>
        </div>
    `;

    document.getElementById('ccm-pv-change-img').addEventListener('click', () => document.getElementById('ccm-file-avatar').click());
    document.getElementById('ccm-pv-newchat').addEventListener('click', () => onNewChat(char));
    document.getElementById('ccm-pv-fav').addEventListener('click', async () => {
        const updated = await invoke('set_character_favorite', { fileName: char.file_name, fav: !char.fav });
        Object.assign(char, updated);
        renderDetailLeft();
        showToast(char.fav ? 'Added to favorites ★' : 'Removed from favorites');
    });
    document.getElementById('ccm-pv-edit').addEventListener('click', () => {
        state.editMode = !state.editMode;
        if (state.editMode) {
            state.currentTab = TAB.INFO;
            state.tagEditorOpen = true;
        }
        renderDetailView();
    });
    document.getElementById('ccm-tag-colors-btn').addEventListener('click', () => showTagManagerDialog(() => renderDetailLeft()));
    document.getElementById('ccm-tag-manage-btn').addEventListener('click', () => {
        state.tagEditorOpen = !state.tagEditorOpen;
        renderDetailLeft();
    });
    left.querySelectorAll('.ccm-tag-x, .ccm-tag-pick').forEach(btn => {
        btn.addEventListener('click', () => { toggleTagOnChar(char, btn.dataset.tid); renderDetailLeft(); });
    });
    const newTagInp = document.getElementById('ccm-tag-new-input');
    const addNewTag = () => {
        if (newTagInp && createAndAssignTag(char, newTagInp.value)) renderDetailLeft();
    };
    document.getElementById('ccm-tag-new-btn')?.addEventListener('click', addNewTag);
    newTagInp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addNewTag(); } });
    document.getElementById('ccm-pv-bg-pick').addEventListener('click', () => openCharacterBackgroundPicker(char, () => renderDetailLeft()));

    if (bgFile) {
        fetchSystemBackgrounds().then(bgs => {
            const match = bgs.find(b => b.file_name === bgFile);
            const box = document.getElementById('ccm-pv-bg-box');
            if (match && box) {
                box.innerHTML = `<div class="ccm-pv-bg-preview"><img src="${match.data_url}" alt="${esc(bgFile)}" /><span>${esc(bgFile.replace(/\.[^/.]+$/, ''))}</span></div>`;
            }
        });
    }

    bindDialogueColorWidget({
        picker: document.getElementById('ccm-dc-picker'),
        hexInp: document.getElementById('ccm-dc-hex'),
        quote: document.getElementById('ccm-dc-quote'),
        badge: document.getElementById('ccm-dc-badge'),
        autoBtn: document.getElementById('ccm-dc-auto'),
        getOverride: () => getCharacterColorOverride(char.file_name),
        setOverride: (val) => setCharacterColorOverride(char.file_name, val),
        resolveColor: () => resolveCharacterDialogueColor(char.file_name),
    });
}

async function bindDialogueColorWidget({ picker, hexInp, quote, badge, autoBtn, getOverride, setOverride, resolveColor }) {
    if (!picker || !hexInp) return;
    let saveTimer = null;

    const refresh = async () => {
        const override = getOverride();
        const resolved = (await resolveColor()) || getPrefs().dialogue_static_color || '#e18a24';
        picker.style.backgroundColor = resolved;
        picker.dataset.hex = resolved;
        hexInp.value = override || resolved;
        quote.style.color = resolved;
        badge.textContent = override ? 'Custom' : (getPrefs().dialogue_color_mode === COLOR_MODE.DISABLED ? 'Disabled' : 'Auto');
        badge.classList.toggle('ccm-dc-custom', Boolean(override));
        autoBtn.style.display = override ? '' : 'none';
    };
    await refresh();

    const previewColor = (clean) => {
        picker.style.backgroundColor = clean;
        picker.dataset.hex = clean;
        quote.style.color = clean;
        hexInp.value = clean;
        badge.textContent = 'Custom';
        badge.classList.add('ccm-dc-custom');
        autoBtn.style.display = '';
    };

    const applyColor = async (raw) => {
        const clean = normalizeHex(raw);
        if (!clean) return;
        setOverride(clean);
        previewColor(clean);
        await persistUiState();
        await updateDialogueStyles();
        await refresh();
    };

    picker.addEventListener('click', (e) => {
        e.stopPropagation();
        const current = picker.dataset.hex || normalizeHex(hexInp.value) || '#e18a24';
        openColorPopover(picker, current, {
            onInput: (hex) => {
                previewColor(hex);
                setOverride(hex);
                clearTimeout(saveTimer);
                saveTimer = setTimeout(() => {
                    persistUiState();
                    updateDialogueStyles();
                }, 140);
            },
            onCommit: (hex) => {
                clearTimeout(saveTimer);
                applyColor(hex);
            },
        });
    });

    hexInp.addEventListener('input', (e) => {
        const clean = normalizeHex(e.target.value);
        if (clean) {
            previewColor(clean);
            setOverride(clean);
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                persistUiState();
                updateDialogueStyles();
            }, 220);
        }
    });
    hexInp.addEventListener('change', (e) => {
        const clean = normalizeHex(e.target.value);
        if (clean) applyColor(clean);
        else if (!e.target.value.trim()) { setOverride(null); persistUiState(); updateDialogueStyles(); refresh(); }
        else refresh();
    });
    autoBtn.addEventListener('click', async () => {
        closeColorPopover();
        setOverride(null);
        await persistUiState();
        await updateDialogueStyles();
        await refresh();
        showToast('Dialogue color reset to Auto');
    });
}

function renderDetailTabs() {
    const tabsEl = document.getElementById('ccm-detail-tabs');
    if (!tabsEl || !state.selectedChar) return;
    const chatCount = Array.isArray(state.charChats) ? state.charChats.length : '…';
    const galleryCount = Array.isArray(state.charGallery) ? state.charGallery.length : '…';
    const loreCount = state.selectedCard?.data?.character_book?.entries?.length || 0;
    const tabs = [
        { id: TAB.CHATS, label: `💬 Chats (${chatCount})` },
        { id: TAB.INFO, label: `📄 Card & Greetings` },
        { id: TAB.GALLERY, label: `🖼️ Gallery (${galleryCount})` },
    ];
    if (loreCount > 0 || state.selectedChar.linked_world) {
        tabs.push({ id: TAB.LORE, label: `📖 Lorebook (${loreCount || 'Linked'})` });
    }
    tabsEl.innerHTML = tabs.map(t => `
        <button class="ccm-tab ${state.currentTab === t.id ? 'ccm-tab-active' : ''}" data-tab="${t.id}">${t.label}</button>
    `).join('');
    tabsEl.querySelectorAll('.ccm-tab').forEach(btn => {
        btn.addEventListener('click', () => {
            state.currentTab = btn.dataset.tab;
            renderDetailTabs();
            renderDetailTabPanel();
        });
    });
}

function renderDetailTabPanel() {
    const panel = document.getElementById('ccm-detail-panel');
    if (!panel || !state.selectedChar) return;
    if (state.currentTab === TAB.CHATS) renderChatsTab(panel);
    else if (state.currentTab === TAB.INFO) renderInfoTab(panel);
    else if (state.currentTab === TAB.GALLERY) renderGalleryTab(panel);
    else if (state.currentTab === TAB.LORE) renderLoreTab(panel);
}

function renderChatsTab(panel) {
    const char = state.selectedChar;
    const cardData = state.selectedCard?.data || {};
    const altGreetings = cardData.alternate_greetings || [];
    const loreCount = cardData.character_book?.entries?.length || 0;
    const linkedWorld = char.linked_world;

    let chatsHtml = '';
    if (state.charChats === null) {
        chatsHtml = '<div class="ccm-loading">Loading chat history…</div>';
    } else if (!state.charChats.length) {
        chatsHtml = `<div class="ccm-empty-box"><p>No saved chats</p></div>`;
    } else {
        chatsHtml = `<div class="ccm-chat-list">
            ${state.charChats.map(chat => {
                const fn = chat.file_name;
                const clean = stripJsonl(fn);
                const isCur = state.activeChar?.file_name === char.file_name && state.activeChatFile === fn;
                const checked = state.detailSelectedChats.has(fn);
                return `
                <div class="ccm-chat-row ${isCur ? 'ccm-chat-current' : ''} ${checked ? 'ccm-mm-chatrow-sel' : ''}" data-file="${esc(fn)}">
                    ${state.detailChatSelectMode ? `<input type="checkbox" class="ccm-mm-cb ccm-det-cb" ${checked ? 'checked' : ''} />` : ''}
                    <div class="ccm-chat-info">
                        <div class="ccm-chat-meta">
                            <span class="ccm-chat-title">${esc(clean)}</span>
                            ${isCur ? '<span class="ccm-pill ccm-pill-green">Active</span>' : ''}
                            <span class="ccm-chat-date">${formatDate(chat.last_mes)}</span>
                            <span class="ccm-muted">· ${chat.message_count} msgs</span>
                        </div>
                        <p class="ccm-chat-preview">${esc(truncate(substituteCardMacros(chat.preview || 'No messages yet', char.name), 140))}</p>
                    </div>
                    ${!state.detailChatSelectMode ? `
                    <div class="ccm-chat-actions">
                        <button class="ccm-btn-sm ccm-btn-continue">Continue</button>
                        <button class="ccm-btn-sm ccm-btn-rename" title="Rename">✎</button>
                        <button class="ccm-btn-sm ccm-btn-delete" title="Delete">🗑️</button>
                    </div>` : ''}
                </div>`;
            }).join('')}
        </div>`;
    }

    const hasChats = Array.isArray(state.charChats) && state.charChats.length > 0;
    panel.innerHTML = `
        ${(loreCount > 0 || linkedWorld) ? `
        <div class="ccm-lore-strip ${linkedWorld ? 'ccm-lore-on' : ''}">
            <span>📖</span>
            <div class="ccm-lore-strip-text">
                <strong>${linkedWorld ? `Lorebook Active: ${esc(linkedWorld)}` : `Embedded Lorebook Available (${loreCount} entries)`}</strong>
                <span class="ccm-muted">${linkedWorld ? 'Imported into worlds/ and active during chat.' : 'Not yet imported to worlds/.'}</span>
            </div>
            <button id="ccm-strip-lore-btn" class="ccm-btn-sm">${linkedWorld ? 'Inspect' : 'Enable Now'}</button>
        </div>` : ''}

        <div class="ccm-section-header">
            <h3>Saved Chats</h3>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                ${hasChats ? `
                    <button id="ccm-det-sel-toggle" class="ccm-toggle-pill ${state.detailChatSelectMode ? 'ccm-toggle-on' : ''}">☑️ ${state.detailChatSelectMode ? 'Done' : 'Select'}</button>
                    ${state.detailChatSelectMode ? `
                        <button id="ccm-det-sel-all" class="ccm-btn-ghost">All</button>
                        <button id="ccm-det-del-sel" class="ccm-btn-danger ccm-btn-sm-pad" ${state.detailSelectedChats.size === 0 ? 'disabled' : ''}>🗑️ Delete (${state.detailSelectedChats.size})</button>
                    ` : ''}
                ` : ''}
                <button id="ccm-tab-newchat" class="ccm-btn-accent">+ New Chat</button>
            </div>
        </div>
        ${chatsHtml}

        ${(char.first_mes || altGreetings.length) ? `
        <div class="ccm-greeting-glance">
            <div class="ccm-section-header">
                <h3>Greeting Preview</h3>
                <button id="ccm-glance-edit-greeting" class="ccm-btn-sm">✎ Edit Greeting</button>
            </div>
            <div class="ccm-greeting-box">${esc(truncate(char.first_mes || '', 450)) || '<em class="ccm-muted">No initial greeting set.</em>'}</div>
            ${altGreetings.length ? `<p class="ccm-muted" style="margin-top:8px">+ ${altGreetings.length} alternate greeting${altGreetings.length > 1 ? 's' : ''} in Card &amp; Greetings tab</p>` : ''}
        </div>` : ''}
    `;

    document.getElementById('ccm-tab-newchat')?.addEventListener('click', () => onNewChat(char));
    document.getElementById('ccm-det-sel-toggle')?.addEventListener('click', () => {
        state.detailChatSelectMode = !state.detailChatSelectMode;
        if (!state.detailChatSelectMode) state.detailSelectedChats.clear();
        renderDetailTabPanel();
    });
    document.getElementById('ccm-det-sel-all')?.addEventListener('click', () => {
        state.charChats.forEach(c => state.detailSelectedChats.add(c.file_name));
        renderDetailTabPanel();
    });
    document.getElementById('ccm-det-del-sel')?.addEventListener('click', async () => {
        const items = Array.from(state.detailSelectedChats).map(file_name => ({ character_file: char.file_name, file_name }));
        await invoke('delete_multiple_chats', { items });
        state.detailSelectedChats.clear();
        state.detailChatSelectMode = false;
        showToast(`Deleted ${items.length} chat(s) ✓`);
        state.charChats = await invoke('list_chats', { characterFile: char.file_name });
        renderDetailTabs();
        renderDetailTabPanel();
    });
    document.getElementById('ccm-glance-edit-greeting')?.addEventListener('click', () => {
        state.currentTab = TAB.INFO;
        state.editMode = true;
        renderDetailView();
    });
    document.getElementById('ccm-strip-lore-btn')?.addEventListener('click', async () => {
        if (linkedWorld) {
            state.currentTab = TAB.LORE;
            renderDetailTabs();
            renderDetailTabPanel();
        } else {
            const updated = await invoke('import_character_lorebook', { fileName: char.file_name, enable: true });
            Object.assign(char, updated);
            state.selectedCard = await invoke('get_character', { fileName: char.file_name });
            showToast('Lorebook imported to worlds/ ✓');
            renderDetailTabs();
            renderDetailTabPanel();
        }
    });

    panel.querySelectorAll('.ccm-chat-row').forEach(row => {
        const fn = row.dataset.file;
        if (state.detailChatSelectMode) {
            const cb = row.querySelector('.ccm-det-cb');
            row.addEventListener('click', (e) => {
                if (e.target !== cb) cb.checked = !cb.checked;
                if (cb.checked) state.detailSelectedChats.add(fn);
                else state.detailSelectedChats.delete(fn);
                row.classList.toggle('ccm-mm-chatrow-sel', cb.checked);
                const delBtn = document.getElementById('ccm-det-del-sel');
                delBtn.textContent = `🗑️ Delete (${state.detailSelectedChats.size})`;
                delBtn.disabled = state.detailSelectedChats.size === 0;
            });
            return;
        }
        row.querySelector('.ccm-btn-continue').addEventListener('click', (e) => {
            e.stopPropagation();
            openChatSession(char.file_name, fn);
        });
        row.querySelector('.ccm-btn-rename').addEventListener('click', (e) => {
            e.stopPropagation();
            showRenameChatDialog(fn, char);
        });
        row.querySelector('.ccm-btn-delete').addEventListener('click', (e) => {
            e.stopPropagation();
            showDeleteChatDialog(fn, char);
        });
    });
}

function renderInfoTab(panel) {
    const d = state.selectedCard.data;
    const altGreetings = d.alternate_greetings || [];
    const fields = [
        { key: 'name', label: 'Name', val: d.name || '', single: true },
        { key: 'first_mes', label: 'First Message (Greeting)', val: d.first_mes || '' },
        { key: 'description', label: 'Description', val: d.description || '' },
        { key: 'personality', label: 'Personality', val: d.personality || '' },
        { key: 'scenario', label: 'Scenario', val: d.scenario || '' },
        { key: 'mes_example', label: 'Example Dialogue', val: d.mes_example || '' },
        { key: 'system_prompt', label: 'System Prompt', val: d.system_prompt || '' },
        { key: 'post_history_instructions', label: 'Post-History Instructions', val: d.post_history_instructions || '' },
        { key: 'creator_notes', label: 'Creator Notes', val: d.creator_notes || '' },
    ];
    const visible = state.editMode ? fields : fields.filter(f => f.val);

    panel.innerHTML = `
        ${state.editMode ? `
        <div class="ccm-edit-banner">
            <span>✎ <strong>Edit Mode</strong></span>
            <div class="ccm-edit-banner-btns">
                <button id="ccm-save-btn" class="ccm-btn-primary">Save Changes</button>
                <button id="ccm-cancel-btn" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>` : ''}
        <div class="ccm-fields">
            ${visible.map(f => `
            <div class="ccm-field" data-key="${f.key}">
                <div class="ccm-field-header"><span class="ccm-field-label">${f.label}</span></div>
                <div class="ccm-field-body">
                    ${state.editMode
                        ? (f.single ? `<input type="text" class="ccm-field-input" value="${esc(f.val)}" />` : `<textarea class="ccm-field-edit">${esc(f.val)}</textarea>`)
                        : `<p class="ccm-field-text">${esc(substituteCardMacros(f.val, state.selectedChar.name))}</p>`}
                </div>
            </div>`).join('')}
        </div>
        <div class="ccm-alt-section">
            <div class="ccm-section-header">
                <h3>Alternate Greetings (${altGreetings.length})</h3>
                ${state.editMode ? `<button id="ccm-add-alt-greeting" class="ccm-btn-sm">+ Add Greeting</button>` : ''}
            </div>
            <div id="ccm-alt-list" class="ccm-alt-list">
                ${altGreetings.length
                    ? altGreetings.map((g, i) => `
                        <div class="ccm-alt-card">
                            <div class="ccm-alt-card-head">
                                <span class="ccm-alt-num">Greeting #${i + 1}</span>
                                ${state.editMode ? `<button class="ccm-btn-sm ccm-btn-delete ccm-alt-del">✕</button>` : ''}
                            </div>
                            ${state.editMode ? `<textarea class="ccm-field-edit ccm-alt-textarea">${esc(g)}</textarea>` : `<p class="ccm-field-text">${esc(substituteCardMacros(g, state.selectedChar.name))}</p>`}
                        </div>`).join('')
                    : '<p class="ccm-muted">No alternate greetings defined.</p>'}
            </div>
        </div>
    `;

    if (state.editMode) {
        document.getElementById('ccm-save-btn').addEventListener('click', saveCardEdits);
        document.getElementById('ccm-cancel-btn').addEventListener('click', () => { state.editMode = false; renderDetailView(); });
        document.getElementById('ccm-add-alt-greeting').addEventListener('click', () => {
            const list = document.getElementById('ccm-alt-list');
            list.querySelector('p.ccm-muted')?.remove();
            const i = list.querySelectorAll('.ccm-alt-card').length;
            const div = document.createElement('div');
            div.className = 'ccm-alt-card';
            div.innerHTML = `
                <div class="ccm-alt-card-head"><span class="ccm-alt-num">Greeting #${i + 1}</span><button class="ccm-btn-sm ccm-btn-delete ccm-alt-del">✕</button></div>
                <textarea class="ccm-field-edit ccm-alt-textarea" placeholder="Write alternate greeting…"></textarea>
            `;
            div.querySelector('.ccm-alt-del').addEventListener('click', () => div.remove());
            list.appendChild(div);
        });
        panel.querySelectorAll('.ccm-alt-del').forEach(btn => btn.addEventListener('click', () => btn.closest('.ccm-alt-card')?.remove()));
    }
}

async function saveCardEdits() {
    const updated = structuredClone(state.selectedCard);
    document.querySelectorAll('#ccm-detail-panel .ccm-field').forEach(f => {
        const inp = f.querySelector('.ccm-field-input, .ccm-field-edit');
        if (inp) updated.data[f.dataset.key] = inp.value;
    });
    updated.data.alternate_greetings = [...document.querySelectorAll('.ccm-alt-textarea')].map(el => el.value);

    const summary = await invoke('save_character_card', {
        fileName: state.selectedChar.file_name,
        card: updated,
    });
    state.selectedCard = updated;
    state.selectedChar = summary;
    state.editMode = false;
    await refreshCharacters();
    showToast('Saved changes to PNG card ✓');
    renderDetailView();
}

function renderGalleryTab(panel) {
    if (state.charGallery === null) {
        panel.innerHTML = '<div class="ccm-loading">Checking character gallery…</div>';
        return;
    }
    const items = state.charGallery || [];
    panel.innerHTML = `
        <div class="ccm-gallery-head">
            <h3 style="margin:0">Character Gallery (${items.length})</h3>
            <div>
                <button type="button" id="ccm-gal-upload" class="ccm-btn-sm">+ Upload Image</button>
                <input type="file" id="ccm-gal-file" accept="image/*" multiple hidden />
            </div>
        </div>
        ${items.length ? `
        <div class="ccm-gallery-grid">
            ${items.map((item, i) => `
                <div class="ccm-gallery-item" data-idx="${i}" title="${esc(item.title)}">
                    <button type="button" class="ccm-gal-del" data-title="${esc(item.title)}" title="Delete image">✕</button>
                    ${item.is_video ? `<video src="${esc(item.src)}" muted preload="metadata"></video><span class="ccm-gal-vid-badge">▶</span>` : `<img src="${esc(item.src)}" alt="${esc(item.title)}" loading="lazy" />`}
                </div>
            `).join('')}
        </div>` : '<div class="ccm-empty-box"><p>No gallery images yet — upload images above.</p></div>'}
    `;

    const fileInput = document.getElementById('ccm-gal-file');
    document.getElementById('ccm-gal-upload')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length || !state.selectedChar) return;
        for (const f of files) {
            try {
                const bytes = [...new Uint8Array(await f.arrayBuffer())];
                await invoke('upload_character_gallery_image', {
                    fileName: state.selectedChar.file_name,
                    imageName: f.name,
                    bytes,
                });
            } catch (err) {
                showToast(`Upload failed: ${err}`, true);
            }
        }
        state.charGallery = await invoke('get_character_gallery', { fileName: state.selectedChar.file_name });
        renderDetailTabs();
        renderGalleryTab(panel);
        showToast('Gallery updated ✓');
    });

    panel.querySelectorAll('.ccm-gal-del').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!state.selectedChar) return;
            try {
                await invoke('delete_character_gallery_image', {
                    fileName: state.selectedChar.file_name,
                    imageName: btn.dataset.title,
                });
                state.charGallery = await invoke('get_character_gallery', { fileName: state.selectedChar.file_name });
                renderDetailTabs();
                renderGalleryTab(panel);
                showToast('Image deleted');
            } catch (err) {
                showToast(`Delete failed: ${err}`, true);
            }
        });
    });

    panel.querySelectorAll('.ccm-gallery-item').forEach(el => {
        el.addEventListener('click', () => openLightbox(state.charGallery, Number(el.dataset.idx)));
    });
}

function renderLoreTab(panel) {
    const char = state.selectedChar;
    const book = state.selectedCard?.data?.character_book;
    const linkedWorld = char.linked_world;
    const entries = book?.entries || [];

    panel.innerHTML = `
        <div class="ccm-lore-header-card">
            <div>
                <h3>${esc(book?.name || linkedWorld || `${char.name}'s Lorebook`)}</h3>
                <p class="ccm-muted">Status: <strong style="color:${linkedWorld ? 'var(--ccm-green)' : 'var(--ccm-muted)'}">${linkedWorld ? `Linked (${esc(linkedWorld)})` : 'Embedded Only'}</strong> · ${entries.length} entries</p>
            </div>
            ${book ? `<button id="ccm-lore-toggle-btn" class="${linkedWorld ? 'ccm-btn-secondary' : 'ccm-btn-primary'}">${linkedWorld ? 'Unlink World' : 'Import to Worlds & Enable'}</button>` : ''}
        </div>
        <div class="ccm-lore-entries">
            ${entries.map((e, i) => `
                <div class="ccm-lore-entry ${e.enabled !== false ? '' : 'ccm-lore-entry-off'}">
                    <div class="ccm-lore-entry-head">
                        <strong>${esc(e.comment || e.name || `Entry #${i + 1}`)}</strong>
                        ${e.keys?.length ? `<span class="ccm-lore-keys">${esc(e.keys.join(', '))}</span>` : ''}
                    </div>
                    <p class="ccm-lore-content">${esc(e.content || '')}</p>
                </div>
            `).join('')}
        </div>
    `;

    document.getElementById('ccm-lore-toggle-btn')?.addEventListener('click', async () => {
        const updated = await invoke('import_character_lorebook', { fileName: char.file_name, enable: !linkedWorld });
        Object.assign(char, updated);
        state.selectedCard = await invoke('get_character', { fileName: char.file_name });
        showToast(!linkedWorld ? 'Lorebook enabled in worlds/ ✓' : 'Lorebook unlinked');
        renderDetailTabs();
        renderDetailTabPanel();
    });
}

// ─── Persona Detail View ─────────────────────────────────────────

function renderPersonaDetail() {
    const p = state.personas.find(x => x.avatar_id === state.selectedPersonaId);
    if (!p) { goToGrid(); return; }
    document.getElementById('ccm-per-name').textContent = p.name;
    document.getElementById('ccm-per-meta').textContent = p.title || '';

    const left = document.getElementById('ccm-per-left');
    left.innerHTML = `
        <div class="ccm-pv-hero">
            <img class="ccm-pv-img" src="${p.avatar_data_url}" alt="${esc(p.name)}" draggable="false" />
            <button id="ccm-per-change-img" class="ccm-pv-img-btn">🖼️ Change Image</button>
        </div>
        <div class="ccm-pv-sidebar-body">
            <button id="ccm-per-use" class="${p.is_active ? 'ccm-btn-secondary' : 'ccm-btn-primary'} ccm-btn-wide" ${p.is_active ? 'disabled' : ''}>
                ${p.is_active ? '✓ Active Persona' : '✓ Use This Persona'}
            </button>
            <button id="ccm-per-default" class="ccm-btn-secondary ccm-btn-wide ${p.is_default ? 'ccm-fav-btn-on' : ''}">
                ${p.is_default ? '★ Default Persona' : '☆ Set as Default'}
            </button>
            <div class="ccm-pv-colorblock">
                <div class="ccm-pv-taghead">
                    <span class="ccm-pv-label">💬 Your Dialogue Color</span>
                    <span id="ccm-pdc-badge" class="ccm-dc-source"></span>
                </div>
                <div class="ccm-dc-preview"><span class="ccm-muted">*speaks up.*</span> <q id="ccm-pdc-quote">Like this when you talk.</q></div>
                <div class="ccm-dc-controls">
                    <button type="button" id="ccm-pdc-picker" class="ccm-dc-swatch" title="Pick your dialogue color"></button>
                    <input type="text" id="ccm-pdc-hex" class="ccm-dc-hex" maxlength="7" />
                    <button type="button" id="ccm-pdc-auto" class="ccm-btn-xs">Auto</button>
                </div>
            </div>
        </div>
    `;
    document.getElementById('ccm-per-change-img').addEventListener('click', () => document.getElementById('ccm-file-persona-avatar').click());
    document.getElementById('ccm-per-use').addEventListener('click', async () => {
        await invoke('set_active_persona', { avatarId: p.avatar_id });
        await refreshPersonasAndSettings();
        showToast(`Switched persona to ${p.name} ✓`);
        renderPersonaDetail();
    });
    document.getElementById('ccm-per-default').addEventListener('click', async () => {
        const nextDefault = p.is_default ? null : p.avatar_id;
        await invoke('set_default_persona', { avatarId: nextDefault });
        await refreshPersonasAndSettings();
        showToast(nextDefault ? `${p.name} set as default ★` : 'Default persona cleared');
        renderPersonaDetail();
    });
    bindDialogueColorWidget({
        picker: document.getElementById('ccm-pdc-picker'),
        hexInp: document.getElementById('ccm-pdc-hex'),
        quote: document.getElementById('ccm-pdc-quote'),
        badge: document.getElementById('ccm-pdc-badge'),
        autoBtn: document.getElementById('ccm-pdc-auto'),
        getOverride: () => getPersonaColorOverride(p.avatar_id),
        setOverride: (val) => setPersonaColorOverride(p.avatar_id, val),
        resolveColor: () => resolvePersonaDialogueColor(p.avatar_id),
    });

    const right = document.getElementById('ccm-per-right');
    right.innerHTML = `
        <div class="ccm-section-header">
            <h3>Persona Details</h3>
            <button id="ccm-per-save" class="ccm-btn-primary">Save Persona</button>
        </div>
        <div class="ccm-fields">
            <div class="ccm-field"><div class="ccm-field-header"><span class="ccm-field-label">Name</span></div><input type="text" id="ccm-per-name-inp" class="ccm-field-input" value="${esc(p.name)}" /></div>
            <div class="ccm-field"><div class="ccm-field-header"><span class="ccm-field-label">Title / Subtitle</span></div><input type="text" id="ccm-per-title-inp" class="ccm-field-input" value="${esc(p.title)}" /></div>
            <div class="ccm-field"><div class="ccm-field-header"><span class="ccm-field-label">Description</span></div><textarea id="ccm-per-desc-inp" class="ccm-field-edit" style="min-height:150px">${esc(p.description)}</textarea></div>
            <div class="ccm-per-options-grid">
                <div class="ccm-field">
                    <div class="ccm-field-header"><span class="ccm-field-label">Prompt Position</span></div>
                    <select id="ccm-per-pos-inp" class="ccm-field-input">
                        <option value="0" ${p.position === 0 ? 'selected' : ''}>In Prompt (Standard)</option>
                        <option value="2" ${p.position === 2 ? 'selected' : ''}>Top of Author's Note</option>
                        <option value="3" ${p.position === 3 ? 'selected' : ''}>Bottom of Author's Note</option>
                        <option value="4" ${p.position === 4 ? 'selected' : ''}>At Depth</option>
                        <option value="9" ${p.position === 9 ? 'selected' : ''}>None (Disabled)</option>
                    </select>
                </div>
                <div class="ccm-field">
                    <div class="ccm-field-header"><span class="ccm-field-label">Linked Lorebook</span></div>
                    <select id="ccm-per-lore-inp" class="ccm-field-input">
                        <option value="">None</option>
                        ${(state.worlds || []).map(w => `<option value="${esc(w.name)}" ${p.lorebook === w.name ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div id="ccm-per-depth-row" class="ccm-per-options-grid" style="${p.position === 4 ? '' : 'display:none'}">
                <div class="ccm-field"><div class="ccm-field-header"><span class="ccm-field-label">Depth</span></div><input type="number" id="ccm-per-depth-inp" class="ccm-field-input" min="0" max="999" value="${p.depth}" /></div>
                <div class="ccm-field">
                    <div class="ccm-field-header"><span class="ccm-field-label">Role</span></div>
                    <select id="ccm-per-role-inp" class="ccm-field-input">
                        <option value="0" ${p.role === 0 ? 'selected' : ''}>System</option>
                        <option value="1" ${p.role === 1 ? 'selected' : ''}>User</option>
                        <option value="2" ${p.role === 2 ? 'selected' : ''}>Assistant</option>
                    </select>
                </div>
            </div>
        </div>
    `;
    const posSel = document.getElementById('ccm-per-pos-inp');
    posSel.addEventListener('change', () => {
        document.getElementById('ccm-per-depth-row').style.display = Number(posSel.value) === 4 ? '' : 'none';
    });
    document.getElementById('ccm-per-save').addEventListener('click', async () => {
        await invoke('save_persona', {
            profile: {
                avatar_id: p.avatar_id,
                name: document.getElementById('ccm-per-name-inp').value.trim() || 'User',
                title: document.getElementById('ccm-per-title-inp').value.trim(),
                description: document.getElementById('ccm-per-desc-inp').value,
                position: Number(posSel.value) || 0,
                depth: Number(document.getElementById('ccm-per-depth-inp').value) || 2,
                role: Number(document.getElementById('ccm-per-role-inp').value) || 0,
                lorebook: document.getElementById('ccm-per-lore-inp').value,
                connections: p.connections || [],
            },
            avatarBytes: null,
        });
        await refreshPersonasAndSettings();
        showToast('Persona saved ✓');
        renderPersonaDetail();
    });
}

// ═════════════════════════════════════════════════════════════════
//  DIALOGS & LIGHTBOX
// ═════════════════════════════════════════════════════════════════

function showDialog(html, wide = false) {
    buildContainer();
    const dlg = document.getElementById('ccm-dialog');
    const box = document.getElementById('ccm-dialog-box');
    box.classList.toggle('ccm-dialog-wide', wide);
    box.innerHTML = html;
    dlg.classList.remove('ccm-dialog-hidden');
    dlg.querySelector('.ccm-dialog-backdrop').addEventListener('click', closeDialog, { once: true });
}

function closeDialog() {
    closeColorPopover();
    document.getElementById('ccm-dialog')?.classList.add('ccm-dialog-hidden');
}

const COLOR_PRESET_SWATCHES = [
    '#e18a24', '#f59e0b', '#ef4444', '#ec4899', '#a855f7', '#6e8cff', '#38bdf8',
    '#14b8a6', '#22c55e', '#84cc16', '#e2e8f0', '#94a3b8', '#2e3452', '#171923',
];

function hexToHsv(hex) {
    const clean = normalizeHex(hex) || '#e18a24';
    const r = parseInt(clean.slice(1, 3), 16) / 255;
    const g = parseInt(clean.slice(3, 5), 16) / 255;
    const b = parseInt(clean.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d !== 0) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
}

function hsvToHex(h, s, v) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let [r, g, b] = [0, 0, 0];
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const toHex = (n) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

let activeColorPopCleanup = null;

function closeColorPopover() {
    document.getElementById('rt-color-popover')?.remove();
    if (activeColorPopCleanup) {
        activeColorPopCleanup();
        activeColorPopCleanup = null;
    }
}

function openColorPopover(anchor, initialHex, { onInput, onCommit } = {}) {
    closeColorPopover();
    let hsv = hexToHsv(initialHex);
    let currentHex = normalizeHex(initialHex) || '#e18a24';

    const pop = document.createElement('div');
    pop.id = 'rt-color-popover';
    pop.innerHTML = `
        <div class="rt-cp-sv" id="rt-cp-sv">
            <div class="rt-cp-sv-white"></div>
            <div class="rt-cp-sv-black"></div>
            <div class="rt-cp-thumb" id="rt-cp-thumb"></div>
        </div>
        <div class="rt-cp-hue" id="rt-cp-hue">
            <div class="rt-cp-hue-thumb" id="rt-cp-hue-thumb"></div>
        </div>
        <div class="rt-cp-swatches">
            ${COLOR_PRESET_SWATCHES.map(c => `<button type="button" class="rt-cp-chip" data-hex="${c}" style="background:${c}" title="${c}"></button>`).join('')}
        </div>
        <div class="rt-cp-foot">
            <span class="rt-cp-preview" id="rt-cp-preview"></span>
            <input type="text" id="rt-cp-hex" class="ccm-dc-hex" maxlength="7" value="${currentHex}" />
            <input type="color" id="rt-cp-native" class="rt-cp-native" value="${currentHex}" title="Open system color dialog" />
            <button type="button" id="rt-cp-ok" class="ccm-btn-xs">Done</button>
        </div>
    `;
    document.body.appendChild(pop);

    // Clamp popover position within viewport around anchor
    const rect = anchor.getBoundingClientRect();
    const popW = 248;
    const popH = pop.offsetHeight || 265;
    let left = Math.min(Math.max(8, rect.left), window.innerWidth - popW - 8);
    let top = rect.bottom + 6;
    if (top + popH > window.innerHeight - 8) {
        top = Math.max(8, rect.top - popH - 6);
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;

    const svEl = document.getElementById('rt-cp-sv');
    const thumbEl = document.getElementById('rt-cp-thumb');
    const hueEl = document.getElementById('rt-cp-hue');
    const hueThumb = document.getElementById('rt-cp-hue-thumb');
    const prevEl = document.getElementById('rt-cp-preview');
    const hexEl = document.getElementById('rt-cp-hex');
    const natEl = document.getElementById('rt-cp-native');

    const renderUi = () => {
        currentHex = hsvToHex(hsv.h, hsv.s, hsv.v);
        svEl.style.backgroundColor = `hsl(${Math.round(hsv.h)}, 100%, 50%)`;
        thumbEl.style.left = `${hsv.s * 100}%`;
        thumbEl.style.top = `${(1 - hsv.v) * 100}%`;
        hueThumb.style.left = `${(hsv.h / 360) * 100}%`;
        prevEl.style.backgroundColor = currentHex;
        if (document.activeElement !== hexEl) hexEl.value = currentHex;
        natEl.value = currentHex;
    };
    renderUi();

    const bindDrag = (el, onMove, onEnd) => {
        const updateFromEvent = (ev) => {
            const r = el.getBoundingClientRect();
            const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / Math.max(1, r.width)));
            const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / Math.max(1, r.height)));
            onMove(x, y);
            renderUi();
            onInput?.(currentHex);
        };
        el.addEventListener('pointerdown', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            el.setPointerCapture?.(ev.pointerId);
            updateFromEvent(ev);
            const move = (e2) => updateFromEvent(e2);
            const up = (e2) => {
                el.removeEventListener('pointermove', move);
                el.removeEventListener('pointerup', up);
                el.removeEventListener('pointercancel', up);
                updateFromEvent(e2);
                onEnd?.();
            };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', up);
            el.addEventListener('pointercancel', up);
        });
    };

    bindDrag(svEl, (x, y) => { hsv.s = x; hsv.v = 1 - y; }, () => onCommit?.(currentHex));
    bindDrag(hueEl, (x) => { hsv.h = x * 359.9; }, () => onCommit?.(currentHex));

    pop.querySelectorAll('.rt-cp-chip').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            hsv = hexToHsv(btn.dataset.hex);
            renderUi();
            onCommit?.(currentHex);
        });
    });

    hexEl.addEventListener('input', () => {
        const clean = normalizeHex(hexEl.value);
        if (clean) {
            hsv = hexToHsv(clean);
            renderUi();
            onInput?.(clean);
        }
    });
    hexEl.addEventListener('change', () => {
        const clean = normalizeHex(hexEl.value);
        if (clean) {
            hsv = hexToHsv(clean);
            renderUi();
            onCommit?.(clean);
        }
    });

    natEl.addEventListener('input', (e) => {
        hsv = hexToHsv(e.target.value);
        renderUi();
        onInput?.(currentHex);
    });
    natEl.addEventListener('change', (e) => {
        hsv = hexToHsv(e.target.value);
        renderUi();
        onCommit?.(currentHex);
    });

    document.getElementById('rt-cp-ok').addEventListener('click', () => {
        onCommit?.(currentHex);
        closeColorPopover();
    });

    const onOutside = (e) => {
        if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) {
            closeColorPopover();
        }
    };
    const onEsc = (e) => {
        if (e.key === 'Escape') closeColorPopover();
    };
    setTimeout(() => {
        document.addEventListener('pointerdown', onOutside, true);
        document.addEventListener('keydown', onEsc, true);
    }, 0);
    activeColorPopCleanup = () => {
        document.removeEventListener('pointerdown', onOutside, true);
        document.removeEventListener('keydown', onEsc, true);
    };
}

function showImportDialog() {
    showDialog(`
        <div class="ccm-dlg-content">
            <span class="ccm-dlg-icon">📥</span>
            <h3>Import Character Card</h3>
            <p class="ccm-muted"><code>.png</code> / <code>.json</code></p>
            <div style="margin:14px 0">
                <button id="ccm-imp-file-btn" class="ccm-btn-primary" style="width:100%">Choose File(s) from Disk</button>
            </div>
            <div class="ccm-dlg-actions"><button id="ccm-imp-close" class="ccm-btn-secondary">Cancel</button></div>
        </div>
    `);
    document.getElementById('ccm-imp-file-btn').addEventListener('click', () => {
        closeDialog();
        document.getElementById('ccm-file-import').click();
    });
    document.getElementById('ccm-imp-close').addEventListener('click', closeDialog);
}

function showCreateCharacterDialog() {
    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin-bottom:14px">✨ Create New Character</h3>
            <div class="ccm-create-form">
                <label class="ccm-form-label">Name *<input type="text" id="ccm-cr-name" class="ccm-field-input" placeholder="Character name" /></label>
                <label class="ccm-form-label">Avatar Image (optional)<input type="file" id="ccm-cr-avatar" accept="image/*" class="ccm-field-input" /></label>
                <label class="ccm-form-label">Description<textarea id="ccm-cr-desc" class="ccm-field-edit" style="min-height:76px"></textarea></label>
                <label class="ccm-form-label">Personality<textarea id="ccm-cr-pers" class="ccm-field-edit" style="min-height:56px"></textarea></label>
                <label class="ccm-form-label">Scenario<textarea id="ccm-cr-scen" class="ccm-field-edit" style="min-height:56px"></textarea></label>
                <label class="ccm-form-label">First Message *<textarea id="ccm-cr-first" class="ccm-field-edit" style="min-height:76px"></textarea></label>
            </div>
            <div class="ccm-dlg-actions">
                <button id="ccm-cr-submit" class="ccm-btn-primary">Create Character</button>
                <button id="ccm-cr-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `, true);
    document.getElementById('ccm-cr-name').focus();
    document.getElementById('ccm-cr-cancel').addEventListener('click', closeDialog);
    document.getElementById('ccm-cr-submit').addEventListener('click', async () => {
        const name = document.getElementById('ccm-cr-name').value.trim();
        if (!name) { showToast('Character name is required', true); return; }
        const avatarFile = document.getElementById('ccm-cr-avatar').files?.[0];
        const avatarBytes = avatarFile ? await fileToPngBytes(avatarFile) : null;
        const created = await invoke('create_character', {
            name,
            description: document.getElementById('ccm-cr-desc').value,
            personality: document.getElementById('ccm-cr-pers').value,
            scenario: document.getElementById('ccm-cr-scen').value,
            firstMes: document.getElementById('ccm-cr-first').value || `Hello! I'm ${name}.`,
            avatarBytes,
        });
        closeDialog();
        await refreshCharacters();
        showToast(`Created ${name} ✓`);
        renderGrid();
        goToDetail(created);
    });
}

function showCreatePersonaDialog() {
    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin-bottom:14px">✨ Create New Persona</h3>
            <div class="ccm-create-form">
                <label class="ccm-form-label">Persona Name *<input type="text" id="ccm-cp-name" class="ccm-field-input" /></label>
                <label class="ccm-form-label">Title / Subtitle<input type="text" id="ccm-cp-title" class="ccm-field-input" /></label>
                <label class="ccm-form-label">Avatar Image<input type="file" id="ccm-cp-avatar" accept="image/*" class="ccm-field-input" /></label>
                <label class="ccm-form-label">Description<textarea id="ccm-cp-desc" class="ccm-field-edit" style="min-height:90px"></textarea></label>
            </div>
            <div class="ccm-dlg-actions">
                <button id="ccm-cp-submit" class="ccm-btn-primary">Create Persona</button>
                <button id="ccm-cp-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `, true);
    document.getElementById('ccm-cp-cancel').addEventListener('click', closeDialog);
    document.getElementById('ccm-cp-submit').addEventListener('click', async () => {
        const name = document.getElementById('ccm-cp-name').value.trim();
        if (!name) { showToast('Persona name is required', true); return; }
        const file = document.getElementById('ccm-cp-avatar').files?.[0];
        const avatarBytes = file ? await fileToPngBytes(file) : null;
        const avatarId = `${Date.now()}_${name.replace(/[^a-zA-Z0-9]/g, '') || 'persona'}.png`;
        const created = await invoke('save_persona', {
            profile: {
                avatar_id: avatarId,
                name,
                title: document.getElementById('ccm-cp-title').value.trim(),
                description: document.getElementById('ccm-cp-desc').value,
                position: 0, depth: 2, role: 0, lorebook: '', connections: [],
            },
            avatarBytes,
        });
        closeDialog();
        await refreshPersonasAndSettings();
        showToast(`Created persona ${name} ✓`);
        goToPersonaDetail(created.avatar_id);
    });
}

function showDuplicateDialog(char) {
    showDialog(`<div class="ccm-dlg-content"><span class="ccm-dlg-icon">📑</span><h3>Duplicate ${esc(char.name)}?</h3><div class="ccm-dlg-actions"><button id="ccm-dup-ok" class="ccm-btn-primary">Duplicate</button><button id="ccm-dup-no" class="ccm-btn-secondary">Cancel</button></div></div>`);
    document.getElementById('ccm-dup-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-dup-ok').addEventListener('click', async () => {
        closeDialog();
        const copy = await invoke('duplicate_character', { fileName: char.file_name });
        await refreshCharacters();
        showToast('Character duplicated ✓');
        goToDetail(copy);
    });
}

function showExportDialog(char) {
    showDialog(`<div class="ccm-dlg-content"><span class="ccm-dlg-icon">💾</span><h3>Export ${esc(char.name)}</h3><div class="ccm-dlg-actions"><button id="ccm-exp-png" class="ccm-btn-primary">PNG Card</button><button id="ccm-exp-json" class="ccm-btn-secondary">JSON</button><button id="ccm-exp-no" class="ccm-btn-secondary">Cancel</button></div></div>`);
    const doExport = async (format) => {
        closeDialog();
        const bytes = await invoke('export_character', { fileName: char.file_name, format });
        const blob = new Blob([new Uint8Array(bytes)], { type: format === 'json' ? 'application/json' : 'image/png' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = char.file_name.replace(/\.png$/i, `.${format}`);
        a.click();
        URL.revokeObjectURL(a.href);
    };
    document.getElementById('ccm-exp-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-exp-png').addEventListener('click', () => doExport('png'));
    document.getElementById('ccm-exp-json').addEventListener('click', () => doExport('json'));
}

function showDeleteCharDialog(char) {
    showDialog(`
        <div class="ccm-dlg-content">
            <span class="ccm-dlg-icon">⚠️</span><h3>Delete ${esc(char.name)}?</h3>
            <label class="ccm-dlg-check"><input type="checkbox" id="ccm-del-chats" checked /><span>Also delete saved chats</span></label>
            <div class="ccm-dlg-actions"><button id="ccm-del-ok" class="ccm-btn-danger">Delete</button><button id="ccm-del-no" class="ccm-btn-secondary">Cancel</button></div>
        </div>
    `);
    document.getElementById('ccm-del-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-del-ok').addEventListener('click', async () => {
        const delChats = document.getElementById('ccm-del-chats').checked;
        closeDialog();
        await invoke('delete_character', { fileName: char.file_name, deleteChats: delChats });
        if (state.activeChar?.file_name === char.file_name) closeActiveChat();
        await refreshCharacters();
        await loadUiStateOnly();
        showToast(`${char.name} deleted`);
        goToGrid();
    });
}

function showDeletePersonaDialog(avatarId) {
    showDialog(`<div class="ccm-dlg-content"><span class="ccm-dlg-icon">⚠️</span><h3>Delete Persona?</h3><div class="ccm-dlg-actions"><button id="ccm-dp-ok" class="ccm-btn-danger">Delete</button><button id="ccm-dp-no" class="ccm-btn-secondary">Cancel</button></div></div>`);
    document.getElementById('ccm-dp-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-dp-ok').addEventListener('click', async () => {
        closeDialog();
        await invoke('delete_persona', { avatarId });
        await refreshPersonasAndSettings();
        showToast('Persona deleted');
        goToGrid();
    });
}

function showBulkDeleteCharsDialog() {
    const files = Array.from(state.gridSelectedChars);
    if (!files.length) return;
    showDialog(`
        <div class="ccm-dlg-content">
            <span class="ccm-dlg-icon">⚠️</span><h3>Delete ${files.length} Character(s)?</h3>
            <label class="ccm-dlg-check"><input type="checkbox" id="ccm-bdel-chats" checked /><span>Also delete saved chats</span></label>
            <div class="ccm-dlg-actions"><button id="ccm-bdel-ok" class="ccm-btn-danger">Delete ${files.length}</button><button id="ccm-bdel-no" class="ccm-btn-secondary">Cancel</button></div>
        </div>
    `);
    document.getElementById('ccm-bdel-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-bdel-ok').addEventListener('click', async () => {
        const delChats = document.getElementById('ccm-bdel-chats').checked;
        closeDialog();
        for (const fileName of files) await invoke('delete_character', { fileName, deleteChats: delChats });
        state.gridSelectMode = false;
        state.gridSelectedChars.clear();
        await refreshCharacters();
        await loadUiStateOnly();
        updateGridBulkBar();
        showToast(`Deleted ${files.length} character(s) ✓`);
        goToGrid();
    });
}

function showBulkTagCharsDialog() {
    const files = Array.from(state.gridSelectedChars);
    if (!files.length) return;
    const tags = state.uiState.tags || [];
    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3>🏷️ Manage Tags for ${files.length} Character(s)</h3>
            <div class="ccm-tag-add-row" style="margin:12px 0">
                <input id="ccm-btag-new" type="text" placeholder="Create & add tag…" />
                <button id="ccm-btag-new-btn" class="ccm-btn-primary">Add New</button>
            </div>
            <div class="ccm-bulk-tag-list">
                ${tags.map(t => `<div class="ccm-bulk-tag-row" data-tid="${esc(t.id)}"><span class="ccm-tag ccm-tag-lg" style="${tagStyleAttr(t)}">${esc(t.name)}</span><button class="ccm-btn-xs ccm-btag-add" style="margin-left:auto">+ Add All</button><button class="ccm-btn-xs ccm-btag-rem">− Remove</button></div>`).join('')}
            </div>
            <div class="ccm-dlg-actions"><button id="ccm-btag-done" class="ccm-btn-secondary">Done</button></div>
        </div>
    `, true);
    document.getElementById('ccm-btag-done').addEventListener('click', closeDialog);
    document.getElementById('ccm-btag-new-btn').addEventListener('click', async () => {
        const name = document.getElementById('ccm-btag-new').value.trim();
        if (!name) return;
        let tag = state.uiState.tags.find(t => t.name.toLowerCase() === name.toLowerCase());
        if (!tag) {
            tag = {
                id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name,
                filter_state: TAG_STATE.UNDEFINED,
                create_date: Date.now(),
            };
            state.uiState.tags.push(tag);
        }
        for (const fn of files) {
            if (!Array.isArray(state.uiState.tag_map[fn])) state.uiState.tag_map[fn] = [];
            if (!state.uiState.tag_map[fn].includes(tag.id)) state.uiState.tag_map[fn].push(tag.id);
        }
        await persistUiState();
        renderTagbar(); renderGrid(); showBulkTagCharsDialog();
    });
    document.querySelectorAll('.ccm-bulk-tag-row').forEach(row => {
        const tid = row.dataset.tid;
        row.querySelector('.ccm-btag-add').addEventListener('click', () => {
            for (const fn of files) {
                if (!Array.isArray(state.uiState.tag_map[fn])) state.uiState.tag_map[fn] = [];
                if (!state.uiState.tag_map[fn].includes(tid)) state.uiState.tag_map[fn].push(tid);
            }
            persistUiState(); renderTagbar(); renderGrid(); showBulkTagCharsDialog();
        });
        row.querySelector('.ccm-btag-rem').addEventListener('click', () => {
            for (const fn of files) {
                if (Array.isArray(state.uiState.tag_map[fn])) state.uiState.tag_map[fn] = state.uiState.tag_map[fn].filter(id => id !== tid);
            }
            persistUiState(); renderTagbar(); renderGrid(); showBulkTagCharsDialog();
        });
    });
}

function showTagManagerDialog(onCloseRefresh = null) {
    let saveTimer = null;
    const scheduleSave = () => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => persistUiState(), 180);
    };
    const countUsage = (tid) => Object.values(state.uiState.tag_map || {}).filter(arr => Array.isArray(arr) && arr.includes(tid)).length;

    const renderModal = (filterQ = '') => {
        const lq = filterQ.trim().toLowerCase();
        const tags = (state.uiState.tags || []).filter(t => !lq || t.name.toLowerCase().includes(lq));
        showDialog(`
            <div class="ccm-dlg-content ccm-dlg-left ccm-tm-dialog">
                <div><h3 style="margin:0">🏷️ Tag Manager</h3></div>
                <div class="ccm-tm-create">
                    <input type="text" id="ccm-tm-new-name" class="ccm-field-input" placeholder="New tag name…" />
                    <button type="button" id="ccm-tm-new-bg" class="ccm-tm-color-btn" data-hex="#2e3452"><span class="ccm-tm-dot" style="background:#2e3452"></span><span>BG</span></button>
                    <button type="button" id="ccm-tm-new-fg" class="ccm-tm-color-btn" data-hex="#eceef8"><span class="ccm-tm-dot" style="background:#eceef8"></span><span>Text</span></button>
                    <button type="button" id="ccm-tm-new-bd" class="ccm-tm-color-btn" data-hex="#6e8cff"><span class="ccm-tm-dot" style="background:#6e8cff"></span><span>Border</span></button>
                    <span id="ccm-tm-new-preview" class="ccm-tag ccm-tag-lg" style="background:#2e3452;color:#eceef8;border-color:#6e8cff">Preview</span>
                    <button id="ccm-tm-new-add" class="ccm-btn-primary">+ Create</button>
                </div>
                <div class="ccm-tm-filter-row">
                    <input type="text" id="ccm-tm-search" class="ccm-field-input" placeholder="Filter existing tags…" value="${esc(filterQ)}" />
                    <span class="ccm-muted" style="white-space:nowrap">${tags.length} tag${tags.length === 1 ? '' : 's'}</span>
                </div>
                <div class="ccm-tm-list">
                    ${tags.length ? tags.map(t => `
                    <div class="ccm-tm-row" data-tid="${esc(t.id)}">
                        <span class="ccm-tag ccm-tag-lg ccm-tm-preview" style="${tagStyleAttr(t)}">${esc(t.name)}</span>
                        <input type="text" class="ccm-tm-name" value="${esc(t.name)}" />
                        <div class="ccm-tm-pickers">
                            <button type="button" class="ccm-tm-color-btn ccm-tm-bg" data-hex="${esc(t.color || '#2b3048')}"><span class="ccm-tm-dot" style="background:${esc(t.color || '#2b3048')}"></span><span>BG</span></button>
                            <button type="button" class="ccm-tm-color-btn ccm-tm-fg" data-hex="${esc(t.color2 || '#eceef8')}"><span class="ccm-tm-dot" style="background:${esc(t.color2 || '#eceef8')}"></span><span>Text</span></button>
                            <button type="button" class="ccm-tm-color-btn ccm-tm-bd" data-hex="${esc(t.border_color || '#6e8cff')}"><span class="ccm-tm-dot" style="background:${esc(t.border_color || '#6e8cff')}"></span><span>Border</span></button>
                            <button type="button" class="ccm-btn-xs ccm-tm-reset" title="Reset colors">↺</button>
                        </div>
                        <span class="ccm-tm-used" title="Characters using this tag">${countUsage(t.id)}</span>
                        <button type="button" class="ccm-btn-xs ccm-btn-danger-ghost ccm-tm-del">🗑️</button>
                    </div>`).join('') : '<p class="ccm-muted" style="text-align:center;padding:12px 0">No tags match your filter.</p>'}
                </div>
                <div class="ccm-dlg-actions"><button id="ccm-tm-done" class="ccm-btn-primary">Done</button></div>
            </div>
        `, true);
        const refreshAll = (saveNow = false) => {
            if (saveNow) persistUiState(); else scheduleSave();
            renderTagbar(); renderGrid(); onCloseRefresh?.();
        };
        const nName = document.getElementById('ccm-tm-new-name');
        const nBg = document.getElementById('ccm-tm-new-bg');
        const nFg = document.getElementById('ccm-tm-new-fg');
        const nBd = document.getElementById('ccm-tm-new-bd');
        const nPrev = document.getElementById('ccm-tm-new-preview');
        const setSwatchBtn = (btn, hex) => {
            btn.dataset.hex = hex;
            const dot = btn.querySelector('.ccm-tm-dot');
            if (dot) dot.style.background = hex;
        };
        const syncNewPrev = () => {
            nPrev.textContent = nName.value.trim() || 'Preview';
            nPrev.style.background = nBg.dataset.hex;
            nPrev.style.color = nFg.dataset.hex;
            nPrev.style.borderColor = nBd.dataset.hex;
        };
        nName.addEventListener('input', syncNewPrev);
        [nBg, nFg, nBd].forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openColorPopover(btn, btn.dataset.hex, {
                    onInput: (hex) => { setSwatchBtn(btn, hex); syncNewPrev(); },
                    onCommit: (hex) => { setSwatchBtn(btn, hex); syncNewPrev(); },
                });
            });
        });

        document.getElementById('ccm-tm-new-add').addEventListener('click', () => {
            const name = nName.value.trim();
            if (!name) return;
            state.uiState.tags.push({
                id: `tag_${Date.now()}`, name,
                color: nBg.dataset.hex, color2: nFg.dataset.hex, border_color: nBd.dataset.hex,
                filter_state: TAG_STATE.UNDEFINED, create_date: Date.now(),
            });
            refreshAll(true); renderModal(document.getElementById('ccm-tm-search')?.value || '');
        });
        const searchInp = document.getElementById('ccm-tm-search');
        searchInp.addEventListener('input', () => {
            const pos = searchInp.selectionStart;
            renderModal(searchInp.value);
            const nextInp = document.getElementById('ccm-tm-search');
            nextInp?.focus();
            nextInp?.setSelectionRange(pos, pos);
        });
        document.querySelectorAll('.ccm-tm-row').forEach(row => {
            const t = state.uiState.tags.find(x => x.id === row.dataset.tid);
            if (!t) return;
            const prev = row.querySelector('.ccm-tm-preview');
            const bgBtn = row.querySelector('.ccm-tm-bg');
            const fgBtn = row.querySelector('.ccm-tm-fg');
            const bdBtn = row.querySelector('.ccm-tm-bd');
            const updatePreviewOnly = () => {
                prev.textContent = t.name;
                prev.setAttribute('style', tagStyleAttr(t));
            };
            const bindTagSwatch = (btn, prop, fallback) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    openColorPopover(btn, t[prop] || fallback, {
                        onInput: (hex) => {
                            t[prop] = hex;
                            setSwatchBtn(btn, hex);
                            updatePreviewOnly();
                            scheduleSave();
                        },
                        onCommit: (hex) => {
                            t[prop] = hex;
                            setSwatchBtn(btn, hex);
                            updatePreviewOnly();
                            refreshAll(true);
                        },
                    });
                });
            };
            row.querySelector('.ccm-tm-name').addEventListener('change', (e) => {
                t.name = e.target.value.trim() || t.name;
                updatePreviewOnly();
                refreshAll(true);
            });
            bindTagSwatch(bgBtn, 'color', '#2b3048');
            bindTagSwatch(fgBtn, 'color2', '#eceef8');
            bindTagSwatch(bdBtn, 'border_color', '#6e8cff');
            row.querySelector('.ccm-tm-reset').addEventListener('click', () => {
                delete t.color; delete t.color2; delete t.border_color;
                setSwatchBtn(bgBtn, '#2b3048');
                setSwatchBtn(fgBtn, '#eceef8');
                setSwatchBtn(bdBtn, '#6e8cff');
                updatePreviewOnly();
                refreshAll(true);
            });
            row.querySelector('.ccm-tm-del').addEventListener('click', () => {
                state.uiState.tags = state.uiState.tags.filter(x => x.id !== t.id);
                for (const fn of Object.keys(state.uiState.tag_map || {})) {
                    state.uiState.tag_map[fn] = state.uiState.tag_map[fn].filter(id => id !== t.id);
                }
                refreshAll(true); renderModal(document.getElementById('ccm-tm-search')?.value || '');
            });
        });
        document.getElementById('ccm-tm-done').addEventListener('click', () => { closeDialog(); refreshAll(true); });
    };
    renderModal();
}

async function onNewChat(char) {
    let chosenPersonaId = getActivePersona()?.avatar_id || '';
    const assignedBg = getCharacterBackground(char.file_name);

    const renderHero = (p) => p ? `
        <img class="ccm-nc-avatar" src="${p.avatar_data_url}" alt="${esc(p.name)}" />
        <div class="ccm-nc-meta">
            <span class="ccm-pv-label">Starting New Chat with ${esc(char.name)}</span>
            <h3 style="margin:2px 0 4px">Playing as ${esc(p.name)}</h3>
            <p class="ccm-nc-greeting">${p.description ? esc(truncate(p.description, 200)) : '<em>No persona description.</em>'}</p>
        </div>` : '';

    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <div class="ccm-nc-hero" id="ccm-nc-hero">${renderHero(getActivePersona())}</div>
            ${state.personas.length > 1 ? `
            <div class="ccm-nc-section">
                <div class="ccm-pv-label">🎭 Who do you want to be?</div>
                <div class="ccm-persona-pick-grid" id="ccm-np-grid">
                    ${state.personas.map(p => `
                        <button type="button" class="ccm-persona-pick-card ${p.avatar_id === chosenPersonaId ? 'ccm-pp-selected' : ''}" data-pid="${esc(p.avatar_id)}">
                            <img src="${p.avatar_data_url}" alt="${esc(p.name)}" />
                            <div class="ccm-pp-info"><span class="ccm-pp-name">${esc(p.name)}</span>${p.title ? `<span class="ccm-pp-title">${esc(p.title)}</span>` : ''}</div>
                        </button>`).join('')}
                </div>
            </div>` : ''}
            ${char.has_lorebook ? `
            <label class="ccm-dlg-check"><input type="checkbox" id="ccm-dlg-lore-check" checked /><span>Enable ${esc(char.name)}'s embedded lorebook</span></label>` : ''}
            <div class="ccm-dlg-check" style="justify-content:space-between">
                <span>🖼️ Background: <strong>${assignedBg ? esc(assignedBg) : 'Global Default'}</strong></span>
                <button type="button" id="ccm-dlg-bg-btn" class="ccm-btn-xs">Choose</button>
            </div>
            <div class="ccm-dlg-actions">
                <button id="ccm-dlg-proceed" class="ccm-btn-primary">Start New Chat</button>
                <button id="ccm-dlg-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `, true);

    document.querySelectorAll('#ccm-np-grid .ccm-persona-pick-card').forEach(btn => {
        btn.addEventListener('click', () => {
            chosenPersonaId = btn.dataset.pid;
            document.querySelectorAll('#ccm-np-grid .ccm-persona-pick-card').forEach(b => b.classList.toggle('ccm-pp-selected', b === btn));
            document.getElementById('ccm-nc-hero').innerHTML = renderHero(state.personas.find(p => p.avatar_id === chosenPersonaId));
        });
    });
    document.getElementById('ccm-dlg-bg-btn').addEventListener('click', () => openCharacterBackgroundPicker(char, () => onNewChat(char)));
    document.getElementById('ccm-dlg-cancel').addEventListener('click', closeDialog);
    document.getElementById('ccm-dlg-proceed').addEventListener('click', async () => {
        const wantLore = document.getElementById('ccm-dlg-lore-check')?.checked;
        closeDialog();
        if (chosenPersonaId) {
            await invoke('set_active_persona', { avatarId: chosenPersonaId });
            await refreshPersonasAndSettings();
        }
        if (char.has_lorebook && wantLore !== undefined) {
            await invoke('import_character_lorebook', { fileName: char.file_name, enable: wantLore });
        }
        const [chatFile] = await invoke('create_chat', { characterFile: char.file_name });
        await openChatSession(char.file_name, chatFile);
    });
}

function openGroupEditorModal(existing = null) {
    const selectedSet = new Set(existing?.members || []);
    const activePersona = getActivePersona();
    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin:0 0 10px">${existing ? '✎ Edit Group Chat' : '👥 Create Group Chat'}</h3>
            <div class="ccm-create-form">
                <label class="ccm-form-label">Group Name
                    <input type="text" id="rt-grp-name" class="ccm-field-input" value="${esc(existing?.name || '')}" placeholder="Tavern Fellowship…" />
                </label>
                <div class="ccm-per-options-grid">
                    <label class="ccm-form-label">Turn Strategy
                        <select id="rt-grp-strategy" class="ccm-field-input">
                            <option value="natural" ${(!existing || existing.activation_strategy === 'natural') ? 'selected' : ''}>Natural (Mention + Turn)</option>
                            <option value="sequential" ${existing?.activation_strategy === 'sequential' ? 'selected' : ''}>Sequential Round-Robin</option>
                            <option value="random" ${existing?.activation_strategy === 'random' ? 'selected' : ''}>Random</option>
                        </select>
                    </label>
                    <label class="ccm-form-label">Starting Persona
                        <select id="rt-grp-persona" class="ccm-field-input">
                            ${(state.personas || []).map(p => `<option value="${esc(p.avatar_id)}" ${p.avatar_id === activePersona?.avatar_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                        </select>
                    </label>
                </div>
                <label class="ccm-form-label">Select Characters (2+ recommended)
                    <div class="ccm-group-pick-grid" id="rt-grp-members">
                        ${state.characters.map(c => `
                            <label class="ccm-group-pick-item">
                                <input type="checkbox" value="${esc(c.file_name)}" ${selectedSet.has(c.file_name) ? 'checked' : ''} />
                                <img src="${c.avatar_data_url}" alt="${esc(c.name)}" />
                                <span>${esc(c.name)}</span>
                            </label>
                        `).join('')}
                    </div>
                </label>
                <label class="ccm-form-label">Shared Group Scenario (optional)
                    <textarea id="rt-grp-scenario" class="ccm-field-edit" rows="2" placeholder="Where are the characters gathered?">${esc(existing?.scenario_override || '')}</textarea>
                </label>
                <label class="rt-check-row"><input type="checkbox" id="rt-grp-self" ${existing?.allow_self_responses ? 'checked' : ''} /><span>Allow same character to reply twice in a row</span></label>
            </div>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-grp-save" class="ccm-btn-primary">${existing ? 'Save Group' : 'Create & Open Chat'}</button>
                <button type="button" id="rt-grp-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `, true);

    document.getElementById('rt-grp-cancel').addEventListener('click', closeDialog);
    document.getElementById('rt-grp-save').addEventListener('click', async () => {
        const members = [...document.querySelectorAll('#rt-grp-members input:checked')].map(el => el.value);
        if (!members.length) {
            showToast('Pick at least one character for the group', true);
            return;
        }
        const chosenPersonaId = document.getElementById('rt-grp-persona')?.value;
        if (chosenPersonaId) {
            await invoke('set_active_persona', { avatarId: chosenPersonaId });
            await refreshPersonasAndSettings();
        }
        const saved = await invoke('save_group', {
            group: {
                id: existing?.id || '',
                name: document.getElementById('rt-grp-name').value.trim() || 'Group Chat',
                members,
                activation_strategy: document.getElementById('rt-grp-strategy').value || 'natural',
                allow_self_responses: Boolean(document.getElementById('rt-grp-self')?.checked),
                scenario_override: document.getElementById('rt-grp-scenario').value || '',
                chat_file: existing?.chat_file || '',
                created_ms: existing?.created_ms || 0,
            },
        });
        state.groups = await invoke('list_groups');
        closeDialog();
        if (state.activeGroup?.id === saved.id) {
            await openGroupSession(saved);
        } else if (!existing) {
            await openGroupSession(saved);
        } else {
            renderGrid();
            showToast(`Saved "${saved.name}" ✓`);
        }
    });
}

function showRenameChatDialog(chatFile, char) {
    const clean = stripJsonl(chatFile);
    showDialog(`
        <div class="ccm-dlg-content">
            <h3>Rename Chat</h3>
            <input type="text" id="ccm-dlg-rename-input" class="ccm-field-input" value="${esc(clean)}" style="margin:12px 0" />
            <div class="ccm-dlg-actions"><button id="ccm-dlg-rename-ok" class="ccm-btn-primary">Rename</button><button id="ccm-dlg-rename-no" class="ccm-btn-secondary">Cancel</button></div>
        </div>
    `);
    document.getElementById('ccm-dlg-rename-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-dlg-rename-ok').addEventListener('click', async () => {
        const newName = document.getElementById('ccm-dlg-rename-input').value.trim();
        closeDialog();
        if (newName && newName !== clean) {
            await invoke('rename_chat', { characterFile: char.file_name, oldFile: chatFile, newName });
            state.charChats = await invoke('list_chats', { characterFile: char.file_name });
            renderDetailTabPanel();
        }
    });
}

function showDeleteChatDialog(chatFile, char) {
    showDialog(`<div class="ccm-dlg-content"><h3>Delete ${esc(stripJsonl(chatFile))}?</h3><div class="ccm-dlg-actions"><button id="ccm-dc-ok" class="ccm-btn-danger">Delete</button><button id="ccm-dc-no" class="ccm-btn-secondary">Cancel</button></div></div>`);
    document.getElementById('ccm-dc-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-dc-ok').addEventListener('click', async () => {
        closeDialog();
        await invoke('delete_chat', { characterFile: char.file_name, chatFile });
        state.charChats = await invoke('list_chats', { characterFile: char.file_name });
        renderDetailTabs();
        renderDetailTabPanel();
    });
}

function openLightbox(items, idx) {
    state.lightboxItems = items;
    state.lightboxIdx = idx;
    renderLightbox();
    document.getElementById('ccm-lightbox').classList.remove('ccm-dialog-hidden');
}
function closeLightbox() {
    document.getElementById('ccm-lightbox')?.classList.add('ccm-dialog-hidden');
}
function stepLightbox(delta) {
    if (!state.lightboxItems.length) return;
    state.lightboxIdx = (state.lightboxIdx + delta + state.lightboxItems.length) % state.lightboxItems.length;
    renderLightbox();
}
function renderLightbox() {
    const item = state.lightboxItems[state.lightboxIdx];
    const stage = document.getElementById('ccm-lb-stage');
    if (item && stage) {
        stage.innerHTML = item.is_video
            ? `<video src="${esc(item.src)}" controls autoplay loop class="ccm-lb-media"></video>`
            : `<img src="${esc(item.src)}" alt="${esc(item.title)}" class="ccm-lb-media" />`;
    }
}

// ═════════════════════════════════════════════════════════════════
//  DATA SYNC & BOOTSTRAP
// ═════════════════════════════════════════════════════════════════

async function loadUiStateOnly() {
    state.uiState = await invoke('get_ui_state');
}
async function refreshCharacters() {
    state.characters = internCollectionAvatars(await invoke('list_characters'), 'file_name', 'char');
    await ensureEmbeddedCardTags(false);
}
async function reloadAllState({ resetChat = false } = {}) {
    if (resetChat && state.activeChatFile) {
        closeActiveChat();
    }
    state.settings = await invoke('get_settings');
    state.uiState = await invoke('get_ui_state');
    state.formatting = await invoke('get_formatting');
    state.characters = internCollectionAvatars(await invoke('list_characters'), 'file_name', 'char');
    state.personas = internCollectionAvatars(await invoke('list_personas'), 'avatar_id', 'persona');
    state.worlds = await invoke('list_worlds');
    state.groups = await invoke('list_groups');
    await ensureEmbeddedCardTags(true);

    if (state.activeChar && !state.characters.some(c => c.file_name === state.activeChar.file_name)) {
        if (state.activeChatFile) closeActiveChat();
    }
    if (state.selectedChar && !state.characters.some(c => c.file_name === state.selectedChar.file_name)) {
        state.selectedChar = null;
        state.currentView = VIEW.GRID;
    }

    const apiKey = await invoke('get_api_key', { provider: state.settings.api_provider });
    const apiKeyEl = document.getElementById('api-key');
    if (apiKeyEl) apiKeyEl.value = apiKey || '';

    initNotificationAudioUnlock();

    clearAvatarColorCache();
    await refreshPresetDropdowns();
    syncPanelsFromState();
    applyCols();
    applyUiReworkClasses();
    applyBackgroundFilters();
    applyFeatureVisibility();
    syncTopbarPersonaSelector();
    updateChatClock();
    await updateDialogueStyles();
    await applyActiveCharacterBackground();
    updateSidebarState();

    if (document.getElementById('ccm-fs')?.classList.contains('ccm-open')) {
        if (state.currentView === VIEW.GRID) {
            renderTagbar();
            renderGrid();
        } else if (!state.selectedChar) {
            goToGrid();
        }
    }
    if (!state.activeChatFile) {
        renderMainMenu();
    }
}

async function refreshPersonasAndSettings() {
    const [personas, settings, uiState] = await Promise.all([
        invoke('list_personas'),
        invoke('get_settings'),
        invoke('get_ui_state'),
    ]);
    state.personas = internCollectionAvatars(personas, 'avatar_id', 'persona');
    state.settings = settings;
    state.uiState = uiState;
    syncPanelsFromState();
    syncTopbarPersonaSelector();
    updateSidebarState();
}

async function bootstrap() {
    const bootEl = document.getElementById('rt-boot-screen');
    const bootStatus = document.getElementById('rt-boot-status');
    const bootBar = document.getElementById('rt-boot-bar');
    const setBoot = (pct, msg) => {
        if (bootStatus) bootStatus.textContent = msg;
        if (bootBar) bootBar.style.width = `${pct}%`;
    };

    setBoot(22, 'Loading settings…');
    state.settings = await invoke('get_settings');

    setBoot(48, 'Loading personas…');
    const [uiRes, personasRes] = await Promise.all([
        invoke('get_ui_state'),
        invoke('list_personas'),
    ]);
    state.uiState = uiRes;
    state.personas = internCollectionAvatars(personasRes, 'avatar_id', 'persona');

    setBoot(72, 'Loading library & presets…');
    const [charsRes, worldsRes, fmtRes, groupsRes] = await Promise.all([
        invoke('list_characters'),
        invoke('list_worlds'),
        invoke('get_formatting'),
        invoke('list_groups'),
    ]);
    state.characters = internCollectionAvatars(charsRes, 'file_name', 'char');
    state.worlds = worldsRes;
    state.formatting = fmtRes;
    state.groups = groupsRes;
    const hasMarkerLayout = Array.isArray(state.formatting.chat_prompts)
        && state.formatting.chat_prompts.some(p => p.marker);
    if (!Array.isArray(state.formatting.chat_prompts) || !state.formatting.chat_prompts.length || !hasMarkerLayout) {
        try {
            const chatPresetPayload = await invoke('get_preset', {
                category: 'openai',
                name: state.formatting.chat_preset || 'Default',
            });
            const extracted = extractChatPromptsFromPreset(chatPresetPayload);
            if (extracted.length) {
                const existingById = new Map((state.formatting.chat_prompts || []).map(p => [p.identifier, p]));
                state.formatting.chat_prompts = extracted.map(item => {
                    const prev = existingById.get(item.identifier);
                    return prev && !item.marker
                        ? { ...item, content: prev.content, enabled: prev.enabled }
                        : item;
                });
                applyChatPresetSettings(state.formatting, chatPresetPayload);
                await invoke('save_formatting', { formatting: state.formatting });
            }
        } catch { /* ignore if preset missing */ }
    }
    await ensureEmbeddedCardTags(true);
    setBoot(90, 'Preparing UI…');

    const apiKey = await invoke('get_api_key', { provider: state.settings.api_provider });
    const apiKeyEl = document.getElementById('api-key');
    if (apiKeyEl) apiKeyEl.value = apiKey || '';

    initNotificationAudioUnlock();

    initDialogueColorizer({
        getCfg: getPrefs,
        getActiveContext: () => ({
            activeCharFile: state.activeChar?.file_name || null,
            activePersonaId: getActivePersona()?.avatar_id || null,
            getAvatarDataUrl: (type, id) => {
                if (type === AUTHOR_TYPE.PERSONA) return state.personas.find(p => p.avatar_id === id)?.avatar_data_url;
                return state.characters.find(c => c.file_name === id)?.avatar_data_url;
            },
        }),
    });

    initBackgroundManager({
        getPrefs,
        saveUiState: persistUiState,
        getActiveChar: () => state.activeChar,
        showDialog,
        closeDialog,
        showToast,
        esc,
    });

    initStPanels({
        getSettings: () => state.settings,
        getFormatting: () => state.formatting,
        getPreviewCharacterFile: () => state.activeChar?.file_name || state.activeGroup?.members?.[0] || state.selectedChar?.file_name || state.characters[0]?.file_name || null,
        getActiveChatFile: () => state.activeChatFile,
        getPrefs,
        saveUiState: persistUiState,
        esc,
        showDialog,
        closeDialog,
        showToast,
        openManager,
        closeManager,
        updateSidebarState,
        applyUiReworkClasses,
        applyBackgroundFilters,
        applyFeatureVisibility,
        updateChatClock,
        speakAssistantText,
        updateDialogueStyles,
        applyCols,
        openColorPopover,
        reloadAllState,
    });
    await refreshPresetDropdowns();
    syncPanelsFromState();

    initUiRework({
        getPrefs,
        getCharacters: () => state.characters,
        getGroups: () => state.groups,
        getActivePersona,
        isOnWelcomeScreen: () => !state.activeChatFile,
        getGridMode: () => state.gridMode,
        openManager,
        closeManager,
        closeActiveChat,
        closeAllDrawers,
        toggleDrawer,
        openCharDetail: (char) => { openManager(MODE.CHARS); goToDetail(char); },
        openNewChatForChar: (char) => onNewChat(char),
        selectAndOpenChat: openChatSession,
        openGroupSession,
        openGroupEditor: openGroupEditorModal,
        showDialog,
        closeDialog,
        showToast,
        esc,
        truncate,
        formatDate,
        substituteMacros: substituteCardMacros,
    });

    if (!document.body.dataset.rtGlobalKeysBound) {
        document.body.dataset.rtGlobalKeysBound = '1';
        document.addEventListener('keydown', onKeyDown, true);
    }
    if (getPrefs().fullscreen_mode) {
        invoke('set_window_fullscreen', { fullscreen: true }).catch(() => {});
    }
    const chatScrollEl = document.getElementById('chat');
    chatScrollEl?.addEventListener('scroll', updateScrollBottomPill, { passive: true });
    document.getElementById('rt-scroll-bottom')?.addEventListener('click', () => {
        if (chatScrollEl) {
            chatScrollEl.scrollTo({ top: chatScrollEl.scrollHeight, behavior: 'smooth' });
        }
    });

    // Chat stage wiring
    document.getElementById('rt-chat-char-trigger')?.addEventListener('click', () => {
        if (state.activeGroup) {
            openGroupEditorModal(state.activeGroup);
        } else if (state.activeChar) {
            openManager(MODE.CHARS);
            goToDetail(state.activeChar, { edit: false });
        }
    });
    document.getElementById('rt-chat-persona-select')?.addEventListener('change', async (e) => {
        const pid = e.target.value;
        if (!pid) return;
        await invoke('set_active_persona', { avatarId: pid });
        await refreshPersonasAndSettings();
        syncTopbarPersonaSelector();
        renderChatMessages();
        const active = getActivePersona();
        showToast(`Persona: ${active?.name || 'Updated'} ✓`);
    });
    document.getElementById('btn-send')?.addEventListener('click', sendMessage);
    document.getElementById('btn-stop')?.addEventListener('click', () => {
        stopAutoMode(false);
        invoke('abort_generation');
    });
    document.getElementById('btn-summarize')?.addEventListener('click', openSummarizerModal);
    document.getElementById('btn-impersonate')?.addEventListener('click', () => runImpersonate({ intoComposer: true }));
    document.getElementById('btn-auto-mode')?.addEventListener('click', () => {
        if (state.autoModeActive) {
            stopAutoMode(true);
            invoke('abort_generation').catch(() => {});
            return;
        }
        const pop = document.getElementById('rt-auto-popover');
        const inp = document.getElementById('rt-auto-turns-inp');
        if (inp) inp.value = String(Math.max(1, Number(getPrefs().auto_mode_turns ?? 5)));
        pop?.classList.toggle('hidden');
    });
    document.getElementById('rt-auto-close-btn')?.addEventListener('click', () => {
        document.getElementById('rt-auto-popover')?.classList.add('hidden');
    });
    document.getElementById('rt-auto-start-btn')?.addEventListener('click', async () => {
        const pop = document.getElementById('rt-auto-popover');
        const inp = document.getElementById('rt-auto-turns-inp');
        const turns = Math.max(1, Math.min(100, parseInt(inp?.value || '5', 10) || 5));
        getPrefs().auto_mode_turns = turns;
        const optInp = document.getElementById('rt-opt-auto-turns');
        if (optInp) optInp.value = String(turns);
        await persistUiState();
        pop?.classList.add('hidden');
        await startAutoMode(turns);
    });
    const attachInput = document.getElementById('chat-attach-input');
    document.getElementById('btn-attach-img')?.addEventListener('click', () => attachInput?.click());
    attachInput?.addEventListener('change', async (e) => {
        await attachComposerFiles(e.target.files);
        e.target.value = '';
    });
    document.getElementById('btn-imagine-img')?.addEventListener('click', () => {
        const comp = document.getElementById('send_textarea');
        const cur = comp?.value.trim();
        if (cur && !cur.startsWith('/imagine')) {
            comp.value = `/imagine ${cur}`;
            sendMessage();
            return;
        }
        showDialog(`
            <div class="ccm-dlg-content">
                <h3>🎨 Generate Image</h3>
                <input type="text" id="rt-imagine-prompt" class="ccm-field-input" placeholder="Describe the image to generate…" style="margin:12px 0" />
                <div class="ccm-dlg-actions">
                    <button type="button" id="rt-imagine-ok" class="ccm-btn-primary">Generate</button>
                    <button type="button" id="rt-imagine-no" class="ccm-btn-secondary">Cancel</button>
                </div>
            </div>
        `);
        const inp = document.getElementById('rt-imagine-prompt');
        inp?.focus();
        document.getElementById('rt-imagine-no')?.addEventListener('click', closeDialog);
        document.getElementById('rt-imagine-ok')?.addEventListener('click', () => {
            const prompt = inp?.value.trim();
            closeDialog();
            if (prompt) runImagineGeneration(prompt);
        });
    });
    document.getElementById('rt-chat-avatar')?.addEventListener('click', () => {
        if (state.activeChar) openZoomedAvatar(state.activeChar.avatar_data_url, state.activeChar.name);
    });
    const sendFormEl = document.getElementById('send_form');
    sendFormEl?.addEventListener('dragover', (e) => { e.preventDefault(); });
    sendFormEl?.addEventListener('drop', async (e) => {
        if (e.dataTransfer?.files?.length) {
            e.preventDefault();
            await attachComposerFiles(e.dataTransfer.files);
        }
    });
    const composer = document.getElementById('send_textarea');
    composer.addEventListener('paste', async (e) => {
        const items = [...(e.clipboardData?.items || [])];
        const imgFiles = items.filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
        if (imgFiles.length) {
            e.preventDefault();
            await attachComposerFiles(imgFiles);
        }
    });
    composer.addEventListener('input', () => {
        composer.style.height = 'auto';
        composer.style.height = `${Math.min(180, composer.scrollHeight)}px`;
    });
    composer.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    });

    await listen('llm-delta', (event) => {
        if (!state.isGenerating) return;
        state.streamingText += event.payload.delta;
        scheduleStreamRender();
    });

    await listen('impersonate-delta', (event) => {
        if (!state.isImpersonating) return;
        state.impersonateRaw += event.payload.delta;
        const clean = stripThinkingTags(state.impersonateRaw);
        state.streamingText = clean;
        scheduleStreamRender();
        const comp = document.getElementById('send_textarea');
        if (comp && !state.autoModeActive) {
            comp.value = clean;
            comp.style.height = 'auto';
            comp.style.height = `${Math.min(180, comp.scrollHeight)}px`;
        }
    });

    await listen('summarize-delta', (event) => {
        if (!state.isSummarizing) return;
        state.summarizeRaw += event.payload.delta;
        const sumEl = document.getElementById('rt-sum-text');
        if (sumEl) {
            sumEl.value = stripThinkingTags(state.summarizeRaw);
            sumEl.scrollTop = sumEl.scrollHeight;
        }
    });

    await listen('llm-usage', (event) => {
        updateLastTokenUsage(event.payload);
    });

    applyBackgroundFilters();
    applyFeatureVisibility();
    syncChatShellVisibility();
    updateChatClock();
    setInterval(updateChatClock, 1000);
    await applyActiveCharacterBackground();
    await refreshTokenCounter();
    setBoot(100, 'Ready');
    bootEl?.classList.add('rt-boot-done');
    setTimeout(() => bootEl?.remove(), 300);
}

bootstrap().catch((err) => {
    console.error('Bootstrap failed:', err);
    document.getElementById('rt-boot-screen')?.classList.add('rt-boot-done');
    showToast(`Startup error: ${err}`, true);
});
