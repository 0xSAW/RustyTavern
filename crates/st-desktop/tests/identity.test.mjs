import test from 'node:test';
import assert from 'node:assert/strict';
import { modelMark, visualKey, previewIcon, bindModelIcons, getProviderIconSvg, useModelEndpoint, modelDetails } from '../ui/icons.js';
import { saveIcon, initIdentity } from '../ui/model-identity.js';

const settings = { api_provider:'llamacpp', api_endpoint:'http://localhost:8111/v1', model:'Midnight-Rose-12B-Q4_K_M.gguf' };

test('Local weights keep their initials and color across quantizations', () => {
    const mark = modelMark(settings.model);
    assert.equal(mark.letters, 'MR');
    assert.deepEqual(mark, modelMark('demo/Midnight-Rose-24B-Q8_0.gguf'));
    assert.equal(modelMark('Lunaris:latest').letters, 'L');
    assert.equal(modelMark('赤-雪').letters, '赤雪');
});

test('Endpoint, provider and model separate choices without storing URLs', () => {
    const key = visualKey(settings);
    assert.equal(key, visualKey({...settings, api_endpoint: settings.api_endpoint + '/?sample=42'}));
    assert.doesNotMatch(key, /localhost|8111|Midnight/);
    assert.notEqual(key, visualKey({...settings, api_endpoint:'http://localhost:8112/v1'}));
    assert.notEqual(key, visualKey({...settings, api_provider:'ollama'}));
    assert.notEqual(key, visualKey({...settings, model:'Other'}));
});

test('Custom icons apply to active and historical marks without changing lineage', async () => {
    const prefs = {};
    const deps = {getPrefs:()=>prefs,saveUiState:async()=>{}};
    const key = visualKey(settings);
    useModelEndpoint(settings);
    bindModelIcons(()=>prefs.model_icons);
    const draw = snapshot => getProviderIconSvg(settings.api_provider,settings.model,snapshot);
    const baseline = draw();
    assert.match(baseline, /rt-monogram/);
    await saveIcon(deps,key,{kind:'brand',brand:'qwen'});
    assert.match(draw(), /rt-prov-qwen/);
    assert.match(draw('history'), /rt-prov-qwen/);
    assert.equal(modelDetails(settings.model).family,null);
    await saveIcon(deps,key,{kind:'mono',letters:'XY',color:1});
    assert.match(draw(), />XY<\/text>/);
    useModelEndpoint({...settings,api_endpoint:'http://localhost:8112/v1'});
    assert.equal(draw(),baseline);
    useModelEndpoint(settings);
    await saveIcon(deps,key,null);
    assert.equal(draw(),baseline);
});

test('Display only local image thumbnails, validated initials and known brands', () => {
    assert.match(previewIcon(settings,{kind:'image',image:'data:image/png;base64,AAAA'}), /<img /);
    for(const pref of [{kind:'mono',letters:'<b>'},{kind:'image',image:'https://invalid.example'},{kind:'brand',brand:'constructor'}])
        assert.equal(previewIcon(settings,pref),previewIcon(settings,null));
});

test('Failed saves restore the existing appearance', async () => {
    const prefs = {model_icons:{test:{kind:'brand',brand:'llama'}}};
    await assert.rejects(saveIcon({getPrefs:()=>prefs,saveUiState:async()=>{throw Error('failed');}},'test',null));
    assert.equal(prefs.model_icons.test.brand,'llama');
});

function fakeElement(tag = 'div') {
    const attrs = {};
    return {
        tag, hidden: false, disabled: false, value: '', innerHTML: '', style: {}, children: [],
        setAttribute(name, value) { attrs[name] = String(value); },
        getAttribute(name) { return attrs[name] ?? null; },
        append(...nodes) { this.children.push(...nodes); },
        add() {}, scrollIntoView() {},
    };
}

function identityFixture(t) {
    const ids = {};
    const get = id => ids[id] ??= fakeElement(id);
    globalThis.document = {
        getElementById: id => get(id),
        createElement: () => fakeElement('button'),
    };
    globalThis.Option = class Option { constructor(text, value) { this.text = text; this.value = value; } };
    t.after(() => { delete globalThis.document; delete globalThis.Option; });
    return get;
}

test('Editing an existing icon saves the change and cancel leaves the stored icon untouched', async (t) => {
    const get = identityFixture(t);
    const key = visualKey(settings);
    const original = { kind: 'mono', letters: 'MR', color: 1 };
    const prefs = { model_icons: { [key]: { ...original } } };
    let saves = 0;
    const deps = { getPrefs: () => prefs, saveUiState: async () => { saves++; }, showToast: () => {} };
    const identity = initIdentity(deps, () => settings);

    identity.reset();
    get('api-letters').value = 'ZZ';
    get('api-letters').oninput();
    get('api-swatches').children[2].onclick();
    assert.deepEqual(prefs.model_icons[key], original, 'draft edits must not touch stored preferences');

    identity.reset();
    get('api-letters').value = 'XY';
    get('api-letters').oninput();
    assert.deepEqual(prefs.model_icons[key], original, 'reset must give the draft its own copy');
    await identity.commit();
    assert.equal(saves, 1);
    assert.deepEqual(prefs.model_icons[key], { kind: 'mono', letters: 'XY', color: 1 });

    identity.reset();
    assert.equal(get('api-letters').value, 'XY', 'saved initials read back into the draft');
});
