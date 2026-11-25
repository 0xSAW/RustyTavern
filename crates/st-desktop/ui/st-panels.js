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

const { invoke } = window.__TAURI__.core;

const PROVIDER_DEFAULTS = {
    'openai-compatible': 'http://127.0.0.1:11434/v1',
    deepseek: 'https://api.deepseek.com/v1',
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com/v1',
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

let deps = {};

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
        if (drawerId === 'rm_api_block') await refreshMachineSecretsInfo();
        if (drawerId === 'AdvancedFormatting' || drawerId === 'left-nav-panel') {
            await refreshPresetDropdowns();
            syncPanelsFromState();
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
    if (!listEl) return;

    const worlds = await invoke('list_worlds');
    if (pillEl) pillEl.textContent = `${worlds.length} book${worlds.length === 1 ? '' : 's'}`;

    if (!worlds.length) {
        listEl.innerHTML = `<div class="ccm-empty-box"><p>No standalone World Info files yet</p><p class="ccm-muted">Enable an embedded lorebook on any character card or drop <code>.json</code> files into <code>worlds/</code>.</p></div>`;
        return;
    }

    listEl.innerHTML = worlds.map(w => `
        <div class="ccm-chat-row">
            <div class="ccm-chat-info">
                <div class="ccm-chat-meta">
                    <span class="ccm-chat-title">📖 ${deps.esc(w.name)}</span>
                    <span class="ccm-pill">${w.entry_count} entries</span>
                </div>
                <p class="ccm-chat-preview">${deps.esc(w.file_name)}</p>
            </div>
        </div>
    `).join('');
}

export async function refreshBackgroundsDrawer() {
    const grid = document.getElementById('drawer-bg-grid');
    const pill = document.getElementById('bg-count-pill');
    if (!grid) return;

    const images = await fetchSystemBackgrounds(true);
    const prefs = deps.getPrefs();
    if (pill) pill.textContent = `${images.length}`;

    if (!images.length) {
        grid.innerHTML = `<div class="ccm-muted" style="grid-column:1/-1;padding:20px;text-align:center">No backgrounds uploaded yet.</div>`;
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

export function syncPanelsFromState() {
    const s = deps.getSettings();
    const prefs = deps.getPrefs();
    const fmt = deps.getFormatting?.();

    if (s) {
        setVal('api-provider', s.api_provider);
        setVal('api-endpoint', s.api_endpoint);
        setVal('api-model', s.model);
        setVal('gen-ctx', String(s.max_context_tokens || 4096));
        document.getElementById('gen-ctx-val').textContent = String(s.max_context_tokens || 4096);
        setVal('gen-max', String(s.max_tokens || 512));
        document.getElementById('gen-max-val').textContent = String(s.max_tokens || 512);
    }

    if (fmt) {
        const samp = fmt.sampler || {};
        const temp = s?.temperature ?? samp.temp ?? 0.8;
        setVal('gen-temp', String(temp));
        document.getElementById('gen-temp-val').textContent = Number(temp).toFixed(2);
        setVal('gen-topp', String(samp.top_p ?? 0.95));
        document.getElementById('gen-topp-val').textContent = Number(samp.top_p ?? 0.95).toFixed(2);
        setVal('gen-minp', String(samp.min_p ?? 0.05));
        document.getElementById('gen-minp-val').textContent = Number(samp.min_p ?? 0.05).toFixed(2);
        setVal('gen-topk', String(samp.top_k ?? 0));
        document.getElementById('gen-topk-val').textContent = String(samp.top_k ?? 0);
        setVal('gen-rep', String(samp.rep_pen ?? 1.1));
        document.getElementById('gen-rep-val').textContent = Number(samp.rep_pen ?? 1.1).toFixed(2);
        setVal('gen-freq', String(samp.freq_pen ?? 0));
        document.getElementById('gen-freq-val').textContent = Number(samp.freq_pen ?? 0).toFixed(2);
        setVal('gen-pres', String(samp.presence_pen ?? 0));
        document.getElementById('gen-pres-val').textContent = Number(samp.presence_pen ?? 0).toFixed(2);
        setChk('gen-stream', samp.streaming !== false);
        setChk('api-text-completion', fmt.use_text_completion);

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

        const rsn = fmt.reasoning || {};
        setChk('af-rsn-parse', fmt.reasoning_auto_parse);
        setChk('af-rsn-expand', fmt.reasoning_auto_expand);
        setChk('af-rsn-hidden', fmt.reasoning_show_hidden);
        setChk('af-rsn-prompts', fmt.reasoning_add_to_prompts);
        setVal('af-rsn-pre', rsn.prefix);
        setVal('af-rsn-suf', rsn.suffix);
    }

    if (prefs) {
        setChk('ccm-opt-autohide-sidebar', prefs.auto_hide_sidebar);
        setChk('ccm-opt-desc', prefs.show_desc);
        setChk('ccm-opt-overlay', prefs.overlay_style);
        setVal('ccm-opt-columns', String(prefs.columns || 4));
        setVal('ccm-opt-sort', prefs.sort || 'az');
        setVal('ccm-opt-dc-mode', prefs.dialogue_color_mode || 'auto');
        setVal('ccm-opt-dc-target', String(prefs.dialogue_color_target ?? 1));
        const staticBtn = document.getElementById('ccm-opt-dc-static');
        if (staticBtn) {
            const hex = prefs.dialogue_static_color || '#e18a24';
            staticBtn.style.backgroundColor = hex;
            staticBtn.dataset.hex = hex;
        }
    }
    syncChatCompletionLock();
}

export async function refreshMachineSecretsInfo() {
    const badge = document.getElementById('api-machine-badge');
    const pathEl = document.getElementById('api-machine-path');
    const listEl = document.getElementById('api-machine-providers');
    if (!badge || !listEl) return;
    try {
        const info = await invoke('get_machine_info');
        badge.textContent = `Machine: ${info.machine_name}`;
        badge.title = info.machine_id;
        if (pathEl) pathEl.textContent = `Path: ${info.secrets_path}`;
        const providers = [
            ['deepseek', 'DeepSeek'],
            ['openai', 'OpenAI'],
            ['anthropic', 'Anthropic'],
            ['gemini', 'Gemini'],
            ['openai-compatible', 'Local/Custom'],
        ];
        listEl.innerHTML = providers.map(([id, label]) => {
            const saved = info.configured_providers?.includes(id);
            const dev = info.dev_override_providers?.includes(id);
            const status = saved ? 'Saved' : (dev ? 'Dev Override' : 'Not set');
            const cls = (saved || dev) ? 'ccm-pill rt-pill-ok' : 'ccm-pill';
            return `<span class="${cls}">${deps.esc(label)}: ${status}</span>`;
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
    const isLocalCompatible = provider === 'openai-compatible';
    const useTextCompletion = Boolean(textCompEl ? textCompEl.checked : fmt?.use_text_completion);
    const isTextMode = isLocalCompatible && useTextCompletion;

    if (textCompEl) {
        textCompEl.disabled = !isLocalCompatible;
    }

    const notice = document.getElementById('advanced-formatting-cc-notice');
    if (notice) {
        notice.classList.toggle('hidden', isTextMode);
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
        story_string_position: parseInt(document.getElementById('af-ctx-pos').value, 10) || 0,
        story_string_depth: parseInt(document.getElementById('af-ctx-depth').value, 10) || 1,
        story_string_role: parseInt(document.getElementById('af-ctx-role').value, 10) || 0,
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
    fmt.tokenizer = parseInt(document.getElementById('af-tokenizer').value, 10) || 99;
    fmt.token_padding = parseInt(document.getElementById('af-token-pad').value, 10) || 0;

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

    fmt.use_text_completion = document.getElementById('api-text-completion').checked;
    fmt.sampler = {
        ...fmt.sampler,
        name: document.getElementById('gen-sampler-preset')?.value || fmt.sampler_preset,
        temp: parseFloat(document.getElementById('gen-temp').value) || 0.8,
        top_p: parseFloat(document.getElementById('gen-topp').value) || 1.0,
        min_p: parseFloat(document.getElementById('gen-minp').value) || 0.0,
        top_k: parseInt(document.getElementById('gen-topk').value, 10) || 0,
        rep_pen: parseFloat(document.getElementById('gen-rep').value) || 1.0,
        freq_pen: parseFloat(document.getElementById('gen-freq').value) || 0.0,
        presence_pen: parseFloat(document.getElementById('gen-pres').value) || 0.0,
        streaming: document.getElementById('gen-stream').checked,
    };
    return fmt;
}

async function persistFormatting(toastMsg = null) {
    const fmt = readFormattingFromDom();
    await invoke('save_formatting', { formatting: fmt });
    if (toastMsg) deps.showToast(toastMsg);
}

function wirePresetGroup({ selectId, saveId, saveAsId, restoreId, deleteId, category, onApply, getPayload }) {
    const sel = document.getElementById(selectId);
    sel?.addEventListener('change', async () => {
        const name = sel.value;
        const payload = await invoke('get_preset', { category, name });
        await onApply(name, payload);
        syncPanelsFromState();
        await persistFormatting(`Loaded ${category}: ${name}`);
    });

    document.getElementById(saveId)?.addEventListener('click', async () => {
        const name = sel?.value;
        if (!name) return;
        const payload = getPayload();
        await invoke('save_preset', { category, name, payload });
        await persistFormatting(`Saved ${category}: ${name} ✓`);
    });

    document.getElementById(saveAsId)?.addEventListener('click', () => {
        deps.showDialog(`
            <div class="ccm-dlg-content">
                <h3>Save ${deps.esc(category)} Preset As</h3>
                <input type="text" id="rt-new-preset-name" class="ccm-field-input" placeholder="Preset name…" style="margin:12px 0" />
                <div class="ccm-dlg-actions">
                    <button id="rt-np-ok" class="ccm-btn-primary">Save</button>
                    <button id="rt-np-no" class="ccm-btn-secondary">Cancel</button>
                </div>
            </div>
        `);
        document.getElementById('rt-new-preset-name').focus();
        document.getElementById('rt-np-no').addEventListener('click', deps.closeDialog);
        document.getElementById('rt-np-ok').addEventListener('click', async () => {
            const newName = document.getElementById('rt-new-preset-name').value.trim();
            deps.closeDialog();
            if (!newName) return;
            const payload = getPayload();
            payload.name = newName;
            await invoke('save_preset', { category, name: newName, payload });
            await onApply(newName, payload);
            await refreshPresetDropdowns();
            syncPanelsFromState();
            await persistFormatting(`Saved preset "${newName}" ✓`);
        });
    });

    document.getElementById(restoreId)?.addEventListener('click', async () => {
        const name = sel?.value;
        if (!name) return;
        const restored = await invoke('restore_preset', { category, name });
        if (restored) {
            await onApply(name, restored);
            syncPanelsFromState();
            await persistFormatting(`Restored default "${name}" ✓`);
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

export function initStPanels(depObj) {
    deps = depObj;

    document.querySelectorAll('.rt-drawer-close').forEach(btn => {
        btn.addEventListener('click', () => {
            closeAllDrawers(null);
            deps.updateSidebarState?.();
        });
    });

    // Generation live slider readouts + save
    const bindRange = (id, outId, dec = 2) => {
        const el = document.getElementById(id);
        el?.addEventListener('input', () => {
            document.getElementById(outId).textContent = dec === 0 ? el.value : Number(el.value).toFixed(dec);
        });
    };
    bindRange('gen-temp', 'gen-temp-val', 2);
    bindRange('gen-ctx', 'gen-ctx-val', 0);
    bindRange('gen-max', 'gen-max-val', 0);
    bindRange('gen-topp', 'gen-topp-val', 2);
    bindRange('gen-minp', 'gen-minp-val', 2);
    bindRange('gen-topk', 'gen-topk-val', 0);
    bindRange('gen-rep', 'gen-rep-val', 2);
    bindRange('gen-freq', 'gen-freq-val', 2);
    bindRange('gen-pres', 'gen-pres-val', 2);

    document.getElementById('gen-save-btn')?.addEventListener('click', async () => {
        const s = deps.getSettings();
        s.temperature = parseFloat(document.getElementById('gen-temp').value) || 0.8;
        s.max_context_tokens = parseInt(document.getElementById('gen-ctx').value, 10) || 4096;
        s.max_tokens = parseInt(document.getElementById('gen-max').value, 10) || 512;
        await invoke('save_settings', { settings: s });
        await persistFormatting('Generation & Sampler settings saved ✓');
    });

    // API drawer + local LLM & DeepSeek quick endpoints
    document.querySelectorAll('.rt-ep-preset').forEach(btn => {
        btn.addEventListener('click', async () => {
            document.getElementById('api-provider').value = btn.dataset.provider;
            document.getElementById('api-endpoint').value = btn.dataset.url;
            document.getElementById('api-model').value = btn.dataset.model;
            const key = await invoke('get_api_key', { provider: btn.dataset.provider });
            document.getElementById('api-key').value = key || '';
            syncChatCompletionLock();
            deps.showToast(`Pre-filled ${btn.textContent} — click Save & Apply`);
        });
    });

    const provEl = document.getElementById('api-provider');
    provEl?.addEventListener('change', async () => {
        const provider = provEl.value;
        document.getElementById('api-endpoint').value = PROVIDER_DEFAULTS[provider] || '';
        const key = await invoke('get_api_key', { provider });
        document.getElementById('api-key').value = key || '';
        syncChatCompletionLock();
    });

    document.getElementById('api-text-completion')?.addEventListener('change', async (e) => {
        const fmt = deps.getFormatting();
        fmt.use_text_completion = e.target.checked;
        syncChatCompletionLock();
        await invoke('save_formatting', { formatting: fmt });
    });

    document.getElementById('api-key-clear')?.addEventListener('click', async () => {
        const provider = provEl?.value || deps.getSettings().api_provider;
        await invoke('delete_api_key', { provider });
        document.getElementById('api-key').value = '';
        await refreshMachineSecretsInfo();
        deps.showToast(`Cleared saved ${provider} key on this machine`);
    });

    document.getElementById('af-open-api-btn')?.addEventListener('click', () => toggleDrawer('rm_api_block'));

    document.getElementById('api-settings-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const s = deps.getSettings();
        const provider = provEl.value;
        const apiKey = document.getElementById('api-key').value;
        s.api_provider = provider;
        s.api_endpoint = document.getElementById('api-endpoint').value.trim();
        s.model = document.getElementById('api-model').value.trim();
        await invoke('save_settings', { settings: s });
        await invoke('save_api_key', { provider, apiKey });
        await persistFormatting();
        await refreshMachineSecretsInfo();
        syncChatCompletionLock();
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
        selectId: 'af-ctx-preset', saveId: 'af-ctx-save', saveAsId: 'af-ctx-saveas',
        restoreId: 'af-ctx-restore', deleteId: 'af-ctx-del', category: 'context',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            fmt.context_preset = name;
            fmt.context = { ...fmt.context, ...payload, name };
        },
        getPayload: () => readFormattingFromDom().context,
    });
    wirePresetGroup({
        selectId: 'af-inst-preset', saveId: 'af-inst-save', saveAsId: 'af-inst-saveas',
        restoreId: 'af-inst-restore', deleteId: 'af-inst-del', category: 'instruct',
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
        selectId: 'af-sys-preset', saveId: 'af-sys-save', saveAsId: 'af-sys-saveas',
        restoreId: 'af-sys-restore', deleteId: 'af-sys-del', category: 'sysprompt',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            fmt.sysprompt_preset = name;
            fmt.sysprompt = { ...fmt.sysprompt, ...payload, name };
        },
        getPayload: () => readFormattingFromDom().sysprompt,
    });
    wirePresetGroup({
        selectId: 'af-rsn-preset', saveId: 'af-rsn-save', saveAsId: null,
        restoreId: 'af-rsn-restore', deleteId: null, category: 'reasoning',
        onApply: async (name, payload) => {
            const fmt = deps.getFormatting();
            fmt.reasoning_preset = name;
            fmt.reasoning = { ...fmt.reasoning, ...payload, name };
        },
        getPayload: () => readFormattingFromDom().reasoning,
    });
    wirePresetGroup({
        selectId: 'gen-chat-preset', saveId: 'gen-chat-save', saveAsId: 'gen-chat-saveas',
        restoreId: 'gen-chat-restore', deleteId: null, category: 'openai',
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
            await invoke('save_settings', { settings: s });
        },
        getPayload: () => {
            const s = deps.getSettings();
            const fmt = readFormattingFromDom();
            return {
                temperature: Number(document.getElementById('gen-temp').value) || s.temperature,
                openai_max_context: parseInt(document.getElementById('gen-ctx').value, 10) || s.max_context_tokens,
                openai_max_tokens: parseInt(document.getElementById('gen-max').value, 10) || s.max_tokens,
                top_p: fmt.sampler.top_p,
                min_p: fmt.sampler.min_p,
                top_k: fmt.sampler.top_k,
                repetition_penalty: fmt.sampler.rep_pen,
                frequency_penalty: fmt.sampler.freq_pen,
                presence_penalty: fmt.sampler.presence_pen,
                stream_openai: fmt.sampler.streaming,
            };
        },
    });
    wirePresetGroup({
        selectId: 'gen-sampler-preset', saveId: 'gen-sampler-save', saveAsId: 'gen-sampler-saveas',
        restoreId: 'gen-sampler-restore', deleteId: null, category: 'textgen',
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
    };
    document.getElementById('ccm-opt-autohide-sidebar')?.addEventListener('change', (e) => { deps.getPrefs().auto_hide_sidebar = e.target.checked; saveAndApply(); });
    document.getElementById('ccm-opt-columns')?.addEventListener('change', (e) => { deps.getPrefs().columns = Number(e.target.value) || 4; deps.saveUiState(); deps.applyCols?.(); });
    document.getElementById('ccm-opt-sort')?.addEventListener('change', (e) => { deps.getPrefs().sort = e.target.value; deps.saveUiState(); });
    document.getElementById('ccm-opt-desc')?.addEventListener('change', (e) => { deps.getPrefs().show_desc = e.target.checked; deps.saveUiState(); });
    document.getElementById('ccm-opt-overlay')?.addEventListener('change', (e) => { deps.getPrefs().overlay_style = e.target.checked; deps.saveUiState(); });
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
    document.getElementById('ccm-launch-btn')?.addEventListener('click', () => { closeAllDrawers(null); deps.openManager('chars'); });
    document.getElementById('rt-st-import-open')?.addEventListener('click', openSillyTavernImportModal);
    document.getElementById('rt-purge-open')?.addEventListener('click', openPurgeAllDataModal);
}

function openSillyTavernImportModal() {
    let lastScan = null;
    deps.showDialog(`
        <div class="ccm-dlg-content ccm-dlg-left rt-import-dlg">
            <h3 style="margin:0 0 4px">📥 Port Data from SillyTavern</h3>
            <p class="ccm-muted" style="margin:0 0 12px">
                Select your SillyTavern folder. Files are <strong>copied</strong> non-destructively into RustyTavern — nothing is deleted or altered in SillyTavern.
            </p>
            <label class="ccm-form-label">SillyTavern Folder Path
                <div style="display:flex;gap:6px;margin-top:4px">
                    <input type="text" id="rt-st-path" class="ccm-field-input" style="flex:1" placeholder="e.g. C:\\Users\\you\\SillyTavern or D:\\SillyTavern" />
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
                <span class="ccm-muted">Choose or paste your SillyTavern directory and click <strong>Scan</strong> to inspect available data.</span>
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
