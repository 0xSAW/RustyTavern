import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {orderedForks, mergeOrder, bindForkOrder} from '../ui/fork-order.js';

const app = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
const files = ['a','b','c'].map(file_name => ({file_name}));

test('Custom order keeps archived slots and appends new sessions without mutating recents', () => {
    const stored = mergeOrder(['a','archived','b'], ['b','a']);
    assert.deepEqual(stored, ['b','archived','a']);
    assert.deepEqual(orderedForks(files,stored).map(x => x.file_name), ['b','a','c']);
    assert.deepEqual(files.map(x => x.file_name), ['a','b','c']);
    assert.deepEqual(orderedForks(files),files);
});

test('Character import sorting is chronological in both directions', () => {
    const sort = new Function('getPrefs',app.slice(app.indexOf('function sorted(list)'),app.indexOf('function filteredChars'))+';return sorted');
    const cards = files.map((f,i) => ({...f,imported_at:[6,1,3][i]}));
    const names = mode => sort(() => ({sort:mode}))(cards).map(c => c.file_name);
    assert.deepEqual(names('import-old'),['b','c','a']);
    assert.deepEqual(names('import-new'),['a','c','b']);
});

test('Profile reload applies the saved theme immediately, before loading the collections', async () => {
    const reload = app.slice(app.indexOf('async function reloadAllState'),app.indexOf('async function refreshPersonasAndSettings'));
    const applied = [];
    for (const theme of ['ember','tide','ember']) {
        const invoke = async cmd => {
            if (cmd === 'get_settings') return {theme};
            throw Error('next step');
        };
        const run = new Function('invoke','state','applyTheme',reload+';return reloadAllState;')(invoke,{},value => applied.push(value));
        await assert.rejects(run(), /next step/);
    }
    assert.deepEqual(applied,['ember','tide','ember']);
});

test('Dragging commits one order, cancellation and write failure restore the list', async t => {
    const globals = {document:{createElement:()=>({setAttribute(){},focus(){},contains(){return true;}})},
        requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}};
    for(const [name,value] of Object.entries(globals)){
        const prev=globalThis[name];
        globalThis[name]=value;
        t.after(()=>{if(prev===undefined)delete globalThis[name];else globalThis[name]=prev;});
    }
    const list = {
        isConnected:true, focus(){},setPointerCapture(){},hasPointerCapture(){return false;},
        insertBefore(node,next){
            this.children.splice(this.children.indexOf(node),1);
            this.children.splice(next?this.children.indexOf(next):this.children.length,0,node);
        },
        append(node){this.insertBefore(node,null);}
    };
    list.children=files.map(({file_name})=>({
        file_name, matches:()=>true, prepend(grip){this.grip=grip;},
        addEventListener(name,handler){this[name]=handler;},style:{},offsetHeight:40,
        classList:{add(){},remove(){}},
        get nextElementSibling(){return list.children[list.children.indexOf(this)+1]||null;},
        getBoundingClientRect(){return {top:40*list.children.indexOf(this),height:40};}
    }));
    let writes=0, errors=0;
    const prefs={};
    bindForkOrder(list,files,'group:demo',{getPrefs:()=>prefs,
        saveUiState:async()=>{if(++writes===2)throw Error('rejected');},
        showToast:()=>errors++});
    const drag=async cancel=>{
        const row=list.children[0];
        row.pointerdown({target:row.grip,isPrimary:true,pointerId:1,button:0,clientY:20,preventDefault(){}});
        const end={pointerId:1,clientY:110};
        list.onpointermove(end);
        if(cancel)list.onpointercancel(end);else list.onpointerup(end);
        await Promise.resolve();
        return list.children.map(n=>n.file_name);
    };
    assert.deepEqual(await drag(true),['a','b','c']);
    assert.equal(writes,0);
    assert.deepEqual(await drag(false),['b','c','a']);
    assert.deepEqual(await drag(false),['b','c','a']);
    assert.deepEqual(prefs.fork_order['group:demo'],['b','c','a']);
    assert.equal(errors,1);
});
