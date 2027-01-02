import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import {floatingSheet} from '../ui/floating.js';

const bridge=readFileSync(new URL('../ui/browser-client.js',import.meta.url),'utf8').replace("await import('./app.js');",'');
test('returning device uses its cookie, only external updates trigger refresh',async()=>{
    const calls=[];
    let watch=0,updated=0;
    const window={};
    const input={};
    const dialog={querySelector:()=>input,remove(){},close(){}};
    await runInNewContext('(async()=>{'+bridge+'})()',{
        window,sessionStorage:{removeItem(){}},crypto:webcrypto,innerHeight:896,
        document:{documentElement:{classList:{add(){}},style:{setProperty(){}}},createElement:()=>dialog,body:{append(){}}},
        fetch:async(url,options)=>{
            const msg=JSON.parse(options.body);
            calls.push(options);
            if(msg.cmd==='watch' && ++watch>2)return new Promise(()=>{});
            const value=msg.cmd==='watch'?[String(watch),watch===1?msg.client:'other']:'1.1.3';
            return {ok:true,json:async()=>({value})};
        }
    });
    window.watchRusty(()=>updated++);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(updated,1);
    assert.equal(watch,3);
    assert.ok(calls.every(x=>x.credentials==='same-origin' && !x.headers['X-Rusty-Code']));
});
test('successful desktop changes notify browser clients, reads and errors do not',async()=>{
    const calls=[];
    const window={__TAURI__:{core:{invoke:async cmd=>{
        calls.push(cmd);
        if(cmd==='save_group')throw Error('failed');
    }}}};
    await runInNewContext('(async()=>{'+bridge+'})()',{window});
    await window.rtInvoke('list_characters');
    await window.rtInvoke('delete_character');
    await assert.rejects(window.rtInvoke('save_group'));
    assert.deepEqual(calls,['list_characters','delete_character','browser_changed','save_group']);
});
test('drag clamps a floating panel to the viewport and cleans up',t=>{
    const events={};
    globalThis.window={getComputedStyle:()=>({getPropertyValue:()=>''}),addEventListener(){},removeEventListener(){},visualViewport:{width:414,height:896,addEventListener(){},removeEventListener(){}}};
    globalThis.ResizeObserver=class{observe(){}unobserve(){}};
    t.after(()=>{delete globalThis.window;delete globalThis.ResizeObserver;});
    const el={offsetWidth:350,offsetHeight:400,style:{setProperty(k,v){this[k]=v;},removeProperty(k){delete this[k];}},addEventListener(k,cb){events[k]=cb;},setPointerCapture(){},hasPointerCapture:()=>true,
        getBoundingClientRect:()=>({width:350,height:400,left:32,top:248})};
    floatingSheet(el);
    events.pointerdown({isPrimary:true,button:0,target:{closest:()=>true},clientX:42,clientY:258,preventDefault(){}});
    events.pointermove({clientX:880,clientY:-100});
    assert.equal(el.style.left,'56px');
    assert.equal(el.style.top,'8px');
    events.close();
    assert.equal(el.style.left,undefined);
});

test('pairing sends the single-use code only once and keeps credentials out of storage and URLs',async()=>{
    const requests=[];
    const input={value:''}, button={},form={};
    const dialog={
        querySelector(s){return s==='form'?form:s==='input'?input:button;},
        showModal(){input.value='synthetic-code';},close(){},remove(){}
    };
    form.querySelector=()=>button;
    const window={};
    const boot=runInNewContext('(async()=>{'+bridge+'})()',{
        window,sessionStorage:{removeItem(){}},crypto:webcrypto,innerHeight:896,
        document:{documentElement:{classList:{add(){}},style:{setProperty(){}}},createElement:()=>dialog,body:{append(){}}},
        fetch:async(url,options)=>{
            requests.push([url,options.headers]);
            if(requests.length===1)return {status:401,ok:false};
            return {ok:true,json:async()=>({value:'1.1.3'})};
        }
    });
    await new Promise(resolve=>setImmediate(resolve));
    await form.onsubmit({preventDefault(){}});
    await boot;
    await window.rtInvoke('list_groups');
    assert.deepEqual(requests.map(([,h])=>h['X-Rusty-Code']),[undefined,'synthetic-code',undefined]);
    assert.ok(requests.every(([url])=>url==='/rt/invoke'));
});
