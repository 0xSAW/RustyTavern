import test from 'node:test';
import assert from 'node:assert/strict';
import {compactCard} from '../ui/side-characters.js';
import {withoutRecent, alternatives} from '../ui/recent.js';
import {previewLookup} from '../ui/model-identity.js';
import {previewIcon, useModelEndpoint} from '../ui/icons.js';

test('a side character sends only the selected name and description',async()=>{
    const calls=[];
    const cards=[{name:'Ada',description:'Pilot',photo:'local-only'}, {name:'Sam',description:'Baker'}];
    const invoke=async (command,args)=>{calls.push([command,args]);return 'Role: Pilot';};
    assert.equal(await compactCard(invoke,cards[0]),'Role: Pilot');
    assert.deepEqual(calls,[['compact_side_character',{name:'Ada',description:'Pilot'}]]);
    assert.equal(cards[0].description,'Pilot');
    assert.equal(cards[1].description,'Baker');
});

test('removal persists across restarts without touching another provider or active model',()=>{
    const saved={api_provider:'a',model:'current',recent_models:{a:['current','one','two','three'],b:['one']}};
    const next=JSON.parse(JSON.stringify(withoutRecent(saved,'a','one')));
    assert.deepEqual(alternatives(next,next),['two','three']);
    assert.deepEqual(next.recent_models.b,['one']);
    assert.equal(next.model,'current');
    assert.equal(saved.recent_models.a.length,4);
});

test('draft model lookup coalesces typing, ignores stale responses and scopes icon by endpoint',async()=>{
    const active={api_provider:'a',api_endpoint:'https://example.org',model:'active'};
    useModelEndpoint(active);
    let draft={...active,api_endpoint:'https://example.net',model:'abc'};
    const calls=[], paints=[];
    let first;
    const schedule=previewLookup(()=>draft,async(cmd,args)=>{
        calls.push([cmd,args]);
        if(args.model==='custom/first') return new Promise(resolve=>{first=resolve;});
        return {base_model:'meta-llama/Llama-3'};
    },()=>paints.push(draft.model),1);
    const tick=()=>new Promise(resolve=>setTimeout(resolve,15));
    schedule();
    draft={...draft,model:'custom/first'};
    schedule();
    await tick();
    draft={...draft,model:'custom/second'};
    schedule();
    await tick();
    first({base_model:'mistral'});
    await tick();
    assert.equal(calls.length,2);
    assert.deepEqual(calls[1],['resolve_model_lineage',{model:'custom/second',refresh:false,preview:true}]);
    assert.deepEqual(paints,['custom/second']);
    assert.match(previewIcon(draft),/rt-prov-llama/);
    assert.match(previewIcon({...active,model:draft.model}),/rt-monogram/);
    assert.match(previewIcon(draft,{kind:'mono',letters:'ZZ'}),/>ZZ</);
});
