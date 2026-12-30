import test from 'node:test';
import assert from 'node:assert/strict';
import {alternatives,withHistory,withoutRecent,bindRecent} from '../ui/recent.js';
import {filterBooks,parseFlags} from '../ui/library.js';
import {draftFromCardEntry,draftToCardEntry,draftFromWorldEntry,draftToWorldEntry} from '../ui/lore-editor.js';

function fixture(){
    let state={api_provider:'A',model:'m0'};
    for(let i=1;i<=50;i++)state=withHistory(state,{api_provider:'A',model:'m'+i});
    return JSON.parse(JSON.stringify(state));
}

test('Quick Swap limits never trim provider history',()=>{
    const saved=fixture();
    assert.deepEqual(alternatives(saved,saved),['m49','m48','m47']);
    assert.equal(alternatives(saved,saved,10).at(-1),'m40');
    const other=withHistory(saved,{api_provider:'B',model:'m0'});
    const back=withHistory(other,{api_provider:'A',model:'m12'});
    assert.equal(alternatives(back,back,Infinity).length,50);
    assert.equal(alternatives(back,back)[0],'m50');
    const removed=withoutRecent(back,'A','m0');
    assert.equal(removed.recent_models.A.includes('m0'),false);
    assert.deepEqual(removed.recent_models.B,['m0']);
});

test('history filter and per-profile shortcut limit are independent',()=>{
    const saved=fixture(), prefs={quick_swap_limit:15};
    const box=()=>({parentElement:{},replaceChildren(...items){this.items=items;},append(item){this.items.push(item);}});
    const quick=box(),panel=box(),search={addEventListener(type,fn){this[type]=fn;}};
    const elements={'api-history-search':search,'api-recent':panel,'rt-recent-models':quick};
    globalThis.document={getElementById:id=>elements[id],createElement:()=>({append(){}})};
    try{
        const refresh=bindRecent({getSettings:()=>saved,getPrefs:()=>prefs},()=>saved,{icon:()=>''});
        refresh();
        assert.equal(quick.items.length,10);
        assert.equal(panel.items.length,50);
        search.value='M25';
        search.input();
        assert.deepEqual(panel.items.map(b=>b.title),['m25']);
        prefs.quick_swap_limit=1;
        refresh();
        assert.equal(quick.items.length,1);
        assert.equal(panel.items[0].title,'m25');
        saved.recent_models.A.push(...Array.from({length:500},(_,n)=>'extra'+n));
        search.value='';
        search.input();
        assert.equal(panel.items.length,61);
        search.value='extra499';
        search.input();
        assert.equal(panel.items[0].title,'extra499');
    }finally{delete globalThis.document;}
});

test('Library flags and entry rules survive card and world editing',()=>{
    assert.deepEqual(parseFlags('Arrival, arrival,\n gate OPEN, '),['arrival','gate open']);
    for(const [from,to] of [[draftFromCardEntry,draftToCardEntry],[draftFromWorldEntry,draftToWorldEntry]]){
        const draft=from({rt_requires:'arrival',custom:1234},0);
        draft.extra.rt_until='gate open';
        draft.extra.rt_priority=20;
        const entry=to(draft,0);
        assert.equal(entry.rt_requires,'arrival');
        assert.equal(entry.rt_until,'gate open');
        assert.equal(entry.rt_priority,20);
        assert.equal(entry.custom,1234);
    }
});

test('Library combines character search with book status and categories',()=>{
    const row={
        dataset:{file:'tower.json',category:'Places',favorite:'true'},
        querySelector:selector=>({
            '.rt-wi-name':{textContent:'Tower'},
            '.lib-owners':{textContent:'Synthetic Navigator'},
            '.rt-wi-toggle':{checked:false}
        })[selector]
    };
    const mode={value:'favorites'},search={value:'navigator'},empty={};
    const controls={'lib-filter':mode,'lib-search':search,'lib-empty':empty,
        'wi-world-list':{querySelectorAll:()=>[row]}};
    globalThis.document={getElementById:id=>controls[id]};
    try {
        filterBooks();
        assert.equal(row.hidden,false);
        mode.value='active';
        filterBooks();
        assert.equal(empty.hidden,false);
        mode.value='category:Places';
        search.value='TOWER';
        filterBooks();
        assert.equal(row.hidden,false);
        mode.value='category:People';
        filterBooks();
        assert.equal(row.hidden,true);
    }finally{delete globalThis.document;}
});
