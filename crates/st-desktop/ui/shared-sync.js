const HIDDEN_CLASSES = ['hidden', 'ccm-dialog-hidden', 'closedDrawer'];

function isVisible(el) {
    if (!el) return false;
    for (let node = el; node; node = node.parentElement) {
        if (node.hidden) return false;
        if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) return false;
        if (typeof node.getAttribute === 'function' && node.getAttribute('aria-hidden') === 'true') return false;
        if (node.classList && HIDDEN_CLASSES.some(name => node.classList.contains(name))) return false;
    }
    if (typeof el.getClientRects === 'function') return el.getClientRects().length > 0;
    if (typeof el.getBoundingClientRect === 'function') {
        const box = el.getBoundingClientRect();
        return box.width > 0 || box.height > 0;
    }
    return el.offsetParent !== null;
}

function hasOpenDialog(doc) {
    for (const dialog of doc.querySelectorAll?.('dialog[open]') || [])
        if (isVisible(dialog)) return true;
    for (const id of ['ccm-dialog', 'ccm-lightbox'])
        if (isVisible(doc.getElementById?.(id))) return true;
    return false;
}

function isFocused(el, doc) {
    const active = doc.activeElement;
    return Boolean(active) && (active === el || Boolean(el.contains?.(active)));
}

function isDirty(el) {
    if (typeof el.value !== 'string') return false;
    const baseline = typeof el.defaultValue === 'string' ? el.defaultValue : (el.textContent ?? '');
    return el.value !== baseline;
}

// Only an in-progress edit blocks a shared-data refresh: a rendered field the
// user is typing in (or that holds unsaved changes), or an open dialog.
export function hasActiveEdit(doc = globalThis.document) {
    if (!doc) return false;
    if (hasOpenDialog(doc)) return true;
    const fields = doc.querySelectorAll ? Array.from(doc.querySelectorAll('.ccm-field-edit')) : [];
    return fields.some(field => isVisible(field) && (isFocused(field, doc) || isDirty(field)));
}
