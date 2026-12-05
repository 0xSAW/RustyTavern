/**
 * ═══════════════════════════════════════════════════════════════════
 *  Dialogue Colorizer Module (Ported from st-character-manager)
 *  - Per-character AND per-persona dialogue color overrides + auto avatar extraction
 *  - Watches #chat messages and styles quoted dialogue / chat bubbles
 * ═══════════════════════════════════════════════════════════════════
 */

const STYLE_ID = 'ccm-dialogue-colors-style';
const AUTHOR_ATTR = 'data-ccm-author';

export const AUTHOR_TYPE = {
    CHAR: 'char',
    PERSONA: 'persona',
};

export const COLOR_MODE = {
    AUTO: 'auto',
    STATIC: 'static',
    DISABLED: 'disabled',
};

export const COLOR_TARGET = {
    QUOTED: 1,
    BUBBLES: 2,
    BOTH: 3,
};

const vibrantCache = new Map();
let chatObserver = null;
let styleEl = null;
let getCfgFn = null;
let getActiveContextFn = null;

export function normalizeHex(input) {
    if (!input) return null;
    const m = String(input).trim().match(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
    if (!m) return null;
    let hex = m[1].toLowerCase();
    if (hex.length === 3) {
        hex = hex.split('').map(ch => ch + ch).join('');
    }
    return `#${hex}`;
}

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;

    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h /= 6;
    }
    return [h, s, l];
}

function hslToHex(h, s, l) {
    const hue2rgb = (p, q, t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    let r, g, b;
    if (s === 0) {
        r = g = b = l;
    } else {
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
    }
    const toHex = x => Math.round(x * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToRgb(hex) {
    const clean = normalizeHex(hex)?.slice(1);
    if (!clean) return [225, 138, 36];
    return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16),
    ];
}

function makeReadableContrast([r, g, b]) {
    const [h, s, l] = rgbToHsl(r, g, b);
    const nSat = s > 0.55 ? s - 0.08 : Math.min(1, s + 0.25);
    const nLum = l > 0.72 ? l : 0.72;
    return hslToHex(h, nSat, nLum);
}

function makeBoldContrast(hex) {
    const [r, g, b] = hexToRgb(hex);
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l > 0.8) {
        return hslToHex(h, Math.min(1, s + 0.14), Math.max(0.54, l - 0.18));
    }
    return hslToHex(h, Math.min(1, s + 0.12), Math.min(0.92, l + 0.16));
}

function makeSubtleContrast(hex) {
    const [r, g, b] = hexToRgb(hex);
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l > 0.8) {
        return hslToHex(h, Math.min(1, s + 0.08), Math.max(0.62, l - 0.1));
    }
    return hslToHex(h, Math.min(1, s + 0.08), Math.min(0.88, l + 0.09));
}

function makeBubbleTint(hex, lightness = 0.16) {
    const [r, g, b] = hexToRgb(hex);
    const [h, s] = rgbToHsl(r, g, b);
    return hslToHex(h, Math.min(0.65, s), lightness);
}

export async function extractAvatarDialogueColor(id, type = AUTHOR_TYPE.CHAR, dataUrl = null) {
    if (!id) return null;
    const cacheKey = `${type}|${id}`;
    if (vibrantCache.has(cacheKey)) return vibrantCache.get(cacheKey);

    const src = dataUrl || getActiveContextFn?.().getAvatarDataUrl?.(type, id);
    if (!src) return null;

    const color = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            try {
                const size = 48;
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
                ctx2d.drawImage(img, 0, 0, size, size);
                const { data } = ctx2d.getImageData(0, 0, size, size);

                const buckets = new Map();
                for (let i = 0; i < data.length; i += 4) {
                    if (data[i + 3] < 140) continue;
                    const r = data[i], g = data[i + 1], b = data[i + 2];
                    const [h, s, l] = rgbToHsl(r, g, b);
                    if (l < 0.08 || l > 0.94 || s < 0.12) continue;

                    const key = `${Math.round(h * 18)}_${Math.round(s * 4)}`;
                    const weight = s * (1 - Math.abs(l - 0.55));
                    const cur = buckets.get(key) || { r: 0, g: 0, b: 0, count: 0, score: 0 };
                    cur.r += r; cur.g += g; cur.b += b;
                    cur.count += 1;
                    cur.score += weight;
                    buckets.set(key, cur);
                }

                let best = null;
                for (const b of buckets.values()) {
                    if (!best || b.score > best.score) best = b;
                }

                if (!best || best.count === 0) {
                    resolve(null);
                } else {
                    resolve(makeReadableContrast([
                        Math.round(best.r / best.count),
                        Math.round(best.g / best.count),
                        Math.round(best.b / best.count),
                    ]));
                }
            } catch {
                resolve(null);
            }
        };
        img.onerror = () => resolve(null);
        img.src = src;
    });

    if (color) vibrantCache.set(cacheKey, color);
    return color;
}

export function clearAvatarColorCache(id, type = AUTHOR_TYPE.CHAR) {
    if (!id) return;
    vibrantCache.delete(`${type}|${id}`);
}

function getColorOverrideByType(id, type) {
    if (!id || !getCfgFn) return null;
    const prefs = getCfgFn();
    const mapKey = type === AUTHOR_TYPE.PERSONA ? 'persona_dialogue_colors' : 'dialogue_colors';
    return normalizeHex(prefs[mapKey]?.[id]);
}

function setColorOverrideByType(id, hexOrNull, type) {
    if (!id || !getCfgFn) return;
    const prefs = getCfgFn();
    const mapKey = type === AUTHOR_TYPE.PERSONA ? 'persona_dialogue_colors' : 'dialogue_colors';
    if (!prefs[mapKey]) prefs[mapKey] = {};
    const clean = hexOrNull ? normalizeHex(hexOrNull) : null;
    if (clean) prefs[mapKey][id] = clean;
    else delete prefs[mapKey][id];
}

async function resolveDialogueColorByType(id, type) {
    if (!id || !getCfgFn) return null;
    const prefs = getCfgFn();
    const override = getColorOverrideByType(id, type);
    if (override) return override;

    const mode = prefs.dialogue_color_mode || COLOR_MODE.AUTO;
    if (mode === COLOR_MODE.DISABLED) return null;
    if (mode === COLOR_MODE.STATIC) return normalizeHex(prefs.dialogue_static_color) || '#e18a24';

    const extracted = await extractAvatarDialogueColor(id, type);
    return extracted || normalizeHex(prefs.dialogue_static_color) || '#e18a24';
}

export const getCharacterColorOverride = (file) => getColorOverrideByType(file, AUTHOR_TYPE.CHAR);
export const setCharacterColorOverride = (file, hex) => setColorOverrideByType(file, hex, AUTHOR_TYPE.CHAR);
export const resolveCharacterDialogueColor = (file) => resolveDialogueColorByType(file, AUTHOR_TYPE.CHAR);
export const getPersonaColorOverride = (id) => getColorOverrideByType(id, AUTHOR_TYPE.PERSONA);
export const setPersonaColorOverride = (id, hex) => setColorOverrideByType(id, hex, AUTHOR_TYPE.PERSONA);
export const resolvePersonaDialogueColor = (id) => resolveDialogueColorByType(id, AUTHOR_TYPE.PERSONA);

export async function updateDialogueStyles() {
    if (!getCfgFn || !getActiveContextFn) return;
    const prefs = getCfgFn();
    const ctx = getActiveContextFn();

    if (!styleEl) {
        styleEl = document.getElementById(STYLE_ID);
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = STYLE_ID;
            document.head.appendChild(styleEl);
        }
    }

    const mode = prefs.dialogue_color_mode || COLOR_MODE.AUTO;
    if (mode === COLOR_MODE.DISABLED) {
        styleEl.textContent = '';
        return;
    }

    const uids = new Set();
    if (ctx.activeCharFile) uids.add(`${AUTHOR_TYPE.CHAR}|${ctx.activeCharFile}`);
    if (ctx.activePersonaId) uids.add(`${AUTHOR_TYPE.PERSONA}|${ctx.activePersonaId}`);
    document.querySelectorAll(`#chat .mes[${AUTHOR_ATTR}]`).forEach(el => {
        const uid = el.getAttribute(AUTHOR_ATTR);
        if (uid) uids.add(uid);
    });

    const target = Number(prefs.dialogue_color_target ?? COLOR_TARGET.QUOTED);
    const rules = [];

    for (const uid of uids) {
        const idx = uid.indexOf('|');
        const type = uid.slice(0, idx);
        const id = uid.slice(idx + 1);
        const color = await resolveDialogueColorByType(id, type);
        if (!color) continue;

        const safeAttr = CSS.escape(uid);
        if ((target & COLOR_TARGET.QUOTED) === COLOR_TARGET.QUOTED) {
            const boldColor = makeBoldContrast(color);
            const emColor = makeSubtleContrast(color);
            rules.push(`#chat .mes[${AUTHOR_ATTR}="${safeAttr}"] .mes_text q { color: ${color}; }`);
            rules.push(`#chat .mes[${AUTHOR_ATTR}="${safeAttr}"] .mes_text q em, #chat .mes[${AUTHOR_ATTR}="${safeAttr}"] .mes_text q i { color: ${emColor}; }`);
            rules.push(`#chat .mes[${AUTHOR_ATTR}="${safeAttr}"] .mes_text q strong, #chat .mes[${AUTHOR_ATTR}="${safeAttr}"] .mes_text q b { color: ${boldColor}; font-weight: 800; }`);
        }
        if ((target & COLOR_TARGET.BUBBLES) === COLOR_TARGET.BUBBLES) {
            const bubbleHex = makeBubbleTint(color, 0.16);
            rules.push(`
                #chat .mes[${AUTHOR_ATTR}="${safeAttr}"] .mes_block {
                    background: ${bubbleHex} !important;
                    border-color: color-mix(in srgb, ${color} 45%, transparent) !important;
                }
            `);
        }
    }

    rules.push(`
        #chat .mes .mes_text .rt-inline-color,
        #chat .mes .mes_text .rt-inline-color q,
        #chat .mes .mes_text .rt-inline-color em,
        #chat .mes .mes_text .rt-inline-color strong {
            color: var(--rt-inline-c) !important;
        }
    `);
    const nextCss = rules.join('\n');
    if (styleEl.textContent !== nextCss) {
        styleEl.textContent = nextCss;
    }
}

export function initDialogueColorizer({ getCfg, getActiveContext }) {
    getCfgFn = getCfg;
    getActiveContextFn = getActiveContext;

    const chatRoot = document.getElementById('chat');
    if (chatRoot && !chatObserver) {
        let rafPending = false;
        chatObserver = new MutationObserver(() => {
            if (rafPending) return;
            rafPending = true;
            requestAnimationFrame(() => {
                rafPending = false;
                updateDialogueStyles();
            });
        });
        chatObserver.observe(chatRoot, { childList: true });
    }
    updateDialogueStyles();
}
