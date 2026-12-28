import test from 'node:test';
import assert from 'node:assert/strict';
import { hasActiveEdit } from '../ui/shared-sync.js';

function element({ hidden = false, classes = [], value = '', defaultValue = '', rects = 1, parent = null } = {}) {
    const attrs = {};
    const names = new Set(classes);
    return {
        hidden, value, defaultValue, textContent: defaultValue, parentElement: parent, style: {},
        classList: { contains: name => names.has(name), add: name => names.add(name), remove: name => names.delete(name) },
        setAttribute(name, v) { attrs[name] = String(v); },
        getAttribute(name) { return attrs[name] ?? null; },
        getClientRects: () => ({ length: rects }),
    };
}

function fakeDocument(fields = [], dialogs = []) {
    const byId = new Map();
    for (const d of dialogs) if (d.id) byId.set(d.id, d);
    return {
        activeElement: null,
        querySelectorAll: selector => selector === '.ccm-field-edit' ? fields : selector === 'dialog[open]' ? dialogs.filter(d => d.tag === 'dialog') : [],
        getElementById: id => byId.get(id) ?? null,
    };
}

const closedDrawer = element({ classes: ['drawer', 'closedDrawer'] });
const hiddenField = element({ value: 'typed', defaultValue: 'old', parent: closedDrawer });
closedDrawer.getClientRects = () => ({ length: 0 });

test('Hidden and closed editors do not block a shared refresh', () => {
    const detached = element({ rects: 0 });
    const noLayout = element({ parent: closedDrawer });
    const doc = fakeDocument([hiddenField, detached, noLayout]);
    doc.activeElement = hiddenField;
    assert.equal(hasActiveEdit(doc), false);
    const closedDialog = element({ classes: ['ccm-dialog-hidden'], rects: 0 });
    closedDialog.id = 'ccm-dialog';
    assert.equal(hasActiveEdit({ ...doc, getElementById: id => id === 'ccm-dialog' ? closedDialog : null }), false);
});

test('A visible idle editor does not block, but an actively edited field does', () => {
    const idle = element({ value: 'Settings', defaultValue: 'Settings' });
    const doc = fakeDocument([idle]);
    assert.equal(hasActiveEdit(doc), false);

    doc.activeElement = idle;
    assert.equal(hasActiveEdit(doc), true);

    doc.activeElement = null;
    const dirty = element({ value: 'Unsaved draft', defaultValue: '' });
    assert.equal(hasActiveEdit(fakeDocument([dirty])), true);
});

test('An open dialog blocks a shared refresh', () => {
    const dialog = element();
    dialog.tag = 'dialog';
    assert.equal(hasActiveEdit(fakeDocument([], [dialog])), true);
    const modal = element();
    modal.id = 'ccm-dialog';
    assert.equal(hasActiveEdit(fakeDocument([], [modal])), true);
});
