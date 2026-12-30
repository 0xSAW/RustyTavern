/**
 * Model/provider icon resolver checks. Imports the real icons.js and looks for the
 * fatal cases: a family falling back to the generic chip, two families sharing a glyph,
 * stray URLs, or an oversized path.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const UI = fileURLToPath(new URL('../ui/', import.meta.url));
const { useModelEndpoint, modelDetails, overrideFamily, getProviderIconSvg, UI_ICONS, MODEL_ICON_KEYS, getIconCacheSize, BRAND_COLOR_MAP, primeModelLineage, getModelLineageFamily } = await import(pathToFileURL(`${UI}/icons.js`).href);

let pass = 0;
const failures = [];
const ok = (cond, label) => (cond ? pass++ : failures.push(label));

const generic = getProviderIconSvg('', '');
const genericSvg = generic;

// Parse the complete SVG set with the platform XML parser in the Windows CI job.
const svgSamples = [];

/* ── 1. every family in the brief resolves to a real brand mark ──── */
const FAMILIES = [
    ['TheDrummer/Anubis-70B-v1.2', 'llama'],
    ['Rocinante-X-12B', 'mistral'],
    ['Llama-3.1-8B-Instruct', 'llama'],
    ['Qwen2.5-72B-Instruct', 'qwen'],
    ['Gemma-2-9B', 'gemma'],
    ['gemini-2.0-flash', 'gemini'],
    ['Mistral-Nemo-Instruct-2407', 'mistral'],
    ['DeepSeek-V3', 'deepseek'],
    ['claude-3-5-sonnet', 'claude'],
    ['gpt-4o-mini', 'openai'],
    ['grok-3-mini', 'grok'],
    ['kimi-k2-instruct', 'kimi'],
    ['glm-4.5', 'zhipu'],
    ['command-r-plus', 'cohere'],
    ['phi-3.5-mini', 'phi'],
    ['nemotron-4-340B', 'nemotron'],
    ['Hermes-3-Llama-3.1-8B', 'llama'],
    ['Dolphin-2.9-Llama-3-8B', 'llama'],
    ['WizardLM-2-7B', 'mistral'],
    ['Yi-1.5-34B', 'yi'],
    ['InternLM2.5-20B', 'internlm'],
    ['Hunyuan-Large', 'hunyuan'],
    ['Granite-3.0-8B', 'granite'],
    ['OLMo-2-13B', 'olmo'],
    ['Falcon-40B', 'falcon'],
];

FAMILIES.push(['TheDrummer/Rocinante-12B','mistral'], ['Dolphin-Qwen-7B-Q4_K_M.gguf','qwen'], ['Hermes-Mistral-7B','mistral'], ['DeepSeek-R1-Distill-Qwen-14B','qwen']);
const byKey = new Map();
for (const [model, expectedKey] of FAMILIES) {
    const svg = getProviderIconSvg('openrouter', model);
    ok(svg !== generic, `${model} does not fall back to the generic chip`);
    ok(svg.includes(`rt-prov-${expectedKey}`), `${model} resolves to the ${expectedKey} glyph`);
    ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), `${model} icon is a complete inline svg`);
    svgSamples.push(svg);
    if (byKey.has(expectedKey) && byKey.get(expectedKey) !== svg) failures.push(`${expectedKey} renders two different glyphs`);
    byKey.set(expectedKey, svg);
}

if (process.platform === 'win32') {
    const parsed = spawnSync('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
        '$ErrorActionPreference="Stop"; $xml=[xml][Console]::In.ReadToEnd(); if ($xml.root.svg.Count -ne '+svgSamples.length+') {exit 1}'],
        { input: '<root>'+svgSamples.join('')+'</root>', encoding: 'utf8' });
    ok(parsed.status === 0, 'SVG XML parses: '+(parsed.stderr || ''));
}

/* distinct keys must render distinct glyphs — no two brands sharing a path */
{
    const glyphs = new Map();
    for (const [key, svg] of byKey) {
        if (glyphs.has(svg)) failures.push(`${key} shares a glyph with ${glyphs.get(svg)}`);
        else { glyphs.set(svg, key); pass += 1; }
    }
    ok(glyphs.size === byKey.size, `all ${byKey.size} family keys have their own glyph`);
    ok(byKey.get('gemma') !== byKey.get('gemini'), 'Gemma carries its own mark, not the Gemini sparkle');
    ok(byKey.size >= 18, `families resolve to ${byKey.size} distinct real brand marks`);
}

/* Only unknown models should use automatic monograms. */
{
    const unknown = getProviderIconSvg('llamacpp', 'Midnight-Rose-12B-Q4_K_M.gguf');
    ok(unknown.includes('rt-monogram'), 'unknown models have stable monograms');
    ok(unknown.includes('>MR</text>'), 'initials omit technical suffixes');
    for (const [key, svg] of byKey) ok(!/<text\b/i.test(svg), `${key} glyph is not a letter tile`);
}

/* ── 2. provider order: family beats provider ────────────────────── */
ok(getProviderIconSvg('deepseek', 'Qwen2.5').includes('rt-prov-qwen'), 'model family wins over the provider');
ok(getProviderIconSvg('openrouter', 'Llama-3.1-8B').includes('rt-prov-llama'), 'OpenRouter + Llama shows the Llama glyph');
ok(getProviderIconSvg('openrouter', 'TheDrummer/Anubis-70B').includes('rt-prov-llama'), 'Anubis beats the OpenRouter provider mark with the Meta mark');

/* ── 3. provider fallback when the model says nothing ───────────── */
for (const [provider, key] of [
    ['koboldcpp', 'kobold'],
    ['ollama', 'ollama'],
    ['lmstudio', 'lmstudio'],
    ['vllm', 'vllm'],
    ['huggingface', 'hf'],
    ['together', 'together'],
    ['groq', 'groq'],
    ['perplexity', 'perplexity'],
    ['openrouter', 'openrouter'],
    ['siliconflow', 'siliconcloud'],
    ['minimax', 'minimax'],
    ['moonshot', 'kimi'],
]) {
    ok(getProviderIconSvg(provider, '').includes(`rt-prov-${key}`), `${provider} falls back to ${key}`);
}

/* ── 4. unknown model uses initials ───────────────────────────────────── */
ok(getProviderIconSvg('some-custom-endpoint', 'totally-unknown-model').includes('rt-monogram'), 'unknown provider + model → generic chip');
ok(getProviderIconSvg('', '') === genericSvg, 'empty pair → generic chip');

/* ── 5. the token pill has its own glyph ─────────────────────────── */
ok(typeof UI_ICONS.tokenEstimate === 'string' && UI_ICONS.tokenEstimate.startsWith('<svg'), 'token estimate icon exists');
ok(UI_ICONS.tokenEstimate !== genericSvg, 'token estimate icon is not the generic chip');
{
    const sprite = readFileSync(`${UI}/index.html`, 'utf8');
    ok(/<symbol id="rt-ic-tokenEstimate"[^>]*>.*path d="M9.5 4L7.5 20M16.5 4l-2 16/.test(sprite), 'token estimate glyph is the hash mark in the sprite');
}
{
    const app = readFileSync(`${UI}/app.js`, 'utf8');
    const trace = new Function('UI_ICONS', 'getProviderIconSvg', 'esc',
        app.slice(app.indexOf('function renderMessageTraceHtml('), app.indexOf('function bindGenerationStats(')) +
        '\nreturn renderMessageTraceHtml;')(UI_ICONS, () => '<svg></svg>', String);
    const estimated = trace({mes:'12345678'});
    ok(estimated.includes(UI_ICONS.tokenEstimate) && estimated.includes('≈2 tok'), 'the estimate trace row renders the token glyph');
    const stats = trace({extra:{model:'Synthetic',provider:'Local',prompt_tokens:1200,completion_tokens:80,
        total_tokens:1280,thought_tokens:30,thinking_ms:1250,elapsed_ms:8500}});
    ok(stats.includes('30 tok') && stats.includes('80 tok') && stats.includes('1.25 s') && !stats.includes('8.50 s'), 'isolates reasoning and output metrics');
    ok(!stats.includes('title=') && stats.includes('Input context') && stats.includes('Total output'), 'uses a structured card');
    const legacy = trace({mes:'1234',extra:{model:'Old',total_tokens:900}});
    ok(!legacy.includes('900 tok') && legacy.includes('≈1 tok'), 'never uses combined usage as output');
    ok(!app.includes("getProviderIconSvg('', '')"), 'the estimate row no longer asks the model resolver');
}

/* ── 6. inline-only and size budget ──────────────────────────────── */
const allSvgs = [UI_ICONS.tokenEstimate];
for (const key of MODEL_ICON_KEYS) allSvgs.push(getProviderIconSvg('', key));
for (const svg of allSvgs) {
    ok(!/https?:\/\//i.test(svg), 'no http URL inside an icon');
    ok(!/data:/i.test(svg), 'no data: URL inside an icon');
    ok(!/<image\b/i.test(svg), 'no embedded image element');
    ok(!/xlink:href|href="(?!#)/i.test(svg), 'no external href inside an icon');
    ok(svg.length <= 2600, `icon stays near the 2 KB budget (${svg.length})`);
}
ok(new Set(MODEL_ICON_KEYS).size === MODEL_ICON_KEYS.length, 'icon keys are unique');
ok(MODEL_ICON_KEYS.length >= 30, `icon set covers the families and providers (${MODEL_ICON_KEYS.length} keys)`);

/* ── 7. resolution is memoised per (provider, model) ─────────────── */
{
    const before = getIconCacheSize();
    const first = getProviderIconSvg('custom-a', 'Model-Z-1');
    const second = getProviderIconSvg('custom-a', 'Model-Z-1');
    ok(first === second, 'repeat lookups return the same string');
    ok(getIconCacheSize() === before + 1, 'one cache entry per distinct pair');
    getProviderIconSvg('custom-a', 'Model-Z-1');
    ok(getIconCacheSize() === before + 1, 'repeat lookup does not add an entry');
}

/* ── 8. every glyph is credited ──────────────────────────────────── */
{
    const credits = readFileSync(`${UI}/model-icons/CREDITS.md`, 'utf8');
    for (const key of MODEL_ICON_KEYS) {
        ok(credits.includes('`' + key + '`'), `${key} is listed in CREDITS.md`);
    }
}

/* ── 9. brand colour: contrast on every theme's bubble, neutral stays neutral ── */
{
    const css = readFileSync(`${UI}/style.css`, 'utf8');
    const parseVars = (body) => {
        const vars = {};
        for (const m of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
        return vars;
    };
    const blocks = {};
    for (const m of css.matchAll(/(?:^|\n)(?::root,\s*)?\[data-theme="([a-z]+)"\]\s*\{([^}]*)\}/g)) {
        blocks[m[1]] = parseVars(m[2]);
    }
    const THEMES = ['midnight', 'onyx', 'ember', 'grove', 'fjord', 'heather', 'mocha', 'daylight'];
    const required = ['bg', 'bg2', 'bg3', 'text', 'muted', 'border', 'accent', 'accent-s', 'green', 'gold', 'red', 'bubble'];
    const lum = (hex) => {
        const n = parseInt(hex.slice(1), 16);
        const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const contrast = (a, b) => {
        const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (l1 + 0.05) / (l2 + 0.05);
    };
    const plainHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    const base = blocks.midnight || {};
    for (const theme of THEMES) {
        ok(Boolean(blocks[theme]), `theme ${theme} is defined in style.css`);
        const vars = { ...base, ...(blocks[theme] || {}) };
        for (const token of required) ok(Boolean(vars[`ccm-${token}`]), `${theme} defines --ccm-${token}`);
        ok(plainHex(vars['ccm-bubble']), `${theme} bubble surface is a plain hex`);
        for (const key of ['bg', 'bg2', 'text', 'muted', 'accent']) {
            if (!plainHex(vars[`ccm-${key}`])) ok(false, `${theme} --ccm-${key} is a plain hex`);
        }
        if (plainHex(vars['ccm-text']) && plainHex(vars['ccm-bg'])) {
            ok(contrast(vars['ccm-text'], vars['ccm-bg']) >= 4.5, `${theme} text reads on bg (${contrast(vars['ccm-text'], vars['ccm-bg']).toFixed(2)})`);
        }
        if (plainHex(vars['ccm-text']) && plainHex(vars['ccm-bg2'])) {
            ok(contrast(vars['ccm-text'], vars['ccm-bg2']) >= 4.5, `${theme} text reads on bg2 (${contrast(vars['ccm-text'], vars['ccm-bg2']).toFixed(2)})`);
        }
        if (plainHex(vars['ccm-muted']) && plainHex(vars['ccm-bg2'])) {
            ok(contrast(vars['ccm-muted'], vars['ccm-bg2']) >= 4.5, `${theme} muted text reads on bg2 (${contrast(vars['ccm-muted'], vars['ccm-bg2']).toFixed(2)})`);
        }
        if (plainHex(vars['ccm-accent']) && plainHex(vars['ccm-bg2'])) {
            ok(contrast(vars['ccm-accent'], vars['ccm-bg2']) >= 3, `${theme} accent reads on bg2 (${contrast(vars['ccm-accent'], vars['ccm-bg2']).toFixed(2)})`);
        }
        if (vars['ccm-on-accent']) {
            ok(contrast(vars['ccm-on-accent'], vars['ccm-accent']) >= 4.5, theme+' button text reads on accent');
            ok(contrast(vars['ccm-text'], vars['ccm-bubble']) >= 7, theme+' has high contrast on messages');
            ok(contrast(vars['ccm-muted'], vars['ccm-bg3']) >= 4.5, theme+' muted text reads on raised surfaces');
        }
        const SURFACE = vars['ccm-bubble'];
        for (const [key, color] of Object.entries(BRAND_COLOR_MAP)) {
            const themed = vars[`rt-brand-${key}`] || color;
            ok(plainHex(themed), `${theme}/${key} colour is a plain hex`);
            if (plainHex(SURFACE)) {
                ok(contrast(themed, SURFACE) >= 3, `${theme}/${key} colour clears 3:1 on the ${theme} bubble (${contrast(themed, SURFACE).toFixed(2)})`);
            }
        }
        ok(!/color:/.test(genericSvg), `the generic chip stays currentColor in ${theme}`);
        ok(!/color:/.test(UI_ICONS.tokenEstimate), `the token-estimate pill stays neutral in ${theme}`);
    }
    const uncoloured = MODEL_ICON_KEYS.filter((k) => k !== 'generic' && !BRAND_COLOR_MAP[k]);
    ok(uncoloured.length === 0, `every brand glyph has a colour (missing: ${uncoloured.join(', ') || 'none'})`);
    const svgForKey = (key) => [
        getProviderIconSvg('', key),
        getProviderIconSvg(key, ''),
        getProviderIconSvg(key, 'mystery-model'),
    ].find((candidate) => candidate.includes(key === 'huggingface' ? 'rt-prov-hf' : `rt-prov-${key}`)) || null;
    for (const key of MODEL_ICON_KEYS) {
        if (key === 'generic') continue;
        const svg = svgForKey(key);
        if (!svg) { ok(key === 'bytedance', `${key} has no reachable sample id (ByteDance collapses to Doubao)`); continue; }
        ok(svg.includes(`style="color:var(--rt-brand-${key}, ${BRAND_COLOR_MAP[key]})"`), `${key} glyph uses its themeable brand colour`);
        ok(!/url\(|currentColor\)/.test(svg), `${key} colour is not a paint server`);
    }
    ok(getProviderIconSvg('openrouter', 'Qwen2.5').includes(BRAND_COLOR_MAP.qwen), 'a resolved family icon is coloured');
}

/* ── 10. lineage: base model beats the name, once, and fails softly ── */
{
    const calls = [];
    const fakeInvoke = (cmd, args) => {
        calls.push([cmd, args]);
        if (cmd !== 'resolve_model_lineage') throw new Error('unexpected command');
        if (args.model === 'WizardLM-2-7B') return Promise.resolve({ model: args.model, base_model: 'meta-llama/Llama-3.1-8B', base_org: 'meta-llama', architecture: 'LlamaForCausalLM', source: 'hf' });
        if (args.model === 'house-finetune-v3') return Promise.resolve({ model: args.model, base_model: 'deepseek-ai/DeepSeek-V3', base_org: 'deepseek-ai', architecture: 'DeepseekV3ForCausalLM', source: 'hf' });
        if (args.model === 'broken-lookup') return Promise.reject(new Error('offline'));
        if (args.model === 'empty-lineage') return Promise.resolve({ model: args.model, source: 'none' });
        if (args.model === 'org-only') return Promise.resolve({ model: args.model, base_org: 'Qwen', source: 'cache' });
        return Promise.resolve({ model: args.model, source: 'none' });
    };

    // before the lookup the name rules rule
    ok(getProviderIconSvg('openrouter', 'WizardLM-2-7B').includes('rt-prov-mistral'), 'before lineage: WizardLM paints from the name rule');
    ok(getProviderIconSvg('', 'house-finetune-v3').includes('rt-monogram'), 'before lineage: an unknown finetune uses initials');

    ok(await primeModelLineage('WizardLM-2-7B', fakeInvoke) === 'llama', 'lineage derives the base family (Meta/Llama)');
    ok(getProviderIconSvg('openrouter', 'WizardLM-2-7B').includes('rt-prov-llama'), 'lineage beats the name rule: WizardLM wears the Llama mark');
    ok(getModelLineageFamily('WizardLM-2-7B') === 'llama', 'the lineage family is cached per model');

    ok(await primeModelLineage('house-finetune-v3', fakeInvoke) === 'deepseek', 'an unknown finetune takes its base model family');
    ok(getProviderIconSvg('openrouter', 'house-finetune-v3').includes('rt-prov-deepseek'), 'the finetune icon is now DeepSeek');

    ok(await primeModelLineage('org-only', fakeInvoke) === 'qwen', 'base_org alone is enough to pick a family');

    const failed = await primeModelLineage('broken-lookup', fakeInvoke);
    ok(failed === null, 'a rejected lookup returns null');
    ok(getProviderIconSvg('', 'broken-lookup').includes('rt-monogram'), 'a failed lookup keeps the monogram');
    ok(getModelLineageFamily('broken-lookup') === null, 'a failed lookup is cached as no-lineage');

    ok(await primeModelLineage('empty-lineage', fakeInvoke) === null, 'a lineage with no base returns null');
    ok(getProviderIconSvg('openrouter', 'Qwen2.5-72B', fakeInvoke).includes('rt-prov-qwen'), 'name rules still work when lineage says nothing');

    const beforeCalls = calls.length;
    await primeModelLineage('WizardLM-2-7B', fakeInvoke);
    await primeModelLineage('WizardLM-2-7B', fakeInvoke);
    await primeModelLineage('broken-lookup', fakeInvoke);
    ok(calls.length === beforeCalls, 'cached models are never looked up again');
    ok(calls.every(([cmd]) => cmd === 'resolve_model_lineage'), 'only resolve_model_lineage is invoked');

    const noInvoke = await primeModelLineage('browser-mode-model');
    ok(noInvoke === null, 'without a Tauri bridge the lookup degrades to null');
    ok(getProviderIconSvg('', 'browser-mode-model').includes('rt-monogram'), 'and the icon is unchanged');
}

/* ── 11. the opt-in toggle and the warm-up are wired ─────────────── */
{
    const html = readFileSync(`${UI}/index.html`, 'utf8');
    const panels = readFileSync(`${UI}/st-panels.js`, 'utf8');
    const app = readFileSync(`${UI}/app.js`, 'utf8');
    ok(html.includes('id="rt-opt-hf-lineage"'), 'the lineage switch exists in the settings markup');
    ok(html.includes('Look up model lineage on huggingface.co'), 'the switch names huggingface.co');
    ok(html.includes('Opt-in.') && /sends the model name to huggingface\.co/i.test(html), 'the hint says it sends the model name and is opt-in');
    ok(panels.includes("setChk('rt-opt-hf-lineage', Boolean(s.hf_lineage_lookup))"), 'the switch loads from settings.hf_lineage_lookup');
    ok(panels.includes('settings.hf_lineage_lookup = Boolean(e.target.checked)'), 'toggling writes settings.hf_lineage_lookup');
    ok(panels.includes("invoke('save_settings', { settings })"), 'the toggle saves through the existing settings path');
    ok(app.includes("import { UI_ICONS, getProviderIconSvg, primeModelLineage } from './icons.js';"), 'app.js imports the lineage primer');
    ok(app.includes('primeModelLineage(model, invoke, refresh)'), 'the chat render primes the lineage through the Tauri bridge');
    ok(app.includes('lastLookup === key') && !app.includes('lineageWarmed'), 'lookups are scoped and throttled');
}

/* ── 12. colour scheme picker, persistence and pre-paint application ── */
{
    const html = readFileSync(`${UI}/index.html`, 'utf8');
    const panels = readFileSync(`${UI}/st-panels.js`, 'utf8');
    const app = readFileSync(`${UI}/app.js`, 'utf8');
    const css = readFileSync(`${UI}/style.css`, 'utf8');
    const storage = readFileSync(`${UI}/../../st-storage/src/lib.rs`, 'utf8');
    ok(html.includes('id="rt-opt-theme"'), 'the colour scheme picker exists in Settings');
    ok(html.includes('Colour Scheme'), 'the picker sits under an Appearance section');
    for (const theme of ['midnight', 'onyx', 'ember', 'grove', 'fjord', 'heather', 'mocha', 'daylight']) {
        ok(html.includes(`value="${theme}"`), `the picker offers the ${theme} scheme`);
    }
    ok(html.includes("localStorage.getItem('rt-theme')"), 'the head script reads the cached scheme');
    ok(html.indexOf("localStorage.getItem('rt-theme')") < html.indexOf('rel="stylesheet"'), 'the cached scheme is applied before the stylesheet loads');
    ok(panels.includes("setVal('rt-opt-theme', s.theme || 'midnight')"), 'the picker loads from settings.theme');
    ok(panels.includes("settings.theme = theme"), 'changing the picker writes settings.theme');
    ok(panels.includes("deps.applyTheme?.(theme)"), 'changing the picker updates the document theme');
    ok(panels.includes("invoke('save_settings', { settings })"), 'the picker saves through the settings path');
    ok(app.includes('function applyTheme(theme)'), 'app.js defines the theme switcher');
    ok(app.includes('applyTheme(state.settings?.theme)'), 'boot applies the saved theme from settings');
    ok(app.includes("localStorage.setItem('rt-theme', name)"), 'the applied theme is cached for the next first paint');
    ok(storage.includes('pub theme: String'), 'AppSettings persists the theme');
    ok(storage.includes('fn default_theme()'), 'a missing theme defaults to midnight');
    for (const theme of ['midnight', 'onyx', 'ember', 'grove', 'fjord', 'heather', 'mocha', 'daylight']) {
        ok(css.includes(`[data-theme="${theme}"]`), `style.css defines the ${theme} palette`);
    }
    ok(!/linear-gradient|radial-gradient/.test(html.slice(html.indexOf('id="rt-opt-theme"') - 200, html.indexOf('id="rt-opt-theme"') + 600)), 'the appearance picker adds no decoration');
}

{
    const map = new Map();
    const mock = { getItem: k => map.get(k), setItem: (k, v) => map.set(k,v), removeItem: k => map.delete(k) };
    globalThis.window = { localStorage: mock };
    Object.defineProperty(globalThis, 'localStorage', { value: mock, configurable: true });
    const endpoint = port => useModelEndpoint({ api_provider: 'openai', api_endpoint: 'http://localhost:'+port+'/v1', model: 'alias' });
    endpoint(8000);
    const ask = async () => ({ architecture:'qwen2', source:'gguf' });
    await primeModelLineage('alias', ask);
    ok(modelDetails('alias').family === 'qwen', 'metadata sets family');
    ok(getProviderIconSvg('openai','alias','history').includes('rt-monogram'), 'old messages do not inherit live metadata');
    overrideFamily('alias','llama');
    ok(modelDetails('alias').family === 'llama', 'manual correction takes priority');
    ok(getProviderIconSvg('openai','alias','qwen').includes('rt-prov-qwen'), 'saved family survives manual changes');
    endpoint(8001);
    ok(!modelDetails('alias').family, 'alias scoped by endpoint');
    await primeModelLineage('alias', async () => ({architecture:'merge'}));
    ok(modelDetails('alias').family === 'generic', 'ambiguous merge stays generic');
    endpoint(8000);
    ok(modelDetails('alias').family === 'llama', 'manual override persists');
    overrideFamily('alias','');
    ok(modelDetails('alias').family === 'qwen', 'automatic restores metadata');
    await primeModelLineage('alias', async () => ({architecture:'mistral'}), true);
    ok(modelDetails('alias').family === 'mistral', 'explicit refresh rechecks metadata');
    for (let n = 0; n < 400; n++) getProviderIconSvg('openai','unknown-'+n);
    ok(getIconCacheSize() <= 256, 'icon cache stays bounded');
}

console.log(`\n${pass} assertions passed, ${failures.length} failed`);
if (failures.length) {
    for (const fail of failures) console.log('  FAIL:', fail);
    process.exit(1);
}
