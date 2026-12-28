import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {AUTHOR_TYPE} from '../ui/dialogue-colorizer.js';

const src = readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
function part(a,b) {
    const start=src.indexOf('function '+a+'(');
    const end=src.indexOf(b,start);
    assert.ok(start>=0 && end>start);
    return src.slice(start,end);
}
const state = {
    characters:[{name:'Sam',file_name:'other.png'}, {name:'Sam',file_name:'sam.png'}],
    personas:[{name:'Rae',avatar_id:'p1'}],
    settings:{user_name:'Rae'}, formatting:{},
};
const pool=new Map();
const api = new Function('state','getActivePersona','AUTHOR_TYPE','avatarBlobPool',
    part('esc','async function fileToPngBytes(') +
    part('resolveAssistantMsgSpeaker','function resolveUserMsgPersona(') +
    part('resolveUserMsgPersona','\n}') + '\n}\n' +
    part('messagePresentation','function decorateHighlights(') +
    'return {messageBody,messagePresentation,archiveAvatar};'
)(state,()=>state.personas[0],AUTHOR_TYPE,pool);

test('reader shares bubble formatting without exposing hidden reasoning',()=>{
    const msg={mes:'"**Hello** {{user}}" *waves* <font color="#ccbbaa">Sky</font> <script>demo</script>'};
    const html=api.messageBody(msg,'Sam',true);
    assert.equal(html,api.messageBody(msg,'Sam'));
    assert.match(html,/<q>.*<strong>Hello<\/strong> Rae.*<\/q>/);
    assert.match(html,/<em>waves<\/em>/);
    assert.match(html,/rt-inline-color/);
    assert.doesNotMatch(html,/<script>/);
    assert.equal(api.messageBody({mes:'<think>secret</think>'+msg.mes},'Sam',true),html);
});

test('speaker colors use the archived owner, group membership and persona',()=>{
    const sam=state.characters[1];
    const group={members:['sam.png']};
    state.activeChar=state.characters[0];
    const present=(msg,char=null)=>api.messagePresentation(msg,sam,'icon.png',char,group);
    assert.equal(present({name:'Sam'}).authorUid,'char|sam.png');
    assert.equal(present({name:'Old name'},sam).authorUid,'char|sam.png');
    assert.equal(present({name:'Old name',extra:{character_file:'sam.png'}}).authorUid,'char|sam.png');
    assert.equal(present({is_user:true,extra:{persona_id:'p1'}}).authorUid,'persona|p1');
    assert.equal(state.activeChar.file_name,'other.png');
});

test('read only follows the selected swipe without changing the saved message',()=>{
    const msg={mes:'First',swipes:['First','**Canon**','Third'],swipe_id:1};
    const read=m=>api.messageBody(m,'Sam',true);
    assert.match(read(msg),/<strong>Canon<\/strong>/);
    assert.doesNotMatch(read(msg),/First|Third/);
    assert.equal(msg.mes,'First');
    assert.match(read({...msg,swipe_id:2}),/Third/);
    for (const id of [undefined,null,-1,3,1.4]) assert.match(read({...msg,swipe_id:id}),/First/);
    assert.match(read({...msg,is_user:true}),/First/);
    assert.match(read({...msg,swipe_id:0,mes:'Edited',swipes:['Original']}),/Edited/);
});

test('archive avatars belong to the historical speaker even after a persona change',()=>{
    state.personas.push({avatar_id:'old',name:'New name',avatar_data_url:'blob:historic'});
    pool.set('persona:old',{blobUrl:'blob:historic'});
    pool.set('char:sam.png',{blobUrl:'blob:sam'});
    const sam={...state.characters[1],avatar_data_url:'blob:sam'};
    const avatar=msg=>{
        const {authorUid,msgAvatar}=api.messagePresentation(msg,sam,'icon.png',sam,null,true);
        return api.archiveAvatar(msgAvatar,authorUid);
    };
    assert.equal(avatar({name:'Sam'}),'blob:sam');
    assert.equal(avatar({name:'Earlier',is_user:true,extra:{persona_id:'old'}}),'blob:historic');
    assert.equal(avatar({name:'New name',is_user:true}),'blob:historic');
    assert.equal(avatar({name:'Unknown',is_user:true}),'icon.png');
    assert.equal(api.archiveAvatar('blob:historic','char|sam.png'),'icon.png');
    assert.equal(api.archiveAvatar('https://example.invalid/avatar','persona|old'),'icon.png');
});
