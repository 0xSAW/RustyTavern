import test from 'node:test';
import assert from 'node:assert/strict';
import {createSpeechPlayer, selectEngine, selectVoice, voiceFor} from '../ui/speech.js';
import {fitPosition} from '../ui/floating.js';

test('fitting uses both dimensions and the visible viewport origin', () => {
    for (const [width,height] of [[640,420],[1440,460],[414,896],[800,380]]) {
        const view={width,height,offsetLeft:20,offsetTop:40};
        const w=Math.min(width-16, 700), h=Math.min(height-16,500);
        assert.deepEqual(fitPosition(5000,5000,w,h,view), [width+12-w,height+32-h]);
        assert.deepEqual(fitPosition(-300,-300,w,h,view),[28,48]);
    }
});

test('legacy voice is preserved when switching between API and system speech', () => {
    const prefs={tts_provider:'browser',tts_voice:'Synthetic System'};
    selectEngine(prefs,'api');
    assert.equal(voiceFor(prefs),'alloy');
    selectVoice(prefs,'coral');
    selectEngine(prefs,'browser');
    assert.equal(voiceFor(prefs),'Synthetic System');
    selectEngine(prefs,'api');
    assert.equal(voiceFor(prefs),'coral');
});

function player(host,invoke) {
    const states=[], errors=[];
    const api=createSpeechPlayer({host,invoke,setActive:(...s)=>states.push(s),report:e=>errors.push(e)});
    return {...api,states,errors};
}
const target={msgIndex:1,source:'bubble'};

test('stop during API synthesis prevents late playback',async()=>{
    const pending=Promise.withResolvers();
    let created=0;
    const p=player({Audio:class{constructor(){created++;}}},()=>pending.promise);
    const first=p.play('sample',{tts_provider:'api'},target);
    assert.equal(p.states.at(-1)[0],true);
    p.stop();
    pending.resolve('audio');
    await first;
    assert.equal(created,0);
    assert.equal(p.states.at(-1)[0],false);
});

test('native completion for a stopped request cannot clear its replacement',async()=>{
    const requests=[];
    let stops=0;
    const p=player({},async cmd=>{
        if(cmd==='stop_system_tts'){stops++;return;}
        const pending=Promise.withResolvers();
        requests.push(pending);
        return pending.promise;
    });
    const first=p.play('first',{},target);
    const second=p.play('second',{},{...target,msgIndex:2});
    requests[0].resolve();
    await first;
    assert.deepEqual(p.states.at(-1),[true,2,'bubble']);
    assert.equal(stops,1);
    requests[1].resolve();
    await second;
    assert.equal(p.states.at(-1)[0],false);
});

test('empty WebKit voice list still uses default speech and stale errors are ignored',async()=>{
    const spoken=[];
    const p=player({SpeechSynthesisUtterance: class {},navigator:{platform:'MacIntel'},
        speechSynthesis:{getVoices:()=>[],speak:u=>spoken.push(u),resume(){},cancel(){}}},async()=>{throw Error('unexpected native call');});
    await p.play('first',{},target);
    const stale=spoken[0].onerror;
    await p.play('second',{tts_rate:1.17},{...target,msgIndex:2});
    await stale();
    assert.equal(spoken[1].rate,1.17);
    assert.deepEqual(p.errors,[]);
    spoken[1].onend();
    assert.equal(p.states.at(-1)[0],false);
});

test('API playback error and rejected play promise only trigger one fallback',async()=>{
    let count=0;
    const p=player({Audio:class{pause(){} async play(){this.onerror();throw Error('invalid data');}}},
        async cmd=>{if(cmd==='speak_system_tts')count++;return 'data';});
    await p.play('first',{tts_provider:'api'},target);
    assert.equal(count,1);
    assert.equal(p.errors.length,1);
    assert.equal(p.states.at(-1)[0],false);
});
