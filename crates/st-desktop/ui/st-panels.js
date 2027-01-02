import {setupLibrary, refreshLibrary, filterBooks, bookActions, openLibraryPage} from './library.js';
import { bindBrowserMode } from './browser-mode.js';
import {withHistory,bindRecent,withoutRecent} from './recent.js';
import {popup,ask,glyph} from './actions.js';
/**
 * ═══════════════════════════════════════════════════════════════════
 *  Drawers, Advanced Text Formatting & Local LLM Profiles
 *  - Generation & Sampler Profiles (#left-nav-panel)
 *  - API Connections (#rm_api_block)
 *  - Full 3-Column Advanced Formatting (#AdvancedFormatting)
 *  - World Info (#WorldInfo)
 *  - Backgrounds (#Backgrounds)
 *  - Extensions & UI Options (#rm_extensions_block)
 * ═══════════════════════════════════════════════════════════════════
 */

import {
    fetchSystemBackgrounds,
    uploadSystemBackground,
    applyActiveCharacterBackground,
} from './backgrounds-manager.js';
import {
    getCustomNotificationSound,
    saveCustomNotificationSound,
    notificationSounds,
    resolveNotificationSound,
    playNotificationSound,
} from './notifications.js';
import { initIdentity, previewLookup } from './model-identity.js';
import { UI_ICONS, getProviderIconSvg } from './icons.js';
import { openLoreEntryEditor, draftFromWorldEntry, draftToWorldEntry } from './lore-editor.js';
import {
    normalizeLoreMode,
    normalizeTrace,
    renderLoreModeSelector,
    renderLoreModeNote,
    renderSimulationComparison,
    compareSimulations,
    latestAssistantTrace,
    modeLabel,
    modeDescription,
} from './context-inspector.js';

const invoke = window.rtInvoke ?? window.__TAURI__.core.invoke;

const PROVIDER_DEFAULTS = {
    // Cloud Chat Completion Sources
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com/v1',
    claude: 'https://api.anthropic.com/v1',
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
    makersuite: 'https://generativelanguage.googleapis.com/v1beta',
    vertexai: 'https://us-central1-aiplatform.googleapis.com/v1',
    deepseek: 'https://api.deepseek.com/v1',
    openrouter: 'https://openrouter.ai/api/v1',
    xai: 'https://api.x.ai/v1',
    groq: 'https://api.groq.com/openai/v1',
    mistralai: 'https://api.mistral.ai/v1',
    cohere: 'https://api.cohere.ai/v2',
    perplexity: 'https://api.perplexity.ai',
    fireworks: 'https://api.fireworks.ai/inference/v1',
    togetherai: 'https://api.together.xyz/v1',
    chutes: 'https://llm.chutes.ai/v1',
    electronhub: 'https://api.electronhub.ai/v1',
    nanogpt: 'https://nano-gpt.com/api/v1',
    siliconflow: 'https://api.siliconflow.com/v1',
    siliconflow_cn: 'https://api.siliconflow.cn/v1',
    moonshot: 'https://api.moonshot.ai/v1',
    minimax: 'https://api.minimax.io/v1',
    minimax_cn: 'https://api.minimaxi.com/v1',
    zai: 'https://api.z.ai/api/paas/v4',
    zai_coding: 'https://api.z.ai/api/coding/paas/v4',
    ai21: 'https://api.ai21.com/studio/v1',
    aimlapi: 'https://api.aimlapi.com/v1',
    pollinations: 'https://gen.pollinations.ai/v1',
    cometapi: 'https://api.cometapi.com/v1',
    workers_ai: 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1',
    azure_openai: 'https://RESOURCE.openai.azure.com/openai/deployments/DEPLOYMENT',
    featherless: 'https://api.featherless.ai/v1',
    infermaticai: 'https://api.totalgpt.ai/v1',
    mancer: 'https://neuro.mancer.tech/oai/v1',
    dreamgen: 'https://dreamgen.com/api/openai/v1',
    huggingface: 'https://api-inference.huggingface.co/v1',
    // Local & Text Completion Servers
    'openai-compatible': 'http://127.0.0.1:11434/v1',
    custom: 'http://127.0.0.1:11434/v1',
    ollama: 'http://127.0.0.1:11434/v1',
    llamacpp: 'http://127.0.0.1:8080/v1',
    lmstudio: 'http://127.0.0.1:1234/v1',
    koboldcpp: 'http://127.0.0.1:5001/v1',
    ooba: 'http://127.0.0.1:5000/v1',
    vllm: 'http://127.0.0.1:8000/v1',
    aphrodite: 'http://127.0.0.1:2242/v1',
    tabby: 'http://127.0.0.1:5000/v1',
};

const TEXT_COMPLETION_PROVIDERS = new Set([
    'openai-compatible', 'custom', 'ollama', 'llamacpp', 'lmstudio',
    'koboldcpp', 'ooba', 'vllm', 'aphrodite', 'tabby', 'openrouter',
    'togetherai', 'featherless', 'infermaticai', 'mancer', 'dreamgen', 'huggingface',
]);

const LOCAL_TEXTGEN_DEFAULT_PROVIDERS = new Set([
    'koboldcpp', 'ooba', 'llamacpp', 'aphrodite', 'tabby', 'vllm', 'ollama', 'lmstudio',
]);

let deps = {};
let openConnection = null;
let refreshTtsVoiceOptions = null;
let lastPromptStats = null;
let promptFilterText = '';

export function closeAllDrawers(exceptId = null) {
    document.querySelectorAll('#top-settings-holder .drawer-content.openDrawer').forEach(el => {
        if (exceptId && el.id === exceptId) return;
        el.classList.remove('openDrawer');
        el.classList.add('closedDrawer');
    });
}

export async function toggleDrawer(drawerId) {
    deps.closeManager?.();
    const el = document.getElementById(drawerId);
    if (!el) return;
    const isOpen = el.classList.contains('openDrawer');
    closeAllDrawers(isOpen ? null : drawerId);
    if (!isOpen) {
        el.classList.remove('closedDrawer');
        el.classList.add('openDrawer');
        if (drawerId === 'WorldInfo') await refreshWorldInfoDrawer();
        if (drawerId === 'Backgrounds') await refreshBackgroundsDrawer();
        if (drawerId === 'rm_api_block') {
            syncPanelsFromState();
            await openConnection?.();
        }
        if (drawerId === 'rm_extensions_block') {
            syncPanelsFromState();
            refreshTtsVoiceOptions?.();
        }
        if (drawerId === 'AdvancedFormatting' || drawerId === 'left-nav-panel') {
            await refreshPresetDropdowns();
            syncPanelsFromState();
            await refreshTokenCounter();
        }
    } else {
        el.classList.remove('openDrawer');
        el.classList.add('closedDrawer');
    }
    deps.updateSidebarState?.();
}

export async function refreshWorldInfoDrawer() {
    const listEl = document.getElementById('wi-world-list');
    const pillEl = document.getElementById('wi-count-pill');
    const fmt = deps.getFormatting?.();
    if (fmt) {
        setVal('wi-scan-depth', String(fmt.lorebook_scan_depth ?? 6));
        setVal('wi-token-budget', String(fmt.lorebook_budget_tokens ?? 800));
        setChk('wi-recursive', fmt.lorebook_recursive !== false);
        setChk('wi-rag-enabled', Boolean(fmt.rag_enabled));
        setVal('wi-rag-topk', String(fmt.rag_top_k ?? 3));
        setVal('wi-rag-minscore', String(fmt.rag_min_score ?? 0.15));
        const loreModeHost = document.getElementById('wi-lore-mode');
        if (loreModeHost) loreModeHost.innerHTML = renderLoreModeSelector(fmt.lore_mode);
        setVal('wi-semantic-cap', String(fmt.semantic_cap ?? 3));
        setVal('wi-semantic-min-score', String(fmt.semantic_min_score ?? 0.35));
        setChk('wi-shorten-repeats', Boolean(fmt.shorten_repeats));
    }
    if (!listEl) return;

    const worlds = await invoke('list_worlds');
    deps.setWorlds(worlds);
    refreshLibrary(deps,worlds,invoke,latestAssistantTrace);
    const enabledCount = worlds.filter(w => w.enabled !== false).length;
    if (pillEl) pillEl.textContent = `${enabledCount}/${worlds.length} active`;

    if (!worlds.length) {
        listEl.innerHTML = `<div class="ccm-empty-box"><p>No books yet. Create a book or import JSON.</p></div>`;
        return;
    }

    listEl.innerHTML = worlds.map(w => {
        const isEnabled = w.enabled !== false;
        const activeEntries = w.active_entry_count ?? w.entry_count;
        return `
        <div class="rt-wi-row ${isEnabled ? '' : 'rt-wi-off'}" data-file="${deps.esc(w.file_name)}">
            <div class="rt-wi-meta">
                <span class="rt-wi-name">${deps.esc(w.name)}</span>
                <span class="rt-wi-chips">
                    <span class="rt-wi-chip" title="Active entries / total entries">${activeEntries}/${w.entry_count} entries</span>
                    <span class="rt-wi-chip" title="Entries with the Constant flag">${w.constant_count ?? 0} constant</span>
                    <span class="rt-wi-chip" title="Approximate prompt tokens">~${w.token_estimate ?? 0} tok</span>
                </span>
            </div>
            <div class="rt-wi-actions">
                <label class="rt-switch rt-wi-switch" title="${isEnabled ? 'Enabled for this profile — click to disable' : 'Disabled — click to enable for this profile'}">
                    <input type="checkbox" class="rt-wi-toggle" data-file="${deps.esc(w.file_name)}" ${isEnabled ? 'checked' : ''} />
                    <span class="rt-switch-track"></span>
                </label>
                <span class="rt-wi-state">${isEnabled ? 'Active' : 'Off'}</span>
                <button type="button" class="ccm-btn-xs rt-wi-edit" data-file="${deps.esc(w.file_name)}" title="Edit entries">Edit</button>
                <button type="button" class="ccm-btn-xs ccm-btn-danger-ghost rt-wi-del" data-file="${deps.esc(w.file_name)}" title="Delete lorebook">Delete</button>
            </div>
        </div>
        `;
    }).join('');

    bookActions(listEl,deps,ask,glyph,refreshWorldInfoDrawer);
    filterBooks();
    listEl.querySelectorAll('.rt-wi-toggle').forEach(cb => {
        cb.addEventListener('change', async () => {
            await invoke('toggle_world_global', {
                fileName: cb.dataset.file,
                enabled: cb.checked,
            });
            await refreshWorldInfoDrawer();
            await refreshTokenCounter();
            deps.showToast(`${cb.dataset.file}: ${cb.checked ? 'Enabled globally ✓' : 'Disabled'}`);
        });
    });

    listEl.querySelectorAll('.rt-wi-del').forEach(btn => {
        btn.addEventListener('click', async () => {
            if(await ask('Delete '+btn.dataset.file+'?', 'Delete')===null)return;
            await invoke('delete_world', { fileName: btn.dataset.file });
            await refreshWorldInfoDrawer();
            await refreshTokenCounter();
            deps.showToast(`Deleted "${btn.dataset.file}"`);
        });
    });

    listEl.querySelectorAll('.rt-wi-edit').forEach(btn => {
        btn.addEventListener('click', () => openWorldEditorModal(btn.dataset.file));
    });
}

async function openWorldEditorModal(fileName) {
    const book = await invoke('get_world', { fileName });
    const drafts = Object.values(book.entries || {}).map((entry, idx) => draftFromWorldEntry(entry, idx));

    openLoreEntryEditor({
        title: deps.esc(book.name || fileName),
        book,
        subtitle: `worlds/${deps.esc(fileName)}`,
        entries: drafts,
        hint: `Written to worlds/${deps.esc(fileName)} on save.`,
        ui: { esc: deps.esc, showDialog: deps.showDialog, closeDialog: deps.closeDialog, showToast: deps.showToast },
        onSave: async (next) => {
            const map = {};
            next.forEach((draft, idx) => { map[String(idx)] = draftToWorldEntry(draft); });
            book.entries = map;
            await invoke('save_world', { fileName, book });
            await refreshWorldInfoDrawer();
            await refreshTokenCounter();
            deps.showToast(`Saved lorebook "${book.name || fileName}" ✓`);
        },
    });
}

export async function refreshBackgroundsDrawer() {
    const grid = document.getElementById('drawer-bg-grid');
    const pill = document.getElementById('bg-count-pill');
    if (!grid) return;

    const images = await fetchSystemBackgrounds(true);
    const prefs = deps.getPrefs();
    if (pill) pill.textContent = `${images.length}`;

    if (!images.length) {
        grid.innerHTML = `<div class="ccm-muted" style="grid-column:1/-1;padding:20px;text-align:center">No backgrounds</div>`;
        return;
    }

    grid.innerHTML = images.map(img => {
        const selected = prefs.global_background === img.file_name;
        const label = img.file_name.replace(/\.[^/.]+$/, '');
        return `
            <button type="button" class="ccm-bg-tile ${selected ? 'ccm-bg-selected' : ''}" data-file="${deps.esc(img.file_name)}">
                <img src="${img.data_url}" alt="${deps.esc(label)}" loading="lazy" />
                <span class="ccm-bg-tile-name">${deps.esc(label)}</span>
                ${selected ? '<span class="ccm-bg-tile-check">✓</span>' : ''}
            </button>
        `;
    }).join('');

    grid.querySelectorAll('.ccm-bg-tile').forEach(btn => {
        btn.oncontextmenu=e=>popup(e,[['Delete background','trash',async()=>{
            const fileName=btn.dataset.file;
            if(await ask('Delete '+fileName+'?', 'Delete')===null) return;
            await invoke('delete_background',{fileName});
            if(prefs.global_background===fileName) prefs.global_background='';
            for(const [key,value] of Object.entries(prefs.character_backgrounds||{})){
                if(value===fileName) delete prefs.character_backgrounds[key];
            }
            deps.clearBackgroundsCache();
            await deps.saveUiState();
            await applyActiveCharacterBackground();
            await refreshBackgroundsDrawer();
        }]],deps.showToast);
        btn.addEventListener('click', async () => {
            prefs.global_background = btn.dataset.file;
            await deps.saveUiState();
            await applyActiveCharacterBackground();
            await refreshBackgroundsDrawer();
            deps.showToast('Global background updated ✓');
        });
    });
}

async function populateSelect(selectId, category, selectedName) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const names = await invoke('list_presets', { category });
    sel.innerHTML = names
        .map(n => `<option value="${deps.esc(n)}" ${n === selectedName ? 'selected' : ''}>${deps.esc(n)}</option>`)
        .join('');
    if (selectedName && !names.includes(selectedName)) {
        const opt = document.createElement('option');
        opt.value = selectedName;
        opt.textContent = selectedName;
        opt.selected = true;
        sel.prepend(opt);
    }
}

export async function refreshPresetDropdowns() {
    const fmt = deps.getFormatting?.();
    if (!fmt) return;
    await Promise.all([
        populateSelect('af-ctx-preset', 'context', fmt.context_preset),
        populateSelect('af-inst-preset', 'instruct', fmt.instruct_preset),
        populateSelect('af-sys-preset', 'sysprompt', fmt.sysprompt_preset),
        populateSelect('af-rsn-preset', 'reasoning', fmt.reasoning_preset),
        populateSelect('gen-chat-preset', 'openai', fmt.chat_preset || 'Rusty-Tavern-AI-Guidance'),
        populateSelect('gen-sampler-preset', 'textgen', fmt.sampler_preset),
    ]);
}

function setVal(id, v) {
    const el = document.getElementById(id);
    if (el) el.value = v ?? '';
}
function setChk(id, v) {
    const el = document.getElementById(id);
    if (el) el.checked = Boolean(v);
}

let lastUsageStats = null;

/** Trace of the newest assistant reply in the open chat, or null. */
function getLiveContextTrace() {
    try {
        return latestAssistantTrace(deps.getActiveTranscript?.()?.messages);
    } catch {
        return null;
    }
}

/** Makes the "Change" links inside a popover open Advanced Text Formatting. */
function wireContextModeLinks(root) {
    root?.querySelectorAll('[data-rt-lore-mode-link]').forEach(btn => {
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            toggleDrawer('WorldInfo'); openLibraryPage('rules');
        });
    });
}

/** Lore line shared by the lorebook and context popovers: last reply's trace when available. */
function loreFootHtml(stats, live, loreBooks) {
    const modeLine = renderLoreModeNote(deps.getFormatting?.()?.lore_mode, { id: 'chat-popover' });
    if (!live) {
        return `
            <div class="rt-hc-foot">Lore tokens in next prompt: <strong>${stats.lorebook_tokens || 0}</strong> tok</div>
            <div class="rt-hc-foot rt-hc-muted">No reply trace yet — numbers are from the current assembly.</div>
            ${modeLine}`;
    }
    const t = live.trace;
    const dropped = t.dropped.length ? ` · ${t.dropped.length} dropped` : '';
    return `
        <div class="rt-hc-foot">Last reply lore: <strong>${t.usedTokens.toLocaleString()}</strong> / ${t.budgetTokens.toLocaleString()} tok · ${t.lore.length} entr${t.lore.length === 1 ? 'y' : 'ies'}${dropped}</div>
        <div class="rt-hc-foot rt-hc-muted">Now: ${(stats.lorebook_tokens || 0).toLocaleString()} tok with ${loreBooks.length} active book${loreBooks.length === 1 ? '' : 's'}.</div>
        ${modeLine}`;
}

export function updateLastTokenUsage(usage) {
    lastUsageStats = usage || null;
    refreshTokenCounter();
}

let tokenRefreshTimer = 0;
let tokenRefreshResolvers = [];

export function refreshTokenCounter() {
    if (deps.isGenerating?.()) return Promise.resolve();
    return new Promise((resolve) => {
        tokenRefreshResolvers.push(resolve);
        if (tokenRefreshTimer) clearTimeout(tokenRefreshTimer);
        tokenRefreshTimer = setTimeout(async () => {
            tokenRefreshTimer = 0;
            const resolvers = tokenRefreshResolvers;
            tokenRefreshResolvers = [];
            try {
                if (!deps.isGenerating?.()) await refreshTokenCounterNow();
            } finally {
                resolvers.forEach((r) => r());
            }
        }, 120);
    });
}

async function refreshTokenCounterNow() {
    const charFile = deps.getPreviewCharacterFile?.() || null;
    const groupId = deps.getActiveGroupId?.() || null;
    const chatFile = deps.getActiveChatFile?.() || null;
    try {
        const stats = await invoke('count_prompt_tokens', {
            characterFile: groupId ? null : charFile,
            groupId,
            chatFile,
        });
        lastPromptStats = stats;
        const liveTrace = getLiveContextTrace();

        // 1) Isolated Model Pill (Icon + hover name)
        const modelIconEl = document.getElementById('rt-model-icon');
        const modelNameEl = document.getElementById('rt-model-name-slide');
        const modelPill = document.getElementById('rt-model-pill');
        deps.warmModelLineageIcons?.();
        if (modelIconEl) modelIconEl.innerHTML = getProviderIconSvg(stats.provider, stats.model);
        if (modelNameEl) modelNameEl.textContent = stats.model || 'No model';
        if (modelPill) {
            modelPill.title = `${stats.model || 'No model'} (${stats.provider || 'API'} · ${stats.mode}) — Click for API Connections`;
        }

        // 2) Active Lorebooks Indicator + Hover Card
        const loreBooks = Array.isArray(stats.active_lorebooks) ? stats.active_lorebooks : [];
        const loreInd = document.getElementById('rt-lore-indicator');
        const loreIconEl = document.getElementById('rt-lore-icon');
        const loreBadgeEl = document.getElementById('rt-lore-badge');
        const lorePop = document.getElementById('rt-lore-popover');
        if (loreIconEl) loreIconEl.innerHTML = UI_ICONS.lorebook;
        if (loreInd) {
            loreInd.classList.toggle('rt-lore-active', loreBooks.length > 0);
            loreInd.classList.toggle('rt-lore-idle', loreBooks.length === 0);
        }
        if (loreBadgeEl) {
            loreBadgeEl.textContent = String(loreBooks.length);
            loreBadgeEl.classList.toggle('hidden', loreBooks.length === 0);
        }
        if (lorePop) {
            const activeChar = deps.getActiveChar?.();
            const transcript = deps.getActiveTranscript?.();
            const allWorlds = deps.getWorlds?.() || [];
            const isSingleCharChat = Boolean(charFile && chatFile && !groupId && activeChar);

            if (isSingleCharChat) {
                const meta = transcript?.header?.chat_metadata || {};
                const disableCharLore = Boolean(meta.disable_char_lorebook);
                const chatLorebooks = Array.isArray(meta.chat_lorebooks) ? meta.chat_lorebooks : [];
                const globalWorlds = allWorlds.filter(w => w.enabled);
                const perChatWorlds = allWorlds.filter(w => !w.enabled);

                let html = `<div class="rt-hc-title">📖 In-Chat Lorebooks (${loreBooks.length})</div>`;
                if (activeChar.has_lorebook) {
                    html += `
                        <div class="rt-lore-sec-title">Character Card</div>
                        <div class="rt-lore-toggle-list">
                            <label class="rt-lore-toggle-row">
                                <input type="checkbox" id="rt-lore-toggle-card" ${!disableCharLore ? 'checked' : ''} />
                                <span class="rt-lore-toggle-name">${deps.esc(activeChar.name)}</span>
                                <span class="rt-lore-tag">Card</span>
                            </label>
                        </div>`;
                }
                if (perChatWorlds.length) {
                    html += `<div class="rt-lore-sec-title">Per-Chat Lorebooks</div><div class="rt-lore-toggle-list">`;
                    html += perChatWorlds.map(w => `
                        <label class="rt-lore-toggle-row">
                            <input type="checkbox" class="rt-lore-toggle-chat" data-file="${deps.esc(w.file_name)}" ${chatLorebooks.includes(w.file_name) ? 'checked' : ''} />
                            <span class="rt-lore-toggle-name">${deps.esc(w.name || w.file_name)}</span>
                            <span class="rt-lore-tag">Chat</span>
                        </label>`).join('');
                    html += `</div>`;
                }
                if (globalWorlds.length) {
                    html += `<div class="rt-lore-sec-title">Global Lorebooks</div><div class="rt-lore-toggle-list">`;
                    html += globalWorlds.map(w => `
                        <div class="rt-lore-toggle-row" style="cursor:default;opacity:0.85">
                            <span class="rt-lore-dot"></span>
                            <span class="rt-lore-toggle-name">${deps.esc(w.name || w.file_name)}</span>
                            <span class="rt-lore-tag rt-lore-tag-global">Global</span>
                        </div>`).join('');
                    html += `</div>`;
                }
                if (!activeChar.has_lorebook && !allWorlds.length) {
                    html += `<div class="rt-hc-muted">No lorebooks available.</div>`;
                }
                html += loreFootHtml(stats, liveTrace, loreBooks);
                lorePop.innerHTML = html;
                wireContextModeLinks(lorePop);

                const syncLorePrefs = async () => {
                    const cardChk = document.getElementById('rt-lore-toggle-card');
                    const nextDisableCard = cardChk ? !cardChk.checked : disableCharLore;
                    const nextChatBooks = [...lorePop.querySelectorAll('.rt-lore-toggle-chat:checked')]
                        .map(el => el.dataset.file)
                        .filter(Boolean);
                    try {
                        const updated = await invoke('set_chat_lorebook_prefs', {
                            characterFile: charFile,
                            chatFile,
                            disableCharLorebook: nextDisableCard,
                            chatLorebooks: nextChatBooks,
                        });
                        deps.setActiveTranscript?.(updated);
                        await refreshTokenCounter();
                    } catch (err) {
                        deps.showToast?.(`Lorebook toggle failed: ${err}`, true);
                    }
                };
                document.getElementById('rt-lore-toggle-card')?.addEventListener('change', syncLorePrefs);
                lorePop.querySelectorAll('.rt-lore-toggle-chat').forEach(chk => {
                    chk.addEventListener('change', syncLorePrefs);
                });
            } else {
                lorePop.innerHTML = loreBooks.length
                    ? `<div class="rt-hc-title">📖 Active Lorebooks (${loreBooks.length})</div>
                       <ul class="rt-lore-list">${loreBooks.map(name => `<li><span class="rt-lore-dot"></span><span>${deps.esc(name)}</span></li>`).join('')}</ul>
                       ${loreFootHtml(stats, liveTrace, loreBooks)}`
                    : `<div class="rt-hc-title">📖 Lorebooks</div><div class="rt-hc-muted">No active lorebooks in this session.</div>${loreFootHtml(stats, liveTrace, loreBooks)}`;
                wireContextModeLinks(lorePop);
            }
        }

        // 3) Memory Pill + Rich Context Breakdown Tooltip
        const pill = document.getElementById('rt-token-pill');
        const maxCtx = Math.max(1, Number(stats.max_context_tokens || 4096));
        const totalTok = Number(stats.prompt_tokens || 0);
        const pct = Math.min(100, Math.round((totalTok / maxCtx) * 100));
        if (pill) {
            pill.textContent = `${totalTok.toLocaleString()} / ${maxCtx.toLocaleString()} tok`;
        }
        const tokPop = document.getElementById('rt-token-popover');
        if (tokPop) {
            const baseTok = Number(stats.base_profile_tokens || 0);
            const genTok = Number(stats.gen_prompts_tokens || 0);
            const charTok = Number(stats.character_tokens || 0);
            const liveLore = liveTrace ? liveTrace.trace : null;
            const loreTok = liveLore ? liveLore.usedTokens : Number(stats.lorebook_tokens || 0);
            const loreSmall = liveLore
                ? `last reply · ${liveLore.lore.length} entries${liveLore.hasBudget ? ` · cap ${liveLore.budgetTokens.toLocaleString()}` : ''}`
                : `${loreBooks.length} active`;
            const memTok = Number(stats.memory_tokens || 0);
            const sumTok = Number(stats.summary_tokens || 0);
            const qmTok = Number(stats.quick_memory_tokens || 0);
            const histTok = Number(stats.history_tokens || 0);
            const denom = Math.max(1, totalTok);
            const segPct = (n) => ((n / denom) * 100).toFixed(1);
            const profileName = stats.guidance_profile === 'sillytavern-legacy'
                ? 'SillyTavern-Legacy'
                : 'Rusty-Tavern-Guidance';
            const matchesActiveModel = lastUsageStats && lastUsageStats.model === stats.model;
            const lastLine = matchesActiveModel
                ? `<div class="rt-hc-foot">Last reply API usage: <strong>${lastUsageStats.estimated ? '~' : ''}${lastUsageStats.prompt_tokens} in + ${lastUsageStats.completion_tokens} out</strong></div>`
                : '';

            tokPop.innerHTML = `
                <div class="rt-hc-head-row">
                    <div>
                        <div class="rt-hc-title">Context Window Breakdown</div>
                        <div class="rt-hc-sub">${deps.esc(stats.mode)} · <span>${deps.esc(profileName)}</span></div>
                    </div>
                    <span class="rt-hc-pct ${pct > 88 ? 'rt-hc-warn' : ''}">${pct}%</span>
                </div>
                <div class="rt-tok-meter" title="${totalTok.toLocaleString()} / ${maxCtx.toLocaleString()} tokens">
                    <span class="rt-seg-base" style="width:${segPct(baseTok)}%"></span>
                    <span class="rt-seg-gen" style="width:${segPct(genTok)}%"></span>
                    <span class="rt-seg-char" style="width:${segPct(charTok)}%"></span>
                    <span class="rt-seg-lore" style="width:${segPct(loreTok)}%"></span>
                    <span class="rt-seg-mem" style="width:${segPct(memTok)}%"></span>
                    <span class="rt-seg-hist" style="width:${segPct(histTok)}%"></span>
                </div>
                <div class="rt-tok-grid">
                    <div class="rt-tok-row">
                        <span class="rt-tok-k"><i class="rt-dot rt-seg-base"></i>Base Profile <small>(${deps.esc(profileName)})</small></span>
                        <strong>${baseTok.toLocaleString()} tok</strong>
                    </div>
                    <div class="rt-tok-row">
                        <span class="rt-tok-k"><i class="rt-dot rt-seg-gen"></i>Gen Settings Prompts</span>
                        <strong>${genTok.toLocaleString()} tok</strong>
                    </div>
                    <div class="rt-tok-row">
                        <span class="rt-tok-k"><i class="rt-dot rt-seg-char"></i>Character &amp; Persona</span>
                        <strong>${charTok.toLocaleString()} tok</strong>
                    </div>
                    <div class="rt-tok-row">
                        <span class="rt-tok-k"><i class="rt-dot rt-seg-lore"></i>Lorebooks <small>(${loreSmall})</small></span>
                        <strong>${loreTok.toLocaleString()} tok</strong>
                    </div>
                    <div class="rt-tok-row">
                        <span class="rt-tok-k"><i class="rt-dot rt-seg-mem"></i>Memories <small>(Sum ${sumTok} · Quick ${qmTok})</small></span>
                        <strong>${memTok.toLocaleString()} tok</strong>
                    </div>
                    <div class="rt-tok-row">
                        <span class="rt-tok-k"><i class="rt-dot rt-seg-hist"></i>Chat Messages <small>(${stats.active_msg_count ?? 0} active · ${stats.hidden_msg_count ?? 0} 👻)</small></span>
                        <strong>${histTok.toLocaleString()} tok</strong>
                    </div>
                </div>
                <div class="rt-hc-foot rt-hc-foot-split">
                    <span>Total Prompt: <strong>${totalTok.toLocaleString()}</strong></span>
                    <span>Max Ctx: <strong>${maxCtx.toLocaleString()}</strong> · Max Out: <strong>${stats.max_response_tokens}</strong></span>
                </div>
                ${lastLine}
                ${renderLoreModeNote(deps.getFormatting?.()?.lore_mode, { id: 'token-popover' })}
            `;
            wireContextModeLinks(tokPop);
        }
        renderChatPresetPrompts();
    } catch { /* ignore when state not ready */ }
}

function estimateLocalTokens(text) {
    const len = String(text || '').length;
    return len === 0 ? 0 : Math.ceil(len / 4) + 2;
}

export function extractChatPromptsFromPreset(payload) {
    const prompts = Array.isArray(payload?.prompts) ? payload.prompts : [];
    if (!prompts.length) return [];
    const byId = new Map(prompts.map(p => [p.identifier, p]));
    const orders = Array.isArray(payload?.prompt_order) ? payload.prompt_order : [];
    const chosenOrder =
        orders.find(o => o.character_id === 100001)?.order ||
        orders[orders.length - 1]?.order ||
        null;

    const result = [];
    const seen = new Set();
    let seenChatHistory = false;

    const pushPromptEntry = (def, enabledOverride = null) => {
        if (!def?.identifier || seen.has(def.identifier)) return;
        seen.add(def.identifier);
        const isMarker = Boolean(def.marker);
        const postHistory = seenChatHistory || def.identifier === 'jailbreak' || Boolean(def.post_history);
        result.push({
            identifier: def.identifier,
            name: def.name || def.identifier,
            role: def.role || 'system',
            content: isMarker ? '' : (def.content || ''),
            enabled: enabledOverride !== null ? enabledOverride : (def.enabled !== false),
            post_history: def.identifier === 'chatHistory' ? false : postHistory,
            marker: isMarker,
            injection_position: Number(def.injection_position ?? 0) || 0,
            injection_depth: Number(def.injection_depth ?? 4),
        });
    };

    if (Array.isArray(chosenOrder)) {
        for (const item of chosenOrder) {
            if (!item?.identifier) continue;
            const def = byId.get(item.identifier) || {
                identifier: item.identifier,
                name: item.identifier,
                marker: item.identifier === 'chatHistory',
                role: 'system',
                content: '',
            };
            pushPromptEntry(def, item.enabled !== false);
            if (item.identifier === 'chatHistory') {
                seenChatHistory = true;
            }
        }
    }

    for (const def of prompts) {
        pushPromptEntry(def, null);
    }
    return result;
}

export function applyChatPresetSettings(fmt, payload) {
    if (!fmt.chat_settings || typeof fmt.chat_settings !== 'object') fmt.chat_settings = {};
    const cs = fmt.chat_settings;
    if (typeof payload.max_context_unlocked === 'boolean') cs.unlocked_context = payload.max_context_unlocked;
    if (typeof payload.names_behavior === 'number') cs.names_behavior = payload.names_behavior;
    if (typeof payload.continue_postfix === 'string') cs.continue_postfix = payload.continue_postfix;
    if (typeof payload.continue_prefill === 'boolean') cs.continue_prefill = payload.continue_prefill;
    if (typeof payload.squash_system_messages === 'boolean') cs.squash_system_messages = payload.squash_system_messages;
    if (typeof payload.request_model_reasoning === 'boolean') cs.request_model_reasoning = payload.request_model_reasoning;
    if (typeof payload.reasoning_effort === 'string') cs.reasoning_effort = payload.reasoning_effort;
    if (typeof payload.impersonation_prompt === 'string') cs.impersonation_prompt = payload.impersonation_prompt;
    if (typeof payload.new_chat_prompt === 'string') cs.new_chat_prompt = payload.new_chat_prompt;
    if (typeof payload.continue_nudge_prompt === 'string') cs.continue_nudge_prompt = payload.continue_nudge_prompt;
    if (typeof payload.group_nudge_prompt === 'string') cs.group_nudge_prompt = payload.group_nudge_prompt;
    if (typeof payload.assistant_prefill === 'string') cs.assistant_prefill = payload.assistant_prefill;
}

function openPromptEditorModal(idx) {
    const fmt = deps.getFormatting?.();
    const item = fmt?.chat_prompts?.[idx];
    if (!item) return;

    deps.showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin:0 0 12px">${item.marker ? '📌 Prompt Marker' : '✎ Edit Prompt'}</h3>
            <div class="rt-form-stack">
                <label class="ccm-form-label">Name
                    <input type="text" id="rt-pe-name" class="ccm-field-input" value="${deps.esc(item.name || item.identifier)}" />
                </label>
                <div class="ccm-per-options-grid">
                    <label class="ccm-form-label">Role
                        <select id="rt-pe-role" class="ccm-field-input" ${item.marker ? 'disabled' : ''}>
                            <option value="system" ${item.role === 'system' ? 'selected' : ''}>System</option>
                            <option value="user" ${item.role === 'user' ? 'selected' : ''}>User</option>
                            <option value="assistant" ${item.role === 'assistant' ? 'selected' : ''}>Assistant</option>
                        </select>
                    </label>
                    <label class="ccm-form-label">Position
                        <select id="rt-pe-pos" class="ccm-field-input" ${item.marker ? 'disabled' : ''}>
                            <option value="0" ${Number(item.injection_position || 0) === 0 ? 'selected' : ''}>Relative</option>
                            <option value="1" ${Number(item.injection_position || 0) === 1 ? 'selected' : ''}>In-chat @ Depth</option>
                        </select>
                    </label>
                </div>
                <div class="ccm-per-options-grid">
                    <label class="ccm-form-label">Depth
                        <input type="number" id="rt-pe-depth" class="ccm-field-input" min="0" max="999" value="${Number(item.injection_depth ?? 4)}" ${item.marker ? 'disabled' : ''} />
                    </label>
                    <label class="rt-check-row" style="align-self:end;padding-bottom:8px">
                        <input type="checkbox" id="rt-pe-enabled" ${item.enabled ? 'checked' : ''} />
                        <span>Enabled</span>
                    </label>
                </div>
                ${item.marker ? '' : `
                <label class="ccm-form-label">Prompt (<span id="rt-pe-tok">${estimateLocalTokens(item.content)}</span> tok)
                    <textarea id="rt-pe-content" class="ccm-field-edit rt-af-code" rows="8">${deps.esc(item.content || '')}</textarea>
                </label>`}
            </div>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-pe-save" class="ccm-btn-primary">Save</button>
                <button type="button" id="rt-pe-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `, true);

    const contentEl = document.getElementById('rt-pe-content');
    const tokEl = document.getElementById('rt-pe-tok');
    contentEl?.addEventListener('input', () => {
        if (tokEl) tokEl.textContent = String(estimateLocalTokens(contentEl.value));
    });
    document.getElementById('rt-pe-cancel')?.addEventListener('click', deps.closeDialog);
    document.getElementById('rt-pe-save')?.addEventListener('click', async () => {
        item.name = document.getElementById('rt-pe-name')?.value.trim() || item.name;
        item.enabled = Boolean(document.getElementById('rt-pe-enabled')?.checked);
        if (!item.marker) {
            item.role = document.getElementById('rt-pe-role')?.value || 'system';
            item.injection_position = parseInt(document.getElementById('rt-pe-pos')?.value, 10) || 0;
            item.injection_depth = Math.max(0, parseInt(document.getElementById('rt-pe-depth')?.value, 10) || 0);
            item.content = contentEl?.value ?? '';
        }
        deps.closeDialog();
        await invoke('save_formatting', { formatting: fmt });
        renderChatPresetPrompts();
        await refreshTokenCounter();
    });
}

function renderChatPresetPrompts() {
    const listEl = document.getElementById('gen-chat-prompts-list');
    const totalEl = document.getElementById('gen-prompts-total-tok');
    const fmt = deps.getFormatting?.();
    if (!listEl || !fmt) return;

    const items = Array.isArray(fmt.chat_prompts) ? fmt.chat_prompts : [];
    const entryMap = lastPromptStats?.entry_tokens || {};
    const q = promptFilterText.trim().toLowerCase();

    let totalPromptTok = 0;
    const rows = [];

    items.forEach((p, idx) => {
        const computedTok = typeof entryMap[p.identifier] === 'number'
            ? entryMap[p.identifier]
            : (p.enabled && !p.marker ? estimateLocalTokens(p.content) : 0);
        if (p.enabled) totalPromptTok += computedTok;

        if (q && !(p.name || p.identifier).toLowerCase().includes(q) && !(p.content || '').toLowerCase().includes(q)) {
            return;
        }
        const isSeparator = !p.marker && /^=+/.test((p.name || '').trim()) && !(p.content || '').trim();
        const typeIcon = p.marker ? '📌' : (p.identifier === 'main' ? '📄' : '*');
        const tokText = p.enabled && computedTok > 0 ? String(computedTok) : '-';
        const rowClass = [
            'rt-pt-row',
            p.enabled ? '' : 'rt-pt-disabled',
            p.marker ? 'rt-pt-marker' : '',
            isSeparator ? 'rt-pt-sep' : '',
        ].filter(Boolean).join(' ');

        rows.push(`
            <div class="${rowClass}" data-idx="${idx}">
                <span class="rt-pt-type" title="${p.marker ? 'Marker' : deps.esc(p.role || 'system')}">${typeIcon}</span>
                <button type="button" class="rt-pt-name rt-pt-edit" data-idx="${idx}" title="${deps.esc(p.name || p.identifier)}">${deps.esc(p.name || p.identifier)}</button>
                <span class="rt-pt-actions">
                    ${p.marker ? '' : `<button type="button" class="rt-pt-icon-btn rt-pt-del" data-idx="${idx}" title="Delete prompt">✕</button>`}
                    <button type="button" class="rt-pt-icon-btn rt-pt-edit" data-idx="${idx}" title="Edit prompt">✎</button>
                    <label class="rt-switch" title="${p.enabled ? 'Enabled' : 'Disabled'}">
                        <input type="checkbox" class="rt-prompt-enable" data-idx="${idx}" ${p.enabled ? 'checked' : ''} />
                        <span class="rt-switch-track"></span>
                    </label>
                </span>
                <span class="rt-pt-tok">${tokText}</span>
            </div>
        `);
    });

    if (totalEl) {
        totalEl.textContent = String(lastPromptStats?.prompt_tokens ?? totalPromptTok);
    }

    if (!items.length) {
        listEl.innerHTML = '<div class="ccm-muted" style="font-size:0.78rem;padding:10px;text-align:center">No prompts in preset</div>';
        return;
    }
    if (!rows.length) {
        listEl.innerHTML = '<div class="ccm-muted" style="font-size:0.78rem;padding:10px;text-align:center">No matching prompts</div>';
        return;
    }

    listEl.innerHTML = rows.join('');

    listEl.querySelectorAll('.rt-prompt-enable').forEach(cb => {
        cb.addEventListener('change', async () => {
            const idx = Number(cb.dataset.idx);
            if (fmt.chat_prompts?.[idx]) {
                fmt.chat_prompts[idx].enabled = cb.checked;
                await invoke('save_formatting', { formatting: fmt });
                renderChatPresetPrompts();
                await refreshTokenCounter();
            }
        });
    });
    listEl.querySelectorAll('.rt-pt-edit').forEach(btn => {
        btn.addEventListener('click', () => openPromptEditorModal(Number(btn.dataset.idx)));
    });
    listEl.querySelectorAll('.rt-pt-del').forEach(btn => {
        btn.addEventListener('click', async () => {
            const idx = Number(btn.dataset.idx);
            fmt.chat_prompts.splice(idx, 1);
            await invoke('save_formatting', { formatting: fmt });
            renderChatPresetPrompts();
            await refreshTokenCounter();
        });
    });
}

function setPairVal(rangeId, numId, v) {
    const numEl = document.getElementById(numId);
    const rngEl = document.getElementById(rangeId);
    if (numEl) numEl.value = v ?? '';
    if (rngEl && v !== undefined && v !== null) {
        const n = Number(v);
        if (Number.isFinite(n)) {
            rngEl.value = String(Math.min(Number(rngEl.max || n), Math.max(Number(rngEl.min || n), n)));
        }
    }
}

function numOr(val, fallback) {
    const n = parseFloat(val);
    return Number.isFinite(n) ? n : fallback;
}

function intOr(val, fallback) {
    const n = parseInt(val, 10);
    return Number.isFinite(n) ? n : fallback;
}

export function syncPanelsFromState() {
    const s = deps.getSettings();
    const prefs = deps.getPrefs();
    const fmt = deps.getFormatting?.();

    if (s) {
        setVal('api-provider', s.api_provider);
        setVal('api-endpoint', s.api_endpoint);
        setVal('api-model', s.model);
        setVal('gen-ctx', String(s.max_context_tokens || 4096));
        setVal('gen-max', String(s.max_tokens || 512));
        setChk('rt-opt-hf-lineage', Boolean(s.hf_lineage_lookup));
        deps.warmModelLineageIcons?.();
        setVal('rt-quick-limit',String(prefs?.quick_swap_limit || 3));
        setVal('rt-opt-theme', s.theme || 'midnight');
    }

    if (fmt) {
        const samp = fmt.sampler || {};
        const cs = fmt.chat_settings || {};
        const temp = s?.temperature ?? samp.temp ?? 0.8;
        setChk('gen-unlocked-ctx', cs.unlocked_context);
        setPairVal('gen-temp-range', 'gen-temp', String(temp));
        setVal('gen-topp', String(samp.top_p ?? 0.95));
        setVal('gen-minp', String(samp.min_p ?? 0.05));
        setVal('gen-topk', String(samp.top_k ?? 0));
        setVal('gen-rep', String(samp.rep_pen ?? 1.1));
        setVal('gen-reprange', String(samp.rep_pen_range ?? 0));
        setVal('gen-freq', String(samp.freq_pen ?? 0));
        setVal('gen-pres', String(samp.presence_pen ?? 0));
        setVal('gen-typp', String(samp.typical_p ?? 1));
        setVal('gen-miro-mode', String(samp.mirostat_mode ?? 0));
        setVal('gen-miro-tau', String(samp.mirostat_tau ?? 5));
        setVal('gen-miro-eta', String(samp.mirostat_eta ?? 0.1));
        setChk('gen-dosample', samp.do_sample !== false);
        setChk('gen-baneos', samp.ban_eos_token);
        setChk('gen-skipspecial', samp.skip_special_tokens !== false);
        setChk('gen-stream', samp.streaming !== false);
        setChk('api-text-completion', fmt.use_text_completion);
        setVal('wi-scan-depth', String(fmt.lorebook_scan_depth ?? 6));
        setVal('wi-token-budget', String(fmt.lorebook_budget_tokens ?? 800));
        setChk('wi-recursive', fmt.lorebook_recursive !== false);
        setChk('wi-rag-enabled', Boolean(fmt.rag_enabled));
        setVal('wi-rag-topk', String(fmt.rag_top_k ?? 3));
        setVal('wi-rag-minscore', String(fmt.rag_min_score ?? 0.15));

        // Chat Completion behavior & Utility prompts
        setVal('gen-cc-names', String(cs.names_behavior ?? 0));
        setVal('gen-cc-imp', cs.impersonation_prompt ?? '');
        setVal('gen-cc-newchat', cs.new_chat_prompt ?? '');
        setVal('gen-cc-contnudge', cs.continue_nudge_prompt ?? '');
        setVal('gen-cc-groupnudge', cs.group_nudge_prompt ?? '');
        setVal('gen-cc-prefill', cs.assistant_prefill ?? '');
        setChk('gen-cc-cont-prefill', cs.continue_prefill);
        setChk('gen-cc-squash', cs.squash_system_messages);
        setChk('gen-cc-reason', cs.request_model_reasoning);
        setVal('gen-cc-effort', cs.reasoning_effort || 'auto');
        const postfixVal = cs.continue_postfix ?? ' ';
        document.querySelectorAll('input[name="gen-cc-postfix"]').forEach(r => {
            const decoded = r.value === '\\n' ? '\n' : (r.value === '\\n\\n' ? '\n\n' : r.value);
            r.checked = decoded === postfixVal;
        });

        renderChatPresetPrompts();

        // Context Template
        const ctx = fmt.context || {};
        setVal('af-ctx-story', ctx.story_string);
        setVal('af-ctx-pos', String(ctx.story_string_position ?? 0));
        setVal('af-ctx-role', String(ctx.story_string_role ?? 0));
        setVal('af-ctx-depth', String(ctx.story_string_depth ?? 1));
        setVal('af-ctx-ex-sep', ctx.example_separator);
        setVal('af-ctx-chat-start', ctx.chat_start);
        setChk('af-ctx-force-name2', ctx.always_force_name2);
        setChk('af-ctx-single-line', ctx.single_line);
        setChk('af-collapse-nl', fmt.collapse_newlines);
        setChk('af-trim-spaces', fmt.trim_spaces);
        setChk('af-ctx-trim-sent', ctx.trim_sentences);
        setChk('af-ctx-use-stops', ctx.use_stop_strings);
        setChk('af-ctx-name-stops', ctx.names_as_stop_strings);

        // Instruct Template
        const inst = fmt.instruct || {};
        const bindBtn = document.getElementById('af-inst-bind');
        if (bindBtn) {
            const bound = Boolean(fmt.instruct_bind_to_context);
            bindBtn.classList.toggle('ccm-toggle-on', bound);
            bindBtn.setAttribute('aria-pressed', String(bound));
            bindBtn.textContent = bound ? '🔗 Bind: ON' : '🔗 Bind: OFF';
        }
        const instBtn = document.getElementById('af-inst-enabled');
        if (instBtn) {
            const on = Boolean(fmt.instruct_enabled);
            instBtn.classList.toggle('ccm-toggle-on', on);
            instBtn.setAttribute('aria-pressed', String(on));
            instBtn.textContent = on ? '⏻ Instruct: ON' : '⏻ Instruct: OFF';
        }
        setVal('af-inst-regex', inst.activation_regex);
        setChk('af-inst-wrap', inst.wrap);
        setChk('af-inst-macro', inst.macro);
        setChk('af-inst-seq-stops', inst.sequences_as_stop_strings);
        setChk('af-inst-skip-ex', inst.skip_examples);
        setVal('af-inst-names', inst.names_behavior || 'force');
        setVal('af-inst-story-pre', inst.story_string_prefix);
        setVal('af-inst-story-suf', inst.story_string_suffix);
        setVal('af-inst-in-seq', inst.input_sequence);
        setVal('af-inst-in-suf', inst.input_suffix);
        setVal('af-inst-out-seq', inst.output_sequence);
        setVal('af-inst-out-suf', inst.output_suffix);
        setVal('af-inst-sys-seq', inst.system_sequence);
        setVal('af-inst-sys-suf', inst.system_suffix);
        setChk('af-inst-sys-same', inst.system_same_as_user);
        setVal('af-inst-first-out', inst.first_output_sequence);
        setVal('af-inst-last-out', inst.last_output_sequence);
        setVal('af-inst-first-in', inst.first_input_sequence);
        setVal('af-inst-last-in', inst.last_input_sequence);
        setVal('af-inst-last-sys', inst.last_system_sequence);
        setVal('af-inst-stop', inst.stop_sequence);
        setVal('af-inst-align', inst.user_alignment_message);

        // System Prompt, Stop Strings, Reasoning
        const sysp = fmt.sysprompt || {};
        const sysBtn = document.getElementById('af-sys-enabled');
        if (sysBtn) {
            const on = Boolean(fmt.sysprompt_enabled);
            sysBtn.classList.toggle('ccm-toggle-on', on);
            sysBtn.setAttribute('aria-pressed', String(on));
            sysBtn.textContent = on ? '⏻ Active: ON' : '⏻ Active: OFF';
        }
        setVal('af-sys-content', sysp.content);
        setVal('af-sys-post', sysp.post_history);
        setVal('af-custom-stops', fmt.custom_stopping_strings || '[]');
        setChk('af-custom-stops-macro', fmt.custom_stopping_strings_macro !== false);
        setVal('af-tokenizer', String(fmt.tokenizer ?? 99));
        setVal('af-token-pad', String(fmt.token_padding ?? 0));

        const modeHost = document.getElementById('wi-lore-mode');
        if (modeHost) modeHost.innerHTML = renderLoreModeSelector(fmt.lore_mode);
        setVal('wi-semantic-cap', String(fmt.semantic_cap ?? 3));
        setVal('wi-semantic-min-score', String(fmt.semantic_min_score ?? 0.35));
        setChk('wi-shorten-repeats', Boolean(fmt.shorten_repeats));
        const modeHint = document.getElementById('rt-opt-lore-mode-hint');
        if (modeHint) {
            const mode = normalizeLoreMode(fmt.lore_mode);
            modeHint.textContent = `${modeLabel(mode)} — ${modeDescription(mode)}`;
        }

        const rsn = fmt.reasoning || {};
        setChk('af-rsn-parse', fmt.reasoning_auto_parse);
        setChk('af-rsn-expand', fmt.reasoning_auto_expand);
        setChk('af-rsn-hidden', fmt.reasoning_show_hidden);
        setChk('af-rsn-prompts', fmt.reasoning_add_to_prompts);
        setVal('af-rsn-pre', rsn.prefix);
        setVal('af-rsn-suf', rsn.suffix);

        const gMode = fmt.prompt_guidance_mode === 'sillytavern-legacy' ? 'sillytavern-legacy' : 'rusty-guidance';
        setVal('rt-opt-guidance-mode', gMode);
        setVal('rt-style', fmt.narrative_style || '');
        setChk('rt-anti-parrot', fmt.anti_parrot!==false);
        setChk('rt-anti-slop', fmt.anti_slop!==false);
        setVal('rt-custom-style', fmt.custom_style || '');
        document.getElementById('rt-custom-style').hidden = fmt.narrative_style !== 'custom';
    }

    if (prefs) {
        setVal('ccm-opt-sidebar-pos', prefs.sidebar_position || 'left');
        setChk('ccm-opt-autohide-sidebar', prefs.auto_hide_sidebar);
        setChk('rt-opt-fullscreen', Boolean(prefs.fullscreen_mode));
        setChk('rt-opt-side-characters', prefs.show_side_characters !== false);
        setChk('rt-opt-show-clock', prefs.show_clock !== false);
        setChk('rt-opt-clock-24h', Boolean(prefs.clock_24h));
        setChk('ccm-opt-desc', prefs.show_desc);
        setChk('ccm-opt-overlay', prefs.overlay_style);
        setVal('ccm-opt-columns', String(prefs.columns || 4));
        setVal('ccm-opt-sort', prefs.sort || 'az');
        setVal('ccm-opt-dc-mode', prefs.dialogue_color_mode || 'auto');
        setVal('ccm-opt-dc-target', String(prefs.dialogue_color_target ?? 1));

        const dim = Number(prefs.bg_dim ?? 35);
        const blur = Number(prefs.bg_blur ?? 0);
        setVal('rt-opt-bg-dim', String(dim));
        setVal('rt-opt-bg-blur', String(blur));
        const dimLbl = document.getElementById('rt-opt-bg-dim-val');
        const blurLbl = document.getElementById('rt-opt-bg-blur-val');
        if (dimLbl) dimLbl.textContent = `${dim}%`;
        if (blurLbl) blurLbl.textContent = `${blur} px`;

        setChk('rt-opt-feat-attach', prefs.enable_attach_image !== false);
        setChk('rt-opt-feat-imggen', prefs.enable_image_gen !== false);
        setChk('rt-opt-feat-tts', prefs.enable_tts !== false);
        const autoTurns = Math.max(1, Math.min(100, Number(prefs.auto_mode_turns ?? 5)));
        setVal('rt-opt-auto-turns', String(autoTurns));
        setVal('rt-auto-turns-inp', String(autoTurns));

        const ttsProv = prefs.tts_provider || 'browser';
        setVal('rt-opt-tts-provider', ttsProv);
        setVal('rt-opt-tts-endpoint', prefs.tts_endpoint || '');
        refreshTtsVoiceOptions?.();
        setVal('rt-opt-tts-voice', prefs.tts_voice ?? '');
        const rate = Number(prefs.tts_rate ?? 1.0);
        setVal('rt-opt-tts-rate', String(rate));
        const rateLbl = document.getElementById('rt-opt-tts-rate-val');
        if (rateLbl) rateLbl.textContent = `${rate.toFixed(2)}x`;
        setChk('rt-opt-tts-auto', Boolean(prefs.tts_auto_play));
        document.getElementById('rt-tts-ep-row')?.classList.toggle('hidden', ttsProv !== 'api');

        setChk('rt-opt-notify-unfocused', prefs.notify_only_unfocused !== false);
        populateNotificationSoundSelect(prefs.notification_sound);
        const vol = Number(prefs.notification_volume ?? 80);
        setVal('rt-opt-notify-vol', String(vol));
        const volValEl = document.getElementById('rt-opt-notify-vol-val');
        if (volValEl) volValEl.textContent = `${vol}%`;
        const staticBtn = document.getElementById('ccm-opt-dc-static');
        if (staticBtn) {
            const hex = prefs.dialogue_static_color || '#e18a24';
            staticBtn.style.backgroundColor = hex;
            staticBtn.dataset.hex = hex;
        }
        const hlBtn = document.getElementById('rt-opt-hl-color');
        if (hlBtn) {
            const hlHex = prefs.highlight_color || '#f5c55a';
            hlBtn.style.backgroundColor = hlHex;
            hlBtn.dataset.hex = hlHex;
        }
        const ghostOp = Math.max(5, Math.min(75, Number(prefs.memory_ghost_opacity ?? 14)));
        setVal('rt-opt-mem-opacity', String(ghostOp));
        const memOpLbl = document.getElementById('rt-opt-mem-opacity-val');
        if (memOpLbl) memOpLbl.textContent = `${ghostOp}%`;
        document.documentElement.style.setProperty('--rt-qm-ghost-opacity', (ghostOp / 100).toFixed(2));
    }
    syncChatCompletionLock();
}

function populateNotificationSoundSelect(selectedId) {
    const sel = document.getElementById('rt-opt-notify-sound');
    if (!sel) return;
    const custom = getCustomNotificationSound();
    sel.replaceChildren(new Option('None (Muted)', 'none'));
    for (const id of notificationSounds) {
        sel.add(new Option(id[0].toUpperCase() + id.slice(1), id));
    }
    if (custom?.data) {
        sel.add(new Option(`Custom: ${custom.name}`, 'custom'));
    }
    sel.value = selectedId === 'custom' && !custom?.data ? 'none' : resolveNotificationSound(selectedId);
}

function updateApiKeyMaskPill() {
    const pill = document.getElementById('api-key-mask-pill');
    const keyEl = document.getElementById('api-key');
    const prov = document.getElementById('api-provider')?.value;
    if (!pill || !keyEl) return;
    let clean = keyEl.value.trim().replace(/^["']|["']$/g, '').trim();
    if (/^bearer\s+/i.test(clean)) clean = clean.replace(/^bearer\s+/i, '').trim();
    if (!clean) {
        pill.textContent = 'Key: none';
        pill.classList.remove('rt-pill-ok', 'rt-pill-err');
    } else if (prov === 'deepseek' && clean.length === 32 && !clean.startsWith('sk-')) {
        const tail = `****${clean.slice(-4)}`;
        pill.textContent = `Key: ${tail} (missing sk-?)`;
        pill.classList.remove('rt-pill-ok');
        pill.classList.add('rt-pill-err');
    } else {
        const tail = clean.length > 4 ? `****${clean.slice(-4)}` : '****';
        pill.textContent = `Key: ${tail} (${clean.length})`;
        pill.classList.remove('rt-pill-err');
        pill.classList.add('rt-pill-ok');
    }
}

export async function refreshMachineSecretsInfo() {
    // Secrets isolation path panel removed from API drawer.
}

export function syncChatCompletionLock() {
    const s = deps.getSettings?.();
    const fmt = deps.getFormatting?.();
    const provEl = document.getElementById('api-provider');
    const textCompEl = document.getElementById('api-text-completion');
    const provider = provEl?.value || s?.api_provider || 'openai-compatible';
    const support = document.getElementById('sampling-support');
    if (support) support.textContent = provider === 'featherless'
        ? 'Top K 0 uses the server default. Min P 0 disables filtering.'
        : 'Available controls depend on the provider. Top K 0 uses the server default.';
    const supportsText = TEXT_COMPLETION_PROVIDERS.has(provider);
    const useTextCompletion = Boolean(textCompEl ? textCompEl.checked : fmt?.use_text_completion);
    const isTextMode = supportsText && useTextCompletion;

    if (textCompEl) {
        textCompEl.disabled = !supportsText;
    }

    const chat = document.getElementById('api-chat-mode');
    const text = document.getElementById('api-text-mode');
    chat.setAttribute('aria-pressed', !isTextMode);
    text.setAttribute('aria-pressed', isTextMode);
    text.disabled = !supportsText;
    if (!supportsText) textCompEl.checked = false;
    document.getElementById('api-mode-badge').textContent =
        supportsText ? (isTextMode ? '/completions' : '/chat/completions') : 'Chat only';

    document.getElementById('gen-chat-preset-group')?.classList.toggle('hidden', isTextMode);
    document.getElementById('gen-chat-only-sections')?.classList.toggle('hidden', isTextMode);
    document.getElementById('gen-unlocked-row')?.classList.toggle('hidden', isTextMode);
    document.getElementById('gen-sampler-preset-group')?.classList.toggle('hidden', !isTextMode);
    document.getElementById('gen-textgen-only-params')?.classList.toggle('hidden', !isTextMode);
    const modePill = document.getElementById('gen-mode-pill');
    if (modePill) modePill.textContent = isTextMode ? 'Text Completion' : 'Chat Completion';

    const notice = document.getElementById('advanced-formatting-cc-notice');
    if (notice) {
        notice.classList.toggle('hidden', isTextMode);
    }
    const switchTextBtn = document.getElementById('af-enable-text-btn');
    if (switchTextBtn) {
        switchTextBtn.classList.toggle('hidden', isTextMode || !supportsText);
    }

    document.querySelectorAll('#AdvancedFormatting [data-cc-null]').forEach(section => {
        section.classList.toggle('rt-cc-locked', !isTextMode);
        section.setAttribute('aria-disabled', String(!isTextMode));
        section.querySelectorAll('input, select, textarea, button').forEach(ctrl => {
            ctrl.disabled = !isTextMode;
        });
    });
}

function readFormattingFromDom() {
    const fmt = deps.getFormatting();
    fmt.context = {
        name: document.getElementById('af-ctx-preset')?.value || fmt.context_preset,
        story_string: document.getElementById('af-ctx-story').value,
        example_separator: document.getElementById('af-ctx-ex-sep').value,
        chat_start: document.getElementById('af-ctx-chat-start').value,
        use_stop_strings: document.getElementById('af-ctx-use-stops').checked,
        names_as_stop_strings: document.getElementById('af-ctx-name-stops').checked,
        story_string_position: intOr(document.getElementById('af-ctx-pos').value, 0),
        story_string_depth: intOr(document.getElementById('af-ctx-depth').value, 1),
        story_string_role: intOr(document.getElementById('af-ctx-role').value, 0),
        always_force_name2: document.getElementById('af-ctx-force-name2').checked,
        trim_sentences: document.getElementById('af-ctx-trim-sent').checked,
        single_line: document.getElementById('af-ctx-single-line').checked,
    };

    fmt.instruct = {
        name: document.getElementById('af-inst-preset')?.value || fmt.instruct_preset,
        activation_regex: document.getElementById('af-inst-regex').value,
        wrap: document.getElementById('af-inst-wrap').checked,
        macro: document.getElementById('af-inst-macro').checked,
        sequences_as_stop_strings: document.getElementById('af-inst-seq-stops').checked,
        skip_examples: document.getElementById('af-inst-skip-ex').checked,
        names_behavior: document.getElementById('af-inst-names').value,
        story_string_prefix: document.getElementById('af-inst-story-pre').value,
        story_string_suffix: document.getElementById('af-inst-story-suf').value,
        input_sequence: document.getElementById('af-inst-in-seq').value,
        input_suffix: document.getElementById('af-inst-in-suf').value,
        output_sequence: document.getElementById('af-inst-out-seq').value,
        output_suffix: document.getElementById('af-inst-out-suf').value,
        system_sequence: document.getElementById('af-inst-sys-seq').value,
        system_suffix: document.getElementById('af-inst-sys-suf').value,
        system_same_as_user: document.getElementById('af-inst-sys-same').checked,
        first_output_sequence: document.getElementById('af-inst-first-out').value,
        last_output_sequence: document.getElementById('af-inst-last-out').value,
        first_input_sequence: document.getElementById('af-inst-first-in').value,
        last_input_sequence: document.getElementById('af-inst-last-in').value,
        last_system_sequence: document.getElementById('af-inst-last-sys').value,
        stop_sequence: document.getElementById('af-inst-stop').value,
        user_alignment_message: document.getElementById('af-inst-align').value,
    };

    fmt.sysprompt = {
        name: document.getElementById('af-sys-preset')?.value || fmt.sysprompt_preset,
        content: document.getElementById('af-sys-content').value,
        post_history: document.getElementById('af-sys-post').value,
    };

    fmt.collapse_newlines = document.getElementById('af-collapse-nl').checked;
    fmt.trim_spaces = document.getElementById('af-trim-spaces').checked;
    fmt.custom_stopping_strings = document.getElementById('af-custom-stops').value;
    fmt.custom_stopping_strings_macro = document.getElementById('af-custom-stops-macro').checked;
    fmt.tokenizer = intOr(document.getElementById('af-tokenizer').value, 99);
    fmt.token_padding = intOr(document.getElementById('af-token-pad').value, 0);
    fmt.lore_mode = normalizeLoreMode(
        document.querySelector('input[name="wi-lore-mode"]:checked')?.value || fmt.lore_mode,
    );
    const capEl = document.getElementById('wi-semantic-cap');
    const minScoreEl = document.getElementById('wi-semantic-min-score');
    const shortenEl = document.getElementById('wi-shorten-repeats');
    fmt.semantic_cap = Math.max(0, Math.min(12, intOr(capEl?.value, fmt.semantic_cap ?? 3)));
    fmt.semantic_min_score = Math.max(0.01, Math.min(0.95, numOr(minScoreEl?.value, fmt.semantic_min_score ?? 0.35)));
    fmt.shorten_repeats = shortenEl ? Boolean(shortenEl.checked) : Boolean(fmt.shorten_repeats);

    fmt.lorebook_scan_depth = Math.max(1, intOr(document.getElementById('wi-scan-depth')?.value, 6));
    fmt.lorebook_budget_tokens = Math.max(64, intOr(document.getElementById('wi-token-budget')?.value, 800));
    fmt.lorebook_recursive = document.getElementById('wi-recursive')?.checked !== false;
    fmt.narrative_style = document.getElementById('rt-style').value;
    fmt.anti_parrot=document.getElementById('rt-anti-parrot').checked;
    fmt.anti_slop=document.getElementById('rt-anti-slop').checked;
    fmt.custom_style = document.getElementById('rt-custom-style').value;
    fmt.rag_enabled = Boolean(document.getElementById('wi-rag-enabled')?.checked);
    fmt.rag_top_k = Math.max(1, Math.min(12, intOr(document.getElementById('wi-rag-topk')?.value, 3)));
    fmt.rag_min_score = Math.max(0.01, Math.min(0.95, numOr(document.getElementById('wi-rag-minscore')?.value, 0.15)));

    fmt.reasoning_auto_parse = document.getElementById('af-rsn-parse').checked;
    fmt.reasoning_auto_expand = document.getElementById('af-rsn-expand').checked;
    fmt.reasoning_show_hidden = document.getElementById('af-rsn-hidden').checked;
    fmt.reasoning_add_to_prompts = document.getElementById('af-rsn-prompts').checked;
    fmt.reasoning = {
        name: document.getElementById('af-rsn-preset')?.value || fmt.reasoning_preset,
        prefix: document.getElementById('af-rsn-pre').value,
        suffix: document.getElementById('af-rsn-suf').value,
        separator: fmt.reasoning?.separator || '\n\n',
    };

    const postfixChecked = document.querySelector('input[name="gen-cc-postfix"]:checked')?.value ?? ' ';
    const decodedPostfix = postfixChecked === '\\n' ? '\n' : (postfixChecked === '\\n\\n' ? '\n\n' : postfixChecked);
    fmt.chat_settings = {
        unlocked_context: Boolean(document.getElementById('gen-unlocked-ctx')?.checked),
        names_behavior: intOr(document.getElementById('gen-cc-names')?.value, 0),
        continue_postfix: decodedPostfix,
        continue_prefill: Boolean(document.getElementById('gen-cc-cont-prefill')?.checked),
        squash_system_messages: Boolean(document.getElementById('gen-cc-squash')?.checked),
        request_model_reasoning: Boolean(document.getElementById('gen-cc-reason')?.checked),
        reasoning_effort: document.getElementById('gen-cc-effort')?.value || 'auto',
        impersonation_prompt: document.getElementById('gen-cc-imp')?.value ?? '',
        new_chat_prompt: document.getElementById('gen-cc-newchat')?.value ?? '',
        continue_nudge_prompt: document.getElementById('gen-cc-contnudge')?.value ?? '',
        group_nudge_prompt: document.getElementById('gen-cc-groupnudge')?.value ?? '',
        assistant_prefill: document.getElementById('gen-cc-prefill')?.value ?? '',
    };

    fmt.use_text_completion = Boolean(document.getElementById('api-text-completion')?.checked);
    fmt.sampler = {
        ...fmt.sampler,
        name: document.getElementById('gen-sampler-preset')?.value || fmt.sampler_preset,
        temp: numOr(document.getElementById('gen-temp')?.value, 0.8),
        top_p: numOr(document.getElementById('gen-topp')?.value, 1.0),
        min_p: numOr(document.getElementById('gen-minp')?.value, 0.0),
        top_k: intOr(document.getElementById('gen-topk')?.value, 0),
        rep_pen: numOr(document.getElementById('gen-rep')?.value, 1.0),
        rep_pen_range: intOr(document.getElementById('gen-reprange')?.value, 0),
        freq_pen: numOr(document.getElementById('gen-freq')?.value, 0.0),
        presence_pen: numOr(document.getElementById('gen-pres')?.value, 0.0),
        typical_p: numOr(document.getElementById('gen-typp')?.value, 1.0),
        mirostat_mode: intOr(document.getElementById('gen-miro-mode')?.value, 0),
        mirostat_tau: numOr(document.getElementById('gen-miro-tau')?.value, 5.0),
        mirostat_eta: numOr(document.getElementById('gen-miro-eta')?.value, 0.1),
        do_sample: document.getElementById('gen-dosample')?.checked !== false,
        ban_eos_token: Boolean(document.getElementById('gen-baneos')?.checked),
        skip_special_tokens: document.getElementById('gen-skipspecial')?.checked !== false,
        streaming: document.getElementById('gen-stream')?.checked !== false,
    };
    return fmt;
}

async function persistFormatting(toastMsg = null) {
    const fmt = readFormattingFromDom();
    await invoke('save_formatting', { formatting: fmt });
    if (toastMsg) deps.showToast(toastMsg);
}

/**
 * Faithful-vs-Balanced dry run. Both calls assemble a prompt with the probe as the next
 * user message and return only the trace — no model request, no transcript write.
 */
export async function runLoreDryRun() {
    const statusEl = document.getElementById('wi-probe-status');
    const host = document.getElementById('wi-probe-results');
    const btn = document.getElementById('wi-probe-run');
    if (!statusEl || !host || !btn) return;

    const charFile = deps.getPreviewCharacterFile?.() || null;
    const chatFile = deps.getActiveChatFile?.() || null;
    if (!charFile || deps.getActiveGroupId?.()) {
        statusEl.textContent = 'Open a single-character chat first — the dry run needs a card to assemble against.';
        host.innerHTML = '';
        return;
    }
    const probeText = document.getElementById('wi-probe-text')?.value?.trim() || '';
    btn.disabled = true;
    statusEl.textContent = 'Running Faithful and Balanced…';
    try {
        const base = { characterFile: charFile, chatFile: chatFile || null, probeText: probeText || null };
        const [faithful, balanced] = await Promise.all([
            invoke('simulate_lorebook_context', { ...base, mode: 'faithful' }),
            invoke('simulate_lorebook_context', { ...base, mode: 'balanced' }),
        ]);
        host.innerHTML = renderSimulationComparison(compareSimulations(faithful, balanced), { probe: probeText });
        statusEl.textContent = probeText
            ? 'Same probe, both modes, no model call.'
            : 'No probe text — comparing the current transcript only.';
    } catch (err) {
        host.innerHTML = '';
        statusEl.textContent = `Dry run failed: ${err}`;
    } finally {
        btn.disabled = false;
    }
}

/**
 * Turn-over-turn comparison: the last two assistant replies of the open chat, side by side.
 * Reads only the traces already stored on the messages — no assembly, no model call.
 */
export function runTurnComparison() {
    const statusEl = document.getElementById('wi-turn-status');
    const host = document.getElementById('wi-turn-results');
    if (!statusEl || !host) return;

    const messages = deps.getActiveTranscript?.()?.messages || [];
    const traced = [];
    messages.forEach((msg, index) => {
        if (!msg || msg.is_user || msg.is_system) return;
        const trace = normalizeTrace(msg?.extra?.context_trace);
        if (trace) traced.push({ index, trace });
    });

    if (traced.length < 2) {
        host.innerHTML = '';
        statusEl.textContent = traced.length === 1
            ? 'Only one reply in this chat carries a trace — generate one more turn to compare.'
            : 'No reply in this chat carries a trace yet — generate a reply, then compare.';
        return;
    }

    const older = traced[traced.length - 2];
    const newer = traced[traced.length - 1];
    const missingBetween = messages
        .slice(older.index + 1, newer.index)
        .filter((msg) => msg && !msg.is_user && !msg.is_system && !normalizeTrace(msg?.extra?.context_trace))
        .length;

    host.innerHTML = renderSimulationComparison(compareSimulations(older.trace, newer.trace), {
        title: `Turn comparison — message ${older.index + 1} → message ${newer.index + 1}`,
        leftName: `Reply #${older.index + 1}`,
        rightName: `Reply #${newer.index + 1}`,
        note: missingBetween
            ? `${missingBetween} reply between them has no trace, so the earlier side is the closest traced one.`
            : 'Consecutive traced replies: the later one sees the earlier one as chat history.',
    });
    statusEl.textContent = `Compared replies #${older.index + 1} and #${newer.index + 1}.`;
}

function wirePresetGroup({
    selectId, saveId, renameId, saveAsId, importId, importFileId, exportId, restoreId, deleteId,
    category, onApply, getPayload,
}) {
    const sel = document.getElementById(selectId);
    sel?.addEventListener('change', async () => {
        const name = sel.value;
        const payload = await invoke('get_preset', { category, name });
        await onApply(name, payload);
        syncPanelsFromState();
        await persistFormatting(`Loaded ${category}: ${name}`);
        await refreshTokenCounter();
    });

    document.getElementById(saveId)?.addEventListener('click', async () => {
        const name = sel?.value;
        if (!name) return;
        const payload = getPayload();
        await invoke('save_preset', { category, name, payload });
        await persistFormatting(`Saved ${category}: ${name} ✓`);
    });

    const openNamePrompt = (title, initial, onConfirm) => {
        deps.showDialog(`
            <div class="ccm-dlg-content">
                <h3>${deps.esc(title)}</h3>
                <input type="text" id="rt-new-preset-name" class="ccm-field-input" value="${deps.esc(initial)}" placeholder="Preset name…" style="margin:12px 0" />
                <div class="ccm-dlg-actions">
                    <button id="rt-np-ok" class="ccm-btn-primary">Save</button>
                    <button id="rt-np-no" class="ccm-btn-secondary">Cancel</button>
                </div>
            </div>
        `);
        const inp = document.getElementById('rt-new-preset-name');
        inp.focus();
        inp.select();
        document.getElementById('rt-np-no').addEventListener('click', deps.closeDialog);
        document.getElementById('rt-np-ok').addEventListener('click', async () => {
            const nextName = inp.value.trim();
            deps.closeDialog();
            if (nextName) await onConfirm(nextName);
        });
    };

    document.getElementById(renameId)?.addEventListener('click', () => {
        const oldName = sel?.value;
        if (!oldName) return;
        openNamePrompt(`Rename ${category} Preset`, oldName, async (newName) => {
            if (newName === oldName) return;
            const payload = getPayload();
            payload.name = newName;
            await invoke('save_preset', { category, name: newName, payload });
            await invoke('delete_preset', { category, name: oldName });
            await onApply(newName, payload);
            await refreshPresetDropdowns();
            syncPanelsFromState();
            await persistFormatting(`Renamed preset to "${newName}" ✓`);
        });
    });

    document.getElementById(saveAsId)?.addEventListener('click', () => {
        openNamePrompt(`Save ${category} Preset As`, '', async (newName) => {
            const payload = getPayload();
            payload.name = newName;
            await invoke('save_preset', { category, name: newName, payload });
            await onApply(newName, payload);
            await refreshPresetDropdowns();
            syncPanelsFromState();
            await persistFormatting(`Saved preset "${newName}" ✓`);
        });
    });

    document.getElementById(exportId)?.addEventListener('click', () => {
        const name = sel?.value || category;
        const payload = getPayload();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${name}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
    });

    const fileInp = importFileId ? document.getElementById(importFileId) : null;
    document.getElementById(importId)?.addEventListener('click', () => fileInp?.click());
    fileInp?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const payload = JSON.parse(await file.text());
            const presetName = (payload.name || file.name.replace(/\.json$/i, '')).trim() || `${category}_imported`;
            payload.name = presetName;
            await invoke('save_preset', { category, name: presetName, payload });
            await onApply(presetName, payload);
            await refreshPresetDropdowns();
            syncPanelsFromState();
            await persistFormatting(`Imported ${category}: "${presetName}" ✓`);
            await refreshTokenCounter();
        } catch (err) {
            deps.showToast(`Invalid preset JSON: ${err}`, true);
        }
    });

    document.getElementById(restoreId)?.addEventListener('click', async () => {
        const name = sel?.value;
        if (!name) return;
        const restored = await invoke('restore_preset', { category, name });
        if (restored) {
            await onApply(name, restored);
            syncPanelsFromState();
            await persistFormatting(`Restored default "${name}" ✓`);
            await refreshTokenCounter();
        } else {
            deps.showToast('Custom preset has no bundled default');
        }
    });

    document.getElementById(deleteId)?.addEventListener('click', async () => {
        const name = sel?.value;
        if (!name) return;
        await invoke('delete_preset', { category, name });
        await refreshPresetDropdowns();
        deps.showToast(`Deleted preset "${name}"`);
    });
}

function bindSliderNumber(rangeId, numId) {
    const rangeEl = document.getElementById(rangeId);
    const numEl = document.getElementById(numId);
    if (!rangeEl || !numEl) return;
    rangeEl.addEventListener('input', () => {
        numEl.value = rangeEl.value;
    });
    numEl.addEventListener('input', () => {
        const v = Number(numEl.value);
        if (Number.isFinite(v)) {
            rangeEl.value = String(Math.min(Number(rangeEl.max || v), Math.max(Number(rangeEl.min || v), v)));
        }
    });
}

export function initStPanels(depObj) {
    deps = depObj;

    document.querySelectorAll('[data-rt-icon]').forEach(btn => {
        const iconSvg = UI_ICONS[btn.dataset.rtIcon];
        if (!iconSvg) return;
        const label = btn.textContent.trim();
        btn.innerHTML = label ? `${iconSvg}<span>${deps.esc(label)}</span>` : iconSvg;
    });

    document.querySelectorAll('.rt-drawer-close').forEach(btn => {
        btn.addEventListener('click', () => {
            closeAllDrawers(null);
            deps.updateSidebarState?.();
        });
    });

    [
        ['gen-temp-range', 'gen-temp'],
    ].forEach(([r, n]) => bindSliderNumber(r, n));

    setupLibrary();
    document.getElementById('wi-new-btn')?.addEventListener('click', () => {
        deps.showDialog(`
            <div class="ccm-dlg-content">
                <h3>New Global Lorebook</h3>
                <input type="text" id="wi-new-name" class="ccm-field-input" placeholder="Lorebook name…" style="margin:12px 0" />
                <div class="ccm-dlg-actions">
                    <button type="button" id="wi-new-ok" class="ccm-btn-primary">Create</button>
                    <button type="button" id="wi-new-no" class="ccm-btn-secondary">Cancel</button>
                </div>
            </div>
        `);
        const inp = document.getElementById('wi-new-name');
        inp.focus();
        document.getElementById('wi-new-no')?.addEventListener('click', deps.closeDialog);
        document.getElementById('wi-new-ok')?.addEventListener('click', async () => {
            const name = inp.value.trim();
            deps.closeDialog();
            if (!name) return;
            const summary = await invoke('save_world', {
                fileName: name,
                book: { name, entries: {}, extensions: {} },
            });
            await refreshWorldInfoDrawer();
            openWorldEditorModal(summary.file_name);
        });
    });

    document.getElementById('wi-disable-all-btn')?.addEventListener('click', async () => {
        await invoke('disable_all_worlds');
        await refreshWorldInfoDrawer();
        await refreshTokenCounter();
        deps.showToast('All global lorebooks disabled');
    });

    const wiImportFile = document.getElementById('wi-import-file');
    document.getElementById('wi-import-btn')?.addEventListener('click', () => wiImportFile?.click());
    wiImportFile?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const jsonStr = await file.text();
            const summary = await invoke('import_world_json', { fileName: file.name, jsonStr });
            await refreshWorldInfoDrawer();
            await refreshTokenCounter();
            deps.showToast(`Imported global lorebook "${summary.name}" ✓`);
        } catch (err) {
            deps.showToast(`Invalid lorebook JSON: ${err}`, true);
        }
    });

    document.getElementById('rt-style').addEventListener('change', e => {
        document.getElementById('rt-custom-style').hidden = e.target.value !== 'custom';
    });
    ['rt-anti-parrot', 'rt-anti-slop', 'rt-style', 'rt-custom-style', 'wi-scan-depth', 'wi-token-budget', 'wi-recursive', 'wi-rag-enabled', 'wi-rag-topk', 'wi-rag-minscore'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', async () => {
            await persistFormatting();
            await refreshTokenCounter();
        });
    });

    // Lore mode selector + advanced knobs (Advanced Formatting)
    document.getElementById('wi-lore-mode')?.addEventListener('change', async () => {
        await persistFormatting('Lorebook mode saved ✓');
        await refreshTokenCounter();
    });
    ['wi-semantic-cap', 'wi-semantic-min-score', 'wi-shorten-repeats'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', async () => {
            await persistFormatting();
            await refreshTokenCounter();
        });
    });

    // Dry run: same probe through Faithful and Balanced, no model call
    document.getElementById('wi-probe-run')?.addEventListener('click', runLoreDryRun);
    document.getElementById('wi-turn-run')?.addEventListener('click', runTurnComparison);
    document.getElementById('wi-probe-text')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            runLoreDryRun();
        }
    });

    document.getElementById('gen-open-af-btn')?.addEventListener('click', () => toggleDrawer('AdvancedFormatting'));

    document.getElementById('gen-prompt-filter')?.addEventListener('input', (e) => {
        promptFilterText = e.target.value || '';
        renderChatPresetPrompts();
    });
    document.getElementById('gen-prompts-all-on')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        const q = promptFilterText.trim().toLowerCase();
        for (const p of fmt.chat_prompts || []) {
            if (!q || (p.name || p.identifier).toLowerCase().includes(q)) p.enabled = true;
        }
        await invoke('save_formatting', { formatting: fmt });
        renderChatPresetPrompts();
        await refreshTokenCounter();
    });
    document.getElementById('gen-prompts-all-off')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        const q = promptFilterText.trim().toLowerCase();
        for (const p of fmt.chat_prompts || []) {
            if (p.marker) continue;
            if (!q || (p.name || p.identifier).toLowerCase().includes(q)) p.enabled = false;
        }
        await invoke('save_formatting', { formatting: fmt });
        renderChatPresetPrompts();
        await refreshTokenCounter();
    });
    document.getElementById('gen-prompts-reset')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        const name = document.getElementById('gen-chat-preset')?.value || fmt.chat_preset || 'Rusty-Tavern-AI-Guidance';
        try {
            const payload = await invoke('get_preset', { category: 'openai', name });
            const extracted = extractChatPromptsFromPreset(payload);
            if (extracted.length) {
                fmt.chat_prompts = extracted;
                await invoke('save_formatting', { formatting: fmt });
                renderChatPresetPrompts();
                await refreshTokenCounter();
                deps.showToast(`Reloaded prompts from "${name}"`);
            }
        } catch (err) {
            deps.showToast(`Failed to reload prompts: ${err}`, true);
        }
    });
    document.getElementById('gen-prompts-add')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        if (!Array.isArray(fmt.chat_prompts)) fmt.chat_prompts = [];
        const newIdx = fmt.chat_prompts.length;
        fmt.chat_prompts.push({
            identifier: `custom_${Date.now()}`,
            name: 'New Custom Prompt',
            role: 'system',
            content: '',
            enabled: true,
            post_history: false,
            marker: false,
            injection_position: 0,
            injection_depth: 4,
        });
        await invoke('save_formatting', { formatting: fmt });
        renderChatPresetPrompts();
        openPromptEditorModal(newIdx);
    });

    // Save numeric Generation settings + samplers
    document.getElementById('gen-save-btn')?.addEventListener('click', async () => {
        const s = deps.getSettings();
        for (const id of ['temp','topp','topk','minp','freq','pres','rep']) {
            const input = document.getElementById('gen-' + id);
            if (input.value === '' || !input.reportValidity()) {
                input.focus();
                deps.showToast('Check ' + (input.closest('label')?.textContent.trim() || 'temperature'), true);
                return;
            }
        }
        const tempVal = parseFloat(document.getElementById('gen-temp').value);
        s.temperature = Number.isFinite(tempVal) ? tempVal : 0.8;
        s.max_context_tokens = Math.max(256, parseInt(document.getElementById('gen-ctx').value, 10) || 4096);
        s.max_tokens = Math.max(1, parseInt(document.getElementById('gen-max').value, 10) || 512);
        await invoke('save_settings', { settings: s });
        await persistFormatting('Generation settings saved ✓');
        await refreshTokenCounter();
    });

    // Reworked API Connections + Quick Profiles + Dynamic Gathered Model Panel + Test Connection
    const provEl = document.getElementById('api-provider');
    const keyEl = document.getElementById('api-key');
    const modelInputEl = document.getElementById('api-model');
    const testResEl = document.getElementById('api-test-result');
    const activePillEl = document.getElementById('api-active-pill');
    const modelsPanelEl = document.getElementById('api-models-panel');
    const modelsCountEl = document.getElementById('api-models-count');
    const modelsFilterEl = document.getElementById('api-models-filter');
    const modelsListEl = document.getElementById('api-models-list');
    const endpointEl = document.getElementById('api-endpoint');
    const form = document.getElementById('api-settings-form');
    const browse = document.getElementById('api-fetch-models-btn');
    const refresh = document.getElementById('api-refresh-models');
    const mode = document.getElementById('api-text-completion');
    const read = () => ({
        api_provider: provEl.value,
        api_endpoint: endpointEl.value.trim(),
        model: modelInputEl.value.trim(),
    });
    const identity = initIdentity(deps, read);
    const recents=bindRecent(deps,read,identity,model=>{
        if(keyEl.disabled || form.dataset.busy)return;
        modelInputEl.value=model;
        identity.reset();
        resetStatus();
        form.requestSubmit();
    },async model=>{
        if(form.dataset.busy || deps.archiveBusy() || deps.switching())return deps.showToast('Wait for the current operation to finish.');
        const active=deps.getSettings();
        const settings=withHistory(active,{...active,model});
        try {
            const pending=invoke('save_settings',{settings});
            deps.setSwitch(pending);
            await pending;
            if(deps.getSettings()!==active)return;
            Object.assign(active,settings);
            if(provEl.value===active.api_provider){
                modelInputEl.value=model;
                identity.reset();
                resetStatus();
            }
            document.getElementById('rt-model-name-slide').textContent=model;
            deps.warmModelLineageIcons();
            recents();
            await refreshTokenCounter();
        } catch(error){deps.showToast('Model switch failed. '+error,true);}
        finally{deps.setSwitch(null);}
    },async (provider,model)=>{
        if (form.dataset.busy || deps.switching()) return deps.showToast('Wait for the current change to finish.');
        const active=deps.getSettings();
        const settings=withoutRecent(active,provider,model);
        form.dataset.busy='1';
        try {
            await invoke('save_settings',{settings});
            active.recent_models=settings.recent_models;
            recents();
            deps.showToast('Removed from model history');
        } finally {
            delete form.dataset.busy;
        }
    });
    if(deps.getSettings())recents();
    document.getElementById('rt-quick-limit').onchange=async event=>{
        const prefs=deps.getPrefs(),previous=prefs.quick_swap_limit;
        prefs.quick_swap_limit=Number(event.target.value);
        try {await deps.saveUiState();}
        catch {prefs.quick_swap_limit=previous;event.target.value=previous||3;deps.showToast('Could not save Quick Swap limit',true);}
        recents();
    };
    document.getElementById("rt-model-pill").addEventListener("focus",recents);
    let gatheredModels = [], generation = 0, fetching = false, limit = 50;
    const setCatalog = open => {
        modelsPanelEl.hidden = !open;
        browse.setAttribute('aria-expanded', open);
        if (open) {
            modelsFilterEl.focus({preventScroll:true});
            modelsPanelEl.scrollIntoView({block:'nearest'});
        }
    };
    function renderGatheredModels() {
        modelsCountEl.textContent = gatheredModels.length || '';
        if (modelsPanelEl.hidden) return;
        const query = modelsFilterEl.value.trim().toLowerCase();
        const filtered = gatheredModels.filter(id => id.toLowerCase().includes(query));
        const settings = read();
        modelsListEl.innerHTML = filtered.slice(0,limit).map(model => {
            const active = model === settings.model;
            return `<button type="button" class="rt-model-opt ${active ? 'rt-model-active' : ''}" data-model="${deps.esc(model)}">${identity.icon({...settings, model})}<span>${deps.esc(model)}</span></button>`;
        }).join('') || (fetching ? 'Loading models…' : gatheredModels.length ? 'No matches' : 'No models available');
        if (filtered.length > limit)
            modelsListEl.insertAdjacentHTML('beforeend', '<button type="button" class="ccm-btn-ghost" data-more>Show more</button>');
    }
    modelsListEl.onclick = e => {
        if (e.target.closest('[data-more]')) {
            limit += 50;
            renderGatheredModels();
            return;
        }
        const btn = e.target.closest('[data-model]');
        if (!btn) return;
        if (modelInputEl.value.trim() !== btn.dataset.model) {
            resetStatus();
            modelInputEl.value = btn.dataset.model;
            identity.reset();
        }
        setCatalog(false);
        form.requestSubmit();
    };
    function resetStatus() {
        testResEl.classList.add('hidden');
        activePillEl.textContent = 'Not tested';
        activePillEl.classList.remove('rt-pill-ok','rt-pill-err');
        document.getElementById('api-status').textContent = '';
    }
    function invalidate() {
        generation++;
        gatheredModels = [];
        fetching = refresh.disabled = false;
        setCatalog(false);
        modelsFilterEl.value = '';
        limit = 50;
        renderGatheredModels();
        resetStatus();
    }
    async function fetchCatalog() {
        const {api_provider:provider, api_endpoint:endpoint} = read();
        if (!endpoint) return deps.showToast('Enter an endpoint URL first', true);
        if (fetching) return;
        const current = generation;
        fetching = refresh.disabled = true;
        renderGatheredModels();
        try {
            const res = await invoke('fetch_api_models', {provider, endpoint, apiKey:keyEl.value});
            if (current !== generation) return;
            gatheredModels = Array.isArray(res) ? res : [];
        } catch {
            if (current === generation) deps.showToast('Could not load models. Check the connection.', true);
        } finally {
            if (current === generation) {
                fetching = refresh.disabled = false;
                renderGatheredModels();
                if (!modelsPanelEl.hidden) modelsPanelEl.scrollIntoView({block:'nearest'});
            }
        }
    }
    browse.onclick = () => {
        setCatalog(modelsPanelEl.hidden);
        if (modelsPanelEl.hidden) return;
        renderGatheredModels();
        if (!gatheredModels.length) fetchCatalog();
        modelsPanelEl.scrollIntoView({block:'nearest'});
    };
    refresh.onclick = fetchCatalog;
    document.getElementById('api-hide-models').onclick = () => setCatalog(false);
    modelsFilterEl.oninput = () => { limit = 50; renderGatheredModels(); };
    modelsFilterEl.onkeydown = e => {
        if (e.key === 'Enter') e.preventDefault();
        if (e.key === 'Escape') { e.stopPropagation(); setCatalog(false); browse.focus(); }
    };
    const lookupDraft = previewLookup(read, invoke, () => {
        identity.paint();
        recents();
        renderGatheredModels();
    });
    modelInputEl.oninput = () => { identity.reset(); recents(); resetStatus(); setCatalog(false); lookupDraft(); };
    endpointEl.oninput = () => { invalidate(); identity.reset(); recents(); lookupDraft(); };
    keyEl.oninput = () => { invalidate(); updateApiKeyMaskPill(); };
    const visibility = document.getElementById('api-key-toggle');
    function reveal(show) {
        keyEl.type = show ? 'text' : 'password';
        visibility.setAttribute('aria-pressed', show);
        visibility.title = show ? 'Hide key' : 'Show key';
        visibility.setAttribute('aria-label', visibility.title);
    }
    visibility.onclick = () => reveal(keyEl.type === 'password');
    let loading = 0;
    async function loadConnection() {
        const provider = provEl.value;
        const request = ++loading;
        recents();
        invalidate();
        identity.reset();
        lookupDraft();
        reveal(false);
        keyEl.value = '';
        updateApiKeyMaskPill();
        keyEl.disabled = true;
        browse.disabled = true;
        form.querySelector('[type=submit]').disabled = true;
        try {
            const key = await invoke('get_api_key', {provider});
            if (request !== loading || provider !== provEl.value) return;
            keyEl.value = key || '';
            updateApiKeyMaskPill();
        } catch {
            if (request === loading) deps.showToast('Could not load the saved key.', true);
        } finally {
            if (request === loading) {
                keyEl.disabled = browse.disabled = false;
                form.querySelector('[type=submit]').disabled = Boolean(form.dataset.busy);
            }
        }
    }
    openConnection = loadConnection;
    provEl.onchange = async () => {
        modelInputEl.value=withHistory(deps.getSettings(),deps.getSettings()).recent_models[provEl.value]?.[0]||'';
        endpointEl.value = PROVIDER_DEFAULTS[provEl.value] || '';
        mode.checked = LOCAL_TEXTGEN_DEFAULT_PROVIDERS.has(provEl.value);
        syncChatCompletionLock();
        const fmt = deps.getFormatting();
        fmt.use_text_completion = mode.checked;
        await Promise.all([loadConnection(), invoke('save_formatting', {formatting:fmt})]);
    };
    for (const type of ['chat','text']) {
        document.getElementById('api-' + type + '-mode').onclick = () => {
            if (mode.disabled || mode.checked === (type === 'text')) return;
            mode.checked = type === 'text';
            mode.dispatchEvent(new Event('change'));
        };
    }

    document.getElementById('api-text-completion')?.addEventListener('change', async (e) => {
        const fmt = deps.getFormatting();
        fmt.use_text_completion = e.target.checked;
        syncChatCompletionLock();
        await invoke('save_formatting', { formatting: fmt });
        await refreshTokenCounter();
    });

    document.getElementById('af-enable-text-btn')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        const textCompEl = document.getElementById('api-text-completion');
        if (textCompEl) textCompEl.checked = true;
        fmt.use_text_completion = true;
        await invoke('save_formatting', { formatting: fmt });
        syncChatCompletionLock();
        await refreshTokenCounter();
        deps.showToast('Switched to Text Completion mode ✓');
    });

    document.getElementById('api-key-clear')?.addEventListener('click', async () => {
        const provider = provEl?.value || deps.getSettings().api_provider;
        if (keyEl.disabled) return;
        const current = generation;
        await invoke('delete_api_key', { provider });
        if (generation !== current) return;
        invalidate();
        if (keyEl) keyEl.value = '';
        updateApiKeyMaskPill();
        await refreshMachineSecretsInfo();
        deps.showToast(`Cleared saved ${provider} key on this machine`);
    });

    document.getElementById('api-test-btn')?.addEventListener('click', async () => {
        if (keyEl.disabled) return;
        const btn = document.getElementById('api-test-btn');
        const provider = provEl?.value || 'openai-compatible';
        const endpoint = document.getElementById('api-endpoint').value.trim();
        const apiKey = keyEl?.value || '';
        const model = modelInputEl?.value.trim() || '';

        btn.disabled = true;
        const current = generation;
        resetStatus();
        btn.textContent = 'Testing…';
        if (testResEl) {
            testResEl.classList.remove('hidden', 'rt-test-ok', 'rt-test-err');
            testResEl.innerHTML = '<span class="ccm-muted">Testing endpoint &amp; authentication…</span>';
        }
        try {
            const res = await invoke('test_api_connection', { provider, endpoint, apiKey, model });
            if (current !== generation || model !== read().model) return;
            if (testResEl) {
                testResEl.classList.remove('hidden');
                testResEl.classList.toggle('rt-test-ok', Boolean(res.ok));
                testResEl.classList.toggle('rt-test-err', !res.ok);
                testResEl.innerHTML = `
                    <div class="rt-test-head">
                        <strong>${res.ok ? 'Connection successful' : 'Connection failed'}</strong>
                        <span class="ccm-muted">${res.latency_ms} ms · ${deps.esc(res.key_hint)}</span>
                    </div>
                    <div class="rt-test-msg">${deps.esc(res.message)}</div>
                    <div class="ccm-muted" style="font-size:0.72rem;margin-top:4px;word-break:break-all">${deps.esc(res.endpoint_tested)}</div>
                `;
            }
            if (activePillEl) {
                activePillEl.textContent = res.ok ? `OK (${res.latency_ms}ms)` : `Error ${res.status || ''}`.trim();
                activePillEl.classList.toggle('rt-pill-ok', Boolean(res.ok));
                activePillEl.classList.toggle('rt-pill-err', !res.ok);
            }
            if (Array.isArray(res.models) && res.models.length) {
                gatheredModels = res.models;
                renderGatheredModels();
            }
        } catch (err) {
            if (current !== generation || model !== read().model) return;
            if (testResEl) {
                testResEl.classList.remove('hidden', 'rt-test-ok');
                testResEl.classList.add('rt-test-err');
                testResEl.textContent = String(err);
            }
            activePillEl.textContent = 'Test failed';
        } finally {
            btn.disabled = false;
            btn.textContent = 'Test connection';
        }
    });

    document.getElementById('af-open-api-btn')?.addEventListener('click', () => toggleDrawer('rm_api_block'));

    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (keyEl.disabled || form.dataset.busy) return;
        const current = generation;
        const settings = withHistory(deps.getSettings(), {...deps.getSettings(), ...read()});
        const provider = settings.api_provider;
        const apiKey = keyEl.value;
        const status = document.getElementById('api-status');
        setCatalog(false);
        form.dataset.busy = '1';
        form.querySelector('.rt-drawer-body').inert = true;
        form.querySelector('[type=submit]').disabled = true;
        try {
            await identity.commit();
            await invoke('save_settings', {settings});
            Object.assign(deps.getSettings(), settings);
            recents();
            deps.warmModelLineageIcons?.();
            if (apiKey.trim()) await invoke('save_api_key', {provider, apiKey});
            const normalized = await invoke('get_api_key', {provider});
            if (current === generation) {
                keyEl.value = normalized || '';
                reveal(false);
                updateApiKeyMaskPill();
            }
            await persistFormatting();
            syncChatCompletionLock();
            await refreshTokenCounter();
            if (current === generation && read().model === settings.model) {
                status.textContent = 'Saved';
                identity.reset();
                setTimeout(() => { status.textContent = ''; }, 2500);
            }
        } catch (error) {
            deps.showToast(error.message === 'Choose an image first.' ? error.message : 'Could not save all connection settings.', true);
        } finally {
            delete form.dataset.busy;
            form.querySelector('.rt-drawer-body').inert = false;
            form.querySelector('[type=submit]').disabled = keyEl.disabled;
        }
    });

    // Advanced Formatting power toggles & Save
    document.getElementById('af-inst-bind')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        fmt.instruct_bind_to_context = !fmt.instruct_bind_to_context;
        syncPanelsFromState();
        await persistFormatting();
    });
    document.getElementById('af-inst-enabled')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        fmt.instruct_enabled = !fmt.instruct_enabled;
        syncPanelsFromState();
        await persistFormatting(fmt.instruct_enabled ? 'Instruct Mode enabled' : 'Instruct Mode disabled');
    });
    document.getElementById('af-sys-enabled')?.addEventListener('click', async () => {
        const fmt = deps.getFormatting();
        fmt.sysprompt_enabled = !fmt.sysprompt_enabled;
        syncPanelsFromState();
        await persistFormatting(fmt.sysprompt_enabled ? 'System Prompt enabled' : 'System Prompt disabled');
    });
    document.getElementById('af-save-all')?.addEventListener('click', () => persistFormatting('Advanced Formatting saved ✓'));

    // Master Export / Import
    document.getElementById('af-master-export')?.addEventListener('click', () => {
        const fmt = readFormattingFromDom();
        const blob = new Blob([JSON.stringify({ context: fmt.context, instruct: fmt.instruct, sysprompt: fmt.sysprompt, reasoning: fmt.reasoning }, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `RustyTavern_Formatting_${fmt.instruct_preset || 'preset'}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
    });
    document.getElementById('af-master-import')?.addEventListener('click', () => document.getElementById('af-master-import-file').click());
    document.getElementById('af-master-import-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const obj = JSON.parse(await file.text());
            const fmt = deps.getFormatting();
            const fallbackName = file.name.replace(/\.json$/i, '').trim() || 'Imported';
            const importedParts = [];

            const saveSection = async (category, raw, fieldKey, presetKey) => {
                if (!raw || typeof raw !== 'object') return;
                const name = (raw.name || fallbackName).trim() || fallbackName;
                const payload = { ...raw, name };
                await invoke('save_preset', { category, name, payload });
                fmt[fieldKey] = { ...fmt[fieldKey], ...payload };
                fmt[presetKey] = name;
                importedParts.push(`${category}:${name}`);
            };

            const sysRaw = obj.sysprompt || obj.system_prompt;
            if (obj.context || obj.instruct || sysRaw || obj.reasoning) {
                await saveSection('context', obj.context, 'context', 'context_preset');
                await saveSection('instruct', obj.instruct, 'instruct', 'instruct_preset');
                await saveSection('sysprompt', sysRaw, 'sysprompt', 'sysprompt_preset');
                await saveSection('reasoning', obj.reasoning, 'reasoning', 'reasoning_preset');
            } else if ('story_string' in obj) {
                await saveSection('context', obj, 'context', 'context_preset');
            } else if ('input_sequence' in obj || 'output_sequence' in obj) {
                await saveSection('instruct', obj, 'instruct', 'instruct_preset');
            } else if ('content' in obj && !('prompts' in obj)) {
                await saveSection('sysprompt', obj, 'sysprompt', 'sysprompt_preset');
            } else if ('prefix' in obj && 'suffix' in obj) {
                await saveSection('reasoning', obj, 'reasoning', 'reasoning_preset');
            } else {
                deps.showToast('Unrecognized formatting JSON structure', true);
                return;
            }

            await invoke('save_formatting', { formatting: fmt });
            await refreshPresetDropdowns();
            syncPanelsFromState();
            await refreshTokenCounter();
            deps.showToast(`Imported ${importedParts.join(', ')} ✓`);
        } catch (err) {
            deps.showToast(`Invalid formatting JSON: ${err}`, true);
        }
    });

    // Preview Prompt Inspector
    document.getElementById('af-preview-prompt')?.addEventListener('click', async () => {
        await persistFormatting();
        const charFile = deps.getPreviewCharacterFile?.();
        if (!charFile) { deps.showToast('No character card available to preview', true); return; }
        const rendered = await invoke('preview_prompt', {
            characterFile: charFile,
            chatFile: deps.getActiveChatFile?.() || null,
        });
        deps.showDialog(`
            <div class="ccm-dlg-content ccm-dlg-left">
                <h3 style="margin-bottom:8px">👁 Formatted Prompt Preview</h3>
                <textarea class="ccm-field-edit rt-af-code" style="min-height:360px" readonly>${deps.esc(rendered)}</textarea>
                <div class="ccm-dlg-actions"><button id="rt-pp-close" class="ccm-btn-primary">Close</button></div>
            </div>
        `, true);
        document.getElementById('rt-pp-close').addEventListener('click', deps.closeDialog);
    });

    // Preset Dropdown Wiring
    wirePresetGroup({
        selectId: 'af-ctx-preset', saveId: 'af-ctx-save', renameId: 'af-ctx-rename',
        saveAsId: 'af-ctx-saveas', importId: 'af-ctx-import', importFileId: 'af-ctx-import-file',
        exportId: 'af-ctx-export', restoreId: 'af-ctx-restore', deleteId: 'af-ctx-del', category: 'context',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            fmt.context_preset = name;
            fmt.context = { ...fmt.context, ...payload, name };
        },
        getPayload: () => readFormattingFromDom().context,
    });
    wirePresetGroup({
        selectId: 'af-inst-preset', saveId: 'af-inst-save', renameId: 'af-inst-rename',
        saveAsId: 'af-inst-saveas', importId: 'af-inst-import', importFileId: 'af-inst-import-file',
        exportId: 'af-inst-export', restoreId: 'af-inst-restore', deleteId: 'af-inst-del', category: 'instruct',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            fmt.instruct_preset = name;
            fmt.instruct = { ...fmt.instruct, ...payload, name };
            if (fmt.instruct_bind_to_context) {
                try {
                    const ctxPayload = await invoke('get_preset', { category: 'context', name });
                    fmt.context_preset = name;
                    fmt.context = { ...fmt.context, ...ctxPayload, name };
                    await populateSelect('af-ctx-preset', 'context', name);
                } catch { /* No identically-named context template */ }
            }
        },
        getPayload: () => readFormattingFromDom().instruct,
    });
    wirePresetGroup({
        selectId: 'af-sys-preset', saveId: 'af-sys-save', renameId: 'af-sys-rename',
        saveAsId: 'af-sys-saveas', importId: 'af-sys-import', importFileId: 'af-sys-import-file',
        exportId: 'af-sys-export', restoreId: 'af-sys-restore', deleteId: 'af-sys-del', category: 'sysprompt',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            fmt.sysprompt_preset = name;
            fmt.sysprompt = { ...fmt.sysprompt, ...payload, name };
        },
        getPayload: () => readFormattingFromDom().sysprompt,
    });
    wirePresetGroup({
        selectId: 'af-rsn-preset', saveId: 'af-rsn-save', renameId: null,
        saveAsId: null, importId: null, importFileId: null,
        exportId: null, restoreId: 'af-rsn-restore', deleteId: null, category: 'reasoning',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            fmt.reasoning_preset = name;
            fmt.reasoning = { ...fmt.reasoning, ...payload, name };
        },
        getPayload: () => readFormattingFromDom().reasoning,
    });
    wirePresetGroup({
        selectId: 'gen-chat-preset', saveId: 'gen-chat-save', renameId: 'gen-chat-rename',
        saveAsId: 'gen-chat-saveas', importId: 'gen-chat-import', importFileId: 'gen-chat-import-file',
        exportId: 'gen-chat-export', restoreId: 'gen-chat-restore', deleteId: 'gen-chat-del', category: 'openai',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            const s = deps.getSettings();
            fmt.chat_preset = name;
            if (typeof payload.temperature === 'number') {
                s.temperature = payload.temperature;
                fmt.sampler.temp = payload.temperature;
            }
            if (typeof payload.openai_max_context === 'number' && payload.openai_max_context > 0) {
                s.max_context_tokens = Math.round(payload.openai_max_context);
            }
            if (typeof payload.openai_max_tokens === 'number' && payload.openai_max_tokens > 0) {
                s.max_tokens = Math.round(payload.openai_max_tokens);
            }
            if (typeof payload.top_p === 'number') fmt.sampler.top_p = payload.top_p;
            if (typeof payload.min_p === 'number') fmt.sampler.min_p = payload.min_p;
            if (typeof payload.top_k === 'number') fmt.sampler.top_k = Math.max(0, Math.round(payload.top_k));
            if (typeof payload.repetition_penalty === 'number') fmt.sampler.rep_pen = payload.repetition_penalty;
            if (typeof payload.frequency_penalty === 'number') fmt.sampler.freq_pen = payload.frequency_penalty;
            if (typeof payload.presence_penalty === 'number') fmt.sampler.presence_pen = payload.presence_penalty;
            if (typeof payload.stream_openai === 'boolean') fmt.sampler.streaming = payload.stream_openai;
            applyChatPresetSettings(fmt, payload);
            const extractedPrompts = extractChatPromptsFromPreset(payload);
            if (extractedPrompts.length) {
                fmt.chat_prompts = extractedPrompts;
            }
            await invoke('save_settings', { settings: s });
            await invoke('save_formatting', { formatting: fmt });
            await refreshTokenCounter();
        },
        getPayload: () => {
            const s = deps.getSettings();
            const fmt = readFormattingFromDom();
            const cs = fmt.chat_settings || {};
            const tempVal = parseFloat(document.getElementById('gen-temp').value);
            const prompts = fmt.chat_prompts || [];
            return {
                temperature: Number.isFinite(tempVal) ? tempVal : s.temperature,
                openai_max_context: parseInt(document.getElementById('gen-ctx').value, 10) || s.max_context_tokens,
                openai_max_tokens: parseInt(document.getElementById('gen-max').value, 10) || s.max_tokens,
                max_context_unlocked: Boolean(cs.unlocked_context),
                names_behavior: cs.names_behavior ?? 0,
                continue_postfix: cs.continue_postfix ?? ' ',
                continue_prefill: Boolean(cs.continue_prefill),
                squash_system_messages: Boolean(cs.squash_system_messages),
                request_model_reasoning: Boolean(cs.request_model_reasoning),
                reasoning_effort: cs.reasoning_effort || 'auto',
                impersonation_prompt: cs.impersonation_prompt || '',
                new_chat_prompt: cs.new_chat_prompt || '',
                continue_nudge_prompt: cs.continue_nudge_prompt || '',
                group_nudge_prompt: cs.group_nudge_prompt || '',
                assistant_prefill: cs.assistant_prefill || '',
                top_p: fmt.sampler.top_p,
                min_p: fmt.sampler.min_p,
                top_k: fmt.sampler.top_k,
                repetition_penalty: fmt.sampler.rep_pen,
                frequency_penalty: fmt.sampler.freq_pen,
                presence_penalty: fmt.sampler.presence_pen,
                stream_openai: fmt.sampler.streaming,
                prompts: prompts.map(p => ({
                    identifier: p.identifier,
                    name: p.name,
                    role: p.role,
                    content: p.content,
                    enabled: p.enabled,
                    system_prompt: true,
                    marker: Boolean(p.marker),
                    injection_position: p.injection_position || 0,
                    injection_depth: p.injection_depth ?? 4,
                })),
                prompt_order: [{
                    character_id: 100001,
                    order: prompts.map(p => ({ identifier: p.identifier, enabled: p.enabled })),
                }],
            };
        },
    });
    wirePresetGroup({
        selectId: 'gen-sampler-preset', saveId: 'gen-sampler-save', renameId: 'gen-sampler-rename',
        saveAsId: 'gen-sampler-saveas', importId: 'gen-sampler-import', importFileId: 'gen-sampler-import-file',
        exportId: 'gen-sampler-export', restoreId: 'gen-sampler-restore', deleteId: 'gen-sampler-del', category: 'textgen',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            const s = deps.getSettings();
            fmt.sampler_preset = name;
            fmt.sampler = { ...fmt.sampler, ...payload, name };
            if (typeof payload.temp === 'number') {
                s.temperature = payload.temp;
                await invoke('save_settings', { settings: s });
            }
        },
        getPayload: () => readFormattingFromDom().sampler,
    });

    // Backgrounds drawer
    document.getElementById('drawer-bg-upload')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const uploaded = await uploadSystemBackground(file);
        if (uploaded?.file_name) {
            deps.getPrefs().global_background = uploaded.file_name;
            await deps.saveUiState();
            await applyActiveCharacterBackground();
            await refreshBackgroundsDrawer();
            deps.showToast('Background uploaded ✓');
        }
    });
    document.getElementById('drawer-bg-reset')?.addEventListener('click', async () => {
        deps.getPrefs().global_background = '';
        await deps.saveUiState();
        await applyActiveCharacterBackground();
        await refreshBackgroundsDrawer();
        deps.showToast('Cleared global background');
    });

    // Working Settings Controls + Sub-menu Navigation
    const settingsPanel=document.getElementById('rm_extensions_block');
    const searchSettings=document.getElementById('rt-settings-search');
    const categories=settingsPanel.querySelectorAll('.rt-set-nav-btn');
    let category='ai';
    function showCategory(){
        const q=searchSettings.value.trim().toLowerCase();
        let matches=0;
        for(const button of categories){
            const active=!q && category===button.dataset.setTab;
            button.classList.toggle('active',active);
            button.setAttribute('aria-pressed',active);
        }
        for(const pane of settingsPanel.querySelectorAll('.rt-set-pane')){
            let found=false;
            for(const card of pane.querySelectorAll('.rt-set-card')){
                card.hidden=!!q && !(pane.querySelector('h2').textContent+' '+card.textContent).toLowerCase().includes(q);
                if(!card.hidden) found=true;
            }
            pane.classList.toggle('active',q?found:pane.dataset.setPane===category);
            if(found) matches++;
        }
        document.getElementById('rt-no-settings').hidden=matches>0;
        settingsPanel.querySelector('.rt-set-main').scrollTop=0;
    }
    searchSettings.oninput=showCategory;
    for(const btn of categories){
        if (btn.dataset.icon) btn.insertAdjacentHTML('afterbegin',glyph(btn.dataset.icon));
        btn.onclick=()=>{category=btn.dataset.setTab;searchSettings.value='';showCategory();};
    }

    document.getElementById('rt-opt-guidance-mode')?.addEventListener('change', async (e) => {
        if (!window.confirm('Replace the active base prompts with this profile? Custom base prompts will be overwritten.')) {
            syncPanelsFromState();
            return;
        }
        const mode = e.target.value === 'sillytavern-legacy' ? 'sillytavern-legacy' : 'rusty-guidance';
        try {
            const res = await invoke('set_prompt_guidance_mode', { mode, force: true });
            if (res?.settings) deps.setSettings?.(res.settings);
            if (res?.formatting) deps.setFormatting?.(res.formatting);
            syncPanelsFromState();
            await refreshTokenCounter();
            deps.showToast(
                mode === 'sillytavern-legacy'
                    ? 'Switched base prompts to SillyTavern-Legacy ✓'
                    : 'Switched base prompts to Rusty-Tavern-AI-Guidance ✓'
            );
        } catch (err) {
            deps.showToast(`Failed to switch prompt guidance: ${err}`, true);
        }
    });

    let staticSaveTimer = null;
    const saveAndApply = async () => {
        await deps.saveUiState();
        deps.applyUiReworkClasses?.();
        deps.updateDialogueStyles?.();
        deps.applyBackgroundFilters?.();
        deps.applyFeatureVisibility?.();
        deps.updateChatClock?.();
    };
    document.getElementById('ccm-opt-sidebar-pos')?.addEventListener('change', (e) => { deps.getPrefs().sidebar_position = e.target.value; saveAndApply(); });
    document.getElementById('ccm-opt-autohide-sidebar')?.addEventListener('change', (e) => { deps.getPrefs().auto_hide_sidebar = e.target.checked; saveAndApply(); });
    document.getElementById('rt-opt-fullscreen')?.addEventListener('change', async (e) => {
        const next = Boolean(e.target.checked);
        deps.getPrefs().fullscreen_mode = next;
        try {
            await invoke('set_window_fullscreen', { fullscreen: next });
        } catch { /* ignore on web server */ }
        await deps.saveUiState();
    });
    document.getElementById('rt-opt-hf-lineage')?.addEventListener('change', async (e) => {
        const settings = deps.getSettings();
        if (!settings) return;
        settings.hf_lineage_lookup = Boolean(e.target.checked);
        try {
            await invoke('save_settings', { settings });
            deps.warmModelLineageIcons?.(true);
            if (settings.hf_lineage_lookup) lookupDraft();
            deps.showToast(e.target.checked
                ? 'Model lineage lookup on — model names go to huggingface.co'
                : 'Model lineage lookup off — local metadata only');
        } catch (err) {
            deps.showToast(`Could not save lineage setting: ${err?.message || err}`, true);
        }
    });
    let themeWrite = Promise.resolve();
    document.getElementById('rt-opt-theme')?.addEventListener('change', async (e) => {
        const settings = deps.getSettings();
        if (!settings) return;
        const theme = ['midnight', 'onyx', 'ember', 'grove', 'fjord', 'heather', 'mocha', 'tide', 'mulberry', 'graphite', 'daylight'].includes(e.target.value) ? e.target.value : 'midnight';
        const previous = settings.theme;
        settings.theme = theme;
        deps.applyTheme?.(theme);
        try {
            themeWrite = invoke('save_settings', { settings });
            await themeWrite;
            deps.showToast('Colour scheme saved ✓');
        } catch (err) {
            if (deps.getSettings() === settings && settings.theme === theme) {
                settings.theme = previous;
                e.target.value = previous;
                deps.applyTheme?.(previous);
            }
            themeWrite = Promise.resolve();
            deps.showToast(`Could not save colour scheme: ${err?.message || err}`, true);
        }
    });
    document.getElementById('rt-opt-side-characters')?.addEventListener('change', e => { deps.getPrefs().show_side_characters = e.target.checked; saveAndApply(); });
    document.getElementById('rt-opt-show-clock')?.addEventListener('change', (e) => { deps.getPrefs().show_clock = e.target.checked; saveAndApply(); });
    document.getElementById('rt-opt-clock-24h')?.addEventListener('change', (e) => { deps.getPrefs().clock_24h = e.target.checked; saveAndApply(); });
    document.getElementById('ccm-opt-columns')?.addEventListener('change', (e) => { deps.getPrefs().columns = Number(e.target.value) || 4; deps.saveUiState(); deps.applyCols?.(); });
    document.getElementById('ccm-opt-sort')?.addEventListener('change', (e) => { deps.getPrefs().sort = e.target.value; deps.saveUiState(); });
    document.getElementById('ccm-opt-desc')?.addEventListener('change', (e) => { deps.getPrefs().show_desc = e.target.checked; deps.saveUiState(); });
    document.getElementById('ccm-opt-overlay')?.addEventListener('change', (e) => { deps.getPrefs().overlay_style = e.target.checked; deps.saveUiState(); });

    // Background Filters (Dim + Blur)
    const dimRange = document.getElementById('rt-opt-bg-dim');
    const dimLbl = document.getElementById('rt-opt-bg-dim-val');
    dimRange?.addEventListener('input', () => {
        const v = Number(dimRange.value) || 0;
        if (dimLbl) dimLbl.textContent = `${v}%`;
        deps.getPrefs().bg_dim = v;
        deps.applyBackgroundFilters?.();
    });
    dimRange?.addEventListener('change', () => deps.saveUiState());
    const blurRange = document.getElementById('rt-opt-bg-blur');
    const blurLbl = document.getElementById('rt-opt-bg-blur-val');
    blurRange?.addEventListener('input', () => {
        const v = Number(blurRange.value) || 0;
        if (blurLbl) blurLbl.textContent = `${v} px`;
        deps.getPrefs().bg_blur = v;
        deps.applyBackgroundFilters?.();
    });
    blurRange?.addEventListener('change', () => deps.saveUiState());
    document.getElementById('rt-opt-bg-reset-filters')?.addEventListener('click', async () => {
        deps.getPrefs().bg_dim = 35;
        deps.getPrefs().bg_blur = 0;
        syncPanelsFromState();
        deps.applyBackgroundFilters?.();
        await deps.saveUiState();
        deps.showToast('Background filters reset');
    });

    // Feature Visibility Toggles
    document.getElementById('rt-opt-feat-attach')?.addEventListener('change', (e) => { deps.getPrefs().enable_attach_image = e.target.checked; saveAndApply(); });
    document.getElementById('rt-opt-feat-imggen')?.addEventListener('change', (e) => { deps.getPrefs().enable_image_gen = e.target.checked; saveAndApply(); });
    document.getElementById('rt-opt-feat-tts')?.addEventListener('change', (e) => { deps.getPrefs().enable_tts = e.target.checked; saveAndApply(); });
    document.getElementById('rt-opt-auto-turns')?.addEventListener('change', (e) => {
        const val = Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 5));
        e.target.value = String(val);
        deps.getPrefs().auto_mode_turns = val;
        const popInp = document.getElementById('rt-auto-turns-inp');
        if (popInp) popInp.value = String(val);
        deps.saveUiState();
    });

    // TTS Settings
    let cachedSapiVoices = [];
    invoke('list_system_tts_voices')
        .then(list => {
            if (Array.isArray(list)) {
                cachedSapiVoices = list;
                refreshTtsVoiceOptions?.();
            }
        })
        .catch(() => {});

    const populateTtsVoices = () => {
        const sel = document.getElementById('rt-opt-tts-voice');
        if (!sel) return;
        const prefs = deps.getPrefs?.() || {};
        const mode = document.getElementById('rt-opt-tts-provider')?.value || prefs.tts_provider || 'browser';
        const curVoice = String(prefs.tts_voice || '');

        if (mode === 'api') {
            const apiVoices = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'];
            sel.innerHTML = apiVoices
                .map(v => `<option value="${deps.esc(v)}">${deps.esc(v)}</option>`)
                .join('');
            sel.value = apiVoices.includes(curVoice) ? curVoice : 'alloy';
            return;
        }

        const merged = new Map();
        const webVoices = window.speechSynthesis?.getVoices?.() || [];
        for (const v of webVoices) {
            if (!v?.name) continue;
            merged.set(v.name, `${v.name}${v.lang ? ` (${v.lang})` : ''}`);
        }
        for (const sv of cachedSapiVoices) {
            if (!sv?.name || merged.has(sv.name)) continue;
            const meta = [sv.culture, sv.gender].filter(Boolean).join(', ');
            merged.set(sv.name, meta ? `${sv.name} (${meta})` : sv.name);
        }

        const opts = [`<option value="">System Default Voice</option>`];
        for (const [name, label] of merged.entries()) {
            opts.push(`<option value="${deps.esc(name)}">${deps.esc(label)}</option>`);
        }
        sel.innerHTML = opts.join('');
        if (curVoice && merged.has(curVoice)) {
            sel.value = curVoice;
        } else if (curVoice) {
            const fuzzy = [...merged.keys()].find(k => k.toLowerCase().includes(curVoice.toLowerCase()));
            sel.value = fuzzy || '';
        } else {
            sel.value = '';
        }
    };
    refreshTtsVoiceOptions = populateTtsVoices;
    populateTtsVoices();
    setTimeout(populateTtsVoices, 350);
    setTimeout(populateTtsVoices, 1200);
    if (window.speechSynthesis && 'onvoiceschanged' in window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = populateTtsVoices;
    }
    document.getElementById('rt-opt-tts-provider')?.addEventListener('change', (e) => {
        deps.getPrefs().tts_provider = e.target.value;
        document.getElementById('rt-tts-ep-row')?.classList.toggle('hidden', e.target.value !== 'api');
        populateTtsVoices();
        deps.saveUiState();
    });
    document.getElementById('rt-opt-tts-endpoint')?.addEventListener('change', (e) => { deps.getPrefs().tts_endpoint = e.target.value.trim(); deps.saveUiState(); });
    document.getElementById('rt-opt-tts-voice')?.addEventListener('change', (e) => { deps.getPrefs().tts_voice = e.target.value.trim(); deps.saveUiState(); });
    const ttsRateRange = document.getElementById('rt-opt-tts-rate');
    const ttsRateLbl = document.getElementById('rt-opt-tts-rate-val');
    ttsRateRange?.addEventListener('input', () => {
        const v = Number(ttsRateRange.value) || 1;
        if (ttsRateLbl) ttsRateLbl.textContent = `${v.toFixed(2)}x`;
    });
    ttsRateRange?.addEventListener('change', () => {
        deps.getPrefs().tts_rate = Number(ttsRateRange.value) || 1.0;
        deps.saveUiState();
    });
    document.getElementById('rt-opt-tts-auto')?.addEventListener('change', (e) => { deps.getPrefs().tts_auto_play = e.target.checked; deps.saveUiState(); });
    document.getElementById('rt-opt-tts-test')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (deps.isTtsPlaying?.() && deps.getTtsState?.()?.source === 'test') {
            deps.stopAllTtsPlayback?.();
            return;
        }
        deps.speakAssistantText?.('Text to speech preview is ready.', { restart: true, force: true, msgIndex: null, source: 'test' });
    });
    document.getElementById('ccm-opt-dc-mode')?.addEventListener('change', (e) => { deps.getPrefs().dialogue_color_mode = e.target.value; saveAndApply(); });
    document.getElementById('ccm-opt-dc-target')?.addEventListener('change', (e) => { deps.getPrefs().dialogue_color_target = Number(e.target.value); saveAndApply(); });
    const staticBtn = document.getElementById('ccm-opt-dc-static');
    staticBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const current = staticBtn.dataset.hex || deps.getPrefs().dialogue_static_color || '#e18a24';
        deps.openColorPopover?.(staticBtn, current, {
            onInput: (hex) => {
                deps.getPrefs().dialogue_static_color = hex;
                staticBtn.style.backgroundColor = hex;
                staticBtn.dataset.hex = hex;
                deps.updateDialogueStyles?.();
                clearTimeout(staticSaveTimer);
                staticSaveTimer = setTimeout(() => deps.saveUiState(), 160);
            },
            onCommit: (hex) => {
                clearTimeout(staticSaveTimer);
                deps.getPrefs().dialogue_static_color = hex;
                staticBtn.style.backgroundColor = hex;
                staticBtn.dataset.hex = hex;
                saveAndApply();
            },
        });
    });

    const hlBtn = document.getElementById('rt-opt-hl-color');
    let hlSaveTimer = null;
    hlBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const current = hlBtn.dataset.hex || deps.getPrefs().highlight_color || '#f5c55a';
        deps.openColorPopover?.(hlBtn, current, {
            onInput: (hex) => {
                deps.getPrefs().highlight_color = hex;
                hlBtn.style.backgroundColor = hex;
                hlBtn.dataset.hex = hex;
                clearTimeout(hlSaveTimer);
                hlSaveTimer = setTimeout(() => deps.saveUiState(), 160);
            },
            onCommit: (hex) => {
                clearTimeout(hlSaveTimer);
                deps.getPrefs().highlight_color = hex;
                hlBtn.style.backgroundColor = hex;
                hlBtn.dataset.hex = hex;
                deps.saveUiState();
            },
        });
    });

    const memOpRange = document.getElementById('rt-opt-mem-opacity');
    const memOpLbl = document.getElementById('rt-opt-mem-opacity-val');
    memOpRange?.addEventListener('input', () => {
        const v = Math.max(5, Math.min(75, Number(memOpRange.value) || 14));
        if (memOpLbl) memOpLbl.textContent = `${v}%`;
        deps.getPrefs().memory_ghost_opacity = v;
        document.documentElement.style.setProperty('--rt-qm-ghost-opacity', (v / 100).toFixed(2));
    });
    memOpRange?.addEventListener('change', () => deps.saveUiState());
    document.getElementById('rt-opt-notify-unfocused')?.addEventListener('change', (e) => {
        deps.getPrefs().notify_only_unfocused = e.target.checked;
        deps.saveUiState();
    });
    document.getElementById('rt-opt-notify-sound')?.addEventListener('change', (e) => {
        deps.getPrefs().notification_sound = e.target.value;
        deps.saveUiState();
        playNotificationSound(e.target.value, deps.getPrefs().notification_volume ?? 80);
    });
    const volRange = document.getElementById('rt-opt-notify-vol');
    const volLbl = document.getElementById('rt-opt-notify-vol-val');
    volRange?.addEventListener('input', () => {
        if (volLbl) volLbl.textContent = `${volRange.value}%`;
    });
    volRange?.addEventListener('change', () => {
        deps.getPrefs().notification_volume = Number(volRange.value) || 0;
        deps.saveUiState();
    });
    document.getElementById('rt-opt-notify-test')?.addEventListener('click', () => {
        const prefs = deps.getPrefs();
        playNotificationSound(prefs.notification_sound, prefs.notification_volume ?? 80);
    });
    const notifyFile = document.getElementById('rt-opt-notify-file');
    document.getElementById('rt-opt-notify-upload')?.addEventListener('click', () => notifyFile?.click());
    notifyFile?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
            deps.showToast('Audio file too large (>5 MB)', true);
            return;
        }
        const reader = new FileReader();
        reader.onload = async () => {
            saveCustomNotificationSound(file.name, reader.result);
            deps.getPrefs().notification_sound = 'custom';
            populateNotificationSoundSelect('custom');
            await deps.saveUiState();
            playNotificationSound('custom', deps.getPrefs().notification_volume ?? 80);
            deps.showToast(`Loaded "${file.name}" ✓`);
        };
        reader.readAsDataURL(file);
    });
    document.getElementById('rt-st-import-open')?.addEventListener('click', openSillyTavernImportModal);
    document.getElementById('rt-purge-open')?.addEventListener('click', openPurgeAllDataModal);
    document.getElementById('rt-profile-export-open')?.addEventListener('click', openProfileExportModal);
    document.getElementById('rt-profile-import-open')?.addEventListener('click', openProfileImportModal);

    // Multi-User Profiles & Server Config (config.yaml + Browser Launcher)
    const refreshProfilesAndServerConfig = async () => {
        try {
            const [cfg, users] = await Promise.all([
                invoke('get_server_config'),
                invoke('list_user_profiles'),
            ]);
            const sel = document.getElementById('rt-user-select');
            if (sel) {
                const list = new Set([...(users || []), cfg?.active_user || 'default-user']);
                sel.innerHTML = [...list].sort().map(u => `<option value="${deps.esc(u)}">${deps.esc(u)}</option>`).join('');
                sel.value = cfg?.active_user || 'default-user';
            }
        } catch { /* ignore on non-server stub */ }
    };
    refreshProfilesAndServerConfig();

    document.getElementById('rt-user-select')?.addEventListener('change', async (e) => {
        const nextUser = e.target.value;
        if (!nextUser) return;
        try {
            await themeWrite;
            const active = await invoke('switch_user_profile', { userHandle: nextUser });
            await deps.reloadAllState?.({ resetChat: true });
            await refreshWorldInfoDrawer();
            await refreshBackgroundsDrawer();
            await refreshMachineSecretsInfo();
            await refreshProfilesAndServerConfig();
            deps.showToast(`Switched profile to "${active}" ✓`);
        } catch (err) {
            deps.showToast(`Profile switch failed: ${err}`, true);
        }
    });

    document.getElementById('rt-user-new')?.addEventListener('click', () => {
        deps.showDialog(`
            <div class="ccm-dlg-content">
                <h3>New User Profile</h3>
                <input type="text" id="rt-new-user-handle" class="ccm-field-input" placeholder="Profile handle" style="margin:12px 0" />
                <div class="ccm-dlg-actions">
                    <button type="button" id="rt-new-user-ok" class="ccm-btn-primary">Create &amp; Switch</button>
                    <button type="button" id="rt-new-user-no" class="ccm-btn-secondary">Cancel</button>
                </div>
            </div>
        `);
        const inp = document.getElementById('rt-new-user-handle');
        inp?.focus();
        document.getElementById('rt-new-user-no')?.addEventListener('click', deps.closeDialog);
        document.getElementById('rt-new-user-ok')?.addEventListener('click', async () => {
            const handle = inp?.value.trim();
            deps.closeDialog();
            if (!handle) return;
            try {
                await themeWrite;
                const active = await invoke('create_user_profile', { userHandle: handle });
                await deps.reloadAllState?.({ resetChat: true });
                await refreshWorldInfoDrawer();
                await refreshBackgroundsDrawer();
                await refreshMachineSecretsInfo();
                await refreshProfilesAndServerConfig();
                deps.showToast(`Created profile "${active}" ✓`);
            } catch (err) {
                deps.showToast(`Profile error: ${err}`, true);
            }
        });
    });

    bindBrowserMode(invoke, deps.showToast);
    initDraggableModals();
}

function openSillyTavernImportModal() {
    let lastScan = null;
    deps.showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left rt-import-dlg">
            <h3 style="margin:0 0 10px">📥 Port Data from SillyTavern</h3>
            <label class="ccm-form-label">SillyTavern Folder
                <div style="display:flex;gap:6px;margin-top:4px">
                    <input type="text" id="rt-st-path" class="ccm-field-input" style="flex:1" placeholder="Path to SillyTavern" />
                    <button type="button" id="rt-st-browse" class="ccm-btn-secondary">Browse…</button>
                    <button type="button" id="rt-st-scan" class="ccm-btn-primary">Scan</button>
                </div>
            </label>
            <div id="rt-st-handle-row" class="hidden" style="margin-top:10px">
                <label class="ccm-form-label">SillyTavern User Profile
                    <select id="rt-st-handle" class="ccm-field-input" style="margin-top:4px"></select>
                </label>
            </div>
            <div id="rt-st-scan-box" class="rt-st-scan-box">
                <span class="ccm-muted">Ready</span>
            </div>
            <div class="rt-st-checks">
                <label class="rt-check-row"><input type="checkbox" id="rt-st-bg" checked /><span>Backgrounds <em id="rt-cnt-bg" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-st-chars" checked /><span>Characters <em id="rt-cnt-chars" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-st-personas" checked /><span>Personas &amp; Avatars <em id="rt-cnt-personas" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-st-lore" checked /><span>LoreBooks (World Info) <em id="rt-cnt-lore" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-st-fmt" checked /><span>Advanced Formatting Presets (Context / Instruct / SysPrompt / Reasoning) <em id="rt-cnt-fmt" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-st-gen" checked /><span>Chat Generation Presets (OpenAI &amp; TextGen Settings) <em id="rt-cnt-gen" class="ccm-muted"></em></span></label>
                <hr class="rt-hr" />
                <label class="rt-check-row"><input type="checkbox" id="rt-st-overwrite" checked /><span>Overwrite items with matching filenames in RustyTavern</span></label>
            </div>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-st-run" class="ccm-btn-primary" disabled>Copy Data into RustyTavern</button>
                <button type="button" id="rt-st-cancel" class="ccm-btn-secondary">Close</button>
            </div>
        </div>
    `, true);

    const pathEl = document.getElementById('rt-st-path');
    const handleRow = document.getElementById('rt-st-handle-row');
    const handleSel = document.getElementById('rt-st-handle');
    const scanBox = document.getElementById('rt-st-scan-box');
    const runBtn = document.getElementById('rt-st-run');

    const updateCounts = (scan) => {
        lastScan = scan;
        const setC = (id, n) => {
            const el = document.getElementById(id);
            if (el) el.textContent = scan ? `(${n} found)` : '';
        };
        setC('rt-cnt-bg', scan?.backgrounds ?? 0);
        setC('rt-cnt-chars', scan?.characters ?? 0);
        setC('rt-cnt-personas', scan?.personas ?? 0);
        setC('rt-cnt-lore', scan?.lorebooks ?? 0);
        setC('rt-cnt-fmt', scan?.formatting_presets ?? 0);
        setC('rt-cnt-gen', scan?.generation_presets ?? 0);
    };

    const runScan = async (preferredHandle = null) => {
        const sourcePath = pathEl.value.trim();
        if (!sourcePath) {
            deps.showToast('Enter or browse to a SillyTavern folder first', true);
            return;
        }
        scanBox.innerHTML = '<span class="ccm-muted">Scanning SillyTavern directory…</span>';
        runBtn.disabled = true;
        try {
            const scan = await invoke('scan_sillytavern_dir', { sourcePath, userHandle: preferredHandle });
            updateCounts(scan);
            if (scan.available_handles?.length > 1) {
                handleRow.classList.remove('hidden');
                handleSel.innerHTML = scan.available_handles
                    .map(h => `<option value="${deps.esc(h)}" ${h === scan.user_handle ? 'selected' : ''}>${deps.esc(h)}</option>`)
                    .join('');
            } else {
                handleRow.classList.add('hidden');
            }
            const total = scan.backgrounds + scan.characters + scan.personas + scan.lorebooks + scan.formatting_presets + scan.generation_presets;
            scanBox.innerHTML = `<strong>✓ Detected SillyTavern user:</strong> <code>${deps.esc(scan.user_handle)}</code><br><span class="ccm-muted" style="font-size:0.78rem">${deps.esc(scan.user_dir)} • ${total} item(s) ready to copy</span>`;
            runBtn.disabled = total === 0;
        } catch (err) {
            updateCounts(null);
            handleRow.classList.add('hidden');
            scanBox.innerHTML = `<span style="color:var(--ccm-red)">${deps.esc(String(err))}</span>`;
        }
    };

    document.getElementById('rt-st-browse').addEventListener('click', async () => {
        try {
            const picked = await invoke('pick_sillytavern_folder');
            if (picked) {
                pathEl.value = picked;
                await runScan();
            }
        } catch (err) {
            deps.showToast(`Folder picker error: ${err}`, true);
        }
    });
    document.getElementById('rt-st-scan').addEventListener('click', () => runScan());
    handleSel.addEventListener('change', () => runScan(handleSel.value));
    document.getElementById('rt-st-cancel').addEventListener('click', deps.closeDialog);

    runBtn.addEventListener('click', async () => {
        if (!lastScan) return;
        runBtn.disabled = true;
        runBtn.textContent = 'Copying…';
        try {
            const report = await invoke('import_sillytavern_data', {
                options: {
                    source_path: pathEl.value.trim(),
                    user_handle: lastScan.user_handle,
                    overwrite_existing: document.getElementById('rt-st-overwrite').checked,
                    import_backgrounds: document.getElementById('rt-st-bg').checked,
                    import_characters: document.getElementById('rt-st-chars').checked,
                    import_personas: document.getElementById('rt-st-personas').checked,
                    import_lorebooks: document.getElementById('rt-st-lore').checked,
                    import_formatting_presets: document.getElementById('rt-st-fmt').checked,
                    import_generation_presets: document.getElementById('rt-st-gen').checked,
                },
            });
            await deps.reloadAllState?.();
            await refreshWorldInfoDrawer();
            await refreshBackgroundsDrawer();
            const warnHtml = report.warnings?.length
                ? `<div class="ccm-muted" style="font-size:0.76rem;margin-top:6px">Skipped/Warnings (${report.warnings.length}): ${deps.esc(report.warnings.slice(0, 3).join('; '))}</div>`
                : '';
            scanBox.innerHTML = `
                <strong>✓ Copied into RustyTavern cleanly (source untouched):</strong>
                <div style="font-size:0.8rem;margin-top:4px">
                    Backgrounds: <strong>${report.backgrounds_copied}</strong> ·
                    Characters: <strong>${report.characters_copied}</strong> ·
                    Personas: <strong>${report.personas_copied}</strong> ·
                    LoreBooks: <strong>${report.lorebooks_copied}</strong> ·
                    Formatting: <strong>${report.formatting_presets_copied}</strong> ·
                    Generation: <strong>${report.generation_presets_copied}</strong>
                </div>${warnHtml}`;
            deps.showToast('SillyTavern data copied ✓');
            runBtn.textContent = 'Copy Again';
            runBtn.disabled = false;
        } catch (err) {
            deps.showToast(`Import failed: ${err}`, true);
            runBtn.textContent = 'Copy Data into RustyTavern';
            runBtn.disabled = false;
        }
    });
}

function openProfileExportModal() {
    deps.showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left rt-import-dlg">
            <h3 style="margin:0 0 8px">📤 Export Profile Bundle</h3>
            <p class="ccm-muted" style="margin:0 0 12px;font-size:0.82rem">
                Packages your selected profile data into a portable <code>.rtprofile.json</code> file. Unmodified bundled default presets and machine API keys are excluded automatically.
            </p>
            <div class="rt-st-checks">
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-chars" checked /><span>Custom Characters &amp; Galleries</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-presets" checked /><span>Custom Generation Profiles &amp; Presets</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-fmt" checked /><span>Custom Formatting (AI &amp; UI Styling)</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-lore" checked /><span>Custom Lorebooks (World Info)</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-bg" checked /><span>Custom Backgrounds</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-personas" checked /><span>Custom Personas &amp; Avatars</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-chats" checked /><span>Chats, Story Summaries &amp; Quick Memories</span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pex-settings" checked /><span>General Generation Settings (Model &amp; Provider, no API keys)</span></label>
            </div>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-pex-run" class="ccm-btn-primary">Export Profile (.rtprofile.json)</button>
                <button type="button" id="rt-pex-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `, true);

    document.getElementById('rt-pex-cancel')?.addEventListener('click', deps.closeDialog);
    document.getElementById('rt-pex-run')?.addEventListener('click', async () => {
        const runBtn = document.getElementById('rt-pex-run');
        if (runBtn) {
            runBtn.disabled = true;
            runBtn.textContent = 'Exporting…';
        }
        const options = {
            include_characters: Boolean(document.getElementById('rt-pex-chars')?.checked),
            include_presets: Boolean(document.getElementById('rt-pex-presets')?.checked),
            include_formatting: Boolean(document.getElementById('rt-pex-fmt')?.checked),
            include_lorebooks: Boolean(document.getElementById('rt-pex-lore')?.checked),
            include_backgrounds: Boolean(document.getElementById('rt-pex-bg')?.checked),
            include_personas: Boolean(document.getElementById('rt-pex-personas')?.checked),
            include_chats: Boolean(document.getElementById('rt-pex-chats')?.checked),
            include_settings: Boolean(document.getElementById('rt-pex-settings')?.checked),
        };
        try {
            const activeHandle = document.getElementById('rt-user-select')?.value || 'profile';
            const savedPath = await invoke('export_profile_bundle_to_dialog', {
                options,
                defaultName: `${activeHandle}.rtprofile.json`,
            });
            if (savedPath) {
                deps.closeDialog();
                deps.showToast(`Profile exported ✓`);
                return;
            }
            // Fallback for browsers / non-Windows if dialog was cancelled or unavailable
            const jsonStr = await invoke('export_profile_bundle_json', { options });
            const blob = new Blob([jsonStr], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `${activeHandle}.rtprofile.json`;
            a.click();
            URL.revokeObjectURL(a.href);
            deps.closeDialog();
            deps.showToast('Profile bundle downloaded ✓');
        } catch (err) {
            deps.showToast(`Export failed: ${err}`, true);
            if (runBtn) {
                runBtn.disabled = false;
                runBtn.textContent = 'Export Profile (.rtprofile.json)';
            }
        }
    });
}

function openProfileImportModal() {
    let loadedJsonStr = '';
    let loadedSummary = null;

    deps.showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left rt-import-dlg">
            <h3 style="margin:0 0 8px">📥 Import Profile Bundle</h3>
            <p class="ccm-muted" style="margin:0 0 10px;font-size:0.82rem">
                Import a <code>.rtprofile.json</code> backup. Bundled default presets and identical backgrounds are deduplicated automatically.
            </p>
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
                <button type="button" id="rt-pim-pick" class="ccm-btn-secondary">Choose .rtprofile.json File…</button>
                <span id="rt-pim-fname" class="ccm-muted" style="font-size:0.8rem">No file selected</span>
                <input type="file" id="rt-pim-file" accept=".json,.rtprofile.json" hidden />
            </div>
            <div id="rt-pim-summary" class="rt-st-scan-box">
                <span class="ccm-muted">Select a RustyTavern profile bundle to inspect contents.</span>
            </div>
            <div class="rt-st-checks">
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-chars" checked /><span>Custom Characters <em id="rt-pcnt-chars" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-presets" checked /><span>Custom Generation Profiles &amp; Presets <em id="rt-pcnt-presets" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-fmt" checked /><span>Custom Formatting <em id="rt-pcnt-fmt" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-lore" checked /><span>Custom Lorebooks <em id="rt-pcnt-lore" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-bg" checked /><span>Custom Backgrounds (deduplicated) <em id="rt-pcnt-bg" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-personas" checked /><span>Custom Personas <em id="rt-pcnt-personas" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-chats" checked /><span>Chats &amp; Memories <em id="rt-pcnt-chats" class="ccm-muted"></em></span></label>
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-settings" checked /><span>General Generation Settings <em id="rt-pcnt-settings" class="ccm-muted"></em></span></label>
                <hr class="rt-hr" />
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-new-profile" /><span>Import into a brand-new User Profile handle:</span></label>
                <input type="text" id="rt-pim-new-handle" class="ccm-field-input hidden" placeholder="Profile handle" style="margin-top:2px" />
                <label class="rt-check-row"><input type="checkbox" id="rt-pim-overwrite" checked /><span>Overwrite items with matching names in target profile</span></label>
            </div>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-pim-run" class="ccm-btn-primary" disabled>Import Profile</button>
                <button type="button" id="rt-pim-cancel" class="ccm-btn-secondary">Close</button>
            </div>
        </div>
    `, true);

    const fileInp = document.getElementById('rt-pim-file');
    const fnameEl = document.getElementById('rt-pim-fname');
    const sumBox = document.getElementById('rt-pim-summary');
    const runBtn = document.getElementById('rt-pim-run');
    const newProfChk = document.getElementById('rt-pim-new-profile');
    const newHandleInp = document.getElementById('rt-pim-new-handle');

    newProfChk?.addEventListener('change', () => {
        newHandleInp?.classList.toggle('hidden', !newProfChk.checked);
        if (newProfChk.checked && !newHandleInp.value.trim() && loadedSummary?.source_handle) {
            newHandleInp.value = `${loadedSummary.source_handle}-import`;
        }
    });

    document.getElementById('rt-pim-pick')?.addEventListener('click', () => fileInp?.click());
    document.getElementById('rt-pim-cancel')?.addEventListener('click', deps.closeDialog);

    fileInp?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (fnameEl) fnameEl.textContent = file.name;
        sumBox.innerHTML = '<span class="ccm-muted">Inspecting profile bundle…</span>';
        runBtn.disabled = true;
        try {
            loadedJsonStr = await file.text();
            loadedSummary = await invoke('inspect_profile_bundle_json', { jsonStr: loadedJsonStr });
            const setC = (id, text) => {
                const el = document.getElementById(id);
                if (el) el.textContent = text;
            };
            setC('rt-pcnt-chars', `(${loadedSummary.characters})`);
            setC('rt-pcnt-presets', `(${loadedSummary.custom_presets} custom)`);
            setC('rt-pcnt-fmt', loadedSummary.has_formatting ? '(included)' : '(none)');
            setC('rt-pcnt-lore', `(${loadedSummary.lorebooks})`);
            setC('rt-pcnt-bg', `(${loadedSummary.backgrounds})`);
            setC('rt-pcnt-personas', `(${loadedSummary.personas})`);
            setC('rt-pcnt-chats', `(${loadedSummary.chats} chats, ${loadedSummary.groups} groups)`);
            setC('rt-pcnt-settings', loadedSummary.has_settings ? '(included)' : '(none)');
            sumBox.innerHTML = `<strong>✓ Valid RustyTavern Profile</strong> · Source: <code>${deps.esc(loadedSummary.source_handle || 'unknown')}</code><br><span class="ccm-muted" style="font-size:0.78rem">${loadedSummary.characters} chars · ${loadedSummary.custom_presets} presets · ${loadedSummary.lorebooks} lorebooks · ${loadedSummary.backgrounds} backgrounds · ${loadedSummary.personas} personas · ${loadedSummary.chats} chats</span>`;
            runBtn.disabled = false;
        } catch (err) {
            loadedJsonStr = '';
            loadedSummary = null;
            sumBox.innerHTML = `<span style="color:var(--ccm-red)">Invalid profile bundle: ${deps.esc(String(err))}</span>`;
        }
    });

    runBtn?.addEventListener('click', async () => {
        if (!loadedJsonStr) return;
        runBtn.disabled = true;
        runBtn.textContent = 'Importing…';
        try {
            if (newProfChk?.checked) {
                const targetHandle = newHandleInp?.value.trim();
                if (!targetHandle) {
                    deps.showToast('Enter a handle for the new profile first', true);
                    runBtn.disabled = false;
                    runBtn.textContent = 'Import Profile';
                    return;
                }
                await invoke('create_user_profile', { userHandle: targetHandle });
            }
            const options = {
                overwrite_existing: Boolean(document.getElementById('rt-pim-overwrite')?.checked),
                import_characters: Boolean(document.getElementById('rt-pim-chars')?.checked),
                import_presets: Boolean(document.getElementById('rt-pim-presets')?.checked),
                import_formatting: Boolean(document.getElementById('rt-pim-fmt')?.checked),
                import_lorebooks: Boolean(document.getElementById('rt-pim-lore')?.checked),
                import_backgrounds: Boolean(document.getElementById('rt-pim-bg')?.checked),
                import_personas: Boolean(document.getElementById('rt-pim-personas')?.checked),
                import_chats: Boolean(document.getElementById('rt-pim-chats')?.checked),
                import_settings: Boolean(document.getElementById('rt-pim-settings')?.checked),
            };
            const report = await invoke('import_profile_bundle_json', { jsonStr: loadedJsonStr, options });
            deps.clearBackgroundsCache?.();
            await deps.reloadAllState?.({ resetChat: Boolean(newProfChk?.checked) });
            await refreshWorldInfoDrawer();
            await refreshBackgroundsDrawer();
            const dupNote = report.backgrounds_skipped_duplicates + report.presets_skipped_defaults;
            sumBox.innerHTML = `
                <strong>✓ Profile Imported Cleanly (${dupNote} defaults/duplicates skipped):</strong>
                <div style="font-size:0.8rem;margin-top:4px">
                    Characters: <strong>${report.characters_imported}</strong> ·
                    Custom Presets: <strong>${report.presets_imported}</strong> ·
                    Lorebooks: <strong>${report.lorebooks_imported}</strong> ·
                    Backgrounds: <strong>${report.backgrounds_imported}</strong> ·
                    Personas: <strong>${report.personas_imported}</strong> ·
                    Chats &amp; Memories: <strong>${report.chats_imported}</strong>
                </div>`;
            deps.showToast('Profile imported cleanly ✓');
            runBtn.textContent = 'Imported ✓';
            runBtn.disabled = false;
        } catch (err) {
            deps.showToast(`Profile import failed: ${err}`, true);
            runBtn.textContent = 'Import Profile';
            runBtn.disabled = false;
        }
    });
}

function openPurgeAllDataModal() {
    deps.showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin:0 0 6px;color:var(--ccm-red)">🗑️ Purge All Data &amp; Reset Defaults</h3>
            <p style="margin:0 0 10px;font-size:0.86rem">
                This will permanently delete all RustyTavern <strong>Characters, Groups, Chats &amp; Memories, Personas, Backgrounds, LoreBooks, Images, Custom Presets, Formatting, Local Caches, UI State, and Settings</strong> and restore vanilla factory defaults.
            </p>
            <label class="rt-check-row" style="margin:8px 0 14px">
                <input type="checkbox" id="rt-purge-secrets" />
                <span>Also delete saved per-machine API keys</span>
            </label>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-purge-confirm" class="ccm-btn-danger">Yes, Purge Everything</button>
                <button type="button" id="rt-purge-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `);
    document.getElementById('rt-purge-cancel').addEventListener('click', deps.closeDialog);
    document.getElementById('rt-purge-confirm').addEventListener('click', async () => {
        const purgeSecrets = Boolean(document.getElementById('rt-purge-secrets')?.checked);
        try {
            const report = await invoke('purge_all_data', { purgeSecrets });
            deps.clearAllClientCachesOnPurge?.();
            deps.closeDialog();
            closeAllDrawers(null);
            await deps.reloadAllState?.({ resetChat: true });
            await refreshWorldInfoDrawer();
            await refreshBackgroundsDrawer();
            await refreshMachineSecretsInfo();
            deps.showToast(`Purged ${report.removed_entries} items — vanilla defaults restored ✓`);
        } catch (err) {
            deps.showToast(`Purge failed: ${err}`, true);
        }
    });
}

/**
 * Initializes draggable modal behavior on all `.rt-floating-modal` & `.rt-movable-drawer` elements.
 */
function initDraggableModals() {
    document.querySelectorAll('.drawer-content').forEach((modal) => {
        const handle = modal.querySelector('.rt-drag-handle') || modal.querySelector('.rt-drawer-head');
        if (!handle) return;

        const resetBtn = modal.querySelector('.rt-drawer-reset-pos');
        const setDraggedPos = (x, y) => {
            modal.classList.add('rt-is-dragged');
            modal.style.setProperty('left', `${Math.round(x)}px`, 'important');
            modal.style.setProperty('top', `${Math.round(y)}px`, 'important');
            modal.style.setProperty('right', 'auto', 'important');
            modal.style.setProperty('bottom', 'auto', 'important');
            modal.style.setProperty('margin', '0', 'important');
        };

        const resetPos = () => {
            modal.classList.remove('rt-is-dragged');
            modal.style.removeProperty('left');
            modal.style.removeProperty('top');
            modal.style.removeProperty('right');
            modal.style.removeProperty('bottom');
            modal.style.removeProperty('margin');
            try {
                localStorage.removeItem(`rt_pos_${modal.id}`);
            } catch { /* ignore */ }
        };
        resetBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            resetPos();
        });

        // Restore saved position if valid
        try {
            const raw = localStorage.getItem(`rt_pos_${modal.id}`);
            if (raw) {
                const pos = JSON.parse(raw);
                if (typeof pos.x === 'number' && typeof pos.y === 'number') {
                    const maxX = Math.max(12, window.innerWidth - 140);
                    const maxY = Math.max(12, window.innerHeight - 64);
                    setDraggedPos(
                        Math.min(Math.max(12, pos.x), maxX),
                        Math.min(Math.max(12, pos.y), maxY),
                    );
                }
            }
        } catch { /* ignore */ }

        let isDragging = false;
        let activePointerId = null;
        let startX = 0;
        let startY = 0;
        let initialLeft = 0;
        let initialTop = 0;

        const onPointerDown = (e) => {
            if (e.button !== 0) return;
            // Ignore clicks directly on interactive buttons/inputs inside handle
            if (e.target.closest('button, input, select, textarea, a, .ccm-pill')) return;
            isDragging = true;
            activePointerId = e.pointerId;
            try { handle.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }

            const rect = modal.getBoundingClientRect();
            initialLeft = rect.left;
            initialTop = rect.top;
            startX = e.clientX;
            startY = e.clientY;

            setDraggedPos(initialLeft, initialTop);

            window.addEventListener('pointermove', onPointerMove, { passive: false });
            window.addEventListener('pointerup', onPointerUp);
            window.addEventListener('pointercancel', onPointerUp);
            e.preventDefault();
        };

        const onPointerMove = (e) => {
            if (!isDragging) return;
            e.preventDefault();
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;

            const modalW = modal.offsetWidth || 640;
            const maxX = Math.max(12, window.innerWidth - Math.min(modalW, window.innerWidth - 24) - 12);
            const maxY = Math.max(12, window.innerHeight - 64);

            const nextX = Math.min(Math.max(12, initialLeft + dx), maxX);
            const nextY = Math.min(Math.max(12, initialTop + dy), maxY);

            setDraggedPos(nextX, nextY);
        };

        const onPointerUp = () => {
            if (!isDragging) return;
            isDragging = false;
            if (activePointerId !== null) {
                try { handle.releasePointerCapture?.(activePointerId); } catch { /* ignore */ }
                activePointerId = null;
            }
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerUp);

            const rect = modal.getBoundingClientRect();
            try {
                localStorage.setItem(`rt_pos_${modal.id}`, JSON.stringify({ x: Math.round(rect.left), y: Math.round(rect.top) }));
            } catch { /* ignore */ }
        };

        handle.addEventListener('pointerdown', onPointerDown);
    });
}
