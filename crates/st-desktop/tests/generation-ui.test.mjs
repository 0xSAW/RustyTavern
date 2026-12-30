import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../ui/' + file, import.meta.url), 'utf8');
const js = read('st-panels.js');
const app = read('app.js');

test('Both completion modes expose the seven sampling fields and preserve zeros', () => {
    const html = read('index.html');
    const shared = html.slice(html.indexOf('Context &amp; Sampling'), html.indexOf('id="gen-textgen-only-params"'));
    const values = { temp:0, topp:.95, topk:63, freq:0, pres:0, rep:.99, minp:0 };
    for (const id of Object.keys(values)) {
        assert.ok(shared.includes('id="gen-' + id + '"'), id);
        assert.equal(html.split('id="gen-' + id + '"').length, 2);
    }
    const helpers = js.slice(js.indexOf('function numOr('), js.indexOf('export function syncPanelsFromState'));
    const assignment = js.slice(js.indexOf('fmt.sampler = {', js.indexOf('function readFormattingFromDom')), js.indexOf('async function persistFormatting'));
    const parse = new Function('document', 'fmt', helpers + '\nfunction fromFields(){' + assignment + '\nreturn fromFields().sampler;');
    const sampler = parse({getElementById: id => ({value: String(values[id.slice(4)] ?? '')})}, {});
    assert.deepEqual([sampler.temp,sampler.top_p,sampler.top_k,sampler.freq_pen,sampler.presence_pen,sampler.rep_pen,sampler.min_p], Object.values(values));
});

test('Persona menu forwards the clicked ID to edit or delete confirmation', () => {
    const source = app.slice(app.indexOf('const id = e.target.closest(\'.ccm-card[data-personaid]'), app.indexOf("const card=e.target.closest('.ccm-card[data-file]')"));
    const menu = new Function('e','state','popup','showToast','goToPersonaDetail','showDeletePersonaDialog',source);
    const seen = [];
    const event = {target:{closest: () => ({dataset:{personaid:'demo'}})}};
    menu(event, {}, (_,items) => items.forEach(([, , run]) => run()), null, id => seen.push('edit '+id), id => seen.push('confirm '+id));
    assert.deepEqual(seen,['edit demo','confirm demo']);
});

test('Reply-ready audio never invokes the removed desktop bubble command', () => {
    assert.doesNotMatch(read('notifications.js'),/notify_reply_ready/);
    assert.doesNotMatch(read('index.html'),/rt-opt-notify-desktop/);
    assert.doesNotMatch(readFileSync(new URL('../src/main.rs',import.meta.url),'utf8'),/notify_reply_ready|ShowBalloonTip/);
});
