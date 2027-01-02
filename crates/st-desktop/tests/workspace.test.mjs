import { bindNotebook } from '../ui/notebook.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withHistory, alternatives, bindRecent } from '../ui/recent.js';
import { visualKey, previewIcon } from '../ui/icons.js';

test('Quick swap keeps three distinct alternatives for each provider across restarts',()=>{
    let current={api_provider:'compatible',model:'one',api_endpoint:'local'};
    for(const model of ['two','three','four','five','three']){
        current=withHistory(current,{...current,model});
    }
    const other=withHistory(current,{api_provider:'second',model:'six'});
    const saved=JSON.parse(JSON.stringify(other));
    assert.deepEqual(alternatives(saved,current),['five','four','two']);
    assert.deepEqual(alternatives(saved,other),[]);
    assert.deepEqual(alternatives(saved,{...other,model:''}),['six']);
    assert.equal(saved.recent_models.compatible[0],'three');
    assert.equal(JSON.stringify(saved.recent_models).includes('local'),false);
});

test('A recent model restores its own icon even when two endpoints use the same ID',()=>{
    const choice={api_provider:'openai-compatible',api_endpoint:'https://example.org/v1',model:'custom'};
    const prefs={[visualKey(choice)]:{kind:'mono',letters:'ZX',color:1}};
    const other={...choice,api_endpoint:'https://example.net/v1'};
    assert.match(previewIcon(choice,prefs[visualKey(choice)]),/>ZX</);
    assert.doesNotMatch(previewIcon(other,prefs[visualKey(other)]),/>ZX</);
});

test('Every settings category has one target and every new theme has a complete palette',()=>{
    const read=file=>readFileSync(new URL('../ui/'+file,import.meta.url),'utf8');
    const html=read('index.html');
    const ids=key=>[...html.matchAll(new RegExp('data-set-'+key+'="([^"]+)"','g'))].map(m=>m[1]);
    assert.equal(new Set(ids('tab')).size,10);
    assert.deepEqual(ids('tab'),ids('pane'));
    for(const key of ['tide','mulberry','graphite']){
        const palette=read('workspace.css').split('[data-theme="'+key+'"]')[1].split('}')[0];
        assert.equal((palette.match(/--ccm-/g)||[]).length,19);
        assert.ok(html.includes('value="'+key+'"'));
    }
});

test('Hover uses the live provider even while another connection is being edited',async t=>{
    const old=globalThis.document;
    t.after(()=>{globalThis.document=old;});
    const quick={parentElement:{},replaceChildren(...items){this.items=items;}};
    const panel={replaceChildren:quick.replaceChildren};
    globalThis.document={
        getElementById:id=>id==='api-recent'?panel:quick,
        createElement:()=>({append(label){this.label=label.textContent;}}),
    };
    const active={api_provider:'a',model:'current',recent_models:{a:['current','last','middle','first'],b:['draft','other']}};
    const form={api_provider:'b',model:'draft'};
    const clicks=[];
    const draw=bindRecent({getSettings:()=>active},()=>form,{icon:x=>x.api_provider},id=>clicks.push('panel '+id),id=>clicks.push('quick '+id));
    draw();
    assert.deepEqual(panel.items.map(b=>b.label),['other']);
    assert.deepEqual(quick.items.map(b=>b.label),['last','middle','first']);
    active.model='middle';
    quick.parentElement.onpointerenter();
    assert.deepEqual(quick.items.map(b=>b.label),['current','last','first']);
    quick.items[1].onclick();
    assert.deepEqual(clicks,['quick last']);
    assert.equal(form.model,'draft');
});

test('Compaction sends only the current notes, previews before saving and persists undo',async t=>{
    const old=globalThis.document;
    t.after(()=>{globalThis.document=old;});
    globalThis.window={addEventListener(){},removeEventListener(){}};
    globalThis.ResizeObserver=class {observe(){} disconnect(){}};
    t.after(()=>{delete globalThis.window;delete globalThis.ResizeObserver;});
    const trigger={}, journal=[];
    const state={activeChatFile:'notes.jsonl',activeChar:{file_name:'demo.png'},settings:{model:'test'},
        transcript:{header:{chat_metadata:{user_notes:{notes:['one','two'],previous:null}}},messages:['SECRET']}};
    const metadata=state.transcript.header.chat_metadata;
    let sheet;
    const element=()=>({
        children:[],parts:{},firstChild:{},lastChild:{},addEventListener(){},
        append(row){this.children.push(row);},
        querySelector(key){return this.parts[key]??={hidden:key==='aside',...element()};},
        querySelectorAll(){return this.children.map(row=>row.firstChild);},
        remove(){},close(){this.onclose();},
        showModal(){
            if(this.className.includes('rt-notebook'))sheet=this;
            else{this.returnValue='ok';this.close();}
        }
    });
    globalThis.document={body:element(),createElement:element,getElementById:()=>trigger};
    const invoke=async(command,payload)=>{
        journal.push([command,structuredClone(payload)]);
        if(command==='compact_personal_notes')return 'short';
    };
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    bindNotebook(state,invoke,()=>state.activeChatFile,()=>false,()=>{});
    trigger.onclick();
    await sheet.querySelector('[data-compact]').onclick();
    await tick();
    assert.deepEqual(journal,[['compact_personal_notes',{notes:['one','two']}]]);
    assert.equal(sheet.querySelector('aside textarea').value,'short');
    assert.deepEqual(metadata.user_notes.notes,['one','two']);
    sheet.querySelector('[data-save]').onclick();
    await tick();
    assert.deepEqual(metadata.user_notes,{notes:['short'],previous:['one','two']});
    trigger.onclick();
    await sheet.querySelector('[data-undo]').onclick();
    await tick();
    assert.deepEqual(metadata.user_notes,{notes:['one','two'],previous:null});
    assert.equal(journal[2][1].expected.notes[0],'short');
    assert.equal(JSON.stringify(journal).includes('SECRET'),false);
});
