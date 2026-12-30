import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTrace, normalizeSwipeTraces, renderTracePanel } from '../ui/context-inspector.js';

const canon = { source: 'canon', title: 'Siege of Ravenwood', book: 'Ravenwood, siege · Message 4', tokens: 37, position: 'post_history' };
const lore = { source: 'keyword', title: 'Forest', book: 'World', tokens: 278, position: 'before_char' };
const trace = {
    mode: 'faithful', budget_tokens: 800, used_tokens: 315,
    prompt_tokens: 12456, history_tokens: 11000,
    lore: [lore, canon],
    sections: [{ id: 'canonEvents', tokens: 37 }, { id: 'chatHistory', tokens: 11000 }],
    dropped: Array.from({ length: 35 }, (_, i) => ({ title: 'Lore ' + i, reason: 'book budget', tokens: 45 })),
    recalled: [{ title: 'Harbor', score: 0.5 }],
    canon_dropped: [{ title: 'Fallen bridge', book: 'bridge · Message 2', reason: 'lore budget', tokens: 509 }],
};

test('The actual swipe-to-inspector path preserves every context statistic and position', () => {
    const [selected] = normalizeSwipeTraces({ context_trace: trace }, 0, 1);
    const html = renderTracePanel(selected);
    assert.equal(html, renderTracePanel(trace));
    assert.match(html, /12[,.\s]?456/);
    assert.match(html, /11[,.\s]?000/);
    assert.match(html, /315.*800/);
    assert.match(html, /before char/);
    assert.doesNotMatch(html, /\[object Object\]/);
    assert.match(html, /width:39%/);
    assert.match(html, /Canon events injected \(1\)/);
    assert.match(html, /Lorebook entries injected \(1\)/);
    assert.match(html, /Matched: Ravenwood, siege · Message 4/);
    assert.match(html, /37 tok/);
});

test('Canon hits and statistics precede lore and diagnostics, which are collapsed initially', () => {
    const html = renderTracePanel(trace);
    for (const label of ['Prompt sections (2)', 'Dropped lorebook entries (35)', 'Recalled candidates (1)', 'Canon events not injected (1)']) {
        assert.ok(html.includes('<details class="rt-ci-disclosure"><summary>' + label + '</summary>'), label);
    }
    assert.ok(html.indexOf('rt-ci-stats') < html.indexOf('Lorebook entries injected'));
    assert.ok(html.indexOf('Canon events injected') < html.indexOf('Lorebook entries injected'));
    assert.ok(html.indexOf('Prompt sections') < html.indexOf('Dropped lorebook entries'));
    assert.match(html, /Fallen bridge/);
    assert.match(html, /509 tok required/);
    assert.equal((html.match(/data-source="canon"/g) || []).length, 1);
});

test('Legacy flat traces only belong to the active swipe and sparse arrays keep their positions', () => {
    const flat = normalizeSwipeTraces({ context_trace: trace }, 2, 3);
    assert.deepEqual(flat.slice(0, 2), [null, null]);
    assert.equal(flat[2].usedTokens, 315);
    const mixed = normalizeSwipeTraces({ context_traces: [{ ...trace, lore: [lore], sections: [] }, null], context_trace: trace }, 1, 3);
    assert.equal(mixed[0].lore.length, 1);
    assert.equal(mixed[1].lore.length, 2);
    assert.equal(mixed[2], null);
    assert.match(renderTracePanel(mixed[0]), /Canon events injected \(0\)/);
    assert.match(renderTracePanel(mixed[1]), /Canon events injected \(1\)/);
    assert.match(renderTracePanel(mixed[2]), /No context trace/);
    const sparse = normalizeSwipeTraces({ context_traces: [trace], context_trace: null }, 2, 3);
    assert.deepEqual(sparse, [normalizeTrace(trace), null, null]);
});

test('Old or incomplete data does not invent injected events or prompt sizes', () => {
    const old = { mode: 'faithful', lore: [lore], used_tokens: 278 };
    const html = renderTracePanel(old);
    assert.match(html, /No canon event was recorded as injected/);
    assert.match(html, /Prompt tokens \(est\.\)<\/span><strong>—/);
    assert.doesNotMatch(html, /rt-ci-bar/);
    const incomplete = renderTracePanel({ ...old, sections: [{ id: 'canonEvents', tokens: 37 }] });
    assert.match(incomplete, /event details are unavailable/);
});
test('Swipe inspector shows the source of each book setting, including explicit false', () => {
    const [selected] = normalizeSwipeTraces({ context_trace: { ...trace, books: [{
        book: 'Archive <A>', used_tokens: 278, budget_tokens: 3000, scan_depth: 12,
        recursive: false, budget_source: 'Book', depth_source: 'Wide', recursion_source: 'Library',
    }] } });
    const panel = renderTracePanel(selected);
    assert.ok(panel.includes('Archive &lt;A&gt;'));
    assert.ok(panel.includes('278 / 3000 tokens (Book)'));
    assert.ok(panel.includes('Scan depth 12 (Wide)'));
    assert.ok(panel.includes('Direct only (Library)'));
});
