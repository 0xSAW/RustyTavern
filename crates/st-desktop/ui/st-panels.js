/**
 * ═══════════════════════════════════════════════════════════════════
 *  SillyTavern Drawers + Advanced Text Formatting & Local LLM Profiles
 *  - Generation & Sampler Profiles (#left-nav-panel)
 *  - API Connections & Local LLM Quick-Fill (#rm_api_block)
 *  - Full 3-Column Advanced Formatting (#AdvancedFormatting)
 *  - World Info (#WorldInfo)
 *  - Backgrounds (#Backgrounds)
 *  - Extensions & SAW MODERN UI Options (#rm_extensions_block)
 * ═══════════════════════════════════════════════════════════════════
 */

import {
    fetchSystemBackgrounds,
    uploadSystemBackground,
    applyActiveCharacterBackground,
} from './backgrounds-manager.js';
import {
    NOTIFICATION_SOUNDS,
    getCustomNotificationSound,
    saveCustomNotificationSound,
    playNotificationSound,
} from './notifications.js';

const { invoke } = window.__TAURI__.core;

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

const KEYLESS_PROVIDERS = new Set([
    'openai-compatible', 'custom', 'ollama', 'llamacpp', 'lmstudio',
    'koboldcpp', 'ooba', 'vllm', 'aphrodite', 'tabby', 'pollinations',
]);

const TEXT_COMPLETION_PROVIDERS = new Set([
    'openai-compatible', 'custom', 'ollama', 'llamacpp', 'lmstudio',
    'koboldcpp', 'ooba', 'vllm', 'aphrodite', 'tabby', 'openrouter',
    'togetherai', 'featherless', 'infermaticai', 'mancer', 'dreamgen', 'huggingface',
]);

const LOCAL_TEXTGEN_DEFAULT_PROVIDERS = new Set([
    'koboldcpp', 'ooba', 'llamacpp', 'aphrodite', 'tabby', 'vllm', 'ollama', 'lmstudio',
]);

let deps = {};
let gatherEndpointModels = null;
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
            const curProv = document.getElementById('api-provider')?.value || deps.getSettings?.()?.api_provider || 'openai-compatible';
            const k = await invoke('get_api_key', { provider: curProv });
            const keyEl = document.getElementById('api-key');
            if (keyEl) keyEl.value = k || '';
            updateApiKeyMaskPill();
            await refreshMachineSecretsInfo();
            const curEp = document.getElementById('api-endpoint')?.value?.trim();
            if (curEp && (KEYLESS_PROVIDERS.has(curProv) || (k && k.trim()))) {
                gatherEndpointModels?.({ silent: true, autoOpen: false });
            }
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
    }
    if (!listEl) return;

    const worlds = await invoke('list_worlds');
    const enabledCount = worlds.filter(w => w.enabled !== false).length;
    if (pillEl) pillEl.textContent = `${enabledCount}/${worlds.length} active`;

    if (!worlds.length) {
        listEl.innerHTML = `<div class="ccm-empty-box"><p>No Global Lorebooks yet</p></div>`;
        return;
    }

    listEl.innerHTML = worlds.map(w => {
        const isEnabled = w.enabled !== false;
        return `
        <div class="rt-wi-row ${isEnabled ? '' : 'rt-wi-off'}" data-file="${deps.esc(w.file_name)}">
            <div class="rt-wi-meta">
                <span class="rt-wi-name">📖 ${deps.esc(w.name)}</span>
                <span class="rt-wi-sub">${w.active_entry_count ?? w.entry_count}/${w.entry_count} entries · ${w.constant_count ?? 0} constant · ~${w.token_estimate ?? 0} tok</span>
            </div>
            <div class="rt-wi-actions">
                <button type="button" class="ccm-btn-xs rt-wi-edit" data-file="${deps.esc(w.file_name)}" title="Edit entries">✎ Entries</button>
                <button type="button" class="ccm-btn-xs ccm-btn-danger-ghost rt-wi-del" data-file="${deps.esc(w.file_name)}" title="Delete lorebook">🗑</button>
                <label class="rt-switch" title="${isEnabled ? 'Enabled for all profiles' : 'Disabled'}">
                    <input type="checkbox" class="rt-wi-toggle" data-file="${deps.esc(w.file_name)}" ${isEnabled ? 'checked' : ''} />
                    <span class="rt-switch-track"></span>
                </label>
            </div>
        </div>
        `;
    }).join('');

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
    const entries = Object.entries(book.entries || {});

    const renderModal = () => {
        const rows = entries.map(([key, e], idx) => `
            <div class="rt-wi-entry" data-idx="${idx}">
                <div style="display:flex;gap:6px;align-items:center">
                    <input type="text" class="ccm-field-input rt-we-comment" placeholder="Title / Comment" value="${deps.esc(e.comment || '')}" style="flex:1" />
                    <label class="rt-check-row"><input type="checkbox" class="rt-we-constant" ${e.constant ? 'checked' : ''} /><span>Constant</span></label>
                    <label class="rt-check-row"><input type="checkbox" class="rt-we-enabled" ${!e.disable ? 'checked' : ''} /><span>Active</span></label>
                    <button type="button" class="ccm-btn-xs ccm-btn-danger-ghost rt-we-del" data-idx="${idx}">✕</button>
                </div>
                <div class="ccm-per-options-grid">
                    <input type="text" class="ccm-field-input rt-af-code rt-we-keys" placeholder="Keys (comma-separated, or /regex/i)" value="${deps.esc((e.key || []).join(', '))}" />
                    <div style="display:flex;gap:6px">
                        <select class="ccm-field-input rt-we-pos">
                            <option value="0" ${(e.position ?? 0) === 0 ? 'selected' : ''}>Before Char</option>
                            <option value="1" ${e.position === 1 ? 'selected' : ''}>After Char</option>
                        </select>
                        <input type="number" class="ccm-field-input rt-we-order" style="width:76px" value="${Number(e.order ?? 100)}" title="Insertion order" />
                    </div>
                </div>
                <textarea class="ccm-field-edit rt-we-content" rows="2" placeholder="Lorebook entry content…">${deps.esc(e.content || '')}</textarea>
            </div>
        `).join('');

        deps.showDialog(`
            <div class="ccm-dlg-content ccm-dlg-left" style="width:min(94vw,680px)">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
                    <h3 style="margin:0">📖 ${deps.esc(book.name || fileName)}</h3>
                    <button type="button" id="rt-we-add" class="ccm-btn-xs">＋ Add Entry</button>
                </div>
                <div class="rt-wi-entries" id="rt-we-list">${rows || '<p class="ccm-muted">No entries yet.</p>'}</div>
                <div class="ccm-dlg-actions">
                    <button type="button" id="rt-we-save" class="ccm-btn-primary">Save Lorebook</button>
                    <button type="button" id="rt-we-cancel" class="ccm-btn-secondary">Cancel</button>
                </div>
            </div>
        `, true);

        const syncFromDom = () => {
            document.querySelectorAll('#rt-we-list .rt-wi-entry').forEach(el => {
                const i = Number(el.dataset.idx);
                const item = entries[i]?.[1];
                if (!item) return;
                item.comment = el.querySelector('.rt-we-comment')?.value || '';
                item.constant = Boolean(el.querySelector('.rt-we-constant')?.checked);
                item.disable = !el.querySelector('.rt-we-enabled')?.checked;
                item.key = (el.querySelector('.rt-we-keys')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
                item.position = parseInt(el.querySelector('.rt-we-pos')?.value, 10) || 0;
                item.order = parseInt(el.querySelector('.rt-we-order')?.value, 10) || 100;
                item.content = el.querySelector('.rt-we-content')?.value || '';
            });
        };

        document.getElementById('rt-we-add')?.addEventListener('click', () => {
            syncFromDom();
            const uid = Date.now() % 1000000;
            entries.push([String(entries.length), {
                uid,
                key: [],
                keysecondary: [],
                comment: 'New Entry',
                content: '',
                constant: false,
                selective: false,
                order: 100,
                position: 0,
                disable: false,
                case_sensitive: null,
            }]);
            renderModal();
        });

        document.querySelectorAll('.rt-we-del').forEach(b => {
            b.addEventListener('click', () => {
                syncFromDom();
                entries.splice(Number(b.dataset.idx), 1);
                renderModal();
            });
        });

        document.getElementById('rt-we-cancel')?.addEventListener('click', deps.closeDialog);
        document.getElementById('rt-we-save')?.addEventListener('click', async () => {
            syncFromDom();
            const map = {};
            entries.forEach(([, val], idx) => { map[String(idx)] = val; });
            book.entries = map;
            await invoke('save_world', { fileName, book });
            deps.closeDialog();
            await refreshWorldInfoDrawer();
            await refreshTokenCounter();
            deps.showToast(`Saved lorebook "${book.name || fileName}" ✓`);
        });
    };

    renderModal();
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
        populateSelect('gen-chat-preset', 'openai', fmt.chat_preset || 'Default'),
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

export function updateLastTokenUsage(usage) {
    lastUsageStats = usage || null;
    const dbgUsage = document.getElementById('gen-dbg-usage');
    if (dbgUsage && lastUsageStats) {
        const tag = lastUsageStats.estimated ? '~' : '';
        const modelLabel = lastUsageStats.model ? `${lastUsageStats.model} · ` : '';
        dbgUsage.textContent = `${modelLabel}${tag}In ${lastUsageStats.prompt_tokens} · Out ${lastUsageStats.completion_tokens} · Total ${lastUsageStats.total_tokens}`;
    }
    refreshTokenCounter();
}

export async function refreshTokenCounter() {
    const charFile = deps.getPreviewCharacterFile?.() || null;
    const chatFile = deps.getActiveChatFile?.() || null;
    try {
        const stats = await invoke('count_prompt_tokens', {
            characterFile: charFile,
            chatFile,
        });
        lastPromptStats = stats;
        const dbgModel = document.getElementById('gen-dbg-model');
        const dbgPrompt = document.getElementById('gen-dbg-prompt');
        const pill = document.getElementById('rt-token-pill');
        if (dbgModel) dbgModel.textContent = `${stats.model || '—'} (${stats.provider})`;
        if (dbgPrompt) {
            const prefix = stats.hf_exact ? '' : '~';
            const tag = stats.hf_exact ? ` · HF Exact (${stats.tokenizer_name})` : '';
            dbgPrompt.textContent = `${prefix}${stats.prompt_tokens} / ${stats.max_context_tokens} tok (sys ${stats.system_tokens} + hist ${stats.history_tokens})${tag}`;
        }
        if (pill) {
            const prefix = stats.hf_exact ? '' : '~';
            const matchesActiveModel = lastUsageStats && lastUsageStats.model === stats.model;
            const lastStr = matchesActiveModel
                ? ` · Last ${lastUsageStats.estimated ? '~' : ''}${lastUsageStats.prompt_tokens}+${lastUsageStats.completion_tokens}`
                : '';
            const hfTag = stats.hf_exact ? ' · HF' : '';
            pill.textContent = `${stats.model || 'No model'} · ${prefix}${stats.prompt_tokens}/${stats.max_context_tokens} tok${hfTag}${lastStr}`;
            pill.title = `${stats.tokenizer_name || 'Tokenizer'}${stats.hf_exact ? ' (Hugging Face exact)' : ' (Heuristic — sync HF tokenizer in Advanced Formatting)'}`;
        }
        renderChatPresetPrompts();
        deps.refreshInputTokenCount?.(true);
        refreshHfTokenizerStatus();
    } catch { /* ignore when state not ready */ }
}

function resolveClientTokenizerSlug(code, model) {
    const c = Number(code ?? 99);
    if (c === 0) return 'estimated';
    if (c >= 1 && c <= 3) return 'openai';
    if ([4, 5, 6, 7, 8, 12, 16].includes(c)) return 'llama3';
    if (c === 9 || c === 13) return 'gemma';
    if (c === 14 || c === 15) return 'qwen';
    if (c === 10 || c === 17) return 'mistral-nemo';
    if (c === 18) return 'deepseek-v3';
    const m = String(model || '').toLowerCase();
    if (m.includes('deepseek')) return 'deepseek-v3';
    if (m.includes('qwen') || m.includes('qwq')) return 'qwen';
    if (m.includes('gemma') || m.includes('gemini')) return 'gemma';
    if (m.includes('mistral') || m.includes('nemo') || m.includes('mixtral')) return 'mistral-nemo';
    if (m.includes('llama') || m.includes('hermes') || m.includes('dolphin')) return 'llama3';
    return 'openai';
}

export async function refreshHfTokenizerStatus() {
    const badge = document.getElementById('af-hf-status');
    const syncBtn = document.getElementById('af-hf-sync');
    if (!badge) return;
    try {
        const list = await invoke('get_tokenizer_status');
        const fmt = deps.getFormatting?.() || {};
        const s = deps.getSettings?.() || {};
        const code = Number(document.getElementById('af-tokenizer')?.value ?? fmt.tokenizer ?? 99);
        const slug = resolveClientTokenizerSlug(code, s.model);
        const custom = code === 99 ? list.find(x => x.slug === 'custom' && x.loaded) : null;
        const match = custom || list.find(x => x.slug === slug);
        if (code === 0) {
            badge.textContent = 'Heuristic Only (None)';
            badge.className = 'rt-hf-badge rt-hf-est';
            if (syncBtn) syncBtn.disabled = true;
            return;
        }
        if (syncBtn) syncBtn.disabled = false;
        if (match?.loaded) {
            const vocabFmt = Number(match.vocab_size || 0).toLocaleString();
            badge.textContent = `HF Exact ✓ · ${match.display_name} (${vocabFmt} vocab)`;
            badge.className = 'rt-hf-badge rt-hf-exact';
            badge.title = `Source: ${match.source || match.hf_repo || 'local tokenizer.json'}`;
        } else {
            const hint = match?.hf_repo ? ` (${match.hf_repo})` : '';
            badge.textContent = `Fallback Heuristic · ${match?.display_name || slug} not cached`;
            badge.className = 'rt-hf-badge rt-hf-est';
            badge.title = `Click Sync HF to download tokenizer.json${hint}, or Load .json offline`;
        }
    } catch { /* ignore when command unavailable */ }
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
    let peTokTimer = 0;
    const updateModalTok = () => {
        if (!tokEl || !contentEl) return;
        const val = contentEl.value || '';
        clearTimeout(peTokTimer);
        if (!val) { tokEl.textContent = '0'; return; }
        peTokTimer = setTimeout(async () => {
            try {
                const res = await invoke('count_text_tokens', { text: val });
                if (tokEl) tokEl.textContent = String(res.tokens);
            } catch {
                if (tokEl) tokEl.textContent = String(estimateLocalTokens(val));
            }
        }, 70);
    };
    updateModalTok();
    contentEl?.addEventListener('input', updateModalTok);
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
                <span class="rt-pt-move">
                    <button type="button" class="rt-pt-icon-btn rt-pt-up" data-idx="${idx}" title="Move up" ${idx === 0 ? 'disabled' : ''}>▲</button>
                    <button type="button" class="rt-pt-icon-btn rt-pt-dn" data-idx="${idx}" title="Move down" ${idx === items.length - 1 ? 'disabled' : ''}>▼</button>
                </span>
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

    const recalcPostHistory = () => {
        let seenHist = false;
        for (const entry of fmt.chat_prompts) {
            if (entry.identifier === 'chatHistory') {
                entry.post_history = false;
                seenHist = true;
            } else if (!entry.marker || seenHist) {
                entry.post_history = seenHist || entry.identifier === 'jailbreak';
            }
        }
    };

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
    const moveRow = async (idx, delta) => {
        const next = idx + delta;
        if (next < 0 || next >= fmt.chat_prompts.length) return;
        const [moved] = fmt.chat_prompts.splice(idx, 1);
        fmt.chat_prompts.splice(next, 0, moved);
        recalcPostHistory();
        await invoke('save_formatting', { formatting: fmt });
        renderChatPresetPrompts();
        await refreshTokenCounter();
    };
    listEl.querySelectorAll('.rt-pt-up').forEach(btn => {
        btn.addEventListener('click', () => moveRow(Number(btn.dataset.idx), -1));
    });
    listEl.querySelectorAll('.rt-pt-dn').forEach(btn => {
        btn.addEventListener('click', () => moveRow(Number(btn.dataset.idx), 1));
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
    }

    if (fmt) {
        const samp = fmt.sampler || {};
        const cs = fmt.chat_settings || {};
        const temp = s?.temperature ?? samp.temp ?? 0.8;
        setChk('gen-unlocked-ctx', cs.unlocked_context);
        setPairVal('gen-temp-range', 'gen-temp', String(temp));
        setVal('gen-topp', String(samp.top_p ?? 0.95));
        setVal('gen-minp', String(samp.min_p ?? 0.05));
        setPairVal('gen-topk-range', 'gen-topk', String(samp.top_k ?? 0));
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
        document.getElementById('af-inst-bind')?.classList.toggle('ccm-toggle-on', Boolean(fmt.instruct_bind_to_context));
        document.getElementById('af-inst-enabled')?.classList.toggle('ccm-toggle-on', Boolean(fmt.instruct_enabled));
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
        document.getElementById('af-sys-enabled')?.classList.toggle('ccm-toggle-on', Boolean(fmt.sysprompt_enabled));
        setVal('af-sys-content', sysp.content);
        setVal('af-sys-post', sysp.post_history);
        setVal('af-custom-stops', fmt.custom_stopping_strings || '[]');
        setChk('af-custom-stops-macro', fmt.custom_stopping_strings_macro !== false);
        setVal('af-tokenizer', String(fmt.tokenizer ?? 99));
        setVal('af-token-pad', String(fmt.token_padding ?? 0));
        refreshHfTokenizerStatus();

        const rsn = fmt.reasoning || {};
        setChk('af-rsn-parse', fmt.reasoning_auto_parse);
        setChk('af-rsn-expand', fmt.reasoning_auto_expand);
        setChk('af-rsn-hidden', fmt.reasoning_show_hidden);
        setChk('af-rsn-prompts', fmt.reasoning_add_to_prompts);
        setVal('af-rsn-pre', rsn.prefix);
        setVal('af-rsn-suf', rsn.suffix);
    }

    if (prefs) {
        setVal('ccm-opt-sidebar-pos', prefs.sidebar_position || 'left');
        setChk('ccm-opt-autohide-sidebar', prefs.auto_hide_sidebar);
        setChk('rt-opt-fullscreen', Boolean(prefs.fullscreen_mode));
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

        const ttsProv = prefs.tts_provider || 'browser';
        setVal('rt-opt-tts-provider', ttsProv);
        setVal('rt-opt-tts-endpoint', prefs.tts_endpoint || '');
        setVal('rt-opt-tts-voice', prefs.tts_voice || 'alloy');
        const rate = Number(prefs.tts_rate ?? 1.0);
        setVal('rt-opt-tts-rate', String(rate));
        const rateLbl = document.getElementById('rt-opt-tts-rate-val');
        if (rateLbl) rateLbl.textContent = `${rate.toFixed(2)}x`;
        setChk('rt-opt-tts-auto', Boolean(prefs.tts_auto_play));
        document.getElementById('rt-tts-ep-row')?.classList.toggle('hidden', ttsProv !== 'api');

        setChk('rt-opt-notify-unfocused', prefs.notify_only_unfocused !== false);
        setChk('rt-opt-notify-desktop', prefs.notify_desktop !== false);
        populateNotificationSoundSelect(prefs.notification_sound || 'chime');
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
    }
    syncChatCompletionLock();
}

function populateNotificationSoundSelect(selectedId = 'chime') {
    const sel = document.getElementById('rt-opt-notify-sound');
    if (!sel) return;
    const custom = getCustomNotificationSound();
    const opts = NOTIFICATION_SOUNDS.map(s => `<option value="${deps.esc(s.id)}">${deps.esc(s.label)}</option>`);
    if (custom?.name) {
        opts.push(`<option value="custom">Custom: ${deps.esc(custom.name)}</option>`);
    }
    sel.innerHTML = opts.join('');
    sel.value = selectedId;
    if (!sel.value) sel.value = 'chime';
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
    const badge = document.getElementById('api-machine-badge');
    const pathEl = document.getElementById('api-machine-path');
    const listEl = document.getElementById('api-machine-providers');
    if (!badge || !listEl) return;
    try {
        const info = await invoke('get_machine_info');
        badge.textContent = info.machine_name;
        badge.title = info.machine_id;
        if (pathEl) pathEl.textContent = info.secrets_path;
        const active = new Set([
            ...(info.configured_providers || []),
            ...(info.dev_override_providers || []),
        ]);
        if (!active.size) {
            listEl.innerHTML = '<span class="ccm-muted" style="font-size:0.75rem">No saved keys</span>';
            return;
        }
        listEl.innerHTML = [...active].sort().map(id => {
            const dev = info.dev_override_providers?.includes(id);
            const tag = dev ? 'Env Override' : 'Saved';
            return `<span class="ccm-pill rt-pill-ok">${deps.esc(id)}: ${tag}</span>`;
        }).join('');
    } catch (err) {
        badge.textContent = 'Unavailable';
    }
}

export function syncChatCompletionLock() {
    const s = deps.getSettings?.();
    const fmt = deps.getFormatting?.();
    const provEl = document.getElementById('api-provider');
    const textCompEl = document.getElementById('api-text-completion');
    const provider = provEl?.value || s?.api_provider || 'openai-compatible';
    const supportsText = TEXT_COMPLETION_PROVIDERS.has(provider);
    const useTextCompletion = Boolean(textCompEl ? textCompEl.checked : fmt?.use_text_completion);
    const isTextMode = supportsText && useTextCompletion;

    if (textCompEl) {
        textCompEl.disabled = !supportsText;
    }

    const apiBadge = document.getElementById('api-mode-badge');
    if (apiBadge) {
        apiBadge.textContent = isTextMode
            ? 'Text Completion'
            : (supportsText ? 'Chat Completion (Dual)' : 'Chat Completion Only');
        apiBadge.classList.toggle('rt-pill-ok', isTextMode);
    }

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
    fmt.lorebook_scan_depth = Math.max(1, intOr(document.getElementById('wi-scan-depth')?.value, 6));
    fmt.lorebook_budget_tokens = Math.max(64, intOr(document.getElementById('wi-token-budget')?.value, 800));
    fmt.lorebook_recursive = document.getElementById('wi-recursive')?.checked !== false;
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

    document.querySelectorAll('.rt-drawer-close').forEach(btn => {
        btn.addEventListener('click', () => {
            closeAllDrawers(null);
            deps.updateSidebarState?.();
        });
    });

    [
        ['gen-temp-range', 'gen-temp'],
        ['gen-topk-range', 'gen-topk'],
    ].forEach(([r, n]) => bindSliderNumber(r, n));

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

    ['wi-scan-depth', 'wi-token-budget', 'wi-recursive', 'wi-rag-enabled', 'wi-rag-topk', 'wi-rag-minscore'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', async () => {
            await persistFormatting();
            await refreshTokenCounter();
        });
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
        const name = document.getElementById('gen-chat-preset')?.value || fmt.chat_preset || 'Default';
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

    document.getElementById('af-tokenizer')?.addEventListener('change', async () => {
        await persistFormatting();
        await refreshHfTokenizerStatus();
        await refreshTokenCounter();
    });

    document.getElementById('af-hf-sync')?.addEventListener('click', async () => {
        const btn = document.getElementById('af-hf-sync');
        const customRepo = document.getElementById('af-hf-custom-repo')?.value.trim() || null;
        const code = intOr(document.getElementById('af-tokenizer')?.value, 99);
        if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ Syncing…';
        }
        try {
            const res = await invoke('sync_hf_tokenizer', {
                tokenizerCode: code,
                customRepo,
            });
            deps.showToast(`Synced HF tokenizer: ${res.display_name} (${Number(res.vocab_size).toLocaleString()} vocab) ✓`);
            await refreshHfTokenizerStatus();
            await refreshTokenCounter();
        } catch (err) {
            deps.showToast(`HF sync failed: ${err}`, true);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = '⬇ Sync HF';
            }
        }
    });

    document.getElementById('af-hf-import')?.addEventListener('click', () => {
        document.getElementById('af-hf-import-file')?.click();
    });
    document.getElementById('af-hf-import-file')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const code = intOr(document.getElementById('af-tokenizer')?.value, 99);
        try {
            const bytes = [...new Uint8Array(await file.arrayBuffer())];
            const res = await invoke('import_hf_tokenizer_json', {
                tokenizerCode: code,
                jsonBytes: bytes,
                fileName: file.name,
            });
            deps.showToast(`Loaded ${res.display_name} (${Number(res.vocab_size).toLocaleString()} vocab) ✓`);
            await refreshHfTokenizerStatus();
            await refreshTokenCounter();
        } catch (err) {
            deps.showToast(`Invalid tokenizer.json: ${err}`, true);
        }
    });

    // Save numeric Generation settings + samplers
    document.getElementById('gen-save-btn')?.addEventListener('click', async () => {
        const s = deps.getSettings();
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
    let gatheredModels = [];

    const renderGatheredModels = () => {
        if (!modelsListEl) return;
        const filter = (modelsFilterEl?.value || '').trim().toLowerCase();
        const current = (modelInputEl?.value || '').trim();
        const filtered = gatheredModels.filter(m => !filter || m.toLowerCase().includes(filter));
        if (modelsCountEl) modelsCountEl.textContent = String(gatheredModels.length);
        if (!gatheredModels.length) {
            modelsListEl.innerHTML = '<span class="ccm-muted" style="font-size:0.78rem">No models loaded</span>';
            return;
        }
        if (!filtered.length) {
            modelsListEl.innerHTML = '<span class="ccm-muted" style="font-size:0.78rem">No gathered models match your filter.</span>';
            return;
        }
        modelsListEl.innerHTML = filtered.map(m => {
            const active = m === current;
            return `<button type="button" class="rt-model-opt ${active ? 'rt-model-active' : ''}" data-model="${deps.esc(m)}">${active ? '✓ ' : ''}${deps.esc(m)}</button>`;
        }).join('');
        modelsListEl.querySelectorAll('.rt-model-opt').forEach(btn => {
            btn.addEventListener('click', async () => {
                const pickedModel = btn.dataset.model;
                if (modelInputEl) modelInputEl.value = pickedModel;
                renderGatheredModels();
                const s = deps.getSettings();
                const fmt = deps.getFormatting();
                const selProv = provEl?.value || s.api_provider;
                const selEp = document.getElementById('api-endpoint')?.value?.trim() || s.api_endpoint;
                const selKey = keyEl?.value || '';
                if (s) {
                    s.api_provider = selProv;
                    s.api_endpoint = selEp;
                    s.model = pickedModel;
                    await invoke('save_settings', { settings: s });
                    if (selKey.trim()) {
                        await invoke('save_api_key', { provider: selProv, apiKey: selKey });
                    }
                    if (fmt) {
                        fmt.use_text_completion = Boolean(document.getElementById('api-text-completion')?.checked);
                        await invoke('save_formatting', { formatting: fmt });
                    }
                    syncChatCompletionLock();
                    await refreshTokenCounter();
                }
                deps.showToast(`Active model: ${pickedModel}`);
            });
        });
    };

    gatherEndpointModels = async ({ silent = false, autoOpen = true } = {}) => {
        const provider = provEl?.value || 'openai-compatible';
        const endpoint = document.getElementById('api-endpoint')?.value?.trim() || '';
        const apiKey = keyEl?.value || '';
        const fetchBtn = document.getElementById('api-fetch-models-btn');
        if (!endpoint) {
            if (!silent) deps.showToast('Enter an Endpoint URL first', true);
            return [];
        }
        if (fetchBtn) { fetchBtn.disabled = true; fetchBtn.textContent = 'Fetching…'; }
        try {
            const models = await invoke('fetch_api_models', { provider, endpoint, apiKey });
            gatheredModels = Array.isArray(models) ? models : [];
            renderGatheredModels();
            if (autoOpen && modelsPanelEl) modelsPanelEl.open = true;
            if (!silent) deps.showToast(`Gathered ${gatheredModels.length} model(s) ✓`);
            return gatheredModels;
        } catch (err) {
            if (!silent) deps.showToast(`Could not gather models: ${err}`, true);
            return [];
        } finally {
            if (fetchBtn) { fetchBtn.disabled = false; fetchBtn.textContent = '↻ Fetch Models'; }
        }
    };

    const loadKeyIfNeeded = async (nextProvider, preserveIfSame) => {
        const prevProvider = provEl?.dataset.prevProvider || provEl?.value;
        if (provEl) provEl.dataset.prevProvider = nextProvider;
        if (preserveIfSame && prevProvider === nextProvider && keyEl?.value.trim()) {
            updateApiKeyMaskPill();
            return;
        }
        const key = await invoke('get_api_key', { provider: nextProvider });
        if (keyEl) keyEl.value = key || '';
        updateApiKeyMaskPill();
    };

    const applyDefaultTextCompletionForProvider = async (provider) => {
        const textCompEl = document.getElementById('api-text-completion');
        const fmt = deps.getFormatting?.();
        const nextText = LOCAL_TEXTGEN_DEFAULT_PROVIDERS.has(provider);
        if (textCompEl) textCompEl.checked = nextText;
        if (fmt) {
            fmt.use_text_completion = nextText;
            await invoke('save_formatting', { formatting: fmt });
        }
    };

    document.querySelectorAll('.rt-ep-preset').forEach(btn => {
        btn.addEventListener('click', async () => {
            const nextProv = btn.dataset.provider;
            document.getElementById('api-provider').value = nextProv;
            document.getElementById('api-endpoint').value = btn.dataset.url;
            await loadKeyIfNeeded(nextProv, true);
            await applyDefaultTextCompletionForProvider(nextProv);
            syncChatCompletionLock();
            if (testResEl) testResEl.classList.add('hidden');
            gatheredModels = [];
            renderGatheredModels();
            const hasCreds = KEYLESS_PROVIDERS.has(nextProv) || Boolean(keyEl?.value?.trim());
            if (hasCreds) {
                await gatherEndpointModels({ silent: true, autoOpen: true });
            }
            deps.showToast(`${btn.textContent} selected`);
        });
    });

    provEl?.addEventListener('change', async () => {
        const provider = provEl.value;
        document.getElementById('api-endpoint').value = PROVIDER_DEFAULTS[provider] || '';
        await loadKeyIfNeeded(provider, false);
        await applyDefaultTextCompletionForProvider(provider);
        gatheredModels = [];
        renderGatheredModels();
        if (testResEl) testResEl.classList.add('hidden');
        syncChatCompletionLock();
        if (KEYLESS_PROVIDERS.has(provider) || keyEl?.value?.trim()) {
            await gatherEndpointModels({ silent: true, autoOpen: true });
        }
    });

    keyEl?.addEventListener('input', updateApiKeyMaskPill);
    modelInputEl?.addEventListener('input', renderGatheredModels);
    modelsFilterEl?.addEventListener('input', renderGatheredModels);
    document.getElementById('api-fetch-models-btn')?.addEventListener('click', () => gatherEndpointModels({ silent: false, autoOpen: true }));

    document.getElementById('api-key-toggle')?.addEventListener('click', () => {
        if (!keyEl) return;
        const showing = keyEl.type === 'text';
        keyEl.type = showing ? 'password' : 'text';
        document.getElementById('api-key-toggle').textContent = showing ? '👁' : '🙈';
    });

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
        await invoke('delete_api_key', { provider });
        if (keyEl) keyEl.value = '';
        updateApiKeyMaskPill();
        await refreshMachineSecretsInfo();
        deps.showToast(`Cleared saved ${provider} key on this machine`);
    });

    document.getElementById('api-test-btn')?.addEventListener('click', async () => {
        const btn = document.getElementById('api-test-btn');
        const provider = provEl?.value || 'openai-compatible';
        const endpoint = document.getElementById('api-endpoint').value.trim();
        const apiKey = keyEl?.value || '';
        const model = modelInputEl?.value.trim() || '';

        btn.disabled = true;
        btn.textContent = 'Testing…';
        if (testResEl) {
            testResEl.classList.remove('hidden', 'rt-test-ok', 'rt-test-err');
            testResEl.innerHTML = '<span class="ccm-muted">Testing endpoint &amp; authentication…</span>';
        }
        try {
            const res = await invoke('test_api_connection', { provider, endpoint, apiKey, model });
            if (testResEl) {
                testResEl.classList.remove('hidden');
                testResEl.classList.toggle('rt-test-ok', Boolean(res.ok));
                testResEl.classList.toggle('rt-test-err', !res.ok);
                testResEl.innerHTML = `
                    <div class="rt-test-head">
                        <strong>${res.ok ? '✓ Connection OK' : '✕ Connection Failed'}</strong>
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
                if (modelsPanelEl) modelsPanelEl.open = true;
            }
            deps.showToast(res.ok ? 'Connection test passed ✓' : 'Connection test failed', !res.ok);
        } catch (err) {
            if (testResEl) {
                testResEl.classList.remove('hidden', 'rt-test-ok');
                testResEl.classList.add('rt-test-err');
                testResEl.textContent = String(err);
            }
            deps.showToast(`Test error: ${err}`, true);
        } finally {
            btn.disabled = false;
            btn.textContent = '⚡ Test Connection';
        }
    });

    document.getElementById('af-open-api-btn')?.addEventListener('click', () => toggleDrawer('rm_api_block'));

    document.getElementById('api-settings-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const s = deps.getSettings();
        const provider = provEl.value;
        const apiKey = keyEl.value;
        s.api_provider = provider;
        s.api_endpoint = document.getElementById('api-endpoint').value.trim();
        s.model = document.getElementById('api-model').value.trim();
        await invoke('save_settings', { settings: s });
        await invoke('save_api_key', { provider, apiKey });
        const normalizedKey = await invoke('get_api_key', { provider });
        if (keyEl) keyEl.value = normalizedKey || '';
        updateApiKeyMaskPill();
        await persistFormatting();
        await refreshMachineSecretsInfo();
        syncChatCompletionLock();
        await refreshTokenCounter();
        const st = document.getElementById('api-status');
        if (st) { st.textContent = 'Saved ✓'; setTimeout(() => { st.textContent = ''; }, 2500); }
        deps.showToast('API settings & per-machine secrets saved ✓');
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
            if (obj.context) { fmt.context = { ...fmt.context, ...obj.context }; if (obj.context.name) fmt.context_preset = obj.context.name; }
            if (obj.instruct) { fmt.instruct = { ...fmt.instruct, ...obj.instruct }; if (obj.instruct.name) fmt.instruct_preset = obj.instruct.name; }
            if (obj.sysprompt) { fmt.sysprompt = { ...fmt.sysprompt, ...obj.sysprompt }; if (obj.sysprompt.name) fmt.sysprompt_preset = obj.sysprompt.name; }
            if (obj.reasoning) { fmt.reasoning = { ...fmt.reasoning, ...obj.reasoning }; if (obj.reasoning.name) fmt.reasoning_preset = obj.reasoning.name; }
            await invoke('save_formatting', { formatting: fmt });
            syncPanelsFromState();
            deps.showToast('Imported Master Formatting JSON ✓');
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

    // Working Settings Controls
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

    // TTS Settings
    const populateTtsVoices = () => {
        const dl = document.getElementById('rt-tts-voice-list');
        if (!dl) return;
        const voices = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];
        const sysVoices = (window.speechSynthesis?.getVoices?.() || []).map(v => v.name);
        dl.innerHTML = [...new Set([...sysVoices, ...voices])]
            .map(v => `<option value="${deps.esc(v)}"></option>`)
            .join('');
    };
    populateTtsVoices();
    if (window.speechSynthesis && 'onvoiceschanged' in window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = populateTtsVoices;
    }
    document.getElementById('rt-opt-tts-provider')?.addEventListener('change', (e) => {
        deps.getPrefs().tts_provider = e.target.value;
        document.getElementById('rt-tts-ep-row')?.classList.toggle('hidden', e.target.value !== 'api');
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
    document.getElementById('rt-opt-tts-test')?.addEventListener('click', () => {
        deps.speakAssistantText?.('Text to speech preview is ready.');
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
    document.getElementById('rt-opt-notify-unfocused')?.addEventListener('change', (e) => {
        deps.getPrefs().notify_only_unfocused = e.target.checked;
        deps.saveUiState();
    });
    document.getElementById('rt-opt-notify-desktop')?.addEventListener('change', (e) => {
        deps.getPrefs().notify_desktop = e.target.checked;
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
        playNotificationSound(prefs.notification_sound || 'chime', prefs.notification_volume ?? 80);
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
            setVal('rt-cfg-port', String(cfg?.port ?? 8000));
            setChk('rt-cfg-listen', Boolean(cfg?.listen));
        } catch { /* ignore on non-server stub */ }
    };
    refreshProfilesAndServerConfig();

    document.getElementById('rt-user-select')?.addEventListener('change', async (e) => {
        const nextUser = e.target.value;
        if (!nextUser) return;
        try {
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
                <input type="text" id="rt-new-user-handle" class="ccm-field-input" placeholder="Profile handle (e.g. alice)…" style="margin:12px 0" />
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

    const saveCfgFromUi = async () => {
        try {
            const cfg = await invoke('get_server_config');
            cfg.port = Math.max(1024, Math.min(65535, intOr(document.getElementById('rt-cfg-port')?.value, 8000)));
            cfg.listen = Boolean(document.getElementById('rt-cfg-listen')?.checked);
            await invoke('save_server_config', { config: cfg });
            deps.showToast('Saved config.yaml ✓');
        } catch (err) {
            deps.showToast(`Config save failed: ${err}`, true);
        }
    };
    document.getElementById('rt-cfg-port')?.addEventListener('change', saveCfgFromUi);
    document.getElementById('rt-cfg-listen')?.addEventListener('change', saveCfgFromUi);
    document.getElementById('rt-launch-browser')?.addEventListener('click', async () => {
        const badge = document.getElementById('rt-server-status');
        try {
            const url = await invoke('launch_browser_server');
            if (badge) { badge.textContent = url; badge.classList.add('rt-pill-ok'); }
            deps.showToast(`Browser Server launched at ${url}`);
        } catch (err) {
            deps.showToast(`Server launch failed: ${err}`, true);
        }
    });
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

function openPurgeAllDataModal() {
    deps.showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left">
            <h3 style="margin:0 0 6px;color:var(--ccm-red)">🗑️ Purge All Data &amp; Reset Defaults</h3>
            <p style="margin:0 0 10px;font-size:0.86rem">
                This will permanently delete all RustyTavern <strong>Characters, Chats, Personas, Backgrounds, LoreBooks, Images, Custom Presets, UI State, and Settings</strong> and restore fresh bundled defaults.
            </p>
            <label class="rt-check-row" style="margin:8px 0 14px">
                <input type="checkbox" id="rt-purge-secrets" />
                <span>Also delete saved per-machine API keys</span>
            </label>
            <div class="ccm-dlg-actions">
                <button type="button" id="rt-purge-confirm" class="ccm-btn-danger">Yes, Purge All Data</button>
                <button type="button" id="rt-purge-cancel" class="ccm-btn-secondary">Cancel</button>
            </div>
        </div>
    `);
    document.getElementById('rt-purge-cancel').addEventListener('click', deps.closeDialog);
    document.getElementById('rt-purge-confirm').addEventListener('click', async () => {
        const purgeSecrets = Boolean(document.getElementById('rt-purge-secrets')?.checked);
        try {
            const report = await invoke('purge_all_data', { purgeSecrets });
            deps.closeDialog();
            closeAllDrawers(null);
            await deps.reloadAllState?.({ resetChat: true });
            await refreshMachineSecretsInfo();
            deps.showToast(`Purged ${report.removed_entries} items — defaults restored ✓`);
        } catch (err) {
            deps.showToast(`Purge failed: ${err}`, true);
        }
    });
}
