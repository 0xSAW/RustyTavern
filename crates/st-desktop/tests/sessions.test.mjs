import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
const extract = name => {
    const pos = source.indexOf('function ' + name + '(');
    assert.notEqual(pos, -1);
    return source.slice(source.lastIndexOf('\n', pos)+1, source.indexOf('\n}',pos)+2);
};
for (const group of [true,false]) test('A delayed reply cannot replace a second session (group='+group+')', async () => {
    const state = {activeChar:group ? null : {file_name:'A'}, activeGroup:group ? {id:'A'} : null,
        activeChatFile:'same.jsonl',transcript:{messages:[]}};
    let finish;
    const wait = new Promise(resolve => {finish=resolve});
    const ctx = vm.createContext({state, document:{getElementById:()=>null}, invoke:()=>wait,
        currentFamily:()=> 'qwen', setGenerating:on=>{state.isGenerating=on;},
        renderChatMessages(){}, refreshTokenCounter(){}});
    vm.runInContext('let generationOwner = null;\n'+['currentChatKey','generationHere','runGeneration'].map(extract).join('\n'),ctx);
    const task = ctx.runGeneration();
    assert.ok(ctx.generationHere());
    if (group) state.activeGroup.id='B'; else state.activeChar.file_name='B';
    const next = {messages:[]};
    state.transcript = next;
    assert.equal(ctx.generationHere(),false);
    finish({messages:[{mes:'from A'}]});
    await task;
    assert.equal(state.transcript,next);
    assert.equal(state.isGenerating,false);
});
test('Draft text stays in its chat and is cleared after sending', () => {
    const state = {activeChar:{file_name:'A'}, activeChatFile:'1'};
    const input = {value:'Hola 🌙',dispatchEvent(){}};
    const ctx = vm.createContext({state,document:{getElementById:()=>input},Event});
    vm.runInContext('const drafts=new Map();\n'+['currentChatKey','saveDraft','restoreDraft'].map(extract).join('\n'),ctx);
    ctx.saveDraft();
    state.activeChatFile='2'; ctx.restoreDraft(); assert.equal(input.value,'');
    state.activeChatFile='1'; ctx.restoreDraft(); assert.equal(input.value,'Hola 🌙');
    input.value=''; ctx.saveDraft(); ctx.restoreDraft(); assert.equal(input.value,'');
});
