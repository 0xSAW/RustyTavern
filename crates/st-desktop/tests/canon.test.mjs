import test from 'node:test';
import assert from 'node:assert/strict';
import {splitStories,canonEditor} from '../ui/canon.js';
import {orderedForks,mergeOrder} from '../ui/fork-order.js';
import {normalizeTrace,renderTracePanel} from '../ui/context-inspector.js';

test('Home keeps one story across cards, separates campaigns and isolates unverified files',()=>{
    const rows=['a','b','c','unknown','extra'].map((file_name,i)=>({character_file:i===2?'other.png':'world.png',file_name,title:'Chapter'}));
    const index=new Map(rows.slice(0,3).map((c,i)=>[JSON.stringify([c.character_file,c.file_name]),{story:i===1?'B':'A'}]));
    const parts=splitStories(rows,null,index);
    assert.equal(parts.length,4);
    assert.deepEqual(parts[0].chats.map(c=>c.file_name),['a','c']);
    const reordered=orderedForks(parts[0].chats,mergeOrder([],['c','a']));
    reordered[0].title='Prologue';
    assert.deepEqual(reordered.map(c=>c.record.story),['A','A']);
    assert.equal(reordered[0].character_file,'other.png');
});
test('Inspector shows the matching keyword and the event token cost',()=>{
    const trace=normalizeTrace({lore:[{source:'canon',title:'Siege',book:'Ravenwood',tokens:37,position:'post_history'}],used_tokens:37});
    assert.equal(trace.lore[0].source,'canon');
    const html=renderTracePanel(trace);
    for(const word of ['Siege','Ravenwood','37','Canon event'])assert.ok(html.includes(word),word);
});

test('The event editor saves the selected chapter and message, including from a bubble',async t=>{
    const controls={heading:{focus(){}},keywords:{},description:{},chapter:{},point:{replaceChildren(){},add(){}}};
    const save={},cancel={},notice={};
    const tags={children:[],replaceChildren(){this.children=[];},append(chip){this.children.push(chip);}};
    const values=()=>tags.children.map(c=>c.textContent);
    const form={elements:controls,querySelector:s=>({'.rt-keyword-tags':tags,'[type=submit]':save,'[data-cancel]':cancel,'[role=alert]':notice}[s])};
    globalThis.document={getElementById:()=>form,createElement:()=>({append(b){this.button=b;},setAttribute(){}})};
    globalThis.Option=class {};
    t.after(()=>{delete globalThis.document;delete globalThis.Option;});
    let result;
    const deps={esc:s=>s,showDialog(html){
        assert.match(html,/autocomplete="off"/);
        assert.doesNotMatch(html,/placeholder=/);
    },closeDialog(){},showToast(){}};
    const chats=['first','second'].map(id=>({title:id,record:{id,session:{group:false,owner:'world.png',file:id}}}));
    const invoke=async(cmd,args)=>{
        if(cmd==='load_chat')return {messages:[{name:'Player',mes:'Ravenwood'},{name:'Aria',mes:'At dawn'}]};
        assert.equal(cmd,'save_canon');
        result=args;
    };
    canonEditor(deps,invoke,chats,{point:0});
    await Promise.resolve();
    for (const key of ['heading','description','keywords']) assert.equal(controls[key].value,'');
    assert.equal(controls.point.value,'0');
    controls.chapter.value='1';
    await controls.chapter.onchange();
    controls.heading.value='Siege';
    controls.description.value='The city fell';
    const input=controls.keywords;
    input.focus=()=>{};
    input.value=' Ravenwood ';
    let prevented=false;
    input.onkeydown({key:'Enter',preventDefault(){prevented=true;},stopPropagation(){}});
    assert.ok(prevented);
    assert.equal(result,undefined);
    assert.deepEqual(values(),['Ravenwood']);
    assert.equal(input.value,'');
    assert.equal(input.required,false);
    input.onpaste({clipboardData:{getData:()=> ' North Gate, Road, Ravenwood,, Old King '},preventDefault(){}});
    assert.deepEqual(values(),['Ravenwood','North Gate','Road','Old King']);
    tags.children[2].button.onclick();
    input.value='Siege';
    input.onkeydown({key:',',preventDefault(){},stopPropagation(){}});
    input.value='The castle';
    assert.deepEqual(values(),['Ravenwood','North Gate','Old King','Siege']);
    form.onsubmit({preventDefault(){}});
    assert.equal(result.input.keywords,'Ravenwood, North Gate, Old King, Siege, The castle');
    assert.equal(result.session.file,'second');
    assert.equal(result.input.point,1);
    assert.equal(result.input.expected,'At dawn');
    chats[1].record.session.group=true;
    canonEditor(deps,async(cmd,args)=>{
        assert.equal(cmd,'load_group_chat');
        assert.equal(args.groupId,'world.png');
        return {messages:[]};
    },chats,{id:'saved',origin:'second',title:'Siege',description:'The city fell',keywords:['city','siege']});
    await Promise.resolve();
    assert.equal(controls.heading.value,'Siege');
    assert.equal(controls.description.value,'The city fell');
    assert.equal(controls.keywords.value,'');
    assert.deepEqual(values(),['city','siege']);
    tags.children[1].button.onclick();
    tags.children[0].button.onclick();
    assert.equal(input.required,true);
});

test('Collections restores the old order while By story preserves the original IDs',()=>{
    const owner='world.png';
    const chats=['a','b','c','d','new'].map(file_name=>({character_file:owner,file_name}));
    const index=new Map(chats.map((c,i)=>[JSON.stringify([owner,c.file_name]),{story:String(i),collection:i<4?owner:null}]));
    const groups=splitStories(chats,null,index,true);
    assert.equal(groups.length,2);
    assert.equal(groups[0].story,owner);
    const ordered=orderedForks(groups[0].chats,['c','b','d','a']);
    assert.deepEqual(ordered.map(c=>c.record.story),['2','1','3','0']);
    assert.equal(splitStories(chats,null,index,false).length,5);
    assert.equal(splitStories(chats,null,index,true,id=>id==='1').length,3);
});
test('From message bounds long names and paragraphs without modifying the original',async()=>{
    const {messageLabel}=await import('../ui/canon.js');
    const mes='The light\nblade '+ 'X'.repeat(30000);
    const m=Object.freeze({name:'Kun and Varntia storyteller',mes});
    const label=messageLabel(m,6);
    assert.ok(label.startsWith('7 \u00b7 Kun'));
    assert.ok(label.includes('The light blade'));
    assert.ok(label.endsWith('\u2026'));
    assert.ok(Array.from(label).length<=42);
    assert.equal(m.mes,mes);
    assert.equal(messageLabel({name:'Aria',mes:'Hello'},1),'2 \u00b7 Aria \u00b7 Hello');
});
