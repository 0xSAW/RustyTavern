import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bindBrowserMode} from '../ui/browser-mode.js';

test('Prompting only offers profile, style, optional custom style and repetition controls', () => {
    const html=readFileSync(new URL('../ui/index.html',import.meta.url),'utf8');
    const writing=html.split('data-set-pane="ai"')[1].split('data-set-pane="context"')[0];
    assert.deepEqual([...writing.matchAll(/id="([^"]+)"/g)].map(m=>m[1]).sort(),
        ['rt-anti-parrot','rt-anti-slop','rt-custom-style','rt-opt-guidance-mode','rt-style']);
    assert.doesNotMatch(html,/rt-use-v2|rt-guidance-desc|rt-opt-open-gen-cfg|rt-opt-open-af/);
});

test('Browser Mode remembers preferences, pairs on one port and clears the code on stop',async t=>{
    const controls={};
    globalThis.window={};
    globalThis.document={getElementById(id){return controls[id]??={reportValidity:()=>true,get valueAsNumber(){return Number(this.value)}}}};
    t.after(()=>{delete globalThis.document;delete globalThis.window;});
    let options={port:8000,auto:false,lan:false};
    let running=false;
    async function invoke(cmd,args){
        if(cmd==='browser_control'){
            options=args.options;
            if(args.action!=='save')running=args.action==='start';
        } else assert.equal(cmd,'browser_status');
        return {options,running,addresses:running?['127.0.0.1:'+options.port,'192.168.1.4:'+options.port]:null,code:running?'sample':null};
    }
    const el=id=>controls['bm-'+id];
    bindBrowserMode(invoke,assert.fail);
    await Promise.resolve();
    el('port').value=18636;
    el('lan').checked=true;
    el('auto').checked=true;
    await el('auto').onchange();
    assert.deepEqual(options,{port:18636,lan:true,auto:true});
    await el('start').onclick();
    assert.equal(el('url').textContent,'http://192.168.1.4:18636');
    assert.equal(el('code').textContent,'sample');
    assert.ok(el('port').disabled && !el('auto').disabled);
    await el('start').onclick();
    assert.ok(el('access').hidden && !el('port').disabled);
    assert.equal(el('code').textContent,'');
    assert.ok(options.auto);
});
