import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
function extract(name) {
    const pos = src.indexOf('function ' + name + '(');
    assert.notEqual(pos, -1);
    return src.slice(src.lastIndexOf('\n', pos) + 1, src.indexOf('\n}', pos) + 2);
}

function harness(group) {
    const state = {activeChar: group ? null : {file_name:'A'}, activeGroup:group ? {id:'G'} : null,
        activeChatFile:'fixture.jsonl', transcript:{messages:[]}, streamingText:''};
    const log = [];
    const ctx = vm.createContext({
        state, log, performance, setTimeout:()=>{}, currentFamily:()=> 'generic', getPrefs:()=>({}),
        document: {
            getElementById:id=>id==='streaming-bubble' ? {remove:()=>log.push('remove')} : null,
            querySelector:()=>null, body:{classList:{toggle:(_,active)=>log.push(active)}}
        },
        updateLiveGenerationStatus(){}, setInterval:()=>123, clearInterval:id=>log.push(id),
        refreshTokenCounter(){}, notifyReplyReady(){}, showToast:msg=>log.push(msg),
        renderChatMessages:()=>log.push('render'), scheduleStreamRender:()=>log.push('delta')
    });
    vm.runInContext('let generationOwner = null, streamRenderRaf = 0;\n'+
        ['currentChatKey','generationHere','runGeneration','setGenerating'].map(extract).join('\n'),ctx);
    return ctx;
}

for (const group of [false,true]) {
    test('A rejected generation removes the draft, timer and busy state, group='+group, async () => {
        const ctx = harness(group);
        ctx.invoke = async () => { throw Error('timeout'); };
        await ctx.runGeneration();
        assert.equal(ctx.state.isGenerating,false);
        assert.equal(ctx.state.genTimerId,0);
        assert.equal(ctx.state.streamingText,'');
        assert.ok(ctx.log.includes(123));
        assert.ok(!ctx.log.includes('remove'), 'final render replaces the draft without an intermediate layout');
        assert.equal(ctx.log.at(-1),'render');
    });

    test('A stale delta cannot contaminate a new reply, group='+group, async () => {
        const ctx = harness(group);
        const handler = src.slice(src.indexOf("await listen('llm-delta'"), src.indexOf("await listen('impersonate-delta'"));
        ctx.listen = (_, cb)=>{ctx.delta=cb;};
        await vm.runInContext('(async()=>{'+handler+'})()',ctx);
        const reply = {messages:[{mes:'new',extra:{aborted:true}}]};
        ctx.invoke = async (_, {requestId}) => {
            ctx.delta({payload:{request_id:requestId-1, delta:'old'}});
            ctx.delta({payload:{request_id:requestId, delta:'new'}});
            assert.equal(ctx.state.streamingText,'new');
            return reply;
        };
        await ctx.runGeneration();
        assert.equal(ctx.state.transcript,reply);
        assert.equal(ctx.state.isGenerating,false);
        assert.equal(ctx.log.filter(x=>x==='delta').length,1);
    });
}

test('Even an exception during the initial paint releases the generation lock', async () => {
    const ctx = harness(false);
    let paints = 0;
    ctx.renderChatMessages = ()=>{if (++paints===1) throw Error('paint');};
    await ctx.runGeneration();
    assert.equal(ctx.state.isGenerating,false);
    assert.equal(paints,2);
});

test('An interrupted wipe unlocks the original conversation without switching files', async () => {
    const ctx = harness(false);
    let locked = false;
    ctx.document.body.classList = {add:()=>locked=true,remove:()=>locked=false};
    ctx.document.getElementById = ()=>({});
    ctx.showDialog = ()=>{};
    ctx.closeDialog = ()=>{};
    ctx.listen = async ()=>()=>ctx.log.push('unlisten');
    ctx.invoke = async ()=>{throw Error('interrupted');};
    ctx.switchActiveTranscriptToNewFile = ()=>ctx.log.push('switched');
    vm.runInContext(extract('wipeAndContinueCurrentChat'),ctx);
    await ctx.wipeAndContinueCurrentChat();
    assert.equal(ctx.state.isSummarizingPersona,false);
    assert.equal(locked,false);
    assert.ok(ctx.log.includes('unlisten') && !ctx.log.includes('switched'));
});

test('Final paint captures the reader position while the draft still occupies space', async () => {
    const ctx = harness(false);
    const chat = { scrollHeight: 2000, clientHeight: 500, scrollTop: 1200 };
    ctx.document.getElementById = id => id === 'chat' ? chat : id === 'streaming-bubble'
        ? { remove: () => { chat.scrollTop = 1100; } } : null;
    ctx.invoke = async () => ({ messages: [{ mes: 'Saved reply' }] });
    const paints = [];
    ctx.renderChatMessages = ({ preserveScroll }) => paints.push({
        active: ctx.state.isGenerating, preserveScroll, top: chat.scrollTop,
    });
    await ctx.runGeneration();
    assert.deepEqual(paints, [
        { active: true, preserveScroll: true, top: 1200 },
        { active: false, preserveScroll: true, top: 1200 },
    ]);
});
