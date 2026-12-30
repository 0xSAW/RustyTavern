import {canonEditor} from './canon.js';
import { orderedForks, bindForkOrder } from './fork-order.js';
import {bindSideCharacters} from './side-characters.js';
import {bindNotebook} from './notebook.js';
import {popup,ask,glyph} from './actions.js';
/**
 * ═══════════════════════════════════════════════════════════════════
 *  RustyTavern — Desktop Roleplay Client Shell
 *  Fullscreen Manager, Detail Tabs, Tags, Personas, Gallery & Chat Engine.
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
    clearBackgroundsCache,
    initBackgroundManager,
} from './backgrounds-manager.js';
import {
    initStPanels,
    syncPanelsFromState,
    refreshPresetDropdowns,
    refreshBackgroundsDrawer,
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
    clearCustomNotificationSound,
} from './notifications.js';
import { UI_ICONS, getProviderIconSvg, primeModelLineage } from './icons.js';
import { archiveDialog, boxIcon } from './archive.js';
import { bindModelIcons, useModelEndpoint, modelDetails, overrideFamily, MODEL_ICON_KEYS } from './icons.js';
import { openLoreEntryEditor, draftFromCardEntry, draftToCardEntry, draftFromWorldEntry, draftToWorldEntry } from './lore-editor.js';
import { renderTracePanel, normalizeSwipeTraces, suspectForExtra } from './context-inspector.js';
import { hasActiveEdit } from './shared-sync.js';

const invoke = window.rtInvoke ?? window.__TAURI__.core.invoke;
const { listen } = window.__TAURI__.event;

const VIEW = { GRID: 'grid', DETAIL: 'detail', GROUP_DETAIL: 'group_detail', PERSONA_DETAIL: 'persona_detail' };

const THEMES = ['midnight', 'onyx', 'ember', 'grove', 'fjord', 'heather', 'mocha', 'tide', 'mulberry', 'graphite', 'daylight'];

function applyTheme(theme) {
    const name = THEMES.includes(theme) ? theme : 'midnight';
    const root = document.documentElement;
    const apply = () => {
        root.dataset.theme = name;
        try { localStorage.setItem('rt-theme', name); } catch { /* storage unavailable */ }
    };
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (root.dataset.theme === name || reduceMotion || typeof document.startViewTransition !== 'function') {
        apply();
        return;
    }
    document.startViewTransition(apply);
}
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
    activeTts: { playing: false, msgIndex: null, source: null },
    ttsEpoch: 0,
    isGenerating: false,
    generatingAsSwipe: false,
    stickToBottom: true,
    streamingText: '',
    isImpersonating: false,
    impersonateRaw: '',
    isSummarizing: false,
    isSummarizingPersona: false,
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
    selectedAvatarFull: null,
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

function formatBytesLocal(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatPreviewHtml(rawText, charName = '') {
    const noThink = stripThinkingTags(rawText || '');
    const cleaned = stripCensoredGenerationTags(noThink);
    const expanded = substituteCardMacros(cleaned, charName).replace(/\s+/g, ' ').trim();
    const clipped = truncate(expanded, 130);
    return formatRichTextSegment(clipped, { streaming: false, allowDetails: false });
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

/**
 * Invisible characters a model can slip inside a tag (`<\u200bthink>`). ZWSP, ZWNJ and BOM only:
 * ZWJ (U+200D) belongs to emoji sequences and is never touched.
 */
const THINK_TAG_INVISIBLES = /[\u200b\u200c\ufeff]/g;
const THINK_TAG_SPAN = /<[\u200b\u200c\ufeff\s]*\/?[\u200b\u200c\ufeff\s]*[A-Za-z][^>]{0,60}>/g;
const THINK_TAG_FRAGMENT = /<[\u200b\u200c\ufeff\s]*\/?[\u200b\u200c\ufeff\s]*[A-Za-z][^>]{0,60}$/;
const THINK_TAG_ENTITY = /&lt;(\/?)[\u200b\u200c\ufeff]*\s*(thinking|thought|reasoning|think)\b([^&]{0,60}?)&gt;/gi;

/** Drops invisibles that sit inside a tag (`<\u200bthink>`, `</think\u200b>`), never outside one. */
function stripTagInvisibles(text) {
    return String(text ?? '')
        .replace(THINK_TAG_SPAN, (tag) => tag.replace(THINK_TAG_INVISIBLES, ''))
        .replace(THINK_TAG_FRAGMENT, (fragment) => fragment.replace(THINK_TAG_INVISIBLES, ''));
}

/** Turns escaped `&lt;think&gt;` into a real tag so it can be parsed like one. */
function unescapeThinkTagEntities(text) {
    return String(text ?? '').replace(
        THINK_TAG_ENTITY,
        (_, slash, name, attrs) => `<${slash}${name}${attrs}>`,
    );
}

/** Canonical reasoning markup, ready for the tolerant tag regular expressions. */
function normalizeThinkMarkup(text) {
    return stripTagInvisibles(unescapeThinkTagEntities(text));
}

/**
 * Muse Glimmer / TheDrummer Amuse-Glummer recipient channels.
 *
 * The model writes private reasoning addressed `to=self` and the visible reply `to=user`.
 * Streamed through a llama.cpp server the role headers arrive as literal prose markers: the text
 * starts with `to=self*` and the answer begins after `assistant to=user*`. The template's own
 * control-token form is `<|start|>assistant to=self<|message|>…<|eom|><|start|>assistant to=user<|message|>…`.
 */
const GLUMMER_OPEN_RX = /^\s*(?:<\|\s*start\s*\|>\s*)?(?:assistant\s+)?to=self\s*(?:<\|message\|>|\*)?\s*/i;
const GLUMMER_CLOSE_RX = /(?:<\|\s*eom\s*\|>\s*)?(?:<\|\s*start\s*\|>\s*)?(?:assistant\s+)?to=user\s*(?:<\|message\|>|\*)?\s*/i;
const GLUMMER_CLOSE_FORMS = [
    '<|start|>assistant to=user<|message|>',
    'assistant to=user*',
    'assistant to=user',
    'to=user*',
    'to=user',
];

function stripTrailingGlummerClose(text) {
    const out = String(text ?? '').replace(/\s+$/, '');
    const lower = out.toLowerCase();
    for (const full of GLUMMER_CLOSE_FORMS) {
        const max = Math.min(full.length - 1, out.length);
        for (let n = max; n >= 4; n -= 1) {
            if (lower.endsWith(full.slice(0, n))) return out.slice(0, out.length - n).trimEnd();
        }
    }
    return out;
}

function parseGlummerChannels(text, streaming) {
    const src = String(text ?? '');
    const open = src.match(GLUMMER_OPEN_RX);
    if (!open) return null;
    const rest = src.slice(open[0].length);
    const close = rest.match(GLUMMER_CLOSE_RX);
    if (close) {
        return { thought: rest.slice(0, close.index), scene: rest.slice(close.index + close[0].length), closed: true };
    }
    const cleanRest = stripTrailingGlummerClose(rest);
    if (streaming) return { thought: cleanRest, scene: '', live: true };
    const split = splitUnclosedThought(cleanRest);
    if (split) return { thought: split.thought, scene: split.scene };
    return { thought: '', scene: cleanRest };
}

/**
 * Where does an *unclosed* reasoning block stop being reasoning?
 *
 * Models sometimes open a think block and never close it, then write the scene inside the same
 * block. Folding everything into a panel would hide the reply, so we look for the first line, at a
 * paragraph break, that reads like scene text: quoted dialogue, an asterisk action, a dash line, a
 * bracketed beat, or "Name says/does…". The prefix above that line is the thought, the rest is the
 * reply. `null` means nothing looks like a scene, and the caller must not hide the text.
 */
const SCENE_LINE_START = new RegExp(
    '^\\s*(?:'
    + '["“«»"\']'                       // quoted dialogue
    + '|[*_](?=\\S)'                     // *action* / _action_ (not a bullet marker)
    + '|[—–]'                            // em/en dash line
    + '|[\\[（【(]'                       // bracketed beat
    + '|[A-Z][\\p{L}\'’-]+(?:\\s+[A-Z][\\p{L}\'’-]+)?\\s+(?:'
    + 'says|said|speaks|spoke|whispers|whispered|mutters|muttered|asks|asked|replies|replied'
    + '|answers|answered|calls|called|shouts|shouted|adds|added|continues|continued|begins|began'
    + '|nods|nodded|smiles|smiled|laughs|laughed|sighs|sighed|turns|turned|looks|looked'
    + '|steps|stepped|walks|walked|sits|sat|stands|stood|leans|leaned|smirks|grinned|grins'
    + '|frowns|shrugs|pauses|exhales|inhales|scoffs|chuckles|hums| glances|glances|watches|watched'
    + ')\\b'
    + ')',
    'u',
);

function splitUnclosedThought(text) {
    const src = String(text ?? '');
    if (!src.trim()) return null;
    const lines = src.split('\n');
    let offset = 0;
    let sawBlank = false;
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const isBlank = !line.trim();
        if (isBlank) {
            sawBlank = true;
        } else if (i > 0 && sawBlank && SCENE_LINE_START.test(line)) {
            const thought = src.slice(0, offset).trim();
            const scene = src.slice(offset).trim();
            if (thought && scene) return { thought, scene };
            return null;
        }
        offset += line.length + 1;
    }
    return null;
}

function buildReasoningPanelHtml(thoughtRaw, isStreamingBlock = false, streaming = false, trace = null) {
    // Nested markers never belong inside the panel: drop the tokens but keep the words around them.
    const body = normalizeThinkMarkup(String(thoughtRaw || ''))
        .replace(/<\s*\/?\s*(?:thinking|thought|reasoning|think)\b[^>]*>?/gi, '')
        .trim();
    const expanded = !streaming && !isStreamingBlock && state.formatting?.reasoning_auto_expand;
    const amount = trace?.thought_tokens || Math.ceil(body.length / 4);
    const prefix = trace?.thought_tokens && !trace.thought_estimated ? '' : '≈';
    return `<details class="rt-think-box"${expanded ? ' open' : ''}>
        <summary class="rt-think-summary">
            <svg class="rt-thought-icon" width="24" height="24" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M8.2 17.2a4.9 4.9 0 0 1-1.5-9.55 5 5 0 0 1 7.8-3.3 5.25 5.25 0 0 1 8.1 4.1 4.7 4.7 0 0 1-1.7 9.1 5.1 5.1 0 0 1-6.7 1.45 4.6 4.6 0 0 1-6-1.8Z"/>
                <circle cx="8.4" cy="22.3" r="1.65"/><circle cx="4" cy="25.4" r="1.05" fill="currentColor" stroke="none"/>
            </svg>
            <span>${isStreamingBlock ? 'Thinking…' : 'Thought process'}</span>
            <span class="rt-think-meta">${prefix}${amount.toLocaleString()} tok</span>
            <span aria-hidden="true" class="rt-think-chev">›</span>
        </summary>
        <div class="rt-think-body">${streaming && !body.includes("![") ? esc(body) : formatRichTextSegment(body, { streaming: false, allowDetails: false })}</div>
    </details>`;
}

function sanitizeInlineColor(raw) {
    const clean = String(raw || '').trim();
    if (/^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,24}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*[\d.]+)?\s*\)|hsla?\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*[\d.]+)?\s*\))$/.test(clean)) {
        return clean;
    }
    return null;
}

function formatRichTextSegment(rawText, { streaming = false, allowDetails = true, trace = null } = {}) {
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
        //    Tolerant on purpose: the model may slip invisible characters inside the tag
        //    (`<\u200bthink>`), add attributes or spacing, use mixed case, escape the tag
        //    (`&lt;think&gt;`), leave the block open mid-stream or stop in a half-written
        //    `</think`. Nothing that looks like a marker may reach the bubble.
        if (state.formatting?.reasoning_auto_parse !== false) {
            const THINK_TAGS = 'thinking|thought|reasoning|think';
            const panel = (inner, isLive) => `${stash(buildReasoningPanelHtml(inner, isLive, streaming, trace))}\n`;

            prepared = normalizeThinkMarkup(prepared);

            // a0) Muse Glimmer / Amuse-Glummer recipient channels (`to=self` thought, `to=user` reply)
            const glummer = parseGlummerChannels(prepared, streaming);
            if (glummer) {
                if (glummer.live) {
                    prepared = panel(glummer.thought, true);
                } else if (glummer.closed || glummer.thought) {
                    prepared = `${panel(glummer.thought, false)}\n${glummer.scene}`;
                } else {
                    prepared = `\n${glummer.scene.replace(/^\s+/, '')}`;
                }
            }

            // a) complete pair with the same tag name on both ends
            const pairRx = new RegExp(`<\\s*(${THINK_TAGS})\\b[^>]*>([\\s\\S]*?)<\\s*\\/\\s*\\1\\b[^>]*>\\s*`, 'gi');
            prepared = prepared.replace(pairRx, (_, _tag, inner) => panel(inner, false));

            // b) block whose closing tag is still being typed (`</think` with no `>` yet)
            const partialCloseRx = new RegExp(`<\\s*(${THINK_TAGS})\\b[^>]*>([\\s\\S]*?)<\\s*\\/\\s*\\1\\b[^>]*$`, 'i');
            prepared = prepared.replace(partialCloseRx, (_, _tag, inner) => panel(inner, streaming));

            // c) block that never closed. While streaming it stays a live thinking panel; on a
            //    finished reply the scene may have been written inside the block, so only the prefix
            //    above the first scene-looking line is paneled. With no detectable scene the text is
            //    left as prose with the marker dropped: a stray marker beats an invisible reply.
            const openOnlyRx = new RegExp(`<\\s*(${THINK_TAGS})\\b[^>]*>([\\s\\S]*)$`, 'i');
            prepared = prepared.replace(openOnlyRx, (_, _tag, inner) => {
                if (streaming) return panel(inner, true);
                const split = splitUnclosedThought(inner);
                if (!split) return `\n${inner.replace(/^\s+/, '')}`;
                return `${panel(split.thought, false)}\n${split.scene}`;
            });

            // d) custom prefix/suffix from Advanced Formatting when they are not one of the tags above.
            //    The configured strings are normalised the same way, so a ZWSP-laced prefix still matches.
            const rPre = normalizeThinkMarkup(state.formatting?.reasoning?.prefix || '').trim();
            const rSuf = normalizeThinkMarkup(state.formatting?.reasoning?.suffix || '').trim();
            if (rPre && rSuf && !new RegExp(`^<\\s*\\/?\\s*(?:${THINK_TAGS})\\b[^>]*>$`, 'i').test(rPre)) {
                const escRx = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                prepared = prepared.replace(
                    new RegExp(`${escRx(rPre)}([\\s\\S]*?)${escRx(rSuf)}\\s*`, 'g'),
                    (_, inner) => panel(inner, false),
                );
                const openIdx = prepared.indexOf(rPre);
                if (openIdx !== -1) {
                    prepared = `${prepared.slice(0, openIdx)}${panel(prepared.slice(openIdx + rPre.length), streaming)}`;
                }
            }

            // e) safety net: canonicalise any surviving marker and fold it into a panel
            const leftoverRx = new RegExp(`<\\s*\\/?\\s*(?:${THINK_TAGS})\\b[^>]*>?`, 'i');
            if (leftoverRx.test(prepared)) {
                const openMark = '@@RTTHINKOPEN@@';
                const closeMark = '@@RTTHINKCLOSE@@';
                prepared = prepared
                    .replace(new RegExp(`<\\s*\\/\\s*(?:${THINK_TAGS})\\b[^>]*>?`, 'gi'), closeMark)
                    .replace(new RegExp(`<\\s*(?:${THINK_TAGS})\\b[^>]*>?`, 'gi'), openMark);
                prepared = prepared.replace(new RegExp(`${openMark}([\\s\\S]*?)${closeMark}\\s*`, 'g'), (_, inner) => panel(inner, false));
                prepared = prepared.replace(new RegExp(`${openMark}([\\s\\S]*)$`), (_, inner) => panel(inner, streaming));
                // an orphan closing marker (no opener) carries no thought — drop it, never print it
                prepared = prepared.split(closeMark).join('');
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
        // Quotes pair by role, not by matching glyph: the first delimiter opens, the next one closes,
        // whichever glyph it turns out to be ("…”, “…", “…”). An unmatched opener stays plain text.
        const QUOTE_DELIM = '(?:&quot;|“|”|„)';
        const withQuotes = escaped.replace(
            new RegExp(`(${QUOTE_DELIM})((?:(?!${QUOTE_DELIM})[\\s\\S])+?)(${QUOTE_DELIM})`, 'g'),
            '<q>$1$2$3</q>',
        );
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

function renderMessageText(text, charName = '', { streaming = false, trace = null } = {}) {
    const cleaned = stripCensoredGenerationTags(text);
    const macroText = substituteCardMacros(cleaned, charName);
    return formatRichTextSegment(macroText, { streaming, allowDetails: true, trace });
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

async function saveCollectionName(file, name) {
    const prefs = getPrefs();
    const previous = prefs.chat_collection_names;
    const names = { ...previous };
    if (name.trim()) names[file] = name.trim();
    else delete names[file];
    prefs.chat_collection_names = names;
    try {
        await persistUiState();
    } catch (error) {
        prefs.chat_collection_names = previous;
        throw error;
    }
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

function autoAssignMatchingCardTags(tagObj) {
    if (!tagObj?.id || !tagObj?.name || !Array.isArray(state.characters) || !state.uiState) return 0;
    if (!state.uiState.tag_map || typeof state.uiState.tag_map !== 'object') state.uiState.tag_map = {};
    const targetLower = tagObj.name.trim().toLowerCase();
    if (!targetLower) return 0;
    let matchedCount = 0;
    for (const ch of state.characters) {
        if (!Array.isArray(ch.tags) || !ch.tags.length) continue;
        const hasInternal = ch.tags.some(raw => String(raw || '').trim().toLowerCase() === targetLower);
        if (!hasInternal) continue;
        if (!Array.isArray(state.uiState.tag_map[ch.file_name])) {
            state.uiState.tag_map[ch.file_name] = [];
        }
        if (!state.uiState.tag_map[ch.file_name].includes(tagObj.id)) {
            state.uiState.tag_map[ch.file_name].push(tagObj.id);
            matchedCount++;
        }
    }
    return matchedCount;
}

function assignExistingTagsToCharacter(charSummary) {
    if (!charSummary?.file_name || !Array.isArray(charSummary.tags) || !state.uiState) return false;
    if (!Array.isArray(state.uiState.tags)) state.uiState.tags = [];
    if (!state.uiState.tag_map || typeof state.uiState.tag_map !== 'object') state.uiState.tag_map = {};
    let changed = false;
    for (const raw of charSummary.tags) {
        const name = String(raw || '').trim();
        if (!name) continue;
        const existing = state.uiState.tags.find(t => t.name.toLowerCase() === name.toLowerCase());
        if (!existing) continue;
        if (!Array.isArray(state.uiState.tag_map[charSummary.file_name])) {
            state.uiState.tag_map[charSummary.file_name] = [];
        }
        if (!state.uiState.tag_map[charSummary.file_name].includes(existing.id)) {
            state.uiState.tag_map[charSummary.file_name].push(existing.id);
            changed = true;
        }
    }
    return changed;
}

async function ensureEmbeddedCardTags() {
    // Card tags remain hidden inside character card metadata (`ch.tags`) unless
    // matched by an existing tag or explicitly added by the user.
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
    let isNew = false;
    if (!tag) {
        tag = {
            id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            filter_state: TAG_STATE.UNDEFINED,
            create_date: Date.now(),
        };
        state.uiState.tags.push(tag);
        isNew = true;
    }
    const map = state.uiState.tag_map;
    if (!Array.isArray(map[char.file_name])) map[char.file_name] = [];
    if (!map[char.file_name].includes(tag.id)) map[char.file_name].push(tag.id);
    if (isNew) {
        const extra = autoAssignMatchingCardTags(tag);
        if (extra > 0) {
            showToast(`Tag "${tag.name}" auto-matched ${extra} other character${extra === 1 ? '' : 's'} ✓`);
        }
    }
    persistUiState();
    return true;
}

// ─── Filtering & Sorting ─────────────────────────────────────────

function sorted(list) {
    const a = [...list];
    const sort = getPrefs().sort;
    if (sort === 'az') return a.sort((x, y) => (x.name || '').localeCompare(y.name || ''));
    if (sort === 'za') return a.sort((x, y) => (y.name || '').localeCompare(x.name || ''));
    if (sort === 'import-new' || sort === 'import-old') {
        const direction = sort === 'import-new' ? -1 : 1;
        return a.sort((x,y) => direction * ((x.imported_at || 0) - (y.imported_at || 0))
            || x.file_name.localeCompare(y.file_name));
    }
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
    document.getElementById('rt-side-characters').hidden = prefs.show_side_characters === false;
    document.body.classList.toggle('rt-hide-tts', prefs.enable_tts === false);
    document.body.classList.toggle('rt-hide-attach', prefs.enable_attach_image === false);
    document.body.classList.toggle('rt-hide-imggen', prefs.enable_image_gen === false);
}

// ═════════════════════════════════════════════════════════════════
//  ADVANCED CONTEXT MODE  (UiPrefs.context_advanced, off by default)
//  While off no new control is rendered: bubbles, popovers and the
//  top bar look exactly as they did before this feature existed.
// ═════════════════════════════════════════════════════════════════

function isContextAdvanced() {
    return Boolean(state.uiState?.prefs?.context_advanced);
}

function applyContextAdvancedChrome() {
    const on = isContextAdvanced();
    document.body.classList.toggle('rt-ctx-advanced', on);
    const chk = document.getElementById('rt-opt-context-advanced');
    if (chk) chk.checked = on;
    if (!on) document.getElementById('rt-ctx-inspector')?.classList.add('closedDrawer');
}

async function setContextAdvanced(on, { announce = true } = {}) {
    if (!state.uiState?.prefs) return;
    state.uiState.prefs.context_advanced = Boolean(on);
    applyContextAdvancedChrome();
    await persistUiState();
    renderChatMessages({ preserveScroll: true });
    await refreshTokenCounter();
    if (announce) showToast(on ? 'Advanced context inspector enabled' : 'Advanced context inspector disabled');
}

function openContextInspector(index, swipeIndex = null) {
    const msg = state.transcript?.messages?.[index];
    const body = document.getElementById('rt-ctx-inspector-body');
    const pill = document.getElementById('rt-ctx-inspector-pill');
    const panel = document.getElementById('rt-ctx-inspector');
    if (!body || !panel) return;

    const declaredSwipes = Array.isArray(msg?.swipes) ? msg.swipes.length : 1;
    const currentSwipe = Math.min(Math.max(0, Number(msg?.swipe_id) || 0), Math.max(0, declaredSwipes - 1));
    const swipeTraces = normalizeSwipeTraces(msg?.extra, currentSwipe, declaredSwipes);
    const swipeCount = swipeTraces.length;
    const viewIndex = Number.isInteger(swipeIndex)
        ? Math.min(Math.max(0, swipeIndex), swipeCount - 1)
        : currentSwipe;
    const viewingCurrent = viewIndex === currentSwipe;
    const subtitle = `message ${index + 1}${swipeCount > 1
        ? ` · swipe ${viewIndex + 1}/${swipeCount}${viewingCurrent ? ' (current)' : ''}`
        : ''}`;

    body.innerHTML = renderTracePanel(swipeTraces[viewIndex], {
        title: `Context for ${msg?.name || 'this reply'}`,
        subtitle,
        swipes: swipeTraces,
        swipeIndex: viewIndex,
        canDeleteSwipe: !state.isGenerating,
        suspect: suspectForExtra(msg?.extra, viewIndex, currentSwipe),
    });
    body.scrollTop = 0;
    body.querySelectorAll('[data-rt-swipe-index]').forEach((btn) => {
        btn.addEventListener('click', (event) => {
            if (event.target.closest('[data-rt-swipe-delete]')) return;
            openContextInspector(index, Number(btn.dataset.rtSwipeIndex));
        });
    });
    body.querySelectorAll('[data-rt-swipe-delete]').forEach((btn) => {
        btn.addEventListener('click', async (event) => {
            event.stopPropagation();
            if (state.isGenerating) {
                showToast('Wait for the reply to finish before deleting a swipe', true);
                return;
            }
            await deleteSwipe(index, Number(btn.dataset.rtSwipeDelete));
            const panel = document.getElementById('rt-ctx-inspector');
            if (panel?.classList.contains('openDrawer') && state.transcript?.messages?.[index]) {
                openContextInspector(index);
            }
        });
    });
    if (pill) pill.textContent = msg?.name || '';
    if (panel.classList.contains('closedDrawer')) toggleDrawer('rt-ctx-inspector');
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
    const labelEl = document.getElementById('rt-chat-persona-label');
    const av = document.getElementById('rt-chat-persona-avatar');
    const pop = document.getElementById('rt-persona-popover');
    const active = getActivePersona();

    if (labelEl) labelEl.textContent = active?.name || state.settings?.user_name || 'User';
    if (av) {
        av.src = active?.avatar_data_url || state.activeChar?.avatar_data_url || '';
        av.style.display = av.src ? '' : 'none';
    }
    if (!pop) return;

    const personas = state.personas || [];
    pop.innerHTML = `
        <div class="rt-pq-head">
            <span>Personas (${personas.length})</span>
            <span class="ccm-muted" style="font-weight:500">Quick Swap</span>
        </div>
        <div class="rt-pq-list">
            ${personas.map(p => {
                const isAct = p.avatar_id === active?.avatar_id;
                const desc = cleanCardPreview(p.description || '');
                const sub = desc ? truncate(desc, 42) : (p.is_default ? 'Default Persona' : 'Click to activate');
                return `
                    <button type="button" class="rt-pq-item ${isAct ? 'rt-pq-active' : ''}" data-pid="${esc(p.avatar_id)}" role="option" aria-selected="${isAct}">
                        <img src="${esc(p.avatar_data_url || '')}" alt="${esc(p.name)}" />
                        <div class="rt-pq-meta">
                            <span class="rt-pq-name">${esc(p.name)}</span>
                            <span class="rt-pq-desc">${esc(sub)}</span>
                        </div>
                        ${isAct ? '<span class="rt-pq-check">✓</span>' : ''}
                    </button>
                `;
            }).join('') || '<div class="ccm-muted" style="padding:10px;text-align:center;font-size:0.78rem">No personas found</div>'}
        </div>
        <div class="rt-pq-foot">
            <button type="button" id="rt-pq-manage-btn" class="ccm-btn-xs">⚙ Manage Personas</button>
        </div>
    `;

    pop.querySelectorAll('.rt-pq-item').forEach(btn => {
        btn.addEventListener('click', async () => {
            const pid = btn.dataset.pid;
            closePersonaPopover();
            if (!pid || pid === active?.avatar_id) return;
            await invoke('set_active_persona', { avatarId: pid });
            await refreshPersonasAndSettings();
            syncTopbarPersonaSelector();
            renderChatMessages({ preserveScroll: true });
            await refreshTokenCounter();
            const next = getActivePersona();
            showToast(`Persona: ${next?.name || 'Updated'} ✓`);
        });
    });

    document.getElementById('rt-pq-manage-btn')?.addEventListener('click', () => {
        closePersonaPopover();
        openManager(MODE.PERSONAS);
    });
}

function closePersonaPopover() {
    const pop = document.getElementById('rt-persona-popover');
    const trig = document.getElementById('rt-chat-persona-trigger');
    pop?.classList.add('hidden');
    trig?.setAttribute('aria-expanded', 'false');
}

function closeForkPopover() {
    const pop = document.getElementById('rt-fork-popover');
    const pill = document.getElementById('rt-fork-pill');
    pop?.classList.add('hidden');
    pill?.setAttribute('aria-expanded', 'false');
}

function switchActiveTranscriptToNewFile(newChatFile, newTranscript) {
    ++navigationId;
    saveDraft();
    state.activeChatFile = newChatFile;
    state.transcript = newTranscript;
    restoreDraft();
    state.stickToBottom = true;
    state.pendingAttachments = [];
    renderComposerAttachments();

    if (state.activeChar) {
        const prefs = getPrefs();
        if (!prefs.last_opened_chats || typeof prefs.last_opened_chats !== 'object') {
            prefs.last_opened_chats = {};
        }
        prefs.last_opened_chats[state.activeChar.file_name] = newChatFile;
        persistUiState().catch(() => {});
        document.getElementById('rt-chat-char-trigger').title = `${state.activeChar.name} (${stripJsonl(newChatFile)}) · Click to view Character Card`;
    } else if (state.activeGroup) {
        state.activeGroup.chat_file = newChatFile;
    }

    renderChatMessages();
    syncSummaryIndicator();
    if (!document.getElementById('rt-quick-memory-win')?.classList.contains('hidden')) {
        renderQuickMemoryWindow();
    }
    refreshTokenCounter();
}

async function forkCurrentChat(upToIndex = null) {
    const isGroup = Boolean(state.activeGroup);
    if ((!state.activeChar && !isGroup) || !state.activeChatFile || state.isGenerating) return;
    try {
        const res = await invoke('fork_chat', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
            upToIndex: upToIndex === null || upToIndex === undefined ? null : upToIndex,
        });
        switchActiveTranscriptToNewFile(res.chat_file, res.transcript);
        showToast(
            upToIndex === null || upToIndex === undefined
                ? 'Forked chat from last message ✓'
                : `Forked chat at message #${upToIndex + 1} ✓`
        );
    } catch (err) {
        showToast(`Fork failed: ${err}`, true);
    }
}

async function wipeAndContinueCurrentChat() {
    const isGroup = Boolean(state.activeGroup);
    if ((!state.activeChar && !isGroup) || !state.activeChatFile || state.isGenerating) return;

    if (state.isSummarizingPersona || state.isSummarizing) return;
    state.isSummarizingPersona = true;
    let unlisten = null;
    try {
        document.body.classList.add('rt-nav-locked');
        showDialog(`
            <div class="ccm-dlg-content ccm-dlg-left" style="max-width:440px">
                <h3 style="margin:0 0 8px">✨ Wipe Chat &amp; Continue with AI Summary</h3>
                <p class="ccm-muted" id="rt-wipe-status" style="margin:0 0 12px;font-size:0.84rem">
                    Summarizing previous context into Story Summary &amp; keeping last message…
                </p>
                <div class="ccm-cp-progress-wrap" style="margin-bottom:6px">
                    <div class="ccm-cp-progress-bar" id="rt-wipe-progress-bar" style="width:6%"></div>
                </div>
                <button type="button" id="rt-wipe-stop" class="ccm-btn-secondary" disabled>Stop</button>
            </div>
        `);
        unlisten = await listen('wipe-continue-progress', (ev) => {
            const p = ev.payload || {};
            const bar = document.getElementById('rt-wipe-progress-bar');
            const st = document.getElementById('rt-wipe-status');
            if (bar) bar.style.width = `${Math.max(0, Math.min(100, Number(p.percent) || 0))}%`;
            if (st && p.stage) st.textContent = p.stage;
        });
        const stop = document.getElementById('rt-wipe-stop');
        stop.disabled = false;
        stop.onclick = () => invoke('abort_generation').catch(err => showToast(String(err), true));
        const res = await invoke('wipe_and_continue_chat', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
        });
        state.isSummarizingPersona = false;
        document.body.classList.remove('rt-nav-locked');
        closeDialog();
        switchActiveTranscriptToNewFile(res.chat_file, res.transcript);
        showToast('Started wiped chat with Story Summary & last message ✓');
    } catch (err) {
        state.isSummarizingPersona = false;
        document.body.classList.remove('rt-nav-locked');
        closeDialog();
        showToast(`Wipe & Continue failed: ${err}`, true);
    } finally {
        if (unlisten) unlisten();
        state.isSummarizingPersona = false;
        document.body.classList.remove('rt-nav-locked');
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

function getChatQuickMemories() {
    const meta = state.transcript?.header?.chat_metadata || {};
    if (Array.isArray(meta.quick_memories)) {
        return meta.quick_memories
            .map((m, i) => {
                if (typeof m === 'string') {
                    return m.trim() ? { id: `qm_${i}`, text: m.trim(), lock_from_compact: false } : null;
                }
                const text = String(m?.text || '').trim();
                if (!text) return null;
                return {
                    id: String(m?.id || `qm_${i}`),
                    text,
                    lock_from_compact: Boolean(m?.lock_from_compact),
                };
            })
            .filter(Boolean);
    }
    if (Array.isArray(meta.pinned_memories)) {
        return meta.pinned_memories
            .map((m, i) => {
                const text = String(m || '').trim();
                return text ? { id: `qm_legacy_${i}`, text, lock_from_compact: false } : null;
            })
            .filter(Boolean);
    }
    return [];
}

function syncSummaryIndicator() {
    const dot = document.getElementById('rt-sum-dot');
    if (!dot) return;
    const meta = state.transcript?.header?.chat_metadata || {};
    const hasSum = Boolean(String(meta.summary || '').trim());
    const hasQm = getChatQuickMemories().length > 0;
    dot.classList.toggle('hidden', !hasSum && !hasQm);
}

function syncChatShellVisibility() {
    const inChat = Boolean((state.activeChar || state.activeGroup) && state.activeChatFile);
    document.getElementById('rt-chat-topbar').classList.toggle('hidden', !inChat);
    document.getElementById('form_sheld').classList.toggle('hidden', !inChat);
    if (!inChat) {
        document.getElementById('rt-scroll-bottom')?.classList.remove('rt-sb-show');
        document.getElementById('rt-auto-popover')?.classList.add('hidden');
        document.getElementById('rt-quick-memory-win')?.classList.add('hidden');
        document.getElementById('rt-memory-pill')?.classList.remove('rt-mem-open');
        closePersonaPopover();
        hideSelectionQuickMenu();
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

// ── Chat scroll pinning ──────────────────────────────────────────────
// The chat follows a streaming reply only while the reader is pinned to the bottom. Any sign of
// intent to scroll away (wheel, touch, keyboard, scrollbar drag) releases the pin immediately —
// even if the position is still within the threshold — because the stream keeps growing and would
// otherwise swallow the scroll in the same frame. "Jump to Latest" is the way back.
const SCROLL_PIN_THRESHOLD = 36;
let chatScrollProgrammatic = false;

function chatIsNearBottom(el = document.getElementById('chat')) {
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight <= SCROLL_PIN_THRESHOLD;
}

function setChatStickToBottom(pinned) {
    const next = Boolean(pinned);
    if (state.stickToBottom !== next) state.stickToBottom = next;
    updateScrollBottomPill();
}

function chatShouldAutoFollow() {
    return Boolean(state.stickToBottom);
}

function scrollChatToBottom(el = document.getElementById('chat')) {
    if (!el || el.querySelector('#ccm-main-menu')) return;
    chatScrollProgrammatic = true;
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => { chatScrollProgrammatic = false; });
}

function handleChatScroll(el = document.getElementById('chat')) {
    if (!el || chatScrollProgrammatic) return;
    setChatStickToBottom(chatIsNearBottom(el));
}

function releaseChatPin() {
    setChatStickToBottom(false);
}
// ── End chat scroll pinning ──────────────────────────────────────────

function updateScrollBottomPill() {
    const chatEl = document.getElementById('chat');
    const pill = document.getElementById('rt-scroll-bottom');
    if (!chatEl || !pill) return;
    const inChat = Boolean((state.activeChar || state.activeGroup) && state.activeChatFile);
    if (!inChat) {
        pill.classList.remove('rt-sb-show');
        return;
    }
    const distFromBottom = chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight;
    pill.classList.toggle('rt-sb-show', distFromBottom >= 200);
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

const drafts = new Map();
function saveDraft() {
    if (!state.activeChatFile) return;
    const text = document.getElementById('send_textarea').value;
    if (text) drafts.set(currentChatKey(), text);
    else drafts.delete(currentChatKey());
}
function restoreDraft() {
    const input = document.getElementById('send_textarea');
    input.value = drafts.get(currentChatKey()) || '';
    input.dispatchEvent(new Event('input'));
}
async function finishOpeningChat() {
    syncChatShellVisibility();
    renderChatMessages();
    if (!document.getElementById('rt-quick-memory-win')?.classList.contains('hidden')) {
        renderQuickMemoryWindow();
    }
    await applyActiveCharacterBackground();
    await updateDialogueStyles();
    await refreshTokenCounter();
    closeManager();
}
let navigationId = 0;
async function openChatSession(characterFile, chatFile) {
    const ticket = ++navigationId;
    let char = state.characters.find(c => c.file_name === characterFile);
    if (!char) {
        state.characters = await invoke('list_characters');
        char = state.characters.find(c => c.file_name === characterFile);
    }
    if (!char || ticket !== navigationId) return;
    let transcript;
    try { transcript = await invoke("load_chat", { characterFile, chatFile }); }
    catch (err) { showToast(String(err),true); return; }
    if (ticket !== navigationId) return;
    pushNavHistory();

    saveDraft();
    state.activeGroup = null;
    state.activeChar = char;
    state.activeChatFile = chatFile;
    restoreDraft();
    state.stickToBottom = true;
    document.getElementById('rt-lore-wrap')?.classList.remove('rt-lore-open');
    document.getElementById('rt-lore-indicator')?.setAttribute('aria-expanded', 'false');
    state.pendingAttachments = [];
    renderComposerAttachments();
    state.transcript = transcript;

    const prefs = getPrefs();
    if (!prefs.last_opened_chats || typeof prefs.last_opened_chats !== 'object') {
        prefs.last_opened_chats = {};
    }
    if (prefs.last_opened_chats[characterFile] !== chatFile) {
        prefs.last_opened_chats[characterFile] = chatFile;
        persistUiState().catch(() => {});
    }

    document.getElementById('rt-chat-avatar').src = char.avatar_data_url;
    document.getElementById('rt-chat-char-name').textContent = char.name;
    document.getElementById('rt-chat-char-trigger').title = `${char.name} (${stripJsonl(chatFile)}) · Click to view Character Card`;

    await finishOpeningChat();
}

function archiveBusy() {
    return state.isGenerating || state.isSummarizingPersona || state.isSummarizing;
}
function onArchived(sessions) {
    const group = Boolean(state.activeGroup);
    const owner = group ? state.activeGroup.id : state.activeChar?.file_name;
    if (sessions.some(s => s.group === group && s.owner === owner && s.file === state.activeChatFile)) {
        closeManager();
        closeActiveChat({recordHistory:false});
    }
}
function archiveSessions(sessions) {
    archiveDialog({showDialog, closeDialog, showToast, archiveBusy, onArchived}, sessions, async () => {
        state.detailSelectedChats.clear();
        state.detailChatSelectMode=false;
        const char = state.selectedChar;
        if (char && document.getElementById('ccm-fs')?.classList.contains('ccm-open')) {
            const rows = await invoke('list_chats',{characterFile:char.file_name});
            if (state.selectedChar === char) {
                state.charChats = rows;
                renderDetailTabs();
                renderDetailTabPanel();
            }
        }
        if (!state.activeChatFile && !document.querySelector('.arc-view,.arc-reader')) await renderMainMenu();
    });
}

async function openGroupSession(group, requested = null) {
    if (!group) return;
    const ticket = ++navigationId;
    let groups;
    try { groups = await invoke('list_group_sessions'); }
    catch (err) { showToast(String(err), true); return; }
    if (ticket !== navigationId) return;
    const available = groups.find(g => g.id === group.id)?.chats;
    if (!available) return showToast('This group is no longer available.', true);
    const preferred = requested || group.chat_file;
    let chatFile = available.find(c=>c.file_name===preferred)?.file_name || available[0]?.file_name;
    if (requested && requested !== chatFile) return showToast('Restore this session before opening it.',true);
    pushNavHistory();
    let transcript;
    if (chatFile) {
        try {
            transcript = await invoke('load_group_chat', { groupId: group.id, chatFile });
            if (ticket !== navigationId) return;
            if (group.chat_file !== chatFile) {
                await invoke('save_group',{group:{...group,chat_file:chatFile}});
                group.chat_file=chatFile;
            }
        } catch (err) { showToast(String(err),true); return; }
    }
    if (!chatFile) {
        const res = await invoke('create_group_chat', { groupId: group.id });
        chatFile = res[0];
        transcript = res[1];
        group.chat_file = chatFile;
        state.groups = await invoke('list_groups');
    }

    if (ticket !== navigationId) return;
    saveDraft();
    state.activeChar = null;
    state.activeGroup = group;
    state.activeChatFile = chatFile;
    restoreDraft();
    state.stickToBottom = true;
    document.getElementById('rt-lore-wrap')?.classList.remove('rt-lore-open');
    document.getElementById('rt-lore-indicator')?.setAttribute('aria-expanded', 'false');
    state.pendingAttachments = [];
    renderComposerAttachments();
    state.transcript = transcript;

    const firstMember = state.characters.find(c => c.file_name === group.members?.[0]);
    document.getElementById('rt-chat-avatar').src = firstMember?.avatar_data_url || '';
    document.getElementById('rt-chat-char-name').textContent = `${group.name} (${group.members?.length || 0})`;
    document.getElementById('rt-chat-char-trigger').title = `${group.name} · Click to configure Group Chat`;

    await finishOpeningChat();
}

function closeActiveChat({ recordHistory = true } = {}) {
    ++navigationId;
    saveDraft();
    if (recordHistory && state.activeChatFile) {
        pushNavHistory();
    }
    stopAutoMode(false);
    stopAllTtsPlayback();
    document.getElementById('rt-lore-wrap')?.classList.remove('rt-lore-open');
    document.getElementById('rt-lore-indicator')?.setAttribute('aria-expanded', 'false');
    closeForkPopover();
    state.activeChar = null;
    state.activeGroup = null;
    state.activeChatFile = null;
    restoreDraft();
    state.transcript = null;
    state.pendingAttachments = [];
    renderComposerAttachments();
    syncSummaryIndicator();
    applyActiveCharacterBackground();
    syncChatShellVisibility();
    refreshTokenCounter();
}

function updateLiveGenerationStatus() {
    if (!state.isGenerating) return;
    const elapsedSec = state.genStartMs ? Math.floor((performance.now() - state.genStartMs) / 1000) : 0;
    const targets = [
        { el: document.getElementById('rt-gen-status'), suffix: 's' },
        { el: document.querySelector('#streaming-bubble .rt-stream-trace'), suffix: 's…' },
    ];
    for (const { el, suffix } of targets) {
        if (!el) continue;
        let span = el.querySelector('[data-rt-elapsed]');
        if (!span) {
            const icon = getProviderIconSvg(state.settings?.api_provider || '', state.settings?.model || '');
            el.innerHTML = `${icon}<span data-rt-elapsed>${elapsedSec}${suffix}</span>`;
            continue;
        }
        const next = `${elapsedSec}${suffix}`;
        if (span.textContent !== next) span.textContent = next;
    }
}

function setGenerating(active, statusText = '', { keepDraft = false } = {}) {
    state.isGenerating = active;
    document.body.classList.toggle('rt-is-generating', active);
    if (!active && !keepDraft) document.getElementById('streaming-bubble')?.remove();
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
        state.genTimerId = setInterval(updateLiveGenerationStatus, 250);
    } else {
        state.genStartMs = 0;
    }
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
            const previous = [...textEl.querySelectorAll('.rt-think-box')].map(box => ({
                open: box.open, top: box.querySelector('.rt-think-body').scrollTop
            }));
            textEl.innerHTML = renderMessageText(state.streamingText, activeName, { streaming: true });
            textEl.querySelectorAll('.rt-think-box').forEach((box, i) => {
                if (!previous[i]?.open) return;
                box.open = true;
                box.querySelector('.rt-think-body').scrollTop = previous[i].top;
            });
        }
        if (chatShouldAutoFollow()) scrollChatToBottom();
    });
}

function renderMessageTraceHtml(msg) {
    const ex = msg?.extra || {};
    const icon = ex.model ? getProviderIconSvg(ex.provider, ex.model, ex.model_family || 'history') : UI_ICONS.tokenEstimate;
    const tokens = (n, approximate) => n == null ? '—' : (approximate ? '≈' : '') + Number(n).toLocaleString() + ' tok';
    const output = ex.completion_tokens > 0 ? tokens(ex.completion_tokens, ex.output_estimated ?? ex.estimated)
        : tokens(Math.ceil(String(msg?.mes || '').length / 4), true);
    if (!ex.model) return `<div class="mes-trace-row"><span class="mes-trace mes-trace-muted">${icon}<span>${output}</span></span></div>`;
    const rows = [
        ['Provider', ex.provider || '—'],
        ['Model', ex.model],
        ['Input context', tokens(ex.prompt_tokens, ex.input_estimated ?? ex.estimated)],
        ['Thinking time', ex.thinking_ms > 0 ? '≈' + (ex.thinking_ms / 1000).toFixed(2) + ' s' : '—'],
        ['Thinking tokens', tokens(ex.thought_tokens, ex.thought_estimated && ex.thought_tokens > 0)],
        ['Total output', output]
    ];
    const stats = rows.map(([label,value]) => `<dt>${label}</dt><dd>${esc(String(value))}</dd>`).join('');
    return `<div class="mes-trace-row"><button type="button" class="mes-trace rt-stats" aria-label="Generation details, ${output}" aria-expanded="false">${icon}<span>${output}</span></button><template><dl>${stats}</dl><small>≈ Estimated · Output includes thinking</small></template></div>`;
}

function bindGenerationStats() {
    const tip = document.createElement('div');
    tip.className = 'rt-stats-card';
    tip.id = 'rt-generation-details';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.append(tip);
    let active, pinned = false;
    function hide() {
        active?.setAttribute('aria-expanded', 'false');
        active?.removeAttribute('aria-describedby');
        active = null;
        pinned = false;
        tip.hidden = true;
    }
    function show(button) {
        if (!button || button === active) return;
        hide();
        active = button;
        button.setAttribute('aria-expanded', 'true');
        button.setAttribute('aria-describedby', tip.id);
        tip.replaceChildren(button.nextElementSibling.content.cloneNode(true));
        tip.hidden = false;
        const rect = button.getBoundingClientRect();
        const y = rect.top - tip.offsetHeight - 8;
        tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, rect.right - tip.offsetWidth)) + 'px';
        tip.style.top = Math.max(8, y >= 8 ? y : Math.min(rect.bottom + 8, innerHeight - tip.offsetHeight - 8)) + 'px';
    }
    document.addEventListener('pointerover', e => {
        if (!pinned && e.pointerType === 'mouse') show(e.target.closest('.rt-stats'));
    });
    document.addEventListener('pointerout', e => {
        if (!pinned && active?.contains(e.target) && !active.contains(e.relatedTarget)) hide();
    });
    document.addEventListener('focusin', e => show(e.target.closest('.rt-stats')));
    document.addEventListener('focusout', e => { if (active === e.target) hide(); });
    document.addEventListener('click', e => {
        const button = e.target.closest('.rt-stats');
        if (tip.contains(e.target)) return;
        if (!button || (active === button && pinned)) return hide();
        show(button);
        pinned = true;
    }, true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
    window.addEventListener('resize', hide);
    document.addEventListener('scroll', e => { if (active && e.target !== tip) hide(); }, true);
}

function resolveAssistantMsgSpeaker(msg, character = state.activeChar, group = state.activeGroup) {
    if (character) return character;
    const cf = msg?.extra?.character_file;
    if (cf) {
        const byFile = state.characters.find(c => c.file_name === cf);
        if (byFile) return byFile;
    }
    if (msg?.name) {
        const byName = state.characters.find(c => (!group || group.members?.includes(c.file_name)) && c.name.toLowerCase() === msg.name.toLowerCase());
        if (byName) return byName;
    }
    const firstFile = group?.members?.[0];
    return state.characters.find(c => c.file_name === firstFile) || { name: msg?.name || 'Character', file_name: '', avatar_data_url: '' };
}

function stripThinkingTags(raw) {
    const tags = 'thinking|thought|reasoning|think';
    let s = normalizeThinkMarkup(raw);
    const glummer = parseGlummerChannels(s, true);
    if (glummer) return glummer.closed ? glummer.scene.trimStart() : '';
    s = s.replace(new RegExp(`<\\s*(${tags})\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*\\1\\b[^>]*>\\s*`, 'gi'), '');
    s = s.replace(new RegExp(`<\\s*(${tags})\\b[^>]*>[\\s\\S]*$`, 'gi'), '');
    s = s.replace(new RegExp(`<\\s*\\/?\\s*${tags}\\b[^>]*>?`, 'gi'), '');
    return s.trimStart();
}

function resolveUserMsgPersona(msg, useActive = true) {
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
    return useActive ? getActivePersona() : null;
}

// ── Swipe deletion ───────────────────────────────────────────────────
// Runs many swipes while testing and needs to prune the bad ones without losing the message.
// The backend refuses to remove the last swipe or an out-of-range index; that refusal surfaces as a
// toast, and a message down to its last swipe offers deleting the whole message instead.
function buildSwipeMenuHtml(swipePos, swipeCount, { disabled = false } = {}) {
    const pos = Math.max(1, Number(swipePos) + 1);
    const total = Math.max(1, Number(swipeCount));
    const off = disabled ? ' disabled' : '';
    return `
        <div class="rt-swipe-menu-wrap">
            <button type="button" class="rt-swipe-counter" data-action="swipe-menu" aria-haspopup="menu" aria-expanded="false"
                title="Swipe ${pos} of ${total} — click to manage swipes"${off}>${pos}/${total}</button>
            <div class="rt-swipe-menu hidden" role="menu" aria-label="Swipe actions">
                <button type="button" class="rt-swipe-menu-item" data-swipe-delete="one" role="menuitem"${off}>Delete this swipe</button>
                <button type="button" class="rt-swipe-menu-item rt-swipe-menu-danger" data-swipe-delete="others" role="menuitem"${total < 2 ? ' disabled' : off || ''}>Delete all other swipes</button>
            </div>
        </div>`;
}

function closeAllSwipeMenus() {
    document.querySelectorAll('.rt-swipe-menu').forEach((el) => el.classList.add('hidden'));
    document.querySelectorAll('[data-action="swipe-menu"]').forEach((el) => el.setAttribute('aria-expanded', 'false'));
}

function invokeDeleteSwipe(index, swipeIndex) {
    if (state.activeGroup) {
        return invoke('delete_group_swipe', {
            groupId: state.activeGroup.id,
            chatFile: state.activeChatFile,
            index,
            swipeIndex,
        });
    }
    return invoke('delete_swipe', {
        characterFile: state.activeChar.file_name,
        chatFile: state.activeChatFile,
        index,
        swipeIndex,
    });
}

function deleteMessageAt(index) {
    return state.activeGroup
        ? invoke('delete_group_message', { groupId: state.activeGroup.id, chatFile: state.activeChatFile, index })
        : invoke('delete_message', { characterFile: state.activeChar.file_name, chatFile: state.activeChatFile, index });
}

function offerDeleteWholeMessage(index) {
    showDialog(`
        <div class="ccm-dlg-content">
            <h3 style="margin:0 0 8px">Last swipe</h3>
            <p style="margin:0 0 12px;font-size:0.86rem">This is the only swipe of the message, so it cannot be removed on its own. Delete the whole message instead?</p>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-swipe-del-message" class="ccm-btn-danger">Delete message</button>
                <button type="button" id="rt-swipe-del-cancel" class="ccm-btn-secondary">Keep it</button>
            </div>
        </div>
    `);
    document.getElementById('rt-swipe-del-cancel')?.addEventListener('click', closeDialog);
    document.getElementById('rt-swipe-del-message')?.addEventListener('click', async () => {
        closeDialog();
        try {
            state.transcript = await deleteMessageAt(index);
            renderChatMessages();
            refreshTokenCounter();
        } catch (err) {
            showToast(`Could not delete message: ${err}`, true);
        }
    });
}

async function deleteSwipe(index, swipeIndex) {
    if (state.isGenerating) {
        showToast('Wait for the reply to finish before deleting a swipe', true);
        return;
    }
    const msg = state.transcript?.messages?.[index];
    if (!msg) return;
    const total = Math.max(1, Array.isArray(msg.swipes) ? msg.swipes.length : 1);
    if (total <= 1) {
        offerDeleteWholeMessage(index);
        return;
    }
    const target = Math.min(Math.max(0, Number.isFinite(Number(swipeIndex)) ? Math.trunc(Number(swipeIndex)) : 0), total - 1);
    try {
        state.transcript = await invokeDeleteSwipe(index, target);
        renderChatMessages({ preserveScroll: true });
        refreshTokenCounter();
        showToast('Swipe deleted');
    } catch (err) {
        showToast(`Could not delete swipe: ${err}`, true);
    }
}

async function deleteOtherSwipesNow(index) {
    let removed = 0;
    try {
        // newest first, always skipping the swipe being read
        for (let guard = 0; guard < 500; guard += 1) {
            const msg = state.transcript?.messages?.[index];
            const swipes = Array.isArray(msg?.swipes) ? msg.swipes : [];
            if (swipes.length <= 1) break;
            const keep = Math.min(Math.max(0, Number(msg.swipe_id) || 0), swipes.length - 1);
            const target = swipes.length - 1 === keep ? swipes.length - 2 : swipes.length - 1;
            state.transcript = await invokeDeleteSwipe(index, target);
            removed += 1;
        }
    } catch (err) {
        renderChatMessages({ preserveScroll: true });
        refreshTokenCounter();
        showToast(`Stopped after ${removed} swipe${removed === 1 ? '' : 's'}: ${err}`, true);
        return;
    }
    renderChatMessages({ preserveScroll: true });
    refreshTokenCounter();
    showToast(removed ? `Deleted ${removed} swipe${removed === 1 ? '' : 's'}` : 'Nothing to delete', removed === 0);
}

function confirmDeleteOtherSwipes(index) {
    if (state.isGenerating) {
        showToast('Wait for the reply to finish before deleting swipes', true);
        return;
    }
    const msg = state.transcript?.messages?.[index];
    const total = Math.max(1, Array.isArray(msg?.swipes) ? msg.swipes.length : 1);
    if (total <= 1) {
        offerDeleteWholeMessage(index);
        return;
    }
    showDialog(`
        <div class="ccm-dlg-content">
            <h3 style="margin:0 0 8px">Delete ${total - 1} other swipe${total - 1 === 1 ? '' : 's'}?</h3>
            <p style="margin:0 0 12px;font-size:0.86rem">Only the swipe you are reading will be kept. This cannot be undone.</p>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-swipe-del-others" class="ccm-btn-danger">Delete ${total - 1} swipe${total - 1 === 1 ? '' : 's'}</button>
                <button type="button" id="rt-swipe-del-others-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `);
    document.getElementById('rt-swipe-del-others-cancel')?.addEventListener('click', closeDialog);
    document.getElementById('rt-swipe-del-others')?.addEventListener('click', () => {
        closeDialog();
        deleteOtherSwipesNow(index);
    });
}
// ── End swipe deletion ───────────────────────────────────────────────

const pageSize = 100;
let visibleMessages = pageSize;
let lastChatRenderKey = '';

function currentChatKey() {
    return JSON.stringify([state.activeChar?.file_name, state.activeGroup?.id, state.activeChatFile]);
}
let generationOwner = null;
function generationHere() {
    return state.isGenerating && (!generationOwner || generationOwner === currentChatKey());
}
function messagePresentation(msg, defaultSpeaker, userAvatar, character, group, reading = false) {
    const isUser = Boolean(msg.is_user);
    const persona = isUser ? resolveUserMsgPersona(msg, !reading) : null;
    const speaker = isUser ? null : resolveAssistantMsgSpeaker(msg, character, group);
    return {
        isUser,
        msgAvatar: isUser ? (persona?.avatar_data_url || userAvatar)
            : (speaker?.avatar_data_url || defaultSpeaker.avatar_data_url),
        macroCharName: isUser ? defaultSpeaker.name : (speaker?.name || msg.name || ''),
        authorUid: isUser
            ? (persona ? `${AUTHOR_TYPE.PERSONA}|${persona.avatar_id}` : '')
            : (speaker?.file_name ? `${AUTHOR_TYPE.CHAR}|${speaker.file_name}` : ''),
    };
}

function archiveText(msg) {
    const index = msg.swipe_id;
    if (!msg.is_user && !msg.is_system && Array.isArray(msg.swipes) &&
        Number.isSafeInteger(index) && index >= 0 && index < msg.swipes.length &&
        typeof msg.swipes[index] === 'string' && (msg.swipes.length > 1 || !msg.mes)) {
        return msg.swipes[index];
    }
    return msg.mes || '';
}

// Only accept object URLs created by our avatar cache for this author.
function archiveAvatar(src, uid) {
    if (src?.startsWith('data:image/')) return src;
    if (src?.startsWith('blob:') && uid && avatarBlobPool.get(uid.replace('|', ':'))?.blobUrl === src) return src;
    return 'icon.png';
}

function messageBody(msg, macroCharName, reading = false) {
    const attachments = Array.isArray(msg.extra?.attachments) ? msg.extra.attachments : [];
    const media = attachments.length
        ? `<div class="rt-msg-attachments">${attachments.map(a => `<img class="rt-msg-media rt-msg-att-img" src="${esc(a.data_url)}" alt="${esc(a.name || 'Attachment')}" loading="lazy" decoding="async" />`).join('')}</div>`
        : '';
    const text = reading ? stripThinkingTags(archiveText(msg)) : msg.mes;
    return `<div class="mes_text">${media}${renderMessageText(text, macroCharName, { trace: msg.extra })}</div>`;
}

function decorateHighlights(row, msg) {
    const textEl = row.querySelector('.mes_text');
    if (textEl && Array.isArray(msg.extra?.highlights) && msg.extra.highlights.length) {
        applyMessageHighlights(textEl, msg.extra.highlights, msg.swipe_id ?? null);
    }
}

function appendArchiveMessages(anchor, batch, session) {
    if (!batch.length) return;
    const group = session.group ? state.groups.find(g => g.id === session.owner) : null;
    const character = session.group ? null : state.characters.find(c => c.file_name === session.owner);
    const fallback = character || state.characters.find(c => c.file_name === group?.members?.[0])
        || {name: group?.name || 'Character', avatar_data_url: 'icon.png'};
    const fragment = document.createDocumentFragment();
    const template = document.createElement('template');
    for (const msg of batch) {
        const {isUser, msgAvatar, macroCharName, authorUid} =
            messagePresentation(msg, fallback, 'icon.png', character || null, group || null, true);
        const row = document.createElement('div');
        row.className = 'mes';
        row.setAttribute('is_user', String(isUser));
        row.setAttribute('is_system', String(Boolean(msg.is_system)));
        if (authorUid) row.setAttribute('data-ccm-author', authorUid);
        const name = esc(msg.name || (isUser ? 'You' : macroCharName));
        template.innerHTML = `
            <div class="mesAvatarWrapper">
                <div class="avatar"><img alt="${name}" loading="lazy" decoding="async"></div>
            </div>
            <div class="mes_block">
                <div class="ch_name"><span class="name_text">${name}</span></div>
                ${messageBody(msg, macroCharName, true)}
            </div>`;
        // Reading a chapter should not contact external image or video hosts.
        for (const media of template.content.querySelectorAll('.mes_text img, .mes_text video')) {
            const src = media.getAttribute('src') || '';
            media.removeAttribute('autoplay');
            if (src !== 'icon.png' && !/^data:(image|video)\//i.test(src)) {
                media.replaceWith(document.createTextNode(media.alt || 'Media'));
            }
        }
        template.content.querySelector('.mesAvatarWrapper img').src = archiveAvatar(msgAvatar, authorUid);
        row.append(template.content);
        decorateHighlights(row, msg);

        fragment.append(row);
    }
    anchor.before(fragment);
    updateDialogueStyles();
}

function renderChatMessages({ preserveScroll = false, only = null } = {}) {
    const chatEl = document.getElementById('chat');
    if (!chatEl || !state.transcript || (!state.activeChar && !state.activeGroup)) return;
    const prevScrollTop = chatEl.scrollTop;
    const chatKey = `${state.activeChar?.file_name || ''}|${state.activeGroup?.id || ''}|${state.activeChatFile || ''}`;
    const currentRenderKey = lastChatRenderKey;
    const prevRowCount = chatKey === lastChatRenderKey
        ? chatEl.querySelectorAll('.mes[data-msg-index]').length
        : 0;
    if (chatKey !== lastChatRenderKey) visibleMessages = pageSize;
    lastChatRenderKey = chatKey;

    const persona = getActivePersona();
    const isGroup = Boolean(state.activeGroup);
    const defaultSpeaker = state.activeChar || state.characters.find(c => c.file_name === state.activeGroup?.members?.[0]) || { name: state.activeGroup?.name || 'Group', file_name: '', avatar_data_url: '' };
    const userAvatar = persona?.avatar_data_url || defaultSpeaker.avatar_data_url;
    const msgTotal = state.transcript.messages.length;
    const frag = document.createDocumentFragment();

    const start = Math.max(0, msgTotal - visibleMessages);
    const previous = only === null || only < start || only >= msgTotal || chatKey !== currentRenderKey ? null : chatEl.querySelector('.mes[data-msg-index="' + only + '"]');
    if (start && !previous) {
        const more = document.createElement('button');
        more.className = 'ccm-btn-secondary rt-earlier';
        more.textContent = 'Show previous ' + Math.min(start, pageSize) + ' messages · ' + start + ' earlier';
        more.onclick = () => {
            const height = chatEl.scrollHeight;
            visibleMessages += pageSize;
            renderChatMessages({ preserveScroll: true });
            chatEl.scrollTop += chatEl.scrollHeight - height;
        };
        frag.appendChild(more);
    }
    const rows = previous ? [state.transcript.messages[only]] : state.transcript.messages.slice(start);
    rows.forEach((msg, offset) => {
        const index = previous ? only : start + offset;
        const {isUser, msgAvatar, macroCharName, authorUid} = messagePresentation(msg, defaultSpeaker, userAvatar, state.activeChar, state.activeGroup);
        const isLastAssistant = !isUser && index === msgTotal - 1;
        const isInPlaceRegen = isLastAssistant && generationHere() && state.generatingAsSwipe;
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
                    <div class="mes-trace-row"><span class="mes-trace rt-stream-trace">${getProviderIconSvg(state.settings?.api_provider, state.settings?.model)}<span data-rt-elapsed>0s…</span></span></div>
                </div>
            `;
            frag.appendChild(draft);
            return;
        }

        const swipeCount = Math.max(1, swipes.length);
        const swipePos = Math.min(Math.max(0, swipeId), swipeCount - 1);
        const atLastSwipe = swipePos >= swipeCount - 1;
        const canGrowSwipe = isLastAssistant && atLastSwipe;
        const swipeControls = !isUser && (swipes.length > 1 || isLastAssistant)
            ? `<button class="mes_btn" data-swipe="-1" title="Previous swipe" ${state.isGenerating || swipePos <= 0 ? 'disabled' : ''}>◀</button>
               ${buildSwipeMenuHtml(swipePos, swipeCount, { disabled: state.isGenerating })}
               <button class="mes_btn ${canGrowSwipe ? 'rt-swipe-next' : ''}" data-swipe="1" title="${canGrowSwipe ? 'Generate new swipe' : 'Next swipe'}" ${state.isGenerating ? 'disabled' : ''}>▶</button>`
            : '';
        const regenBtn = isLastAssistant && !state.isGenerating
            ? `<button class="mes_btn" data-action="regen" title="Redo / New Swipe">${UI_ICONS.regen}</button>`
            : '';
        const ttsBtn = !isUser
            ? `<button class="mes_btn" data-action="tts" title="Read aloud (TTS)">${UI_ICONS.tts}</button>`
            : '';
        const ctxBtn = !isUser && !msg.is_system && isContextAdvanced()
            ? `<button class="mes_btn rt-ctx-btn" data-action="context" title="Inspect the context this reply used">${UI_ICONS.lorebook}<span class="rt-ctx-btn-label">ctx</span></button>`
            : '';
        const isHidden = Boolean(msg.extra?.is_hidden);
        const ghostBtn = `<button class="mes_btn ${isHidden ? 'rt-ghost-active' : ''}" data-action="ghost" title="${isHidden ? 'Out of AI context (summarized / hidden) — Click to restore' : 'Exclude message from AI context'}">${UI_ICONS.ghost}</button>`;
        const forkBtn = !state.isGenerating
            ? `<button class="mes_btn" data-action="fork" title="Fork chat from this message">${UI_ICONS.fork}</button><button class="mes_btn" data-action="canon" title="Add canon event" aria-label="Add canon event">${UI_ICONS.canon}</button>`
            : '';

        const row = document.createElement('div');
        row.className = isHidden ? 'mes rt-mes-hidden' : 'mes';
        if (prevRowCount > 0 && offset >= prevRowCount) {
            row.classList.add('ccm-mes-enter');
            row.style.setProperty('--enter-i', String(Math.min(4, offset - prevRowCount)));
        }
        row.dataset.msgIndex = String(index);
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
                        ${forkBtn}
                        ${ttsBtn}
                        ${ctxBtn}
                        ${regenBtn}
                        <button class="mes_btn" data-action="edit" title="Edit">${UI_ICONS.edit}</button>
                        <button class="mes_btn" data-action="delete" title="Delete">${UI_ICONS.del}</button>
                    </div>
                </div>
                ${messageBody(msg, macroCharName)}
                ${renderMessageTraceHtml(msg)}
            </div>
        `;

        if (state.isGenerating || sending) {
            for (const button of row.querySelectorAll('[data-action="edit"],[data-action="delete"],[data-action="ghost"]')) button.disabled = true;
        }
        decorateHighlights(row, msg);

        row.querySelector('.avatar').addEventListener('click', () => {
            openZoomedAvatar(msgAvatar, substituteCardMacros(msg.name, macroCharName));
        });
        row.querySelectorAll('img.rt-msg-media').forEach(img => {
            img.addEventListener('click', () => {
                openLightbox([{ src: img.src, title: img.alt || 'Media', is_video: false }], 0);
            });
        });

        row.querySelector('[data-action="context"]')?.addEventListener('click', () => {
            openContextInspector(index);
        });

        row.querySelector('[data-action="ghost"]')?.addEventListener('click', async () => {
            const owner = currentChatKey();
            const result = await invoke('toggle_message_hidden', {
                characterFile: isGroup ? null : state.activeChar.file_name,
                groupId: isGroup ? state.activeGroup.id : null,
                chatFile: state.activeChatFile,
                index,
            });
            if (owner !== currentChatKey()) return;
            state.transcript = result;
            renderChatMessages({ preserveScroll: true, only: index });
            await refreshTokenCounter();
        });
        row.querySelector('[data-action="canon"]')?.addEventListener('click', async () => {
            const session={group:!!state.activeGroup,owner:state.activeGroup?.id||state.activeChar.file_name,file:state.activeChatFile};
            try {
                const [record]=await invoke('story_catalog',{sessions:[session]});
                canonEditor({esc,showDialog,closeDialog,showToast},invoke,[{record,title:'Current chapter'}],{point:index});
            } catch(err){showToast(String(err),true);}
        });
        row.querySelector('[data-action="fork"]')?.addEventListener('click', () => {
            forkCurrentChat(index);
        });
        row.querySelector('[data-action="tts"]')?.addEventListener('click', () => {
            speakAssistantText(substituteCardMacros(msg.mes, macroCharName), {
                msgIndex: index,
                source: 'bubble',
            });
        });
        row.querySelector('[data-action="regen"]')?.addEventListener('click', () => runGeneration(true));

        row.querySelectorAll('[data-swipe]').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (state.isGenerating) return;
                const dir = parseInt(btn.dataset.swipe, 10);
                if (dir > 0 && canGrowSwipe) {
                    runGeneration(true);
                    return;
                }
                const owner = currentChatKey();
                const updated = isGroup
                    ? await invoke('switch_group_swipe', { groupId: state.activeGroup.id, chatFile: state.activeChatFile, index, direction: dir })
                    : await invoke('switch_swipe', { characterFile: state.activeChar.file_name, chatFile: state.activeChatFile, index, direction: dir });
                if (owner !== currentChatKey()) return;
                state.transcript = updated;
                renderChatMessages({ preserveScroll: true, only: index });
                const swappedRow = document.querySelector(`#chat .mes[data-msg-index="${index}"]`);
                if (swappedRow) {
                    const swapCls = dir > 0 ? 'ccm-swap-next' : 'ccm-swap-prev';
                    swappedRow.classList.add(swapCls);
                    setTimeout(() => swappedRow.classList.remove(swapCls), 200);
                }
                refreshTokenCounter();
            });
        });

        const swipeMenuBtn = row.querySelector('[data-action="swipe-menu"]');
        if (swipeMenuBtn) {
            swipeMenuBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                const menu = swipeMenuBtn.parentElement?.querySelector('.rt-swipe-menu');
                if (!menu) return;
                const willOpen = menu.classList.contains('hidden');
                closeAllSwipeMenus();
                menu.classList.toggle('hidden', !willOpen);
                swipeMenuBtn.setAttribute('aria-expanded', String(willOpen));
            });
        }
        row.querySelectorAll('[data-swipe-delete]').forEach((btn) => {
            btn.addEventListener('click', async (event) => {
                event.stopPropagation();
                closeAllSwipeMenus();
                if (state.isGenerating) {
                    showToast('Wait for the reply to finish before deleting a swipe', true);
                    return;
                }
                if (btn.dataset.swipeDelete === 'others') confirmDeleteOtherSwipes(index);
                else await deleteSwipe(index, swipePos);
            });
        });

        row.querySelector('[data-action="delete"]').addEventListener('click', async () => {
            const owner = currentChatKey();
            const updated = isGroup
                ? await invoke('delete_group_message', { groupId: state.activeGroup.id, chatFile: state.activeChatFile, index })
                : await invoke('delete_message', { characterFile: state.activeChar.file_name, chatFile: state.activeChatFile, index });
            if (owner !== currentChatKey()) return;
            state.transcript = updated;
            renderChatMessages();
            refreshTokenCounter();
        });

        row.oncontextmenu=e=>{
            const body=row.querySelector('.mes_text');
            if(!body || archiveBusy() || sending || e.target.closest('input,textarea')) return;
            const point=document.caretRangeFromPoint?.(e.clientX,e.clientY);
            const hit=walkMessageTextNodes(body).nodes.find(n=>n.node===point?.startContainer);
            let caret=0;
            if(hit){
                const {plain,spans}=buildRawPlainMap(msg.mes,macroCharName);
                const at=point.startOffset, left=Math.max(0,at-24);
                const sample=hit.node.nodeValue.slice(left,at+24);
                const start=findClosestSubstringIdx(plain,sample,hit.start+left);
                const offset=start<0?hit.start+at:start+at-left;
                caret=spans[offset]?.rawStart??spans.at(-1)?.rawEnd??0;
            }
            const selected=window.getSelection();
            const selection=body.contains(selected?.anchorNode)?selected.toString():'';
            popup(e,[
                ['Edit here','edit',()=>{
                    row.querySelector('[data-action="edit"]').click();
                    const editor=row.querySelector('textarea');
                    editor?.focus();
                    editor?.setSelectionRange(caret,caret);
                }],
                ['Copy','copy',()=>navigator.clipboard.writeText(selection||msg.mes)],
                [isHidden?'Restore to context':'Ghost · Hide from context','ghost',()=>row.querySelector('[data-action="ghost"]').click()],
                ['Fork from here','fork',()=>forkCurrentChat(index)],
                ['Wipe & continue in a new chat','notes',wipeAndContinueCurrentChat],
                swipeCount>1 && ['Delete current swipe','trash',()=>deleteSwipe(index,swipePos)]
            ],showToast);
        };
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

            actions.querySelector('[data-cancel]').addEventListener('click', () => renderChatMessages({ preserveScroll: true, only: index }));
            actions.querySelector('[data-save]').addEventListener('click', async () => {
                const owner = currentChatKey();
                const updated = isGroup
                    ? await invoke('edit_group_message', { groupId: state.activeGroup.id, chatFile: state.activeChatFile, index, newContent: textarea.value })
                    : await invoke('edit_message', { characterFile: state.activeChar.file_name, chatFile: state.activeChatFile, index, newContent: textarea.value });
                if (owner !== currentChatKey()) return;
                state.transcript = updated;
                renderChatMessages({ preserveScroll: true, only: index });
                refreshTokenCounter();
            });
        });

        frag.appendChild(row);
    });

    if (!previous && generationHere() && !state.generatingAsSwipe) {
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
                <div class="mes-trace-row"><span class="mes-trace rt-stream-trace">${getProviderIconSvg(state.settings?.api_provider, state.settings?.model)}<span data-rt-elapsed>0s…</span></span></div>
            </div>
        `;
        frag.appendChild(draft);
    }

    if (previous) previous.replaceWith(frag);
    else chatEl.replaceChildren(frag);
    if (preserveScroll || !chatShouldAutoFollow()) {
        // mid-stream re-renders keep the reader exactly where they were, even while unpinned
        chatEl.scrollTop = prevScrollTop;
    } else {
        scrollChatToBottom(chatEl);
    }
    updateDialogueStyles();
    updateScrollBottomPill();
    updateTtsIndicatorDom();
    syncSendButtonMode();
    warmModelLineageIcons();
}

function currentFamily() {
    useModelEndpoint(state.settings);
    return modelDetails(state.settings?.model).family;
}
let lastLookup = '';
let nextLookup = 0;
function warmModelLineageIcons(refresh = false) {
    const settings = state.settings;
    const model = settings?.model;
    const key = useModelEndpoint(settings);
    if (!settings) return;
    const picker = document.getElementById('rt-base-family');
    if (!picker) return;
    picker.disabled = !model;
    if (!model) {
        picker.value = '';
        document.getElementById('rt-base-info').textContent = 'Connect a model to identify its family.';
        return;
    }
    if (picker.options.length === 1) {
        for (const id of MODEL_ICON_KEYS.slice().sort()) picker.add(new Option(id, id));
        picker.onchange = () => {
            overrideFamily(state.settings.model, picker.value);
            warmModelLineageIcons();
        };
        document.getElementById('rt-refresh-family').onclick = () => warmModelLineageIcons(true);
    }
    const paint = () => {
        if (useModelEndpoint(state.settings) !== key) return;
        const data = modelDetails(model);
        picker.value = data.source === 'manual' ? data.family : '';
        document.getElementById('rt-base-info').textContent = [model, data.family || 'Unknown', data.source, data.base, data.architecture].filter(Boolean).join(' · ');
        const pill = document.getElementById('rt-model-icon');
        if (pill) pill.innerHTML = getProviderIconSvg(settings.api_provider, model);
    };
    paint();
    if (!refresh && lastLookup === key && Date.now() < nextLookup) return;
    lastLookup = key;
    nextLookup = Date.now() + 30000;
    primeModelLineage(model, invoke, refresh).then(family => {
        if (family && lastLookup === key) nextLookup = Date.now() + 3600000;
        paint();
    });
}

function syncSendButtonMode() {
    const sendBtn = document.getElementById('btn-send');
    const composer = document.getElementById('send_textarea');
    if (!sendBtn) return;
    const hasDraft = Boolean(composer?.value?.trim()) || state.pendingAttachments.length > 0;
    const msgs = state.transcript?.messages || [];
    const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
    const canGenerateForLastUser = !hasDraft && Boolean(lastMsg?.is_user);
    sendBtn.classList.toggle('rt-send-continue', canGenerateForLastUser);
    sendBtn.title = canGenerateForLastUser
        ? 'Generate character reply for last user message (Enter)'
        : 'Send message (Enter)';
}

async function runGeneration(asSwipe = false, speakerFile = null) {
    if(state.modelSwitch) {try{await state.modelSwitch;}catch{return;}}
    if ((!state.activeChar && !state.activeGroup) || !state.activeChatFile || state.isGenerating) return;
    const isGroup = Boolean(state.activeGroup);
    const msgs = state.transcript?.messages || [];
    const lastIsAssistant = Boolean(msgs.length && !msgs[msgs.length - 1].is_user);
    const chatEl = document.getElementById('chat');
    if (chatEl) {
        const distFromBottom = chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight;
        state.stickToBottom = distFromBottom < 60;
    }
    generationOwner = currentChatKey();
    state.generatingAsSwipe = Boolean(asSwipe && lastIsAssistant);
    state.streamingText = '';
    const requestId = state.replyRequestId = (state.replyRequestId || 0) + 1;
    let succeeded = false;
    try {
        setGenerating(true, '0.0s');
        renderChatMessages({ preserveScroll: !state.stickToBottom });
        const modelFamily = currentFamily() || 'generic';
        const result = isGroup
            ? await invoke('generate_group_reply', {
                requestId,
                groupId: state.activeGroup.id,
                chatFile: state.activeChatFile,
                speakerFile,
                asSwipe, modelFamily,
            })
            : await invoke('generate_reply', {
                requestId,
                characterFile: state.activeChar.file_name,
                chatFile: state.activeChatFile,
                asSwipe, modelFamily,
            });
        if (generationOwner === currentChatKey()) {
            state.transcript = result;
            succeeded = true;
        }
    } catch (err) {
        showToast(String(err), true);
    } finally {
        generationOwner = null;
        state.generatingAsSwipe = false;
        state.streamingText = '';
        // Keep the draft in the layout until renderChatMessages captures scrollTop
        // and replaces it with the saved reply (or rolls back a failed generation).
        setGenerating(false, '', { keepDraft: true });
        renderChatMessages({ preserveScroll: !state.stickToBottom });
    }
    await refreshTokenCounter();
    if (succeeded) {
        const lastBot = document.querySelector('#chat .mes[is_user="false"]:last-of-type');
        lastBot?.classList.add('ccm-mes-complete');
        setTimeout(() => lastBot?.classList.remove('ccm-mes-complete'), 260);
        const lastMsg = state.transcript?.messages?.[state.transcript.messages.length - 1];
        if (lastMsg?.extra?.aborted) {
            showToast(lastMsg.extra.stream_error
                ? `Partial reply kept: ${lastMsg.extra.stream_error}`
                : 'Generation stopped - partial reply kept');
            return;
        }
        const prefs = getPrefs();
        notifyReplyReady({ prefs });
        if (prefs.tts_auto_play && prefs.enable_tts !== false && lastMsg?.mes) {
            const lastIdx = Math.max(0, (state.transcript?.messages?.length || 1) - 1);
            speakAssistantText(substituteCardMacros(lastMsg.mes, lastMsg.name || state.activeChar?.name || ''), {
                restart: true,
                msgIndex: lastIdx,
                source: 'auto',
            });
        }
    }
}

function renderComposerAttachments() {
    const strip = document.getElementById('rt-composer-attachments');
    if (!strip) return;
    if (!state.pendingAttachments.length) {
        strip.classList.add('hidden');
        strip.innerHTML = '';
        strip.dataset.count = '0';
        return;
    }
    strip.classList.remove('hidden');
    const prevAttCount = Number(strip.dataset.count || 0);
    const newestIdx = state.pendingAttachments.length - 1;
    strip.innerHTML = state.pendingAttachments.map((att, idx) => `
        <div class="rt-att-chip${idx === newestIdx && state.pendingAttachments.length > prevAttCount ? ' rt-att-new' : ''}" title="${esc(att.name)}">
            <img src="${esc(att.data_url)}" alt="${esc(att.name)}" />
            <button type="button" class="rt-att-del" data-idx="${idx}" title="Remove">✕</button>
        </div>
    `).join('');
    strip.dataset.count = String(state.pendingAttachments.length);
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

function updateTtsIndicatorDom() {
    document.querySelectorAll('#chat .mes.rt-mes-tts-active').forEach(row => {
        row.classList.remove('rt-mes-tts-active');
    });
    document.querySelectorAll('#chat .mes_btn[data-action="tts"]').forEach(btn => {
        btn.classList.remove('rt-tts-active');
        btn.title = 'Read aloud (TTS)';
        btn.setAttribute('aria-pressed', 'false');
    });
    const testBtn = document.getElementById('rt-opt-tts-test');
    if (testBtn) {
        const isTesting = state.activeTts.playing && state.activeTts.source === 'test';
        testBtn.classList.toggle('rt-tts-testing', isTesting);
        testBtn.textContent = isTesting ? '■ Stop' : '▶ Test';
    }
    if (state.activeTts.playing && state.activeTts.msgIndex !== null && state.activeTts.msgIndex !== undefined) {
        const row = document.querySelector(`#chat .mes[data-msg-index="${state.activeTts.msgIndex}"]`);
        const btn = row?.querySelector('.mes_btn[data-action="tts"]');
        if (row && btn) {
            row.classList.add('rt-mes-tts-active');
            btn.classList.add('rt-tts-active');
            btn.title = 'TTS playing — Click to Stop';
            btn.setAttribute('aria-pressed', 'true');
        }
    }
}

function setTtsActiveState(playing, msgIndex = null, source = null) {
    state.activeTts = playing
        ? { playing: true, msgIndex, source }
        : { playing: false, msgIndex: null, source: null };
    updateTtsIndicatorDom();
}

function stopAllTtsPlayback() {
    state.ttsEpoch += 1;
    setTtsActiveState(false);
    if (state.activeTtsAudio) {
        state.activeTtsAudio.onended = null;
        state.activeTtsAudio.onerror = null;
        state.activeTtsAudio.pause();
        state.activeTtsAudio = null;
    }
    if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        window.speechSynthesis.cancel();
    }
    window._rtActiveUtterance = null;
    invoke('stop_system_tts').catch(() => {});
}

async function speakAssistantText(rawText, { restart = false, force = false, msgIndex = null, source = 'bubble' } = {}) {
    const prefs = getPrefs();
    if (!force && prefs.enable_tts === false) return;
    const plain = stripThinkingTags(rawText || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!plain) return;

    const sameTargetPlaying = state.activeTts.playing
        && (msgIndex === null || state.activeTts.msgIndex === null || state.activeTts.msgIndex === msgIndex);
    const wasPlayingHtml = Boolean(state.activeTtsAudio);
    const wasSpeakingWeb = Boolean(window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending));
    let wasSpeakingSys = false;
    if (!state.activeTts.playing && !wasPlayingHtml && !wasSpeakingWeb) {
        try {
            wasSpeakingSys = Boolean(await invoke('is_system_tts_playing'));
        } catch { /* ignore */ }
    }

    if (state.activeTts.playing || wasPlayingHtml || wasSpeakingWeb || wasSpeakingSys) {
        const shouldStopOnly = !restart && (sameTargetPlaying || wasSpeakingSys);
        stopAllTtsPlayback();
        if (shouldStopOnly) return;
    } else {
        invoke('stop_system_tts').catch(() => {});
    }

    const epoch = ++state.ttsEpoch;
    const rate = Math.max(0.5, Math.min(2.0, Number(prefs.tts_rate ?? 1.0)));

    if (prefs.tts_provider === 'api') {
        try {
            const dataUrl = await invoke('synthesize_chat_tts', {
                text: plain,
                voice: prefs.tts_voice || 'alloy',
                ttsEndpoint: prefs.tts_endpoint || null,
            });
            if (state.ttsEpoch !== epoch) return;
            const audio = new Audio(dataUrl);
            audio.playbackRate = rate;
            state.activeTtsAudio = audio;
            setTtsActiveState(true, msgIndex, source);
            audio.onended = () => {
                if (state.ttsEpoch === epoch) setTtsActiveState(false);
                state.activeTtsAudio = null;
            };
            audio.onerror = () => {
                if (state.ttsEpoch === epoch) setTtsActiveState(false);
                state.activeTtsAudio = null;
            };
            await audio.play();
            return;
        } catch (err) {
            if (state.ttsEpoch !== epoch) return;
            setTtsActiveState(false);
            showToast(`API TTS fallback to System: ${err}`, true);
        }
    }

    const speakSapiFallback = () => {
        if (state.ttsEpoch !== epoch) return;
        setTtsActiveState(true, msgIndex, source);
        invoke('speak_system_tts', {
            text: plain,
            voice: prefs.tts_voice || null,
            rate,
        }).catch(err => {
            if (state.ttsEpoch === epoch) setTtsActiveState(false);
            showToast(`TTS error: ${err}`, true);
        });
    };

    if (window.speechSynthesis) {
        const voices = window.speechSynthesis.getVoices() || [];
        const wanted = String(prefs.tts_voice || '').trim().toLowerCase();
        const webMatch = wanted ? voices.find(v => v.name.toLowerCase() === wanted || v.name.toLowerCase().includes(wanted)) : null;

        // If no WebView voices exist or user picked a Windows SAPI voice not exposed in WebView2, use native SAPI directly
        if (!voices.length || (wanted && !webMatch && wanted !== 'alloy')) {
            speakSapiFallback();
            return;
        }

        const startSpeech = () => {
            if (state.ttsEpoch !== epoch) return;
            try {
                const utter = new SpeechSynthesisUtterance(plain);
                utter.rate = rate;
                if (webMatch) utter.voice = webMatch;
                window._rtActiveUtterance = utter;
                setTtsActiveState(true, msgIndex, source);
                utter.onend = () => {
                    window._rtActiveUtterance = null;
                    if (state.ttsEpoch === epoch) setTtsActiveState(false);
                };
                utter.onerror = () => {
                    window._rtActiveUtterance = null;
                    if (state.ttsEpoch === epoch) {
                        speakSapiFallback();
                    }
                };
                window.speechSynthesis.resume();
                window.speechSynthesis.speak(utter);
            } catch {
                speakSapiFallback();
            }
        };

        if (wasSpeakingWeb) {
            setTimeout(startSpeech, 70);
        } else {
            startSpeech();
        }
        return;
    }

    speakSapiFallback();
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
    generationOwner = currentChatKey();
    state.isImpersonating = true;
    state.impersonateRaw = '';
    state.streamingText = '';
    const requestId = state.replyRequestId = (state.replyRequestId || 0) + 1;
    let generated = '';
    try {
        setGenerating(true, 'Impersonating…');
        renderChatMessages();
        generated = await invoke('impersonate_user', {
            requestId,
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
        });
        if (!generationHere()) return '';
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
        generationOwner = null;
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
    const owner = currentChatKey();
    if ((!state.activeChar && !isGroup) || !startChatFile || state.isGenerating) return;

    state.autoModeActive = true;
    state.autoModeTotal = total;
    state.autoModeRemaining = total;
    updateAutoModeUi();
    showToast(`Auto-Mode started (${total} messages) ⚡`);

    try {
        while (state.autoModeActive && state.autoModeRemaining > 0) {
            if (currentChatKey() !== owner || (!state.activeChar && !state.activeGroup)) break;

            const msgs = state.transcript?.messages || [];
            const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
            const isUserTurn = !lastMsg || !lastMsg.is_user;

            if (isUserTurn) {
                const userText = await runImpersonate({ intoComposer: false });
                if (!state.autoModeActive || !userText || !userText.trim()) break;
                if (currentChatKey() !== owner) break;

                const appended = isGroup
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
                if (currentChatKey() !== owner) break;
                state.transcript = appended;
                renderChatMessages();
                await refreshTokenCounter();
            } else {
                const beforeLen = msgs.length;
                await runGeneration(false);
                const afterMsgs = state.transcript?.messages || [];
                const afterLast = afterMsgs.length ? afterMsgs[afterMsgs.length - 1] : null;
                if (afterMsgs.length <= beforeLen || !afterLast || afterLast.is_user || afterLast.extra?.aborted) {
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

// ═════════════════════════════════════════════════════════════════
//  MOVABLE QUICK-MEMORIES & STORY SUMMARY WINDOW
// ═════════════════════════════════════════════════════════════════

function applyMemoryGhostOpacity(pct) {
    const clamped = Math.max(5, Math.min(75, Number(pct ?? 14)));
    document.documentElement.style.setProperty('--rt-qm-ghost-opacity', (clamped / 100).toFixed(2));
    const setRange = document.getElementById('rt-opt-mem-opacity');
    if (setRange) setRange.value = String(clamped);
    const setLbl = document.getElementById('rt-opt-mem-opacity-val');
    if (setLbl) setLbl.textContent = `${clamped}%`;
    return clamped;
}

async function persistQuickMemories(items) {
    const isGroup = Boolean(state.activeGroup);
    if ((!state.activeChar && !isGroup) || !state.activeChatFile) return;
    state.transcript = await invoke('update_quick_memories', {
        characterFile: isGroup ? null : state.activeChar.file_name,
        groupId: isGroup ? state.activeGroup.id : null,
        chatFile: state.activeChatFile,
        memories: items,
    });
    syncSummaryIndicator();
    renderQuickMemoryWindow();
    await refreshTokenCounter();
}

function renderQuickMemoryWindow() {
    const win = document.getElementById('rt-quick-memory-win');
    if (!win) return;
    const items = getChatQuickMemories();
    const listEl = document.getElementById('rt-qm-list');
    const sumEl = document.getElementById('rt-qm-sum-text');
    const msgStatsEl = document.getElementById('rt-qm-msg-stats');
    const msgs = state.transcript?.messages || [];
    const activeCount = msgs.filter(m => !m.extra?.is_hidden).length;
    const hiddenCount = msgs.length - activeCount;

    if (msgStatsEl) msgStatsEl.textContent = `${activeCount} active · ${hiddenCount} hidden`;
    const counter = document.getElementById('rt-qm-count');
    if (counter) counter.textContent = String(items.length);
    if (sumEl && document.activeElement !== sumEl) {
        sumEl.value = String(state.transcript?.header?.chat_metadata?.summary || '');
    }

    if (listEl) {
        if (!items.length) {
            listEl.innerHTML = `<div class="ccm-muted" style="font-size:0.77rem;padding:6px 4px;text-align:center">Add a memory or select text in the chat.</div>`;
        } else {
            listEl.innerHTML = items.map((m, idx) => `
                <div class="rt-qm-card ${m.lock_from_compact ? 'rt-qm-locked' : ''}" data-qm-idx="${idx}">
                    <textarea class="rt-qm-card-text" rows="2" data-qm-edit="${idx}" title="Click to edit memory">${esc(m.text)}</textarea>
                    <div class="rt-qm-card-btns">
                        <button type="button" class="rt-qm-card-btn ${m.lock_from_compact ? 'rt-qm-lock-on' : ''}" data-qm-lock="${idx}" title="${m.lock_from_compact ? 'Protected from Compact (click to unlock)' : 'Exclude from Compact (preserve verbatim)'}">
                            ${m.lock_from_compact ? UI_ICONS.lock : UI_ICONS.unlock}
                        </button>
                        <button type="button" class="rt-qm-card-btn rt-qm-del" data-qm-del="${idx}" title="Remove quick memory">${UI_ICONS.trash}</button>
                    </div>
                </div>
            `).join('');

            listEl.querySelectorAll('[data-qm-edit]').forEach(ta => {
                const autoGrow = () => {
                    ta.style.height = 'auto';
                    ta.style.height = `${Math.min(110, ta.scrollHeight)}px`;
                };
                autoGrow();
                ta.addEventListener('input', autoGrow);
                ta.addEventListener('change', async () => {
                    const idx = Number(ta.dataset.qmEdit);
                    const next = getChatQuickMemories();
                    const trimmed = ta.value.trim();
                    if (!trimmed) {
                        next.splice(idx, 1);
                    } else if (next[idx]) {
                        next[idx].text = trimmed;
                    }
                    await persistQuickMemories(next);
                });
            });

            listEl.querySelectorAll('[data-qm-lock]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const idx = Number(btn.dataset.qmLock);
                    const next = getChatQuickMemories();
                    if (!next[idx]) return;
                    next[idx].lock_from_compact = !next[idx].lock_from_compact;
                    await persistQuickMemories(next);
                    showToast(next[idx].lock_from_compact ? 'Memory protected from Quick Summarize 🔒' : 'Memory unlocked for Quick Summarize 🔓');
                });
            });

            listEl.querySelectorAll('[data-qm-del]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const idx = Number(btn.dataset.qmDel);
                    const next = getChatQuickMemories();
                    next.splice(idx, 1);
                    await persistQuickMemories(next);
                });
            });
        }
    }
}

function toggleQuickMemoryWindow(forceState = null) {
    const win = document.getElementById('rt-quick-memory-win');
    const pill = document.getElementById('rt-memory-pill');
    if (!win) return;
    const isGroup = Boolean(state.activeGroup);
    if ((!state.activeChar && !isGroup) || !state.activeChatFile) return;

    const shouldOpen = forceState !== null ? Boolean(forceState) : win.classList.contains('hidden');
    win.classList.toggle('hidden', !shouldOpen);
    pill?.classList.toggle('rt-mem-open', shouldOpen);
    if (shouldOpen) {
        applyMemoryGhostOpacity(getPrefs().memory_ghost_opacity ?? 14);
        renderQuickMemoryWindow();
    }
}

function initQuickMemoryWindow() {
    const win = document.getElementById('rt-quick-memory-win');
    const handle = document.getElementById('rt-qm-drag-handle');
    if (!win || !handle) return;

    const opBtn = document.getElementById('rt-qm-opacity-btn');
    if (opBtn) opBtn.innerHTML = UI_ICONS.opacity;

    const applyPos = (x, y) => {
        win.style.left = `${Math.round(x)}px`;
        win.style.top = `${Math.round(y)}px`;
        win.style.right = 'auto';
        win.style.bottom = 'auto';
    };

    const constrain = (left, top) => {
        const bounds = document.getElementById('sheld')?.getBoundingClientRect();
        const minX = (bounds?.left || 0) + 10;
        const maxX = (bounds?.right || window.innerWidth) - win.offsetWidth - 10;
        const x = Math.max(minX, Math.min(left, maxX));
        const y = Math.max(10, Math.min(top, window.innerHeight - win.offsetHeight - 10));
        if (x !== win.offsetLeft || y !== win.offsetTop) applyPos(x, y);
    };
    const clampPosition = () => {
        if (win.offsetWidth && win.offsetHeight) constrain(win.offsetLeft, win.offsetTop);
    };
    try {
        const p = JSON.parse(localStorage.getItem('rt_pos_qm_win'));
        if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) applyPos(p.x, p.y);
    } catch { /* Ignore invalid saved positions. */ }
    new ResizeObserver(clampPosition).observe(win);
    window.addEventListener('resize', clampPosition);
    document.getElementById('rt-qm-summary-sec')?.addEventListener('toggle', event => {
        if (event.target.open) {
            const body = win.querySelector('.rt-qm-body');
            body.scrollTop = body.scrollHeight;
        }
    });

    let dragging = false;
    let startX = 0, startY = 0, initL = 0, initT = 0;
    const onMove = (e) => {
        if (!dragging) return;
        constrain(initL + e.clientX - startX, initT + e.clientY - startY);
    };
    const onUp = () => {
        if (!dragging) return;
        dragging = false;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const r = win.getBoundingClientRect();
        try { localStorage.setItem('rt_pos_qm_win', JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) })); } catch { /* ignore */ }
    };
    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('button, input')) return;
        dragging = true;
        const r = win.getBoundingClientRect();
        initL = r.left;
        initT = r.top;
        startX = e.clientX;
        startY = e.clientY;
        applyPos(initL, initT);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        e.preventDefault();
    });

    document.getElementById('rt-qm-close')?.addEventListener('click', () => toggleQuickMemoryWindow(false));

    opBtn?.addEventListener('click', () => {
        applyMemoryGhostOpacity(getPrefs().memory_ghost_opacity ?? 14);
        const isTranslucent = win.classList.toggle('rt-qm-translucent');
        opBtn.classList.toggle('rt-qm-ghost-active', isTranslucent);
        opBtn.title = isTranslucent
            ? 'Click to make Memory window visible again'
            : 'Click to make Memory window almost invisible';
    });

    const addQmInp = document.getElementById('rt-qm-inp');
    const addQm = async () => {
        const val = (addQmInp?.value || '').trim();
        if (!val) return;
        const list = getChatQuickMemories();
        list.push({ id: `qm_${Date.now()}`, text: val, lock_from_compact: false });
        if (addQmInp) addQmInp.value = '';
        await persistQuickMemories(list);
        showToast('Quick memory added ✓');
    };
    document.getElementById('rt-qm-add-btn')?.addEventListener('click', addQm);
    addQmInp?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); addQm(); }
    });

    const compactBtn = document.getElementById('rt-qm-compact');
    if (compactBtn) {
        compactBtn.innerHTML = `${UI_ICONS.compact}<span>Compact</span>`;
        compactBtn.addEventListener('click', async () => {
            const isGroup = Boolean(state.activeGroup);
            if ((!state.activeChar && !isGroup) || !state.activeChatFile || state.isSummarizing) return;
            const list = getChatQuickMemories();
            if (!list.some(m => !m.lock_from_compact)) {
                showToast('All memories are locked (or none added yet)', true);
                return;
            }
            compactBtn.disabled = true;
            compactBtn.innerHTML = `${UI_ICONS.compact}<span>Compacting…</span>`;
            try {
                state.transcript = await invoke('summarize_quick_memories', {
                    characterFile: isGroup ? null : state.activeChar.file_name,
                    groupId: isGroup ? state.activeGroup.id : null,
                    chatFile: state.activeChatFile,
                });
                syncSummaryIndicator();
                renderQuickMemoryWindow();
                await refreshTokenCounter();
                showToast('Unlocked Quick-Memories condensed for AI ✓');
            } catch (err) {
                showToast(String(err), true);
            } finally {
                compactBtn.disabled = false;
                compactBtn.innerHTML = `${UI_ICONS.compact}<span>Compact</span>`;
            }
        });
    }

    const sumTextEl = document.getElementById('rt-qm-sum-text');

    document.getElementById('rt-qm-sum-save')?.addEventListener('click', async () => {
        const isGroup = Boolean(state.activeGroup);
        if ((!state.activeChar && !isGroup) || !state.activeChatFile) return;
        state.transcript = await invoke('update_chat_summary', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
            summary: sumTextEl?.value || '',
        });
        syncSummaryIndicator();
        renderQuickMemoryWindow();
        await refreshTokenCounter();
        showToast('Story summary saved ✓');
    });

    document.getElementById('rt-qm-sum-clear')?.addEventListener('click', async () => {
        const isGroup = Boolean(state.activeGroup);
        if ((!state.activeChar && !isGroup) || !state.activeChatFile) return;
        if (sumTextEl) sumTextEl.value = '';
        state.transcript = await invoke('update_chat_summary', {
            characterFile: isGroup ? null : state.activeChar.file_name,
            groupId: isGroup ? state.activeGroup.id : null,
            chatFile: state.activeChatFile,
            summary: '',
        });
        syncSummaryIndicator();
        renderQuickMemoryWindow();
        await refreshTokenCounter();
        showToast('Story summary cleared');
    });

    const sumRunBtn = document.getElementById('rt-qm-sum-run');
    sumRunBtn?.addEventListener('click', async () => {
        const isGroup = Boolean(state.activeGroup);
        if ((!state.activeChar && !isGroup) || !state.activeChatFile || state.isSummarizing || state.isGenerating) return;
        const keepEl = document.getElementById('rt-qm-sum-keep');
        const keepLastN = Math.max(0, parseInt(keepEl?.value || '0', 10) || 0);
        const prevVal = sumTextEl?.value || '';
        if (sumTextEl) {
            sumTextEl.value = '';
            sumTextEl.placeholder = 'Thinking & summarizing…';
        }
        state.summarizeRaw = '';
        const requestId = state.summaryRequestId = (state.summaryRequestId || 0) + 1;
        state.summaryOwner = currentChatKey();
        state.isSummarizing = true;
        sumRunBtn.disabled = true;
        sumRunBtn.textContent = 'Summarizing…';
        try {
            const updated = await invoke('summarize_chat', {
                requestId,
                characterFile: isGroup ? null : state.activeChar.file_name,
                groupId: isGroup ? state.activeGroup.id : null,
                chatFile: state.activeChatFile,
                keepLastN,
                customPrompt: null,
            });
            if (state.summaryOwner !== currentChatKey()) return;
            state.transcript = updated;
            if (sumTextEl) sumTextEl.value = state.transcript?.header?.chat_metadata?.summary || '';
            syncSummaryIndicator();
            renderChatMessages({ preserveScroll: true });
            renderQuickMemoryWindow();
            await refreshTokenCounter();
            showToast('Context summarized & older messages hidden 👻');
        } catch (err) {
            showToast(String(err), true);
            if (sumTextEl && state.summaryOwner === currentChatKey()) sumTextEl.value = prevVal;
        } finally {
            state.summaryOwner = null;
            state.isSummarizing = false;
            state.summarizeRaw = '';
            if (sumTextEl) sumTextEl.placeholder = 'No story summary yet. Write one manually or click Summarize Context below…';
            sumRunBtn.disabled = false;
            sumRunBtn.textContent = 'Summarize chat';
        }
    });
}

// ═════════════════════════════════════════════════════════════════
//  CHAT SELECTION QUICK-ACTIONS, PERSISTENT HIGHLIGHTS & QUICK-DELETE
// ═════════════════════════════════════════════════════════════════

function walkMessageTextNodes(rootEl) {
    const nodes = [];
    let offset = 0;
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
            const el = node.parentElement;
            if (!el) return NodeFilter.FILTER_REJECT;
            if (el.closest('.rt-think-box, .rt-msg-attachments, .rt-msg-media-wrap')) {
                return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
        },
    });
    let n;
    while ((n = walker.nextNode())) {
        const len = n.nodeValue?.length || 0;
        nodes.push({ node: n, start: offset, end: offset + len });
        offset += len;
    }
    return { nodes, totalLength: offset };
}

function getSelectionOffsetsInMesText(textEl, range) {
    const { nodes } = walkMessageTextNodes(textEl);
    if (!nodes.length) return null;

    const resolveOffset = (container, nodeOffset) => {
        if (container.nodeType === Node.TEXT_NODE) {
            const hit = nodes.find(x => x.node === container);
            return hit ? hit.start + nodeOffset : null;
        }
        // Element container: pick child boundary
        const child = container.childNodes?.[nodeOffset];
        if (child) {
            const hit = nodes.find(x => child.contains(x.node));
            if (hit) return hit.start;
        }
        const prevChild = container.childNodes?.[Math.max(0, nodeOffset - 1)];
        if (prevChild) {
            const matching = nodes.filter(x => prevChild.contains(x.node));
            if (matching.length) return matching[matching.length - 1].end;
        }
        return null;
    };

    const s = resolveOffset(range.startContainer, range.startOffset);
    const e = resolveOffset(range.endContainer, range.endOffset);
    if (s === null || e === null || e <= s) return null;
    const plain = nodes.map(x => x.node.nodeValue).join('');
    return { start: s, end: e, text: plain.slice(s, e) };
}

function applyMessageHighlights(textEl, highlights, swipeId) {
    const active = (Array.isArray(highlights) ? highlights : [])
        .filter(h => Number.isFinite(h?.start) && Number.isFinite(h?.end) && h.end > h.start)
        .filter(h => h.swipe_id === undefined || h.swipe_id === null || h.swipe_id === swipeId)
        .sort((a, b) => b.start - a.start);
    if (!active.length) return;

    const defaultColor = sanitizeInlineColor(getPrefs().highlight_color) || '#f5c55a';
    for (const hl of active) {
        const color = sanitizeInlineColor(hl.color) || defaultColor;
        const { nodes } = walkMessageTextNodes(textEl);
        // Iterate affected text nodes in reverse so splitText never shifts earlier offsets
        for (let i = nodes.length - 1; i >= 0; i--) {
            const { node, start, end } = nodes[i];
            const ovStart = Math.max(start, hl.start);
            const ovEnd = Math.min(end, hl.end);
            if (ovEnd <= ovStart) continue;
            const localStart = ovStart - start;
            const localEnd = ovEnd - start;
            let target = node;
            if (localEnd < target.nodeValue.length) {
                target.splitText(localEnd);
            }
            if (localStart > 0) {
                target = target.splitText(localStart);
            }
            if (target.nodeValue) {
                const mark = document.createElement('mark');
                mark.className = 'rt-hl';
                mark.style.backgroundColor = `color-mix(in srgb, ${color} 38%, transparent)`;
                target.parentNode.insertBefore(mark, target);
                mark.appendChild(target);
            }
        }
    }
}

/**
 * Maps `rawMes` (with markdown delimiters, <font>/<span> color tags, links, macros, and <think>)
 * into a character-by-character raw index map + paired wrapper records for surgical quick-delete.
 */
function buildRawPlainMap(rawMes, charName) {
    const src = String(rawMes ?? '');
    const spans = [];
    const wrappers = [];
    let plain = '';

    const pushPlain = (str, rStart, rEnd) => {
        for (let i = 0; i < str.length; i++) {
            spans.push({ rawStart: rStart, rawEnd: rEnd });
            plain += str[i];
        }
    };

    const charVal = charName || state.activeChar?.name || state.selectedChar?.name || 'Character';
    const userVal = getActivePersona()?.name || state.settings?.user_name || 'User';

    const scanSegment = (lo, hi) => {
        let i = lo;
        while (i < hi) {
            const rest = src.slice(i, hi);

            // Censored generation tags (invisible)
            const tagM = rest.match(/^(?:<\/?s>|<\/?(?:eos|bos)>|\[\/?(?:EOS|BOS|PAD|SEP|CLS)\]|<\|im_end\|>|<\|im_start\|>(?:assistant|user|system)?|<\|eot_id\|>|<\|start_header_id\|>[^<]*<\|end_header_id\|>|<\|end_of_text\|>|<\|begin_of_text\|>|<end_of_turn>|<start_of_turn>(?:model|user)?|<\|endoftext\|>|<｜(?:end|begin)(?:▁| )of(?:▁| )sentence｜>|<\|(?:user|assistant|system)\|>|\[\/?INST\]|<<\/?SYS>>)/i);
            if (tagM) {
                i += tagM[0].length;
                continue;
            }

            // Muse Glimmer recipient channels (excluded in DOM walk)
            const glummerOpen = rest.match(GLUMMER_OPEN_RX);
            if (glummerOpen) {
                const afterOpen = i + glummerOpen[0].length;
                const tail = src.slice(afterOpen, hi);
                const glummerClose = tail.match(GLUMMER_CLOSE_RX);
                i = glummerClose ? afterOpen + glummerClose.index + glummerClose[0].length : hi;
                continue;
            }

            // Think/reasoning blocks (excluded in DOM walk)
            // Invisibles stay inside the match so the raw offsets of this map stay aligned.
            const thinkM = rest.match(/^<[\u200b\u200c\ufeff]*\s*(thinking|thought|reasoning|think)\b[^>]*>[\s\S]*?<[\u200b\u200c\ufeff]*\s*\/[\u200b\u200c\ufeff]*\s*\1\b[^>]*>\s*/i)
                || rest.match(/^<[\u200b\u200c\ufeff]*\s*(thinking|thought|reasoning|think)\b[^>]*>[\s\S]*$/i);
            if (thinkM) {
                i += thinkM[0].length;
                continue;
            }

            // Custom reasoning tags if configured
            const rPre = state.formatting?.reasoning?.prefix?.trim();
            const rSuf = state.formatting?.reasoning?.suffix?.trim();
            if (rPre && rSuf && !/^<(think|thought|reasoning)>$/i.test(rPre) && rest.startsWith(rPre)) {
                const closeIdx = rest.indexOf(rSuf, rPre.length);
                if (closeIdx !== -1) {
                    let end = i + closeIdx + rSuf.length;
                    while (end < hi && /\s/.test(src[end])) end++;
                    i = end;
                    continue;
                }
            }

            // Macros
            const charM = rest.match(/^(?:\{\{\s*char\s*\}\}|<(?:bot|char)>)/i);
            if (charM) {
                pushPlain(charVal, i, i + charM[0].length);
                i += charM[0].length;
                continue;
            }
            const userM = rest.match(/^(?:\{\{\s*user\s*\}\}|<user>)/i);
            if (userM) {
                pushPlain(userVal, i, i + userM[0].length);
                i += userM[0].length;
                continue;
            }

            // Inline <font color="...">...</font> & <span style="...color:...">...</span>
            const fontM = rest.match(/^(<font\b[^>]*>)([\s\S]*?)(<\/font>)/i);
            if (fontM) {
                const openStart = i;
                const openEnd = i + fontM[1].length;
                const closeStart = openEnd + fontM[2].length;
                const closeEnd = closeStart + fontM[3].length;
                wrappers.push({ openStart, openEnd, closeStart, closeEnd, delimOpen: fontM[1], delimClose: fontM[3] });
                scanSegment(openEnd, closeStart);
                i = closeEnd;
                continue;
            }
            const spanM = rest.match(/^(<span\b[^>]*\bstyle\s*=\s*(?:"[^"]*\bcolor\s*:[^"]*"|'[^']*\bcolor\s*:[^']*')[^>]*>)([\s\S]*?)(<\/span>)/i);
            if (spanM) {
                const openStart = i;
                const openEnd = i + spanM[1].length;
                const closeStart = openEnd + spanM[2].length;
                const closeEnd = closeStart + spanM[3].length;
                wrappers.push({ openStart, openEnd, closeStart, closeEnd, delimOpen: spanM[1], delimClose: spanM[3] });
                scanSegment(openEnd, closeStart);
                i = closeEnd;
                continue;
            }

            // Inline code `...`
            if (rest.startsWith('`') && !rest.startsWith('```')) {
                const endIdx = rest.indexOf('`', 1);
                const nlIdx = rest.indexOf('\n', 1);
                if (endIdx !== -1 && (nlIdx === -1 || endIdx < nlIdx)) {
                    const openStart = i, openEnd = i + 1, closeStart = i + endIdx, closeEnd = closeStart + 1;
                    wrappers.push({ openStart, openEnd, closeStart, closeEnd, delimOpen: '`', delimClose: '`' });
                    scanSegment(openEnd, closeStart);
                    i = closeEnd;
                    continue;
                }
            }

            // Markdown ***...***, **...**, *...*, ~~...~~
            const mdDelims = ['***', '**', '*', '~~'];
            let matchedDelim = false;
            for (const delim of mdDelims) {
                if (rest.startsWith(delim)) {
                    const dLen = delim.length;
                    // Search for closing delimiter on same line
                    const nlIdx = rest.indexOf('\n', dLen);
                    const limit = nlIdx === -1 ? rest.length : nlIdx;
                    const sub = rest.slice(0, limit);
                    const closeRel = sub.indexOf(delim, dLen);
                    if (closeRel > dLen) {
                        const openStart = i, openEnd = i + dLen, closeStart = i + closeRel, closeEnd = closeStart + dLen;
                        wrappers.push({ openStart, openEnd, closeStart, closeEnd, delimOpen: delim, delimClose: delim });
                        scanSegment(openEnd, closeStart);
                        i = closeEnd;
                        matchedDelim = true;
                        break;
                    }
                }
            }
            if (matchedDelim) continue;

            // Default character
            spans.push({ rawStart: i, rawEnd: i + 1 });
            plain += src[i];
            i++;
        }
    };

    scanSegment(0, src.length);
    return { plain, spans, wrappers };
}

function findClosestSubstringIdx(haystack, needle, approxIdx) {
    if (!needle) return -1;
    let best = -1;
    let bestDist = Infinity;
    let pos = 0;
    while (pos <= haystack.length) {
        const idx = haystack.indexOf(needle, pos);
        if (idx === -1) break;
        const d = Math.abs(idx - approxIdx);
        if (d < bestDist) {
            bestDist = d;
            best = idx;
        }
        pos = idx + 1;
    }
    return best;
}

function quickDeleteSelectionFromRaw(rawMes, selStart, selEnd, selectedText, charName) {
    const src = String(rawMes ?? '');
    const { plain, spans, wrappers } = buildRawPlainMap(src, charName);
    if (!spans.length || !selectedText) return null;

    let pStart = Math.max(0, Math.min(selStart, spans.length - 1));
    let pEnd = Math.max(pStart + 1, Math.min(selEnd, spans.length));

    if (plain.slice(pStart, pEnd) !== selectedText) {
        const matched = findClosestSubstringIdx(plain, selectedText, pStart);
        if (matched !== -1) {
            pStart = matched;
            pEnd = matched + selectedText.length;
        } else {
            // Try normalized whitespace match as fallback
            const idx = src.indexOf(selectedText);
            if (idx === -1) return null;
            const before = src.slice(0, idx);
            const after = src.slice(idx + selectedText.length);
            return `${before}${after}`.replace(/^\s*[*~`]+\s*$/, '');
        }
    }

    let rawStart = spans[pStart].rawStart;
    let rawEnd = spans[pEnd - 1].rawEnd;

    let prefixPatch = '';
    let suffixPatch = '';

    // Expand or repair wrapping invisible markdown/tags cleanly
    let changed = true;
    while (changed) {
        changed = false;
        for (const w of wrappers) {
            const leftInnerEmpty = src.slice(w.openEnd, rawStart).trim() === '';
            const rightInnerEmpty = src.slice(rawEnd, w.closeStart).trim() === '';

            // Entire wrapper content selected -> strip both opening and closing delimiters
            if (rawStart <= w.openEnd && rawEnd >= w.closeStart && (rawStart > w.openStart || rawEnd < w.closeEnd)) {
                rawStart = Math.min(rawStart, w.openStart);
                rawEnd = Math.max(rawEnd, w.closeEnd);
                changed = true;
                break;
            }
            if (rawStart >= w.openEnd && rawEnd <= w.closeStart && leftInnerEmpty && rightInnerEmpty && (rawStart > w.openStart || rawEnd < w.closeEnd)) {
                rawStart = w.openStart;
                rawEnd = w.closeEnd;
                changed = true;
                break;
            }
        }
    }

    for (const w of wrappers) {
        // Opening survived before cut, closing got swallowed inside cut
        if (w.openStart < rawStart && w.openEnd <= rawStart && w.closeStart >= rawStart && w.closeEnd <= rawEnd) {
            const leftContent = src.slice(w.openEnd, rawStart);
            if (leftContent.trim() === '') {
                rawStart = Math.min(rawStart, w.openStart);
            } else {
                prefixPatch = w.delimClose + prefixPatch;
            }
        }
        // Opening swallowed inside cut, closing survived after cut
        if (w.openStart >= rawStart && w.openEnd <= rawEnd && w.closeStart >= rawEnd) {
            const rightContent = src.slice(rawEnd, w.closeStart);
            if (rightContent.trim() === '') {
                rawEnd = Math.max(rawEnd, w.closeEnd);
            } else {
                suffixPatch = suffixPatch + w.delimOpen;
            }
        }
    }

    let before = src.slice(0, rawStart) + prefixPatch;
    let after = suffixPatch + src.slice(rawEnd);

    // Avoid dangling space inside surviving or patched delimiters and collapse double spaces at cut
    before = before.replace(/[ \t]+(\*{1,3}|~~|`|<(?:\/font|\/span)>)$/, '$1');
    after = after.replace(/^(\*{1,3}|~~|`|<font\b[^>]*>|<span\b[^>]*>)[ \t]+/, '$1');
    if (wrappers.some(w => w.closeStart === rawEnd && !prefixPatch) && /[ \t]$/.test(before)) {
        before = before.replace(/[ \t]+$/, '');
    }
    if (wrappers.some(w => w.openEnd === rawStart && !suffixPatch) && /^[ \t]/.test(after)) {
        after = after.replace(/^[ \t]+/, '');
    }
    if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) {
        after = after.replace(/^[ \t]+/, '');
    }
    if (/[ \t]$/.test(before) && /^[.,!?;:)\]]/.test(after)) {
        before = before.replace(/[ \t]+$/, '');
    }
    return (before + after)
        .replace(/\*{2,3}\s*\*{2,3}/g, '')
        .replace(/(^|\s)\*\*(\s|$)/g, '$1$2')
        .replace(/(^|\s)~~\s*~~(\s|$)/g, '$1$2')
        .replace(/``/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

let activeSelectionState = null;
const quickDeleteUndoStack = [];

function hideSelectionQuickMenu() {
    activeSelectionState = null;
    document.getElementById('rt-sel-menu')?.classList.add('hidden');
}

function initSelectionQuickMenu() {
    const menu = document.getElementById('rt-sel-menu');
    const chatEl = document.getElementById('chat');
    if (!menu || !chatEl) return;

    const btnIcons = {
        delete: `${UI_ICONS.quickdel}<span>Delete</span>`,
        highlight: `${UI_ICONS.highlight}<span>Highlight</span>`,
        memory: `${UI_ICONS.memory}<span>Memory</span>`,
        tts: `${UI_ICONS.tts}<span>TTS</span>`,
        copy: `${UI_ICONS.copy}<span>Copy</span>`,
    };
    menu.querySelectorAll('[data-sel-act]').forEach(btn => {
        const act = btn.dataset.selAct;
        if (btnIcons[act]) btn.innerHTML = btnIcons[act];
    });
    menu.addEventListener('pointerdown', (e) => e.stopPropagation());

    chatEl.addEventListener('mouseup', (e) => {
        if (e.button !== 0) return;
        setTimeout(() => {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || !sel.rangeCount) {
                hideSelectionQuickMenu();
                return;
            }
            const range = sel.getRangeAt(0);
            const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
            const endEl = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
            const textElStart = startEl?.closest('.mes_text');
            const textElEnd = endEl?.closest('.mes_text');
            if (!textElStart || textElStart !== textElEnd) {
                hideSelectionQuickMenu();
                return;
            }
            if (startEl?.closest('.rt-think-box, .mes_buttons, .mes-trace-row') || endEl?.closest('.rt-think-box, .mes_buttons, .mes-trace-row')) {
                hideSelectionQuickMenu();
                return;
            }
            const mesRow = textElStart.closest('.mes');
            if (!mesRow || mesRow.classList.contains('ccm-generating')) {
                hideSelectionQuickMenu();
                return;
            }
            const msgIndex = Number(mesRow.dataset.msgIndex);
            if (!Number.isFinite(msgIndex)) {
                hideSelectionQuickMenu();
                return;
            }
            const offsets = getSelectionOffsetsInMesText(textElStart, range);
            if (!offsets || !offsets.text.trim()) {
                hideSelectionQuickMenu();
                return;
            }
            activeSelectionState = {
                msgIndex,
                start: offsets.start,
                end: offsets.end,
                text: offsets.text,
            };

            menu.classList.remove('hidden');
            const mw = menu.offsetWidth || 310;
            const mh = menu.offsetHeight || 36;
            const pad = 10;
            let left = e.clientX - mw * 0.4;
            let top = e.clientY - mh - 12;
            if (top < pad) top = e.clientY + 14;
            left = Math.min(Math.max(pad, left), window.innerWidth - mw - pad);
            top = Math.min(Math.max(pad, top), window.innerHeight - mh - pad);
            menu.style.left = `${Math.round(left)}px`;
            menu.style.top = `${Math.round(top)}px`;
        }, 0);
    });

    document.addEventListener('pointerdown', (e) => {
        if (!e.target.closest('#rt-sel-menu')) {
            hideSelectionQuickMenu();
        }
    });
    chatEl.addEventListener('scroll', hideSelectionQuickMenu, { passive: true });

    menu.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-sel-act]');
        if (!btn || !activeSelectionState) return;
        const act = btn.dataset.selAct;
        const ctx = { ...activeSelectionState };
        const isGroup = Boolean(state.activeGroup);
        const msg = state.transcript?.messages?.[ctx.msgIndex];
        hideSelectionQuickMenu();
        window.getSelection()?.removeAllRanges();

        if (act === 'copy') {
            try {
                await navigator.clipboard.writeText(ctx.text);
                showToast('Copied selection ✓');
            } catch {
                showToast('Clipboard copy failed', true);
            }
            return;
        }

        if (act === 'tts') {
            const sameSelectionBubble = state.activeTts.playing
                && state.activeTts.msgIndex === ctx.msgIndex
                && state.activeTts.source === 'selection';
            if (sameSelectionBubble) {
                stopAllTtsPlayback();
                return;
            }
            await speakAssistantText(ctx.text, {
                restart: true,
                force: true,
                msgIndex: ctx.msgIndex,
                source: 'selection',
            });
            return;
        }

        if (act === 'memory') {
            const list = getChatQuickMemories();
            list.push({ id: `qm_${Date.now()}`, text: ctx.text.trim(), lock_from_compact: false });
            await persistQuickMemories(list);
            showToast('Sent to Quick Memories ✓');
            return;
        }

        if (!msg) return;

        if (act === 'highlight') {
            const swipeId = msg.swipe_id ?? null;
            const color = sanitizeInlineColor(getPrefs().highlight_color) || '#f5c55a';
            const existing = Array.isArray(msg.extra?.highlights) ? [...msg.extra.highlights] : [];
            const matchIdx = existing.findIndex(h => {
                const sameSwipe = h.swipe_id === undefined || h.swipe_id === null || h.swipe_id === swipeId;
                return sameSwipe && Math.max(h.start, ctx.start) < Math.min(h.end, ctx.end);
            });
            if (matchIdx !== -1 && ctx.start >= existing[matchIdx].start && ctx.end <= existing[matchIdx].end) {
                // Toggle highlight off if selecting inside an existing highlight
                existing.splice(matchIdx, 1);
            } else {
                const nonOverlapping = existing.filter(h => {
                    const sameSwipe = h.swipe_id === undefined || h.swipe_id === null || h.swipe_id === swipeId;
                    return !sameSwipe || h.end <= ctx.start || h.start >= ctx.end;
                });
                nonOverlapping.push({ start: ctx.start, end: ctx.end, color, swipe_id: swipeId });
                existing.length = 0;
                existing.push(...nonOverlapping);
            }
            state.transcript = await invoke('update_message_highlights', {
                characterFile: isGroup ? null : state.activeChar.file_name,
                groupId: isGroup ? state.activeGroup.id : null,
                chatFile: state.activeChatFile,
                index: ctx.msgIndex,
                highlights: existing,
            });
            renderChatMessages({ preserveScroll: true });
            return;
        }

        if (act === 'delete') {
            const speaker = msg.is_user ? null : resolveAssistantMsgSpeaker(msg);
            const charName = speaker?.name || state.activeChar?.name || '';
            const nextMes = quickDeleteSelectionFromRaw(msg.mes, ctx.start, ctx.end, ctx.text, charName);
            if (nextMes === null) {
                showToast('Could not align selection cleanly; use Edit ✎', true);
                return;
            }
            const delta = ctx.end - ctx.start;
            const swipeId = msg.swipe_id ?? null;
            const updatedHighlights = (Array.isArray(msg.extra?.highlights) ? msg.extra.highlights : [])
                .map(h => {
                    const sameSwipe = h.swipe_id === undefined || h.swipe_id === null || h.swipe_id === swipeId;
                    if (!sameSwipe) return h;
                    if (h.end <= ctx.start) return h;
                    if (h.start >= ctx.end) return { ...h, start: h.start - delta, end: h.end - delta };
                    return null;
                })
                .filter(Boolean);

            quickDeleteUndoStack.push({
                isGroup,
                characterFile: isGroup ? null : state.activeChar.file_name,
                groupId: isGroup ? state.activeGroup.id : null,
                chatFile: state.activeChatFile,
                index: ctx.msgIndex,
                prevMes: msg.mes,
                prevHighlights: Array.isArray(msg.extra?.highlights)
                    ? JSON.parse(JSON.stringify(msg.extra.highlights))
                    : [],
            });
            if (quickDeleteUndoStack.length > 30) quickDeleteUndoStack.shift();

            const owner = currentChatKey();

            const updated = isGroup
                ? await invoke('edit_group_message', {
                    groupId: state.activeGroup.id,
                    chatFile: state.activeChatFile,
                    index: ctx.msgIndex,
                    newContent: nextMes,
                    highlights: updatedHighlights,
                })
                : await invoke('edit_message', {
                    characterFile: state.activeChar.file_name,
                    chatFile: state.activeChatFile,
                    index: ctx.msgIndex,
                    newContent: nextMes,
                    highlights: updatedHighlights,
                });
            if (owner !== currentChatKey()) return;
            state.transcript = updated;
            renderChatMessages({ preserveScroll: true, only: ctx.msgIndex });
            await refreshTokenCounter();
            showToast('Text removed (Ctrl+Z to undo) ✓');
        }
    });
}

let sending = false;
async function sendMessage() {
    if(state.modelSwitch) {try{await state.modelSwitch;}catch{return;}}
    if (sending) return;
    const composer = document.getElementById('send_textarea');
    const content = composer.value.trim();
    const hasAtt = state.pendingAttachments.length > 0;
    const isGroup = Boolean(state.activeGroup);
    if ((!state.activeChar && !isGroup) || !state.activeChatFile || state.isGenerating) return;

    if (!content && !hasAtt) {
        const msgs = state.transcript?.messages || [];
        const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
        if (lastMsg && lastMsg.is_user) {
            await runGeneration(false);
        }
        return;
    }

    if (!isGroup && content.startsWith('/imagine ') && content.length > 9 && getPrefs().enable_image_gen !== false) {
        const imgPrompt = content.slice(9).trim();
        composer.value = '';
        composer.style.height = 'auto';
        await runImagineGeneration(imgPrompt);
        return;
    }

    const owner = currentChatKey();
    const attachments = state.pendingAttachments.slice();
    const original = composer.value;
    sending = true;
    try {
        const target = isGroup ? { groupId: state.activeGroup.id } : { characterFile: state.activeChar.file_name };
        const appended = await invoke(isGroup ? 'append_group_user_message' : 'append_user_message', {
            ...target, chatFile: state.activeChatFile, content: content || '(attached image)',
            attachments: attachments.length ? attachments : null,
        });
        if (drafts.get(owner) === original) drafts.delete(owner);
        if (owner !== currentChatKey()) return;
        state.transcript = appended;
        state.pendingAttachments = state.pendingAttachments.filter(x => !attachments.includes(x));
        renderComposerAttachments();
        if (composer.value === original) composer.value = '';
        composer.dispatchEvent(new Event('input'));
        state.stickToBottom = true;
    } catch (error) {
        showToast(String(error), true);
        return;
    } finally {
        sending = false;
    }
    await runGeneration(false);
}

// ═════════════════════════════════════════════════════════════════
//  FULLSCREEN CHARACTER / PERSONA MANAGER (#ccm-fs)
// ═════════════════════════════════════════════════════════════════

const heartIcon = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 21 3.7 12.7C-2.2 6.4 6.8-1.4 12 5.4c5.2-6.8 14.2 1 8.3 7.3Z"/></svg>';

function buildContainer() {
    if (document.getElementById('ccm-fs')) return;

    const root = document.createElement('div');
    root.id = 'ccm-fs';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.innerHTML = `
        <div id="ccm-fs-shell">
            <div id="ccm-view-grid" class="ccm-view ccm-view-active rt-characters">
                <header id="ccm-grid-topbar">
                    <div class="ccm-topbar-left">
                        <div id="ccm-grid-heading" class="ccm-persona-heading">
                            <h2 id="ccm-grid-title" class="ccm-heading">Characters</h2>
                            <span id="ccm-grid-count" class="ccm-pill">0</span>
                        </div>
                    </div>
                    <div class="ccm-topbar-right">
                        <div class="rt-collection-tools">
                            <div class="ccm-search-wrap">
                                <svg class="ccm-si" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                                    <circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/>
                                </svg>
                                <input id="ccm-search" type="text" aria-label="Search collection" placeholder="Search" autocomplete="off" spellcheck="false" />
                                <button id="ccm-search-clear" class="ccm-search-clear" aria-label="Clear search" style="display:none">×</button>
                            </div>
                            <button id="ccm-filter-fav" class="ccm-toggle-pill">${heartIcon} Favorites</button>
                            <button id="ccm-filter-lore" class="ccm-toggle-pill">${UI_ICONS.lorebook} Lorebook</button>
                            <div class="ccm-tag-menu-wrap" id="ccm-tag-menu-wrap">
                                <button id="ccm-filter-tags-btn" class="ccm-toggle-pill" aria-haspopup="true" aria-expanded="false">Tags</button>
                                <div id="ccm-tag-popover" class="ccm-tag-popover hidden" role="dialog" aria-label="Filter by Tags"></div>
                            </div>
                            <select id="ccm-sort" aria-label="Sort collection">
                                <option value="az">Name A → Z</option>
                                <option value="za">Name Z → A</option>
                                <option value="fav">Favorites First</option>
                                <option value="recent">Default Order</option>
                                <option value="import-new">Newest imported</option>
                                <option value="import-old">Oldest imported</option>
                            </select>
                            <div class="ccm-cols-group" title="Cards per row (2–12)">
                                <button class="ccm-ibtn" aria-label="Fewer columns" id="ccm-cols-m">${glyph("minus")}</button>
                                <span id="ccm-cols-n" class="ccm-cols-lbl"></span>
                                <button class="ccm-ibtn" aria-label="More columns" id="ccm-cols-p">${glyph("plus")}</button>
                            </div>
                        </div>
                        <div class="ccm-action-group" id="ccm-action-group">
                            <button class="ccm-act-btn ccm-act-select" id="ccm-grid-select-btn" title="Select multiple characters">
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
                                <span>Select</span>
                            </button>
                            <button class="ccm-act-btn ccm-act-import" id="ccm-btn-import" title="Import PNG / JSON character cards">
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                                <span>Import</span>
                            </button>
                            <button class="ccm-act-btn ccm-act-new" id="ccm-btn-create" title="Create new">
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                                <span id="ccm-btn-create-lbl">New</span>
                            </button>
                        </div>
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
                        <button id="ccm-bulk-tag" class="ccm-btn-ghost" disabled>Manage tags</button>
                        <button id="ccm-bulk-del" class="ccm-btn-ghost ccm-btn-danger-ghost" disabled>Delete selected</button>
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
                    </div>
                </header>
                <div id="ccm-per-body">
                    <aside id="ccm-per-left"></aside>
                    <section id="ccm-per-right" class="ccm-detail-panel"></section>
                </div>
            </div>
        </div>

        <input type="file" id="ccm-file-import" accept=".png,.json" multiple style="display:none" />
        <input type="file" id="ccm-file-persona-from-card" accept=".png,.json" style="display:none" />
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
    document.getElementById('ccm-back').addEventListener('click', goToGrid);
    document.getElementById('ccm-bc-root').addEventListener('click', goToGrid);
    document.getElementById('ccm-per-back').addEventListener('click', goToGrid);
    document.getElementById('ccm-per-bc-root').addEventListener('click', goToGrid);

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
    document.getElementById('ccm-filter-tags-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        const pop = document.getElementById('ccm-tag-popover');
        const btn = document.getElementById('ccm-filter-tags-btn');
        if (!pop) return;
        const willOpen = pop.classList.contains('hidden');
        pop.classList.toggle('hidden', !willOpen);
        btn?.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) {
            renderTagbar();
            requestAnimationFrame(() => document.getElementById('ccm-tag-pop-search')?.focus());
        }
    });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('#ccm-tag-menu-wrap')) {
            const pop = document.getElementById('ccm-tag-popover');
            if (pop && !pop.classList.contains('hidden')) {
                pop.classList.add('hidden');
                document.getElementById('ccm-filter-tags-btn')?.setAttribute('aria-expanded', 'false');
            }
        }
    });
    document.getElementById('ccm-sort').addEventListener('change', (e) => {
        getPrefs().sort = e.target.value;
        persistUiState();
        renderGrid();
    });

    const stepCols = (delta) => {
        const prefs = getPrefs();
        if(window.rtBrowserClient && innerWidth<=760){
            localStorage.setItem('rt-mobile-columns',Math.max(2,Math.min(4,gridColumns()+delta)));
            applyCols();renderGrid();return;
        }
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
            refreshCharCard(char);
            return;
        }

        const favBtn = e.target.closest('.ccm-card-fav');
        if (favBtn) {
            e.stopPropagation();
            const updated = await invoke('set_character_favorite', { fileName, fav: !char.fav });
            Object.assign(char, updated);
            refreshCharCard(char);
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
    document.getElementById('ccm-btn-import').addEventListener('click', () => {
        if (state.gridMode === MODE.PERSONAS) {
            document.getElementById('ccm-file-persona-from-card')?.click();
        } else {
            showImportDialog();
        }
    });
    document.getElementById('ccm-file-persona-from-card')?.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) showCreatePersonaDialog(f);
    });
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
            state.selectedAvatarFull = await invoke('get_character_avatar', { fileName: updated.file_name }).catch(() => null);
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

    const gridScroller = document.getElementById('ccm-grid-scroll');
    gridScroller?.addEventListener('scroll', scheduleCharGridWindow, { passive: true });
    let gridResizeTimer = 0;
    window.addEventListener('resize', () => {
        clearTimeout(gridResizeTimer);
        gridResizeTimer = setTimeout(() => {
            if (state.gridMode !== MODE.CHARS) return;
            if (!document.getElementById('ccm-fs')?.classList.contains('ccm-open')) return;
            gridView.rowH = 0;
            gridView.rowHCols = 0;
            renderGrid();
        }, 150);
    });
}

const navBackStack = [];
const navForwardStack = [];
let navRestoring = false;

function captureNavSnapshot() {
    const fs = document.getElementById('ccm-fs');
    if (fs?.classList.contains('ccm-open')) {
        if (state.currentView === VIEW.DETAIL && state.selectedChar) {
            return { kind: 'char_detail', fileName: state.selectedChar.file_name, tab: state.currentTab };
        }
        if (state.currentView === VIEW.PERSONA_DETAIL && state.selectedPersonaId) {
            return { kind: 'persona_detail', avatarId: state.selectedPersonaId };
        }
        return { kind: 'grid', mode: state.gridMode };
    }
    if ((state.activeChar || state.activeGroup) && state.activeChatFile) {
        return {
            kind: 'chat',
            characterFile: state.activeChar?.file_name || null,
            groupId: state.activeGroup?.id || null,
            chatFile: state.activeChatFile,
        };
    }
    return { kind: 'home' };
}

function pushNavHistory(prevSnap = null) {
    if (navRestoring) return;
    const snap = prevSnap || captureNavSnapshot();
    const last = navBackStack[navBackStack.length - 1];
    if (!last || JSON.stringify(last) !== JSON.stringify(snap)) {
        navBackStack.push(snap);
        if (navBackStack.length > 40) navBackStack.shift();
    }
    navForwardStack.length = 0;
}

async function restoreNavSnapshot(snap) {
    if (!snap) return false;
    navRestoring = true;
    try {
        if (snap.kind === 'char_detail') {
            const ch = state.characters.find(c => c.file_name === snap.fileName);
            if (!ch) return false;
            openManager(MODE.CHARS, { skipGrid: true, skipHistory: true });
            await goToDetail(ch, { edit: false, tab: snap.tab || TAB.CHATS, skipHistory: true });
            return true;
        }
        if (snap.kind === 'persona_detail') {
            openManager(MODE.PERSONAS, { skipGrid: true, skipHistory: true });
            goToPersonaDetail(snap.avatarId, { skipHistory: true });
            return true;
        }
        if (snap.kind === 'grid') {
            openManager(snap.mode || MODE.CHARS, { skipHistory: true });
            return true;
        }
        if (snap.kind === 'chat') {
            closeManager();
            if (snap.groupId) {
                const grp = state.groups.find(g => g.id === snap.groupId);
                if (grp) {
                    await openGroupSession(grp);
                    return true;
                }
            } else if (snap.characterFile && snap.chatFile) {
                if (state.activeChar?.file_name === snap.characterFile && state.activeChatFile === snap.chatFile) {
                    return true;
                }
                await openChatSession(snap.characterFile, snap.chatFile);
                return true;
            }
            return false;
        }
        if (snap.kind === 'home') {
            closeManager();
            if (state.activeChatFile) {
                closeActiveChat({ recordHistory: false });
            }
            return true;
        }
        return false;
    } finally {
        navRestoring = false;
    }
}

async function undoLastQuickDelete() {
    if (!state.activeChatFile) return false;
    const isGroup = Boolean(state.activeGroup);
    const charFile = isGroup ? null : state.activeChar?.file_name;
    const groupId = isGroup ? state.activeGroup?.id : null;
    const matchIdx = [...quickDeleteUndoStack].reverse().findIndex(
        it => it.chatFile === state.activeChatFile && it.characterFile === charFile && it.groupId === groupId,
    );
    if (matchIdx === -1) return false;
    const realIdx = quickDeleteUndoStack.length - 1 - matchIdx;
    const [entry] = quickDeleteUndoStack.splice(realIdx, 1);

    state.transcript = entry.isGroup
        ? await invoke('edit_group_message', {
            groupId: entry.groupId,
            chatFile: entry.chatFile,
            index: entry.index,
            newContent: entry.prevMes,
            highlights: entry.prevHighlights,
        })
        : await invoke('edit_message', {
            characterFile: entry.characterFile,
            chatFile: entry.chatFile,
            index: entry.index,
            newContent: entry.prevMes,
            highlights: entry.prevHighlights,
        });
    renderChatMessages({ preserveScroll: true });
    await refreshTokenCounter();
    showToast('Restored deleted text (Ctrl+Z) ✓');
    return true;
}

function navigateBackOneStep({ closeTransientOnly = false } = {}) {
    if (state.isSummarizingPersona) {
        return true;
    }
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
    const qmWin = document.getElementById('rt-quick-memory-win');
    if (closeTransientOnly && qmWin && !qmWin.classList.contains('hidden')) {
        toggleQuickMemoryWindow(false);
        return true;
    }
    const fs = document.getElementById('ccm-fs');
    if (fs?.classList.contains('ccm-open')) {
        if (state.currentView === VIEW.DETAIL && state.editMode) {
            state.editMode = false;
            renderDetailView();
            return true;
        }
        if (state.gridSelectMode) {
            state.gridSelectMode = false;
            state.gridSelectedChars.clear();
            updateGridBulkBar();
            renderGrid();
            return true;
        }
    }
    if (navBackStack.length > 0) {
        const current = captureNavSnapshot();
        const target = navBackStack.pop();
        navForwardStack.push(current);
        restoreNavSnapshot(target);
        return true;
    }
    if (fs?.classList.contains('ccm-open')) {
        if (state.currentView === VIEW.DETAIL || state.currentView === VIEW.PERSONA_DETAIL) {
            goToGrid({ skipHistory: true });
        } else {
            closeManager();
        }
        return true;
    }
    if (state.activeChatFile) {
        navForwardStack.push(captureNavSnapshot());
        closeActiveChat({ recordHistory: false });
        return true;
    }
    return false;
}

function navigateForwardOneStep() {
    if (state.isSummarizingPersona) return true;
    if (!navForwardStack.length) return false;
    const current = captureNavSnapshot();
    const target = navForwardStack.pop();
    const last = navBackStack[navBackStack.length - 1];
    if (!last || JSON.stringify(last) !== JSON.stringify(current)) {
        navBackStack.push(current);
    }
    restoreNavSnapshot(target);
    return true;
}

function setReadingMode(mode) {
    document.documentElement.dataset.reading = mode;
    localStorage.setItem('rt-reading', mode);
    document.getElementById('rt-reading').value = mode;
}
function showCommands() {
    const dialog = document.getElementById('rt-commands');
    const query = dialog.querySelector('input');
    const list = dialog.querySelector('section');
    const commands = [
        ['Characters', () => openManager(MODE.CHARS)], ['Groups', () => openManager(MODE.GROUPS)],
        ['Personas', () => openManager(MODE.PERSONAS)], ['Settings · AI & guidance', () => toggleDrawer('rm_extensions_block')],
        ['Model connection', () => toggleDrawer('rm_api_block')], ['Library', () => toggleDrawer('WorldInfo')],
        ['Generation settings', () => toggleDrawer('left-nav-panel')], ['Advanced formatting', () => toggleDrawer('AdvancedFormatting')],
        ...['standard','immersive','advanced'].map(mode => ['Reading · '+mode, () => setReadingMode(mode)]),
    ];
    if (state.activeChatFile) commands.unshift(['Quick memories', () => document.getElementById('rt-memory-pill').click()],
        ['Fork current chat', () => forkCurrentChat()], ['Write a message', () => document.getElementById('send_textarea').focus()]);
    query.value = '';
    query.oninput = () => {
        list.replaceChildren();
        const filter = query.value.trim().toLowerCase();
        const add = (title, fn) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = title;
            btn.onclick = () => { dialog.close(); fn(); };
            list.append(btn);
        };
        for (const [title, fn] of commands) if (title.toLowerCase().includes(filter)) add(title, fn);
        const messages = state.transcript?.messages || [];
        if (filter) for (let n = messages.length - 1; n >= 0 && list.childElementCount < 30; n--) {
            const msg = messages[n];
            const pos = msg.mes.toLowerCase().indexOf(filter);
            if (pos < 0) continue;
            add('#'+(n+1)+' · '+msg.name+' — '+msg.mes.slice(Math.max(0,pos-30),pos+65), () => {
                visibleMessages = Math.max(visibleMessages, messages.length - n);
                renderChatMessages({ preserveScroll: true });
                const row = document.querySelector('#chat .mes[data-msg-index="'+n+'"]');
                row?.scrollIntoView({block:'center'});
                row?.classList.add('rt-found');
                setTimeout(() => row?.classList.remove('rt-found'), 1600);
            });
        }
        if (!list.childElementCount) list.textContent = 'No matches';
    };
    dialog.onkeydown = event => {
        if (event.key === 'Enter' && event.target === query) list.firstElementChild?.click();
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const button = event.key === 'ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling;
            (event.target === query ? list.firstElementChild : button || query)?.focus();
        }
    };
    query.oninput();
    dialog.showModal();
    query.focus();
}

function onKeyDown(e) {
    if (document.querySelector('.rt-sheet[open], .rt-actions')) return;
    if (document.getElementById('rt-commands')?.open) return;
    if ((e.ctrlKey || e.metaKey) && e.key?.toLowerCase() === 'k') {
        e.preventDefault();
        showCommands();
        return;
    }
    if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreenMode();
        return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        const tag = document.activeElement?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !document.activeElement?.isContentEditable) {
            if (quickDeleteUndoStack.length > 0 && state.activeChatFile) {
                e.preventDefault();
                e.stopPropagation();
                undoLastQuickDelete().catch(err => showToast(String(err), true));
                return;
            }
        }
    }
    const lb = document.getElementById('ccm-lightbox');
    if (lb && !lb.classList.contains('ccm-dialog-hidden')) {
        if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
        else if (e.key === 'ArrowLeft') stepLightbox(-1);
        else if (e.key === 'ArrowRight') stepLightbox(1);
        return;
    }
    if (e.key === 'Escape') {
        if (navigateBackOneStep({ closeTransientOnly: true })) {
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

function showImportTagsDialog(newTagCandidates, importedChars) {
    if (!newTagCandidates.length) return;
    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left" style="max-width:460px">
            <h3 style="margin:0 0 6px">🏷️ New Tags Detected</h3>
            <p class="ccm-muted" style="margin:0 0 12px;font-size:0.84rem">
                ${importedChars.length === 1 ? `<strong>${esc(importedChars[0].name)}</strong> has` : `${importedChars.length} imported characters have`}
                ${newTagCandidates.length} new tag${newTagCandidates.length === 1 ? '' : 's'} not in your filter menu. Choose which ones to add (unchecked tags stay hidden inside the card):
            </p>
            <div style="display:flex;gap:8px;margin-bottom:8px">
                <button type="button" id="ccm-it-all" class="ccm-btn-xs">Select All</button>
                <button type="button" id="ccm-it-none" class="ccm-btn-xs">Deselect All</button>
            </div>
            <div class="ccm-import-tags-list">
                ${newTagCandidates.map((cand, idx) => `
                    <label class="ccm-import-tag-item">
                        <input type="checkbox" class="ccm-it-chk" data-idx="${idx}" checked />
                        <span class="ccm-tag" style="--chip-h:${tagHue(cand.name)}">${esc(cand.name)}</span>
                        <span class="ccm-muted" style="margin-left:auto;font-size:0.74rem">${cand.chars.length} card${cand.chars.length === 1 ? '' : 's'}</span>
                    </label>
                `).join('')}
            </div>
            <div class="ccm-dlg-actions" style="margin-top:14px">
                <button type="button" id="ccm-it-skip" class="ccm-btn-secondary">Skip All</button>
                <button type="button" id="ccm-it-apply" class="ccm-btn-primary">Add Selected Tags</button>
            </div>
        </div>
    `);

    const chks = () => [...document.querySelectorAll('.ccm-it-chk')];
    document.getElementById('ccm-it-all')?.addEventListener('click', () => chks().forEach(c => { c.checked = true; }));
    document.getElementById('ccm-it-none')?.addEventListener('click', () => chks().forEach(c => { c.checked = false; }));
    document.getElementById('ccm-it-skip')?.addEventListener('click', closeDialog);
    document.getElementById('ccm-it-apply')?.addEventListener('click', async () => {
        const picked = chks().filter(c => c.checked).map(c => newTagCandidates[Number(c.dataset.idx)]).filter(Boolean);
        let added = 0;
        let autoMatched = 0;
        for (const cand of picked) {
            let tag = state.uiState.tags.find(t => t.name.toLowerCase() === cand.name.toLowerCase());
            if (!tag) {
                tag = {
                    id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    name: cand.name,
                    filter_state: TAG_STATE.UNDEFINED,
                    create_date: Date.now(),
                };
                state.uiState.tags.push(tag);
                added++;
            }
            autoMatched += autoAssignMatchingCardTags(tag);
        }
        if (added > 0 || autoMatched > 0) {
            await persistUiState();
            renderTagbar();
            renderGrid();
            showToast(`Added ${added} tag${added === 1 ? '' : 's'} (${autoMatched} assignment${autoMatched === 1 ? '' : 's'}) ✓`);
        }
        closeDialog();
    });
}

async function importCardFiles(fileList) {
    const importedSummaries = [];
    for (const file of fileList) {
        const lower = file.name.toLowerCase();
        try {
            if (lower.endsWith('.png')) {
                const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
                const summary = await invoke('import_character_png', { fileName: file.name, bytes });
                if (summary) importedSummaries.push(summary);
            } else if (lower.endsWith('.json')) {
                const jsonStr = await file.text();
                const summary = await invoke('import_character_json', { jsonStr });
                if (summary) importedSummaries.push(summary);
            }
        } catch (err) {
            showToast(`Failed ${file.name}: ${err}`, true);
        }
    }
    if (importedSummaries.length > 0) {
        await refreshCharacters();
        let existingMatched = false;
        const newTagMap = new Map();
        const existingLower = new Set((state.uiState.tags || []).map(t => (t.name || '').trim().toLowerCase()));

        for (const ch of importedSummaries) {
            if (assignExistingTagsToCharacter(ch)) existingMatched = true;
            for (const raw of ch.tags || []) {
                const name = String(raw || '').trim();
                if (!name) continue;
                const low = name.toLowerCase();
                if (existingLower.has(low)) continue;
                if (!newTagMap.has(low)) {
                    newTagMap.set(low, { name, chars: [ch.file_name] });
                } else {
                    const entry = newTagMap.get(low);
                    if (!entry.chars.includes(ch.file_name)) entry.chars.push(ch.file_name);
                }
            }
        }

        if (existingMatched) {
            await persistUiState();
        }
        showToast(`Imported ${importedSummaries.length} character${importedSummaries.length > 1 ? 's' : ''} ✓`);
        renderTagbar();
        renderGrid();

        const newCandidates = [...newTagMap.values()];
        if (newCandidates.length > 0) {
            showImportTagsDialog(newCandidates, importedSummaries);
        }
    }
}

function openManager(initialMode = null, { skipGrid = false, skipHistory = false } = {}) {
    if (!skipHistory) pushNavHistory();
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
    if (!skipGrid) goToGrid({ skipHistory: true });
    updateSidebarState();
    requestAnimationFrame(() => document.getElementById('ccm-search')?.focus());
}

function closeManager() {
    closeColorPopover();
    document.getElementById('ccm-tag-popover')?.classList.add('hidden');
    document.getElementById('ccm-filter-tags-btn')?.setAttribute('aria-expanded', 'false');
    document.getElementById('ccm-fs')?.classList.remove('ccm-open');
    state.editMode = false;
    state.tagEditorOpen = false;
    state.gridSelectMode = false;
    state.gridSelectedChars.clear();
    state.charGallery = null;
    state.charChats = null;
    state.selectedCard = null;
    state.selectedAvatarFull = null;
    state.lightboxItems = [];
    updateSidebarState();
}

function switchGridMode(mode, rerender = true) {
    state.gridMode = mode;
    document.getElementById('ccm-view-grid').classList.toggle('rt-characters', mode === MODE.CHARS);
    const isPersona = mode === MODE.PERSONAS;
    const isGroup = mode === MODE.GROUPS;
    const isChars = mode === MODE.CHARS;
    const sort = document.getElementById('ccm-sort');
    for (const opt of sort.querySelectorAll('[value^="import-"]')) opt.hidden = !isChars;
    const selectedSort = getPrefs().sort || 'az';
    sort.value = !isChars && selectedSort.startsWith('import-') ? 'recent' : selectedSort;
    if (!isChars) {
        state.gridSelectMode = false;
        state.gridSelectedChars.clear();
        document.getElementById('ccm-tag-popover')?.classList.add('hidden');
        document.getElementById('ccm-filter-tags-btn')?.setAttribute('aria-expanded', 'false');
    }
    document.getElementById('ccm-grid-title').textContent = isPersona ? 'Personas' : (isGroup ? 'Groups' : 'Characters');
    document.getElementById('ccm-filter-lore').style.display = isChars ? '' : 'none';
    document.getElementById('ccm-tag-menu-wrap').style.display = isChars ? '' : 'none';
    document.getElementById('ccm-filter-fav').style.display = isChars ? '' : 'none';
    document.getElementById('ccm-grid-select-btn').style.display = isChars ? '' : 'none';
    const impBtn = document.getElementById('ccm-btn-import');
    impBtn.style.display = (isChars || isPersona) ? '' : 'none';
    const impSpan = impBtn.querySelector('span');
    if (impSpan) impSpan.textContent = isPersona ? '✨ From Card' : 'Import';
    impBtn.title = isPersona
        ? 'Summarize a Character Card (.png / .json) into a Persona with AI'
        : 'Import PNG / JSON character cards';
    document.getElementById('ccm-btn-create').style.display = '';
    const createLbl = document.getElementById('ccm-btn-create-lbl');
    if (createLbl) createLbl.textContent = isPersona ? 'New Persona' : (isGroup ? 'New Group' : 'New');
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

function goToGrid({ skipHistory = false } = {}) {
    if (!skipHistory) pushNavHistory();
    state.currentView = VIEW.GRID;
    state.editMode = false;
    state.tagEditorOpen = false;
    showView('ccm-view-grid');
    renderTagbar();
    renderGrid();
}

async function goToDetail(char, { edit = false, tab = null, skipHistory = false } = {}) {
    if (!skipHistory) pushNavHistory();
    buildContainer();
    state.selectedChar = char;
    state.selectedCard = await invoke('get_character', { fileName: char.file_name });
    state.selectedAvatarFull = null;
    state.currentView = VIEW.DETAIL;
    state.currentTab = tab || (edit ? TAB.INFO : TAB.CHATS);
    state.editMode = Boolean(edit);
    state.tagEditorOpen = Boolean(edit);
    state.detailChatSelectMode = false;
    state.detailSelectedChats.clear();
    state.charChats = null;
    state.charGallery = null;

    showView('ccm-view-detail');
    renderDetailView();

    const [chats, gallery, fullAvatar] = await Promise.all([
        invoke('list_chats', { characterFile: char.file_name }),
        invoke('get_character_gallery', { fileName: char.file_name }),
        invoke('get_character_avatar', { fileName: char.file_name }).catch(() => null),
    ]);
    if (state.currentView !== VIEW.DETAIL || state.selectedChar?.file_name !== char.file_name) return;
    state.charChats = chats;
    state.charGallery = gallery;
    if (fullAvatar) {
        state.selectedAvatarFull = fullAvatar;
        renderDetailLeft();
    }
    renderDetailTabs();
    renderDetailTabPanel();
}

function goToPersonaDetail(avatarId, { skipHistory = false } = {}) {
    if (!skipHistory) pushNavHistory();
    state.selectedPersonaId = avatarId;
    state.currentView = VIEW.PERSONA_DETAIL;
    showView('ccm-view-persona');
    renderPersonaDetail();
}

function gridColumns(prefs=getPrefs()){
    return window.rtBrowserClient && innerWidth<=760
        ? Math.min(innerWidth<370?2:innerWidth<540?3:4, Number(localStorage.getItem('rt-mobile-columns'))||3)
        : prefs.columns || 4;
}
function applyCols() {
    const g = document.getElementById('ccm-grid');
    const cols = gridColumns();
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
    delBtn.textContent = count > 0 ? `Delete (${count})` : 'Delete selected';
    tagBtn.disabled = count === 0;
}

let tagPopoverSearchQuery = '';

function renderTagbar() {
    const bar = document.getElementById('ccm-tagbar');
    const toggleBtn = document.getElementById('ccm-filter-tags-btn');
    const pop = document.getElementById('ccm-tag-popover');
    if (!bar || !toggleBtn) return;
    if (state.gridMode !== MODE.CHARS) {
        bar.style.display = 'none';
        pop?.classList.add('hidden');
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
    const isPopOpen = Boolean(pop && !pop.classList.contains('hidden'));

    toggleBtn.classList.toggle('ccm-toggle-on', hasFilters || isPopOpen);
    toggleBtn.classList.toggle('ccm-toggle-has-exc', excluded.length > 0);
    toggleBtn.textContent = hasFilters
        ? `Tags · ${selected.length + excluded.length}`
        : 'Tags';

    // Render compact active-only strip below topbar (hidden when no active filters)
    if (!hasFilters) {
        bar.style.display = 'none';
    } else {
        bar.style.display = '';
        const frag = document.createDocumentFragment();
        const clr = document.createElement('button');
        clr.type = 'button';
        clr.className = 'ccm-chip ccm-chip-clear';
        clr.textContent = `✕ Clear (${selected.length + excluded.length})`;
        clr.addEventListener('click', clearAllTagStates);
        frag.appendChild(clr);

        for (const t of [...selected, ...excluded]) {
            const st = getTagState(t);
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ccm-chip' + (st === TAG_STATE.SELECTED ? ' ccm-chip-inc' : ' ccm-chip-exc');
            const mark = st === TAG_STATE.SELECTED ? '<span class="ccm-chip-mark">✓</span>' : '<span class="ccm-chip-mark">✕</span>';
            b.innerHTML = `${mark}<span class="ccm-chip-lbl">${esc(t.name)}</span><span class="ccm-chip-n">${counts.get(t.id) || 0}</span>`;
            b.addEventListener('click', () => cycleTagState(t.id, false));
            b.addEventListener('contextmenu', (e) => { e.preventDefault(); cycleTagState(t.id, true); });
            frag.appendChild(b);
        }
        bar.replaceChildren(frag);
    }

    // Render interactive Tag Submenu Popover
    if (!pop) return;
    const unusedCount = tags.filter(t => (counts.get(t.id) || 0) === 0).length;
    const sortedTags = [...tags].sort((a, b) => {
        const sa = getTagState(a) !== TAG_STATE.UNDEFINED ? 1 : 0;
        const sb = getTagState(b) !== TAG_STATE.UNDEFINED ? 1 : 0;
        if (sa !== sb) return sb - sa;
        const ca = counts.get(a.id) || 0;
        const cb = counts.get(b.id) || 0;
        if (ca !== cb) return cb - ca;
        return (a.name || '').localeCompare(b.name || '');
    });

    const renderPopoverList = () => {
        const listEl = pop.querySelector('#ccm-tag-pop-list');
        if (!listEl) return;
        const lq = tagPopoverSearchQuery.trim().toLowerCase();
        const visible = sortedTags.filter(t => !lq || (t.name || '').toLowerCase().includes(lq));
        if (!visible.length) {
            listEl.innerHTML = `<div class="ccm-muted" style="padding:14px 6px;text-align:center;font-size:0.8rem">${tags.length ? 'No tags match your search.' : 'No tags yet.'}</div>`;
            return;
        }
        const frag = document.createDocumentFragment();
        for (const t of visible) {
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
            b.addEventListener('click', (e) => { e.stopPropagation(); cycleTagState(t.id, false); });
            b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); cycleTagState(t.id, true); });
            frag.appendChild(b);
        }
        listEl.replaceChildren(frag);
    };

    pop.innerHTML = `
        <div class="ccm-tag-pop-head">
            <div>
                <strong>Filter by Tags</strong>
                <span class="ccm-muted" style="font-size:0.74rem;margin-left:6px">${tags.length} total</span>
            </div>
            <div class="ccm-tag-pop-actions">
                ${hasFilters ? `<button type="button" id="ccm-tag-pop-clear" class="ccm-btn-xs ccm-btn-danger-ghost">Clear</button>` : ''}
                ${unusedCount > 0 ? `<button type="button" id="ccm-tag-pop-prune" class="ccm-btn-xs" title="Remove ${unusedCount} unused tags">🧹 Clean (${unusedCount})</button>` : ''}
                <button type="button" id="ccm-tag-pop-manage" class="ccm-btn-xs">⚙️ Manage</button>
            </div>
        </div>
        <div class="ccm-tag-pop-search-row">
            <input type="text" id="ccm-tag-pop-search" placeholder="Search tags…" value="${esc(tagPopoverSearchQuery)}" autocomplete="off" spellcheck="false" />
            <span class="ccm-tag-pop-hint">Click: Include ✓ · Right-click: Exclude ✕</span>
        </div>
        <div id="ccm-tag-pop-list" class="ccm-tag-pop-list"></div>
    `;
    renderPopoverList();

    const searchInp = pop.querySelector('#ccm-tag-pop-search');
    searchInp?.addEventListener('input', (e) => {
        tagPopoverSearchQuery = e.target.value;
        renderPopoverList();
    });
    pop.querySelector('#ccm-tag-pop-clear')?.addEventListener('click', (e) => {
        e.stopPropagation();
        clearAllTagStates();
    });
    pop.querySelector('#ccm-tag-pop-manage')?.addEventListener('click', (e) => {
        e.stopPropagation();
        pop.classList.add('hidden');
        toggleBtn.setAttribute('aria-expanded', 'false');
        showTagManagerDialog();
    });
    pop.querySelector('#ccm-tag-pop-prune')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const usedSet = new Set();
        for (const ch of state.characters) {
            for (const id of state.uiState.tag_map?.[ch.file_name] || []) {
                usedSet.add(id);
            }
        }
        const before = state.uiState.tags.length;
        state.uiState.tags = state.uiState.tags.filter(t => usedSet.has(t.id));
        const removed = before - state.uiState.tags.length;
        persistUiState();
        renderTagbar();
        renderGrid();
        showToast(`Removed ${removed} unused tag${removed === 1 ? '' : 's'} ✓`);
    });
}


// ─── Character grid: pooled cards + row windowing ─────────────────

const GRID_VIRTUALIZE_MIN = 120;
const GRID_OVERSCAN_ROWS = 2;
const charCardPool = new Map();
const gridView = {
    items: [],
    ctx: null,
    cols: 4,
    startRow: 0,
    endRow: -1,
    rowH: 0,
    rowHCols: 0,
    placeholders: [],
};

function charCardContext(char) {
    const prefs = getPrefs();
    const cols = gridColumns(prefs);
    const compactMeta = cols >= 10;
    const tags = compactMeta ? [] : getCharTags(char, gridView.ctx?.tagById || null).slice(0, 3);
    const rawDesc = char.description || char.personality || char.first_mes || '';
    const desc = (!compactMeta && prefs.show_desc !== false)
        ? truncate(cleanCardPreview(substituteCardMacros(rawDesc, char.name)), 105)
        : '';
    const isActive = state.activeChar?.file_name === char.file_name;
    const isSel = state.gridSelectMode && state.gridSelectedChars.has(char.file_name);
    const overlay = Boolean(prefs.overlay_style);
    const sig = JSON.stringify([
        char.name, char.avatar_data_url || '', Boolean(char.fav), Boolean(char.has_lorebook), char.linked_world || '',
        isActive, isSel, state.gridSelectMode, overlay, desc,
        tags.map(t => [t.id, t.name, t.color || '', t.color2 || '', t.border_color || '']),
    ]);
    return { isActive, isSel, tags, desc, overlay, sig };
}

function applyCharCardContent(el, char, ctx) {
    el.className = 'ccm-card'
        + (ctx.isActive ? ' ccm-card-active' : '')
        + (ctx.isSel ? ' ccm-card-selected' : '')
        + (ctx.overlay ? ' ccm-card-ov' : '');
    el.tabIndex = 0;
    el.dataset.file = char.file_name;
    el.innerHTML = `
        <div class="ccm-card-img-w">
            <img class="ccm-card-img" src="${char.avatar_data_url}" alt="${esc(char.name)}" loading="lazy" decoding="async" draggable="false" />
            <div class="ccm-card-grad"></div>
            ${ctx.isActive ? '<span class="ccm-badge">Active</span>' : ''}
            ${(char.has_lorebook || char.linked_world) ? `<span class="ccm-badge-lore" title="Has Lorebook">${UI_ICONS.lorebook}</span>` : ''}
            ${state.gridSelectMode
                ? `<span class="ccm-select-check ${ctx.isSel ? 'ccm-select-checked' : ''}">${ctx.isSel ? '✓' : ''}</span>`
                : `<div class="ccm-card-actions">
                       <button class="ccm-card-fav ${char.fav ? 'ccm-fav-on' : ''}" aria-pressed="${!!char.fav}" title="${char.fav ? 'Unfavorite' : 'Favorite'}">${heartIcon}</button>
                       <button class="ccm-card-act ccm-card-quick-edit" title="Edit character">${UI_ICONS.edit}</button>
                       <button class="ccm-card-act ccm-card-act-del ccm-card-quick-del" title="Delete character">${UI_ICONS.trash}</button>
                   </div>`}
        </div>
        <div class="ccm-card-info">
            <h3 class="ccm-card-name">${esc(char.name)}</h3>
            ${ctx.desc ? `<p class="ccm-card-desc">${esc(ctx.desc)}</p>` : ''}
            ${ctx.tags.length ? `<div class="ccm-card-tags">${ctx.tags.map(t => `<span class="ccm-tag" style="${tagStyleAttr(t)}">${esc(t.name)}</span>`).join('')}</div>` : ''}
        </div>
    `;
}

function pooledCharCard(char) {
    const ctx = charCardContext(char);
    let entry = charCardPool.get(char.file_name);
    if (!entry) {
        entry = { el: document.createElement('article'), sig: '' };
        charCardPool.set(char.file_name, entry);
    }
    if (entry.sig !== ctx.sig) {
        applyCharCardContent(entry.el, char, ctx);
        entry.sig = ctx.sig;
    }
    return entry;
}

function refreshCharCard(char) {
    if (!char || state.gridMode !== MODE.CHARS) return;
    const entry = charCardPool.get(char.file_name);
    if (!entry) return;
    const ctx = charCardContext(char);
    if (entry.sig === ctx.sig) return;
    applyCharCardContent(entry.el, char, ctx);
    entry.sig = ctx.sig;
}

function gridPlaceholder(idx) {
    let ph = gridView.placeholders[idx];
    if (!ph) {
        ph = document.createElement('div');
        ph.className = 'ccm-card ccm-card-ph';
        ph.setAttribute('aria-hidden', 'true');
        gridView.placeholders[idx] = ph;
    }
    return ph;
}

function pruneCharCardPool() {
    if (charCardPool.size <= 900) return;
    for (const [key, entry] of charCardPool) {
        if (!entry.el.isConnected) charCardPool.delete(key);
    }
}

function gridRowHeight(scroller, cols) {
    if (gridView.rowH > 0) return gridView.rowH;
    const cw = scroller.clientWidth || 0;
    if (cw <= 0) return 0;
    const gap = cols >= 10 ? 8 : cols >= 7 ? 11 : 16;
    const cardW = Math.max(120, (cw - 48 - gap * (cols - 1)) / cols);
    return Math.round(cardW * 4 / 3 + 108 + gap);
}

function measureCharRowHeight(grid, cols) {
    const cards = grid.querySelectorAll('.ccm-card:not(.ccm-card-ph)');
    if (!cards.length) return 0;
    let max = 0;
    for (let i = 0; i < Math.min(cards.length, cols); i++) {
        const h = cards[i].getBoundingClientRect().height;
        if (h > max) max = h;
    }
    if (max <= 0) return 0;
    const gap = parseFloat(getComputedStyle(grid).rowGap) || 16;
    return max + gap;
}

function computeCharGridWindow(scroller, cols, count) {
    const rowCount = Math.max(1, Math.ceil(count / cols));
    const rowH = gridRowHeight(scroller, cols);
    if (!rowH) return { startRow: 0, endRow: rowCount - 1, rowH: 0 };
    const top = Math.max(0, scroller.scrollTop || 0);
    const viewH = scroller.clientHeight || 900;
    let startRow = Math.max(0, Math.floor(top / rowH) - GRID_OVERSCAN_ROWS);
    let endRow = Math.min(rowCount - 1, Math.ceil((top + viewH) / rowH) + GRID_OVERSCAN_ROWS);
    if (startRow > endRow) startRow = endRow;
    return { startRow, endRow, rowH };
}

function renderCharGridChildren(grid) {
    const items = gridView.items;
    const cols = gridView.cols;
    if (gridView.rowH > 0) {
        const gap = parseFloat(getComputedStyle(grid).rowGap) || 16;
        grid.style.setProperty('--ccm-card-h', `${Math.max(40, Math.round(gridView.rowH - gap))}px`);
    }
    const frag = document.createDocumentFragment();
    for (let idx = 0; idx < items.length; idx++) {
        const row = Math.floor(idx / cols);
        if (gridView.rowH > 0 && (row < gridView.startRow || row > gridView.endRow)) {
            frag.appendChild(gridPlaceholder(idx));
        } else {
            frag.appendChild(pooledCharCard(items[idx]).el);
        }
    }
    grid.replaceChildren(frag);
}

function patchCharGridWindow(grid) {
    const items = gridView.items;
    const cols = gridView.cols;
    for (let idx = 0; idx < items.length; idx++) {
        const row = Math.floor(idx / cols);
        const visible = gridView.rowH <= 0 || (row >= gridView.startRow && row <= gridView.endRow);
        const want = visible ? pooledCharCard(items[idx]).el : gridPlaceholder(idx);
        const cur = grid.children[idx];
        if (cur !== want) {
            if (cur) grid.replaceChild(want, cur);
            else grid.appendChild(want);
        }
    }
    while (grid.children.length > items.length) grid.lastElementChild.remove();
}

let charGridRaf = 0;
function updateCharGridWindow() {
    charGridRaf = 0;
    if (state.gridMode !== MODE.CHARS) return;
    const grid = document.getElementById('ccm-grid');
    const scroller = document.getElementById('ccm-grid-scroll');
    if (!grid || !scroller || gridView.rowH <= 0 || !gridView.items.length) return;
    const { startRow, endRow, rowH } = computeCharGridWindow(scroller, gridView.cols, gridView.items.length);
    if (!rowH || (startRow === gridView.startRow && endRow === gridView.endRow)) return;
    gridView.startRow = startRow;
    gridView.endRow = endRow;
    patchCharGridWindow(grid);
}

function scheduleCharGridWindow() {
    if (charGridRaf) return;
    charGridRaf = requestAnimationFrame(updateCharGridWindow);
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
        gridView.items = [];
        gridView.rowH = 0;
        grid.replaceChildren(frag);
        return;
    }

    if (state.gridMode === MODE.PERSONAS) {
        let list = [...state.personas];
        if (q) {
            const lq = q.toLowerCase();
            list = list.filter(p => p.name.toLowerCase().includes(lq) || p.title.toLowerCase().includes(lq) || p.description.toLowerCase().includes(lq));
        }
        document.getElementById('ccm-grid-count').textContent = String(list.length);
        if (!list.length) {
            grid.innerHTML = `<div class="ccm-empty"><p>No personas</p></div>`;
            return;
        }
        const compact = gridColumns(prefs) >= 10;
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
        gridView.items = [];
        gridView.rowH = 0;
        grid.replaceChildren(frag);
        return;
    }

    const tagById = buildTagLookup();
    const chars = filteredChars(sorted(state.characters), q, tagById);
    const total = state.characters.length;
    document.getElementById('ccm-grid-count').textContent = chars.length !== total ? `${chars.length} / ${total}` : `${chars.length}`;

    if (!chars.length) {
        gridView.items = [];
        gridView.rowH = 0;
        gridView.placeholders.length = 0;
        grid.innerHTML = `<div class="ccm-empty"><p>No matches</p></div>`;
        return;
    }

    const scroller = document.getElementById('ccm-grid-scroll');
    const cols = gridColumns(prefs);
    if (gridView.rowHCols !== cols) {
        gridView.rowH = 0;
        gridView.rowHCols = cols;
    }
    gridView.items = chars;
    gridView.ctx = { tagById };
    gridView.cols = cols;
    gridView.placeholders.length = chars.length;
    gridView.rowH = chars.length >= GRID_VIRTUALIZE_MIN && scroller ? gridRowHeight(scroller, cols) : 0;
    if (gridView.rowH > 0) {
        const win = computeCharGridWindow(scroller, cols, chars.length);
        gridView.startRow = win.startRow;
        gridView.endRow = win.endRow;
    } else {
        gridView.startRow = 0;
        gridView.endRow = Math.ceil(chars.length / cols) - 1;
    }
    renderCharGridChildren(grid);
    pruneCharCardPool();
    if (gridView.rowH > 0) {
        updateCharGridWindow();
        requestAnimationFrame(() => {
            if (gridView.items !== chars) return;
            const measured = measureCharRowHeight(grid, gridView.cols);
            if (measured > 0 && Math.abs(measured - gridView.rowH) > 12) {
                gridView.rowH = measured;
                renderCharGridChildren(grid);
                scheduleCharGridWindow();
            }
        });
    }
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
            <img class="ccm-pv-img" src="${state.selectedAvatarFull || char.avatar_data_url}" alt="${esc(char.name)}" draggable="false" />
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
                    <input type="text" id="ccm-dc-hex" class="ccm-dc-hex" maxlength="7" />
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

    const orderKey = 'solo:' + char.file_name;
    const orderedChats = orderedForks(state.charChats || [], getPrefs().fork_order?.[orderKey]);
    let chatsHtml = '';
    if (state.charChats === null) {
        chatsHtml = '<div class="ccm-loading">Loading chat history…</div>';
    } else if (!state.charChats.length) {
        chatsHtml = `<div class="ccm-empty-box"><p>No saved chats</p></div>`;
    } else {
        chatsHtml = `<div class="ccm-chat-list">
            ${orderedChats.map(chat => {
                const fn = chat.file_name;
                const hasTitle = Boolean((chat.title || '').trim());
                const dateStr = formatDate(chat.last_mes);
                const isCur = state.activeChar?.file_name === char.file_name && state.activeChatFile === fn;
                const checked = state.detailSelectedChats.has(fn);
                const qColor = resolveCharacterDialogueColor(char.file_name, char.avatar_data_url);
                const prevStyle = qColor ? `style="--rt-preview-q:${esc(qColor)}"` : '';
                return `
                <div class="ccm-chat-row ${isCur ? 'ccm-chat-current' : ''} ${checked ? 'ccm-mm-chatrow-sel' : ''}" data-file="${esc(fn)}" data-title="${esc(chat.title || '')}">
                    ${state.detailChatSelectMode ? `<input type="checkbox" class="ccm-mm-cb ccm-det-cb" ${checked ? 'checked' : ''} />` : ''}
                    <div class="ccm-chat-info">
                        <div class="ccm-chat-meta">
                            ${hasTitle
                                ? `<span class="ccm-chat-title">${esc(chat.title)}</span><span class="ccm-chat-date">${dateStr}</span>`
                                : `<span class="ccm-chat-title">${dateStr}</span>`}
                            ${isCur ? '<span class="ccm-pill ccm-pill-green">Active</span>' : ''}
                            <span class="ccm-muted">· ${chat.message_count} msgs · ~${Number(chat.token_count || 0).toLocaleString()} tok</span>
                            <span class="rt-mm-size-meta">· ${formatBytesLocal(chat.file_size_bytes)}</span>
                        </div>
                        <div class="ccm-chat-preview" ${prevStyle}>${formatPreviewHtml(chat.preview || 'No messages yet', char.name)}</div>
                    </div>
                    ${!state.detailChatSelectMode ? `
                    <div class="ccm-chat-actions">
                        <button class="ccm-btn-sm ccm-btn-continue">Continue</button>
                        <button class="ccm-btn-sm arc-action" title="Archive chat" aria-label="Archive chat">${boxIcon}</button>
                        <button class="ccm-btn-sm ccm-btn-rename" title="Name chat session">✎</button>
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
                        <button id="ccm-det-archive" class="ccm-btn-secondary" ${state.detailSelectedChats.size ? '' : 'disabled'}>Archive</button>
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
    document.getElementById('ccm-det-archive')?.addEventListener('click', () =>
        archiveSessions([...state.detailSelectedChats].map(file=>({file,owner:char.file_name,group:false}))));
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

    if (!state.detailChatSelectMode) {
        bindForkOrder(panel.querySelector('.ccm-chat-list'), orderedChats, orderKey, {
            getPrefs, saveUiState: persistUiState, showToast
        });
    }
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
                document.getElementById('ccm-det-archive').disabled=delBtn.disabled;
            });
            return;
        }
        row.querySelector('.ccm-btn-continue').addEventListener('click', (e) => {
            e.stopPropagation();
            openChatSession(char.file_name, fn);
        });
        row.querySelector('.arc-action').onclick = e => {
            e.stopPropagation();
            archiveSessions([{owner:char.file_name,group:false,file:fn}]);
        };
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

const loreTabView = { mode: null, filter: '', expanded: new Set() };

function normalizeLoreEntries(source, book) {
    if (!book) return [];
    if (source === 'linked') {
        return Object.values(book.entries || {}).map(e => ({
            title: String(e?.comment || '').trim(),
            keys: Array.isArray(e?.key) ? e.key : [],
            secondary: Array.isArray(e?.keysecondary) ? e.keysecondary : [],
            constant: Boolean(e?.constant),
            disabled: Boolean(e?.disable),
            content: String(e?.content || ''),
        }));
    }
    return (book.entries || []).map(e => ({
        title: String(e?.comment || e?.name || '').trim(),
        keys: Array.isArray(e?.keys) ? e.keys : [],
        secondary: Array.isArray(e?.secondary_keys) ? e.secondary_keys : [],
        constant: Boolean(e?.constant),
        disabled: e?.enabled === false,
        content: String(e?.content || ''),
    }));
}

async function loadLinkedWorld(linkedWorld) {
    const wanted = String(linkedWorld || '').trim();
    if (!wanted) return null;
    const wantedLower = wanted.toLowerCase();
    const matchIn = (list) => (list || []).find(w =>
        String(w.name || '').toLowerCase() === wantedLower
        || String(w.file_name || '').toLowerCase() === wantedLower);
    let worlds = Array.isArray(state.worlds) ? state.worlds : [];
    let match = matchIn(worlds);
    if (!match) {
        worlds = await invoke('list_worlds').catch(() => worlds);
        match = matchIn(worlds);
    }
    const fileName = match?.file_name || (/\.json$/i.test(wanted) ? wanted : `${wanted}.json`);
    try {
        const book = await invoke('get_world', { fileName });
        return {
            fileName,
            name: String(book?.name || match?.name || wanted),
            book,
            enabled: match ? match.enabled !== false : false,
        };
    } catch (err) {
        return { fileName, name: wanted, book: null, error: String(err || 'not found'), enabled: false };
    }
}

function loreEntriesEquivalent(a, b) {
    if (!a.length || a.length !== b.length) return false;
    const fingerprint = (list) => list
        .map(e => JSON.stringify([e.content.trim(), [...e.keys].map(String).map(k => k.trim()), e.disabled ? 1 : 0]))
        .sort()
        .join('');
    return fingerprint(a) === fingerprint(b);
}

function loreDraftEntries(book, source) {
    const entries = source === 'linked' ? Object.values(book?.entries || {}) : (book?.entries || []);
    return entries.map((e, i) => (source === 'linked'
        ? draftFromWorldEntry(e, i)
        : draftFromCardEntry(e, i)));
}

async function saveCardLorebookEntries(char, card, bookMeta, nextDrafts) {
    const baseBook = bookMeta || {};
    const updated = structuredClone(card);
    updated.data.character_book = {
        ...baseBook,
        name: baseBook.name || `${char.name}'s Lorebook`,
        entries: nextDrafts.map((d, i) => draftToCardEntry(d, i)),
    };
    const summary = await invoke('save_character_card', { fileName: char.file_name, card: updated });
    state.selectedCard = updated;
    state.selectedChar = summary;
    await refreshCharacters();
    return updated;
}

async function openLinkedWorldEditor(linked) {
    const book = await invoke('get_world', { fileName: linked.fileName });
    openLoreEntryEditor({
        book,
        title: `📖 ${esc(book?.name || linked.name)}`,
        subtitle: `worlds/${esc(linked.fileName)} · linked world`,
        entries: loreDraftEntries(book, 'linked'),
        hint: 'Saved to the world file — this is the copy prompts read while it is enabled.',
        ui: { esc, showDialog, closeDialog, showToast },
        onSave: async (next) => {
            const map = {};
            next.forEach((d, i) => { map[String(i)] = draftToWorldEntry(d); });
            book.entries = map;
            await invoke('save_world', { fileName: linked.fileName, book });
            state.worlds = await invoke('list_worlds').catch(() => state.worlds);
            showToast(`Saved world "${book.name || linked.name}" ✓`);
            renderDetailTabs();
            renderDetailTabPanel();
        },
    });
}

function openEmbeddedLoreEditor(char, card, linked, linkedEnabled) {
    const book = structuredClone(card.data.character_book || {});
    const warning = linkedEnabled && linked
        ? `<strong>Heads up:</strong> "${esc(linked.name)}" is enabled in Global Lorebooks, so prompts read that world, not this card copy. Changes here will not affect prompts until the world is disabled or the character is unlinked.`
        : '';
    openLoreEntryEditor({
        title: `🃏 ${esc(book.name || `${char.name}'s Lorebook`)}`,
        subtitle: `embedded in ${esc(char.file_name)} · card copy`,
        notice: warning,
        entries: loreDraftEntries(book, 'embedded'),
        hint: 'Entries are saved to the card. In solo chats, Library → Rules controls this book’s scan depth, token budget and recursion.',
        ui: { esc, showDialog, closeDialog, showToast },
        onSave: async (next) => {
            await saveCardLorebookEntries(char, card, book, next);
            showToast('Saved the card copy of the lorebook ✓');
            renderDetailTabs();
            renderDetailTabPanel();
        },
    });
}

async function copyLinkedWorldIntoLoreCard(char, card, linked) {
    const book = await invoke('get_world', { fileName: linked.fileName });
    const worldEntries = Object.values(book.entries || {});
    if (!worldEntries.length) {
        showToast('That world has no entries to copy', true);
        return;
    }
    const drafts = worldEntries.map((e, i) => draftFromWorldEntry(e, i));
    const existing = card.data.character_book?.entries?.length || 0;
    const proceed = async () => {
        const meta = {
            ...(card.data.character_book || {}),
            name: book.name || linked.name,
            token_budget: book.token_budget,
            scan_depth: book.scan_depth,
            recursive_scanning: book.recursive_scanning,
            extensions: book.extensions || {},
        };
        await saveCardLorebookEntries(char, card, meta, drafts);
        showToast(`Copied ${drafts.length} entries into the card ✓`);
        renderDetailTabs();
        renderDetailTabPanel();
    };
    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left" style="max-width:520px">
            <h3>Replace the card copy?</h3>
            <p>The card's embedded lorebook${existing ? ` (${existing} entries)` : ''} will be replaced with the ${drafts.length} entries from <strong>${esc(linked.name)}</strong>. The world file itself is not modified.</p>
            <p class="ccm-muted">Prompts scan a linked world once, so keeping the copies identical is safe. The world file itself is never modified.</p>
            <div class="ccm-dlg-actions">
                <button type="button" class="ccm-btn-secondary" id="rt-lore-copy-cancel">Cancel</button>
                <button type="button" class="ccm-btn-primary" id="rt-lore-copy-ok">Copy into card</button>
            </div>
        </div>
    `);
    document.getElementById('rt-lore-copy-cancel')?.addEventListener('click', () => {
        closeDialog();
        renderDetailTabPanel();
    });
    document.getElementById('rt-lore-copy-ok')?.addEventListener('click', async () => {
        try {
            await proceed();
        } catch (err) {
            showToast(String(err), true);
        }
    });
}

async function renderLoreTab(panel) {
    const char = state.selectedChar;
    if (!char) return;
    const embeddedBook = state.selectedCard?.data?.character_book;
    const linkedWorld = String(char.linked_world || '').trim();
    const embeddedEntries = normalizeLoreEntries('embedded', embeddedBook);

    panel.innerHTML = `<div class="ccm-loading">Loading lorebook…</div>`;
    const linked = linkedWorld ? await loadLinkedWorld(linkedWorld) : null;
    if (state.selectedChar !== char || state.currentTab !== TAB.LORE) return;

    const linkedEntries = linked?.book ? normalizeLoreEntries('linked', linked.book) : [];
    const hasEmbedded = embeddedEntries.length > 0;
    const hasLinked = linkedEntries.length > 0;
    const linkedEnabled = Boolean(linked?.book) && linked.enabled !== false;
    // Mirrors the prompt-assembly dedupe in st-domain: a linked + enabled world wins over the
    // card copy when the link names it, or when both carry the same name and entries.
    const normName = (v) => String(v || '').trim().toLowerCase();
    const linkNamesWorld = Boolean(linked?.book) && normName(linked.name) === normName(linkedWorld);
    const sameBookName = hasLinked && hasEmbedded && normName(embeddedBook?.name) === normName(linked?.book?.name);
    const sameEntries = hasLinked && hasEmbedded && loreEntriesEquivalent(embeddedEntries, linkedEntries);
    const embeddedIgnored = linkedEnabled && hasLinked && hasEmbedded && (linkNamesWorld || (sameBookName && sameEntries));
    const ambiguousDouble = linkedEnabled && hasLinked && hasEmbedded && !embeddedIgnored && sameEntries;
    const promptSource = hasLinked && linkedEnabled ? 'linked' : (hasEmbedded ? 'embedded' : 'linked');

    let mode = loreTabView.mode === 'embedded' && hasEmbedded ? 'embedded'
        : loreTabView.mode === 'linked' && hasLinked ? 'linked'
        : promptSource === 'linked' && hasLinked ? 'linked' : (hasEmbedded ? 'embedded' : 'linked');
    if (loreTabView.mode !== mode) {
        loreTabView.mode = mode;
        loreTabView.filter = '';
        loreTabView.expanded = new Set();
    }
    const entries = mode === 'linked' ? linkedEntries : embeddedEntries;
    const showBothSwitch = hasEmbedded && hasLinked;
    const activeCount = entries.filter(e => !e.disabled).length;

    const sourceLabel = mode === 'linked'
        ? `🔗 Linked world · ${esc(linked?.name || linkedWorld)}`
        : '🃏 Embedded book';
    const sourcePath = mode === 'linked'
        ? `worlds/${linked?.fileName || ''}`
        : 'card data';
    const isLive = mode === promptSource;
    const liveBadge = isLive
        ? '<span class="rt-lore-badge rt-lore-badge-live" title="This is the copy the prompt reads">read in prompts</span>'
        : mode === 'embedded' && embeddedIgnored
            ? '<span class="rt-lore-badge rt-lore-badge-off" title="Skipped while the linked world is active">ignored while linked</span>'
            : '<span class="rt-lore-badge" title="This copy is not read by prompts right now">not used in prompts</span>';
    const loadError = linked && !linked.book
        ? `<div class="ccm-empty-box rt-lore-warn"><p>Could not load the linked world "${esc(linked.name)}" (${esc(linked.error)}).${hasEmbedded ? ' Showing the embedded book instead.' : ''}</p></div>`
        : '';
    const enabledLine = linked && linked.book
        ? (linkedEnabled ? 'enabled in Global Lorebooks' : 'not enabled in Global Lorebooks')
        : '';
    const dualNote = embeddedIgnored
        ? `<div class="rt-lore-note">Prompts use <strong>${esc(linked?.name || linkedWorld)}</strong> for this character — the card copy (${embeddedEntries.length} ${embeddedEntries.length === 1 ? 'entry' : 'entries'}) is skipped while the world is linked and enabled, so nothing is injected twice. Edit the linked world here, or unlink the world to go back to the card copy.</div>`
        : ambiguousDouble
            ? `<div class="rt-lore-note rt-lore-warn">⚠️ "${esc(linked?.name || linkedWorld)}" and the card copy have different names but the same entries, so both are scanned and matching lore can appear in the prompt twice. Rename or unlink one — or use “Copy linked world → card” and turn the global world off.</div>`
            : !linkedEnabled && hasLinked && hasEmbedded
                ? `<div class="rt-lore-note">This character is linked to “${esc(linked?.name || linkedWorld)}”, but that world is not enabled in Global Lorebooks — prompts read the card copy right now.</div>`
                : '';
    const editButtons = showBothSwitch
        ? `<button type="button" class="ccm-btn-xs" id="rt-lore-edit-linked">✎ Edit linked world</button>
           <button type="button" class="ccm-btn-xs" id="rt-lore-edit-embedded">✎ Edit card copy</button>`
        : hasLinked && linked?.book
            ? `<button type="button" class="ccm-btn-xs" id="rt-lore-edit-linked">✎ Edit linked world</button>`
            : `<button type="button" class="ccm-btn-xs" id="rt-lore-edit-embedded">✎ Edit card copy</button>`;
    const copyButton = hasLinked && linked?.book
        ? `<button type="button" class="ccm-btn-xs" id="rt-lore-copy-linked" title="Overwrite the card's embedded book with this world's entries">⤓ Copy linked world → card</button>`
        : '';

    panel.innerHTML = `
        <div class="ccm-lore-header-card">
            <div class="rt-lore-head-main">
                <h3>📖 ${esc(mode === 'linked' ? (linked?.book?.name || linked?.name || linkedWorld) : (embeddedBook?.name || `${char.name}'s Lorebook`))}</h3>
                <div class="rt-lore-sources">
                    <span class="rt-lore-badge rt-lore-badge-source ${mode === 'linked' ? 'rt-lore-badge-linked' : ''}">${sourceLabel}</span>
                    ${liveBadge}
                    <span class="ccm-muted">${esc(sourcePath)} · ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} · ${activeCount} active${mode === 'linked' && enabledLine ? ` · ${enabledLine}` : ''}</span>
                </div>
            </div>
            <div class="rt-lore-head-actions">
                ${showBothSwitch ? `<div class="rt-lore-switch">
                    <button type="button" class="rt-lore-switch-btn ${mode === 'linked' ? 'rt-lore-switch-on' : ''}" data-src="linked">Linked world (${linkedEntries.length})</button>
                    <button type="button" class="rt-lore-switch-btn ${mode === 'embedded' ? 'rt-lore-switch-on' : ''}" data-src="embedded">Card copy (${embeddedEntries.length})</button>
                </div>` : ''}
                ${editButtons}
                ${copyButton}
                ${embeddedBook ? `<button id="ccm-lore-toggle-btn" class="${linkedWorld ? 'ccm-btn-secondary' : 'ccm-btn-primary'}">${linkedWorld ? 'Unlink World' : 'Import to Worlds & Enable'}</button>` : ''}
            </div>
        </div>
        ${loadError}
        ${dualNote}
        <div class="rt-lore-toolbar">
            <input type="search" id="rt-lore-filter" class="ccm-field-input rt-lore-filter" placeholder="Filter entries by title, key or content…" value="${esc(loreTabView.filter)}" />
            <span class="ccm-muted rt-lore-match" id="rt-lore-match"></span>
        </div>
        <div class="ccm-lore-entries" id="rt-lore-list"></div>
    `;

    const listEl = document.getElementById('rt-lore-list');
    const matchEl = document.getElementById('rt-lore-match');
    const filterEl = document.getElementById('rt-lore-filter');

    const renderList = () => {
        if (!listEl) return;
        const q = loreTabView.filter.trim().toLowerCase();
        const visible = entries
            .map((entry, idx) => ({ entry, idx }))
            .filter(({ entry }) => !q
                || entry.title.toLowerCase().includes(q)
                || entry.content.toLowerCase().includes(q)
                || entry.keys.some(k => String(k).toLowerCase().includes(q)));
        if (matchEl) matchEl.textContent = q ? `${visible.length}/${entries.length} shown` : '';
        if (!visible.length) {
            listEl.innerHTML = `<div class="ccm-empty-box"><p>${entries.length ? 'No entries match that filter.' : 'This lorebook has no entries.'}</p></div>`;
            return;
        }
        listEl.innerHTML = visible.map(({ entry, idx }) => {
            const isLong = entry.content.length > 320 || entry.content.split('\n').length > 6;
            const isOpen = loreTabView.expanded.has(idx);
            const title = entry.title || `Entry #${idx + 1}`;
            return `
                <div class="ccm-lore-entry ${entry.disabled ? 'ccm-lore-entry-off' : ''}" data-idx="${idx}">
                    <div class="ccm-lore-entry-head">
                        <strong>${esc(title)}</strong>
                        ${entry.constant ? '<span class="rt-lore-badge rt-lore-badge-const" title="Always in prompt">constant</span>' : ''}
                        ${entry.disabled ? '<span class="rt-lore-badge rt-lore-badge-off" title="Disabled">disabled</span>' : ''}
                        ${entry.keys.length ? `<span class="ccm-lore-keys">${esc(entry.keys.join(', '))}</span>` : ''}
                        ${entry.secondary.length ? `<span class="ccm-lore-keys rt-lore-keys-sec" title="Secondary keys">${esc(entry.secondary.join(', '))}</span>` : ''}
                    </div>
                    <div class="ccm-lore-content ${isLong && !isOpen ? 'rt-lore-clipped' : ''}">${esc(entry.content || '')}</div>
                    ${isLong ? `<button type="button" class="rt-lore-toggle ${isOpen ? 'rt-lore-toggle-open' : ''}" data-idx="${idx}">${isOpen ? 'Show less ▲' : 'Show more ▼'}</button>` : ''}
                </div>
            `;
        }).join('');

        listEl.querySelectorAll('.rt-lore-toggle').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.idx);
                const card = btn.closest('.ccm-lore-entry');
                const body = card?.querySelector('.ccm-lore-content');
                if (!body) return;
                const open = loreTabView.expanded.has(idx);
                if (open) loreTabView.expanded.delete(idx);
                else loreTabView.expanded.add(idx);
                body.classList.toggle('rt-lore-clipped', open);
                btn.classList.toggle('rt-lore-toggle-open', !open);
                btn.textContent = open ? 'Show more ▼' : 'Show less ▲';
            });
        });
    };

    filterEl?.addEventListener('input', () => {
        loreTabView.filter = filterEl.value || '';
        renderList();
    });
    renderList();

    panel.querySelectorAll('.rt-lore-switch-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            loreTabView.mode = btn.dataset.src === 'embedded' ? 'embedded' : 'linked';
            renderDetailTabPanel();
        });
    });

    panel.querySelector('#rt-lore-edit-linked')?.addEventListener('click', () => {
        if (linked?.book) openLinkedWorldEditor(linked);
    });
    panel.querySelector('#rt-lore-edit-embedded')?.addEventListener('click', () => {
        if (!linkedEnabled || !linked) {
            openEmbeddedLoreEditor(char, state.selectedCard, linked, linkedEnabled);
            return;
        }
        showDialog(`
            <div class="ccm-dlg-content ccm-dlg-left" style="max-width:520px">
                <h3>Edit the card copy?</h3>
                <p>This character is linked to <strong>${esc(linked.name)}</strong>, which is enabled in Global Lorebooks. Prompts read that world, so edits here will not change what the AI sees.</p>
                <p class="ccm-muted">To keep a single source, use “Edit linked world” or “Copy linked world → card”.</p>
                <div class="ccm-dlg-actions">
                    <button type="button" class="ccm-btn-secondary" id="rt-lore-emb-cancel">Cancel</button>
                    <button type="button" class="ccm-btn-primary" id="rt-lore-emb-ok">Edit card copy anyway</button>
                </div>
            </div>
        `);
        document.getElementById('rt-lore-emb-cancel')?.addEventListener('click', () => {
            closeDialog();
            renderDetailTabPanel();
        });
        document.getElementById('rt-lore-emb-ok')?.addEventListener('click', () => {
            openEmbeddedLoreEditor(char, state.selectedCard, linked, linkedEnabled);
        });
    });
    panel.querySelector('#rt-lore-copy-linked')?.addEventListener('click', () => {
        if (linked?.book) copyLinkedWorldIntoLoreCard(char, state.selectedCard, linked).catch(err => showToast(String(err), true));
    });

    document.getElementById('ccm-lore-toggle-btn')?.addEventListener('click', async () => {
        const updated = await invoke('import_character_lorebook', { fileName: char.file_name, enable: !linkedWorld });
        Object.assign(char, updated);
        state.selectedCard = await invoke('get_character', { fileName: char.file_name });
        state.worlds = await invoke('list_worlds').catch(() => state.worlds);
        loreTabView.mode = null;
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

function makeDialogBoxDraggable(box) {
    if (!box) return;
    const handle = box.querySelector('h3, .ccm-dlg-head') || box.querySelector('.ccm-dlg-content > div:first-child');
    if (!handle) return;
    handle.classList.add('rt-dlg-drag-handle');

    if (box.dataset.rtDlgDragBound) return;
    box.dataset.rtDlgDragBound = '1';

    let dragging = false;
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let initLeft = 0;
    let initTop = 0;

    box.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const h = box.querySelector('h3, .ccm-dlg-head, .rt-dlg-drag-handle');
        if (!h || !h.contains(e.target)) return;
        if (e.target.closest('button, input, select, textarea, a')) return;
        dragging = true;
        pointerId = e.pointerId;
        try { box.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
        const rect = box.getBoundingClientRect();
        initLeft = rect.left;
        initTop = rect.top;
        startX = e.clientX;
        startY = e.clientY;
        box.classList.add('rt-dlg-dragged');
        box.style.left = `${Math.round(initLeft)}px`;
        box.style.top = `${Math.round(initTop)}px`;
        box.style.width = `${Math.round(rect.width)}px`;

        const onMove = (ev) => {
            if (!dragging) return;
            ev.preventDefault();
            const maxX = Math.max(8, window.innerWidth - (box.offsetWidth || 320) - 8);
            const maxY = Math.max(8, window.innerHeight - 60);
            const nx = Math.min(Math.max(8, initLeft + (ev.clientX - startX)), maxX);
            const ny = Math.min(Math.max(8, initTop + (ev.clientY - startY)), maxY);
            box.style.left = `${Math.round(nx)}px`;
            box.style.top = `${Math.round(ny)}px`;
        };
        const onUp = () => {
            dragging = false;
            if (pointerId !== null) {
                try { box.releasePointerCapture?.(pointerId); } catch { /* ignore */ }
                pointerId = null;
            }
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
        };
        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        e.preventDefault();
    });
}

function showDialog(html, wide = false, extraBoxClass = '') {
    buildContainer();
    const dlg = document.getElementById('ccm-dialog');
    const box = document.getElementById('ccm-dialog-box');
    box.classList.remove('rt-dlg-dragged');
    box.style.left = '';
    box.style.top = '';
    box.style.width = '';
    (box.dataset.rtExtraClass || '').split(' ').filter(Boolean).forEach(c => box.classList.remove(c));
    box.dataset.rtExtraClass = extraBoxClass || '';
    (extraBoxClass || '').split(' ').filter(Boolean).forEach(c => box.classList.add(c));
    box.classList.toggle('ccm-dialog-wide', wide);
    box.innerHTML = html;
    dlg.classList.remove('ccm-dialog-hidden');
    makeDialogBoxDraggable(box);
    dlg.querySelector('.ccm-dialog-backdrop').addEventListener('click', () => {
        if (!state.isSummarizingPersona) closeDialog();
    });
}

function closeDialog() {
    if (state.isSummarizingPersona) return;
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

function showCreatePersonaDialog(preloadedCardFile = null) {
    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin-bottom:10px">${preloadedCardFile ? '✨ Import Persona From Card' : '✨ Create New Persona'}</h3>
            <div class="ccm-cp-ai-box" id="ccm-cp-ai-box">
                <div class="ccm-cp-ai-top">
                    <div class="ccm-cp-ai-info">
                        <strong>✨ AI Card-to-Persona Summarizer</strong>
                        <span class="ccm-muted" id="ccm-cp-ai-status">${preloadedCardFile ? `Preparing "${esc(preloadedCardFile.name)}"…` : 'Drop or pick a Character Card (.png / .json) to extract appearance &amp; subtle demeanor.'}</span>
                    </div>
                    ${preloadedCardFile ? '' : '<button type="button" id="ccm-cp-ai-pick" class="ccm-btn-xs">📄 Pick Card</button>'}
                    <input type="file" id="ccm-cp-ai-file" accept=".png,.json" style="display:none" />
                </div>
                <div class="ccm-cp-progress-wrap hidden" id="ccm-cp-progress-wrap">
                    <div class="ccm-cp-progress-bar" id="ccm-cp-progress-bar"></div>
                </div>
            </div>
            <div class="ccm-create-form">
                <label class="ccm-form-label">Persona Name *<input type="text" id="ccm-cp-name" class="ccm-field-input" /></label>
                <label class="ccm-form-label">Title / Subtitle<input type="text" id="ccm-cp-title" class="ccm-field-input" /></label>
                <label class="ccm-form-label">Avatar Image<input type="file" id="ccm-cp-avatar" accept="image/*" class="ccm-field-input" /></label>
                <label class="ccm-form-label">Description<textarea id="ccm-cp-desc" class="ccm-field-edit" style="min-height:130px" placeholder="Physical appearance, attire, and subtle personality cues…"></textarea></label>
            </div>
            <div class="ccm-dlg-actions">
                <button id="ccm-cp-submit" class="ccm-btn-primary">Create Persona</button>
                <button id="ccm-cp-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `, true);

    let cardAvatarBytes = null;
    const statusEl = document.getElementById('ccm-cp-ai-status');
    const aiBox = document.getElementById('ccm-cp-ai-box');
    const pickBtn = document.getElementById('ccm-cp-ai-pick');
    const cardFileInp = document.getElementById('ccm-cp-ai-file');
    const progWrap = document.getElementById('ccm-cp-progress-wrap');
    const progBar = document.getElementById('ccm-cp-progress-bar');

    const setFormLocked = (locked) => {
        state.isSummarizingPersona = locked;
        document.body.classList.toggle('rt-nav-locked', locked);
        for (const id of ['ccm-cp-name', 'ccm-cp-title', 'ccm-cp-avatar', 'ccm-cp-desc', 'ccm-cp-submit', 'ccm-cp-cancel']) {
            const el = document.getElementById(id);
            if (el) el.disabled = locked;
        }
        if (pickBtn) pickBtn.disabled = locked;
    };

    const setProgress = (pct, text = null) => {
        if (progWrap && progBar) {
            progWrap.classList.remove('hidden');
            progBar.style.width = `${Math.max(0, Math.min(100, Number(pct) || 0))}%`;
        }
        if (text && statusEl) statusEl.textContent = text;
    };

    const stopProgress = (success = true) => {
        if (!progWrap || !progBar) return;
        if (success) {
            progBar.style.width = '100%';
            setTimeout(() => progWrap.classList.add('hidden'), 450);
        } else {
            progWrap.classList.add('hidden');
            progBar.style.width = '0%';
        }
    };

    const runCardSummarize = async (file) => {
        if (!file) return;
        const lower = file.name.toLowerCase();
        if (!lower.endsWith('.png') && !lower.endsWith('.json')) {
            showToast('Please select a .png or .json character card', true);
            return;
        }
        aiBox.classList.add('ccm-cp-ai-busy');
        setFormLocked(true);
        setProgress(6, `Reading "${file.name}"…`);
        let unlisten = null;
        try {
            unlisten = await listen('persona-summarize-progress', (ev) => {
                const p = ev.payload || {};
                setProgress(p.percent ?? 30, p.stage || 'Summarizing…');
            });
            let pngBytes = null;
            let jsonStr = null;
            if (lower.endsWith('.png')) {
                pngBytes = Array.from(new Uint8Array(await file.arrayBuffer()));
                cardAvatarBytes = pngBytes;
            } else {
                jsonStr = await file.text();
            }
            const res = await invoke('summarize_card_to_persona', { pngBytes, jsonStr });
            const nameInp = document.getElementById('ccm-cp-name');
            const descInp = document.getElementById('ccm-cp-desc');
            if (nameInp && res.name) nameInp.value = res.name;
            if (descInp && res.description) descInp.value = res.description;
            stopProgress(true);
            statusEl.textContent = `✓ Summarized "${res.name}"${pngBytes ? ' (card portrait attached)' : ''}`;
            showToast(`Persona summary ready for ${res.name} ✓`);
        } catch (err) {
            stopProgress(false);
            statusEl.textContent = `Failed: ${err}`;
            showToast(`AI summarize failed: ${err}`, true);
        } finally {
            if (unlisten) unlisten();
            aiBox.classList.remove('ccm-cp-ai-busy');
            setFormLocked(false);
        }
    };

    pickBtn?.addEventListener('click', () => cardFileInp?.click());
    cardFileInp?.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) runCardSummarize(f);
    });
    if (!preloadedCardFile) {
        aiBox?.addEventListener('dragover', (e) => { e.preventDefault(); aiBox.classList.add('ccm-cp-ai-drag'); });
        aiBox?.addEventListener('dragleave', () => aiBox.classList.remove('ccm-cp-ai-drag'));
        aiBox?.addEventListener('drop', (e) => {
            e.preventDefault();
            aiBox.classList.remove('ccm-cp-ai-drag');
            const f = e.dataTransfer?.files?.[0];
            if (f) runCardSummarize(f);
        });
    }

    if (preloadedCardFile) {
        runCardSummarize(preloadedCardFile);
    }

    document.getElementById('ccm-cp-cancel').addEventListener('click', () => {
        if (!state.isSummarizingPersona) closeDialog();
    });
    document.getElementById('ccm-cp-submit').addEventListener('click', async () => {
        const name = document.getElementById('ccm-cp-name').value.trim();
        if (!name) { showToast('Persona name is required', true); return; }
        const file = document.getElementById('ccm-cp-avatar').files?.[0];
        const avatarBytes = file ? await fileToPngBytes(file) : cardAvatarBytes;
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
            autoAssignMatchingCardTags(tag);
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
            let tag = state.uiState.tags.find(t => t.name.toLowerCase() === name.toLowerCase());
            if (!tag) {
                tag = {
                    id: `tag_${Date.now()}`, name,
                    color: nBg.dataset.hex, color2: nFg.dataset.hex, border_color: nBd.dataset.hex,
                    filter_state: TAG_STATE.UNDEFINED, create_date: Date.now(),
                };
                state.uiState.tags.push(tag);
            }
            const matched = autoAssignMatchingCardTags(tag);
            if (matched > 0) {
                showToast(`Tag "${tag.name}" auto-assigned to ${matched} matching character${matched === 1 ? '' : 's'} ✓`);
            }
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
    const availableWorlds = Array.isArray(state.worlds) ? state.worlds : [];
    const linkedLower = String(char.linked_world || '').trim().toLowerCase();

    const renderHero = (p) => p ? `
        <img class="ccm-nc-avatar" src="${p.avatar_data_url}" alt="${esc(p.name)}" />
        <div class="ccm-nc-meta">
            <span class="ccm-pv-label">Starting a new story with ${esc(char.name)}</span>
            <h3 style="margin:2px 0 4px">Playing as ${esc(p.name)}</h3>
            <p class="ccm-nc-greeting">${p.description ? esc(truncate(p.description, 200)) : '<em>No persona description.</em>'}</p>
        </div>` : '';

    showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <div class="ccm-nc-hero" id="ccm-nc-hero">${renderHero(getActivePersona())}</div>
            <p class="ccm-muted">New chat starts a separate story. Your other chapters, memories and canon events stay where they are.</p>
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
            <label class="ccm-dlg-check"><input type="checkbox" id="ccm-dlg-lore-check" checked /><span>Enable ${esc(char.name)}'s embedded lorebook (this chat)</span></label>` : ''}
            ${availableWorlds.length ? `
            <details class="rt-af-details" style="margin:6px 0">
                <summary>📖 Per-Chat Lorebooks (This chat only, won't affect other characters)</summary>
                <div style="display:flex;flex-direction:column;gap:5px;max-height:130px;overflow-y:auto;padding-top:4px">
                    ${availableWorlds.map(w => {
                        const matchLinked = !char.has_lorebook && linkedLower && (w.name?.toLowerCase() === linkedLower || w.file_name?.toLowerCase() === linkedLower);
                        return `<label class="rt-check-row"><input type="checkbox" class="ccm-dlg-chat-world" value="${esc(w.file_name)}" ${matchLinked ? 'checked' : ''} /><span>${esc(w.name || w.file_name)}</span></label>`;
                    }).join('')}
                </div>
            </details>` : ''}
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
        const wantEmbeddedLore = document.getElementById('ccm-dlg-lore-check')?.checked ?? true;
        const chatLorebooks = [...document.querySelectorAll('.ccm-dlg-chat-world:checked')].map(el => el.value);
        closeDialog();
        if (chosenPersonaId) {
            await invoke('set_active_persona', { avatarId: chosenPersonaId });
            await refreshPersonasAndSettings();
        }
        const [chatFile] = await invoke('create_chat', { characterFile: char.file_name });
        if (!wantEmbeddedLore || chatLorebooks.length) {
            await invoke('set_chat_lorebook_prefs', {
                characterFile: char.file_name,
                chatFile,
                disableCharLorebook: char.has_lorebook ? !wantEmbeddedLore : false,
                chatLorebooks,
            });
        }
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
                    <input type="text" id="rt-grp-name" class="ccm-field-input" value="${esc(existing?.name || '')}" />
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
    const existing = (state.charChats || []).find(c => c.file_name === chatFile);
    const curTitle = existing?.title || '';
    showDialog(`
        <div class="ccm-dlg-content">
            <h3>Name Chat Session</h3>
            <input type="text" id="ccm-dlg-rename-input" class="ccm-field-input" value="${esc(curTitle)}" style="margin:12px 0" />
            <div class="ccm-dlg-actions"><button id="ccm-dlg-rename-ok" class="ccm-btn-primary">Save</button><button id="ccm-dlg-rename-no" class="ccm-btn-secondary">Cancel</button></div>
        </div>
    `);
    const inp = document.getElementById('ccm-dlg-rename-input');
    inp?.focus();
    inp?.select();
    document.getElementById('ccm-dlg-rename-no').addEventListener('click', closeDialog);
    document.getElementById('ccm-dlg-rename-ok').addEventListener('click', async () => {
        const newTitle = inp?.value.trim() || '';
        closeDialog();
        await invoke('set_chat_title', { characterFile: char.file_name, chatFile, title: newTitle });
        state.charChats = await invoke('list_chats', { characterFile: char.file_name });
        renderDetailTabPanel();
        if (!state.activeChatFile) renderMainMenu();
        showToast(newTitle ? 'Chat named ✓' : 'Chat title cleared');
    });
}

function showDeleteChatDialog(chatFile, char) {
    const existing = (state.charChats || []).find(c => c.file_name === chatFile);
    const label = existing?.title || formatDate(existing?.last_mes) || stripJsonl(chatFile);
    showDialog(`<div class="ccm-dlg-content"><h3>Delete ${esc(label)}?</h3><div class="ccm-dlg-actions"><button id="ccm-dc-ok" class="ccm-btn-danger">Delete</button><button id="ccm-dc-no" class="ccm-btn-secondary">Cancel</button></div></div>`);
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
// Refresh shared data in place. Navigation, drafts and open editors belong to this window.
function watchSharedData(){
    let pending=false, applying=false;
    async function refresh(){
        pending=true;
        if(applying)return;
        applying=true;
        try{
            while(pending){
                if(archiveBusy()||state.editMode||hasActiveEdit()){
                    await new Promise(resolve=>setTimeout(resolve,400));continue;
                }
                pending=false;
                const key=currentChatKey(), groupId=state.activeGroup?.id, characterFile=state.activeChar?.file_name, chatFile=state.activeChatFile;
                const [characters,people,groups,worlds,ui,settings,formatting]=await Promise.all(
                    ['list_characters','list_personas','list_groups','list_worlds','get_ui_state','get_settings','get_formatting'].map(cmd=>invoke(cmd)));
                if(key!==currentChatKey()||archiveBusy()||state.editMode){pending=true;continue;}
                state.characters=internCollectionAvatars(characters,'file_name','char');
                state.personas=internCollectionAvatars(people,'avatar_id','persona');
                Object.assign(state,{groups,worlds,uiState:ui,settings,formatting});
                clearBackgroundsCache();
                applyTheme(settings.theme);
                if(!document.activeElement?.closest('.drawer-content'))syncPanelsFromState();
                if(document.querySelector('#Backgrounds:not(.closedDrawer)'))await refreshBackgroundsDrawer();
                applyFeatureVisibility();
                syncTopbarPersonaSelector();
                updateSidebarState();
                if(document.getElementById('ccm-fs')?.classList.contains('ccm-open')){
                    applyCols();
                    if(state.currentView===VIEW.GRID){renderTagbar();renderGrid();}
                    else if(state.currentView===VIEW.DETAIL){
                        state.selectedChar=state.characters.find(c=>c.file_name===state.selectedChar?.file_name);
                        if(state.selectedChar)renderDetailView();else goToGrid();
                    }else if(state.currentView===VIEW.PERSONA_DETAIL){
                        if(state.personas.some(p=>p.avatar_id===state.selectedPersonaId))renderPersonaDetail();else goToGrid();
                    }
                }
                if(!chatFile){
                    const archive=document.querySelector('.arc-view');
                    if(archive)await archive.refreshShared?.();
                    else if(!document.querySelector('.arc-reader')){
                        const root=document.getElementById('ccm-main-menu');
                        const pos=root?.scrollTop;
                        const groups=[...document.querySelectorAll('.arc-group-list')].map(el=>el.open);
                        await renderMainMenu();
                        document.querySelectorAll('.arc-group-list').forEach((el,i)=>{el.open=!!groups[i];});
                        if(root)root.scrollTop=pos;
                    }
                    continue;
                }
                const owner=groupId?groups.find(g=>g.id===groupId):state.characters.find(c=>c.file_name===characterFile);
                if(!owner){closeActiveChat({recordHistory:false});continue;}
                let transcript;
                try{transcript=await invoke(groupId?'load_group_chat':'load_chat',{groupId,characterFile,chatFile});}
                catch(error){
                    if(key===currentChatKey() && /not found|no such file|os error 2\b|no se puede encontrar/i.test(String(error)))closeActiveChat({recordHistory:false});
                    else throw error;
                    continue;
                }
                if(key!==currentChatKey()||archiveBusy()||state.editMode||hasActiveEdit()){pending=true;continue;}
                if(groupId)state.activeGroup=owner;
                else {state.activeChar=owner;document.getElementById('rt-chat-avatar').src=owner.avatar_data_url;}
                document.getElementById('rt-chat-char-name').textContent=owner.name;
                state.transcript=transcript;
                syncChatShellVisibility();
                renderChatMessages({preserveScroll:true});
                await applyActiveCharacterBackground();
                await refreshTokenCounter();
            }
        }catch(error){console.warn('Shared update failed',error);setTimeout(refresh,3000);}
        finally{applying=false;}
    }
    if(window.rtBrowserClient)window.watchRusty(refresh);
    else listen('rt-web-change',refresh);
}
async function reloadAllState({ resetChat = false } = {}) {
    if (resetChat && state.activeChatFile) {
        closeActiveChat();
    }
    state.settings = await invoke('get_settings');
    applyTheme(state.settings.theme);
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
    applyContextAdvancedChrome();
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
    applyTheme(state.settings?.theme);
    syncPanelsFromState();
    syncTopbarPersonaSelector();
    updateSidebarState();
}

async function bootstrap() {
    const versionLabel = document.getElementById('rt-app-version');
    if (versionLabel && window.__TAURI__.app?.getVersion) {
        window.__TAURI__.app.getVersion().then(version => {
            versionLabel.textContent = 'v' + version;
            versionLabel.hidden = false;
        }).catch(error => console.warn('Could not read app version', error));
    }

    const bootEl = document.getElementById('rt-boot-screen');
    const bootStatus = document.getElementById('rt-boot-status');
    const bootBar = document.getElementById('rt-boot-bar');
    const setBoot = (pct, msg) => {
        if (bootStatus) bootStatus.textContent = msg;
        if (bootBar) bootBar.style.width = `${pct}%`;
    };

    setBoot(22, 'Loading settings…');
    state.settings = await invoke('get_settings');
    applyTheme(state.settings?.theme);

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
    try {
        const guided = await invoke('set_prompt_guidance_mode', {
            mode: state.formatting.prompt_guidance_mode || 'rusty-guidance',
            force: false,
        });
        if (guided?.settings) state.settings = guided.settings;
        if (guided?.formatting) state.formatting = guided.formatting;
    } catch { /* ignore on stub */ }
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

    bindModelIcons(() => getPrefs()?.model_icons);
    bindGenerationStats();
    bindSideCharacters(state,invoke,currentChatKey,()=>archiveBusy()||sending||state.modelSwitch,showToast);
    bindNotebook(state,invoke,currentChatKey,()=>archiveBusy()||sending||state.modelSwitch,showToast);
    document.addEventListener('contextmenu', e=>{
        const id = e.target.closest('.ccm-card[data-personaid]')?.dataset.personaid;
        if (id && !state.gridSelectMode) {
            popup(e, [
                ['Edit persona', 'edit', () => goToPersonaDetail(id)],
                ['Delete persona', 'trash', () => showDeletePersonaDialog(id)]
            ], showToast);
            return;
        }
        const card=e.target.closest('.ccm-card[data-file]');
        const heart=card?.querySelector('.ccm-card-fav');
        if(!heart || state.gridSelectMode) return;
        popup(e,[
            [heart.classList.contains('ccm-fav-on')?'Unfavorite':'Favorite','heart',()=>heart.click()],
            ['Edit character','edit',()=>card.querySelector('.ccm-card-quick-edit').click()],
            ['Delete character','trash',()=>card.querySelector('.ccm-card-quick-del').click()]
        ],showToast);
    });
    useModelEndpoint(state.settings);
    initStPanels({
        getCharacters:()=>state.characters,
        getSettings: () => state.settings,
        setSettings: (next) => { state.settings = next; },
        getFormatting: () => state.formatting,
        setFormatting: (next) => { state.formatting = next; },
        isGenerating: () => state.isGenerating,
        archiveBusy:()=>archiveBusy()||sending,
        switching:()=>state.modelSwitch,
        setSwitch:pending=>{state.modelSwitch=pending;},
        getPreviewCharacterFile: () => state.activeChar?.file_name || state.activeGroup?.members?.[0] || state.selectedChar?.file_name || state.characters[0]?.file_name || null,
        getActiveGroupId: () => state.activeGroup?.id || null,
        getActiveChatFile: () => state.activeChatFile,
        getActiveChar:()=>state.activeChar,
        getActiveTranscript:()=>state.transcript,
        setActiveTranscript:t=>{state.transcript=t;},
        getWorlds:()=>state.worlds,
        setWorlds:worlds=>{state.worlds=worlds;},
        currentChatKey,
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
        applyTheme, warmModelLineageIcons,
        applyBackgroundFilters,
        applyFeatureVisibility,
        updateChatClock,
        speakAssistantText,
        stopAllTtsPlayback,
        isTtsPlaying: () => Boolean(state.activeTts.playing),
        getTtsState: () => state.activeTts,
        clearBackgroundsCache,
        clearAllClientCachesOnPurge: () => {
            stopAllTtsPlayback();
            clearBackgroundsCache();
            clearCustomNotificationSound();
            state.navHistory = [];
            state.navForwardHistory = [];
            try {
                for (let i = localStorage.length - 1; i >= 0; i--) {
                    const k = localStorage.key(i);
                    if (k && (k.startsWith('rt_') || k.startsWith('ccm_'))) {
                        localStorage.removeItem(k);
                    }
                }
            } catch { /* ignore */ }
            document.querySelectorAll('.drawer-content').forEach(modal => {
                modal.classList.remove('rt-is-dragged');
                modal.style.removeProperty('left');
                modal.style.removeProperty('top');
                modal.style.removeProperty('right');
                modal.style.removeProperty('bottom');
                modal.style.removeProperty('margin');
            });
        },
        updateDialogueStyles,
        applyCols,
        openColorPopover,
        reloadAllState,
    });
    await refreshPresetDropdowns();
    syncPanelsFromState();

    initUiRework({
        saveUiState:persistUiState,
        getPersonas:()=>state.personas,
        openPersona:id=>{openManager(MODE.PERSONAS,{skipGrid:true});goToPersonaDetail(id);},
        getPrefs,
        getCharacters: () => state.characters,
        getGroups: () => state.groups,
        getActiveChar: () => state.activeChar,
        getActiveTranscript: () => state.transcript,
        setActiveTranscript: (t) => { state.transcript = t; },
        getWorlds: () => state.worlds || [],
        getActivePersona,
        isOnWelcomeScreen: () => !state.activeChatFile,
        getGridMode: () => state.gridMode,
        openManager,
        closeManager,
        closeActiveChat,
        closeAllDrawers,
        toggleDrawer,
        openCharDetail: (char) => { openManager(MODE.CHARS, { skipGrid: true }); goToDetail(char, { skipHistory: true }); },
        archiveBusy, onArchived, appendArchiveMessages,
        getCollectionName: file => getPrefs().chat_collection_names?.[file] || '',
        setCollectionName: saveCollectionName,
        selectAndOpenChat: openChatSession,
        openGroupSession,
        openGroupEditor: openGroupEditorModal,
        getLastOpenedChat: (charFile) => getPrefs().last_opened_chats?.[charFile] || '',
        formatPreviewHtml,
        getCharDialogueColor: (charFile) => {
            const ch = state.characters.find(c => c.file_name === charFile);
            return resolveCharacterDialogueColor(charFile, ch?.avatar_data_url);
        },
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
        const handleMouseNav = (e) => {
            if (e.button === 3 || e.button === 4) {
                e.preventDefault();
                e.stopPropagation();
                if (e.type === 'mouseup') {
                    if (e.button === 3) navigateBackOneStep();
                    else navigateForwardOneStep();
                }
            }
        };
        window.addEventListener('mousedown', handleMouseNav, true);
        window.addEventListener('mouseup', handleMouseNav, true);
        window.addEventListener('auxclick', handleMouseNav, true);
    }
    if (getPrefs().fullscreen_mode) {
        invoke('set_window_fullscreen', { fullscreen: true }).catch(() => {});
    }
    const chatScrollEl = document.getElementById('chat');
    chatScrollEl?.addEventListener('scroll', () => handleChatScroll(chatScrollEl), { passive: true });
    // Intent beats position: while a reply streams, the content grows every frame, so a scroll that
    // lands back near the bottom (or gets coalesced with our own follow) must not silently re-pin.
    chatScrollEl?.addEventListener('wheel', (event) => {
        if (event.deltaY < 0) releaseChatPin();
    }, { passive: true });
    let touchStartY = 0;
    chatScrollEl?.addEventListener('touchstart', (event) => {
        touchStartY = event.touches?.[0]?.clientY ?? 0;
    }, { passive: true });
    chatScrollEl?.addEventListener('touchmove', (event) => {
        const y = event.touches?.[0]?.clientY ?? touchStartY;
        if (y > touchStartY) releaseChatPin();
    }, { passive: true });
    chatScrollEl?.addEventListener('keydown', (event) => {
        if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) releaseChatPin();
    });
    chatScrollEl?.addEventListener('pointerdown', (event) => {
        // dragging the scrollbar lives at the right edge; any press there means the reader is steering
        const rect = chatScrollEl.getBoundingClientRect();
        if (rect.width > 0 && event.clientX >= rect.right - 18) releaseChatPin();
    });
    document.getElementById('rt-scroll-bottom')?.addEventListener('click', () => {
        if (chatScrollEl) {
            setChatStickToBottom(true);
            chatScrollEl.scrollTo({ top: chatScrollEl.scrollHeight, behavior: 'smooth' });
        }
    });

    // Chat stage wiring
    const memIconEl = document.getElementById('rt-memory-icon');
    if (memIconEl) memIconEl.innerHTML = UI_ICONS.memory;
    const qmHeadIcon = document.getElementById('rt-qm-head-icon');
    if (qmHeadIcon) qmHeadIcon.innerHTML = UI_ICONS.memory;
    const loreIconEl = document.getElementById('rt-lore-icon');
    if (loreIconEl) loreIconEl.innerHTML = UI_ICONS.lorebook;
    const forkIconEl = document.getElementById('rt-fork-icon');
    if (forkIconEl) forkIconEl.innerHTML = UI_ICONS.fork;
    const forkOptIco1 = document.getElementById('rt-fork-opt-ico-1');
    if (forkOptIco1) forkOptIco1.innerHTML = UI_ICONS.fork;

    document.getElementById('rt-fork-pill')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const pop = document.getElementById('rt-fork-popover');
        const pill = document.getElementById('rt-fork-pill');
        if (!pop) return;
        const willOpen = pop.classList.contains('hidden');
        pop.classList.toggle('hidden', !willOpen);
        pill?.setAttribute('aria-expanded', String(willOpen));
    });
    document.getElementById('rt-fork-last-btn')?.addEventListener('click', () => {
        closeForkPopover();
        forkCurrentChat(null);
    });
    const archiveCurrent = document.getElementById('rt-archive-current');
    archiveCurrent.innerHTML = boxIcon + '<strong>Archive chat</strong>';
    archiveCurrent.onclick = () => {
        closeForkPopover();
        if (state.activeChatFile) archiveSessions([{file:state.activeChatFile,group:Boolean(state.activeGroup),
            owner:state.activeGroup?.id || state.activeChar?.file_name}]);
    };
    document.getElementById('rt-wipe-continue-btn')?.addEventListener('click', () => {
        closeForkPopover();
        wipeAndContinueCurrentChat();
    });

    document.getElementById('rt-chat-char-trigger')?.addEventListener('click', () => {
        if (state.activeGroup) {
            openGroupEditorModal(state.activeGroup);
        } else if (state.activeChar) {
            openManager(MODE.CHARS, { skipGrid: true });
            goToDetail(state.activeChar, { edit: false, skipHistory: true });
        }
    });
    document.getElementById('rt-model-pill')?.addEventListener('click', () => {
        toggleDrawer('rm_api_block');
    });
    document.getElementById('rt-chat-persona-trigger')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const pop = document.getElementById('rt-persona-popover');
        const trig = document.getElementById('rt-chat-persona-trigger');
        if (!pop) return;
        const willOpen = pop.classList.contains('hidden');
        pop.classList.toggle('hidden', !willOpen);
        trig?.setAttribute('aria-expanded', String(willOpen));
    });
    document.getElementById('rt-opt-context-advanced')?.addEventListener('change', async (e) => {
        await setContextAdvanced(e.target.checked);
    });
    document.getElementById('rt-opt-open-lore-mode')?.addEventListener('click', () => { toggleDrawer('WorldInfo'); document.querySelector('#library-tabs [data-page="rules"]')?.click(); });
    document.getElementById('rt-lore-indicator')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const wrap = document.getElementById('rt-lore-wrap');
        const ind = document.getElementById('rt-lore-indicator');
        if (!wrap) return;
        const willOpen = !wrap.classList.contains('rt-lore-open');
        wrap.classList.toggle('rt-lore-open', willOpen);
        ind?.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.rt-swipe-menu-wrap')) {
            closeAllSwipeMenus();
        }
        if (!e.target.closest('#rt-chat-persona-wrap')) {
            closePersonaPopover();
        }
        if (!e.target.closest('#rt-lore-wrap')) {
            document.getElementById('rt-lore-wrap')?.classList.remove('rt-lore-open');
            document.getElementById('rt-lore-indicator')?.setAttribute('aria-expanded', 'false');
        }
        if (!e.target.closest('#rt-fork-wrap')) {
            closeForkPopover();
        }
    });
    document.getElementById('rt-memory-pill')?.addEventListener('click', () => toggleQuickMemoryWindow());
    initQuickMemoryWindow();
    initSelectionQuickMenu();
    document.getElementById('btn-send')?.addEventListener('click', sendMessage);
    document.getElementById('btn-stop')?.addEventListener('click', () => {
        stopAutoMode(false);
        invoke('abort_generation');
    });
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
    const sendFormEl = document.getElementById('send_form');
    sendFormEl?.addEventListener('dragover', (e) => { e.preventDefault(); });
    sendFormEl?.addEventListener('drop', async (e) => {
        if (e.dataTransfer?.files?.length) {
            e.preventDefault();
            await attachComposerFiles(e.dataTransfer.files);
        }
    });
    setReadingMode(localStorage.getItem('rt-reading') || 'standard');
    document.getElementById('rt-reading').onchange = e => setReadingMode(e.target.value);
    document.getElementById('rt-commands').querySelector('button').onclick = () => document.getElementById('rt-commands').close();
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
        syncSendButtonMode();
    });
    composer.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            sendMessage();
        }
    });

    await listen('llm-delta', (event) => {
        if (!generationHere() || state.isImpersonating || event.payload.request_id !== state.replyRequestId) return;
        state.streamingText += event.payload.delta;
        scheduleStreamRender();
    });

    await listen('impersonate-delta', (event) => {
        if (!state.isImpersonating || !generationHere() || event.payload.request_id !== state.replyRequestId) return;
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
        if (!state.isSummarizing || event.payload.request_id !== state.summaryRequestId ||
            state.summaryOwner !== currentChatKey()) return;
        state.summarizeRaw += event.payload.delta;
        const sumEl = document.getElementById('rt-qm-sum-text');
        if (sumEl) {
            sumEl.value = stripThinkingTags(state.summarizeRaw);
            sumEl.scrollTop = sumEl.scrollHeight;
        }
    });

    await listen('llm-usage', (event) => {
        updateLastTokenUsage(event.payload);
    });

    await listen('tts-state', (event) => {
        if (!event.payload?.playing && state.activeTts.playing && !state.activeTtsAudio && !window._rtActiveUtterance) {
            setTtsActiveState(false);
        }
    });

    applyBackgroundFilters();
    applyFeatureVisibility();
    applyContextAdvancedChrome();
    syncChatShellVisibility();
    updateChatClock();
    setInterval(updateChatClock, 1000);
    await applyActiveCharacterBackground();
    await refreshTokenCounter();
    watchSharedData();
    if(window.rtBrowserClient){
        let width=innerWidth;
        window.addEventListener('resize',()=>{
            if(width===innerWidth)return;
            width=innerWidth;
            applyCols();
            if(state.currentView===VIEW.GRID && document.querySelector('#ccm-fs.ccm-open'))renderGrid();
        });
    }
    setBoot(100, 'Ready');
    window.__TAURI__.event.emit?.('rt-ui-ready').catch(() => {});
    bootEl?.classList.add('rt-boot-done');
    setTimeout(() => bootEl?.remove(), 300);
}

bootstrap().catch((err) => {
    console.error('Bootstrap failed:', err);
    document.getElementById('rt-boot-screen')?.classList.add('rt-boot-done');
    showToast(`Startup error: ${err}`, true);
});
