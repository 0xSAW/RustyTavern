import {floatingSheet} from './floating.js';
import {glyph,ask} from './actions.js';

export function bindNotebook(state,invoke,key,busy,toast){
    const trigger=document.getElementById('rt-notes');
    trigger.innerHTML='<span class="rt-fork-icon">'+glyph('notes')+'</span><span class="rt-fork-label-slide">Notes</span>';
    trigger.onclick=()=>{
        if(!state.activeChatFile || !state.transcript || busy()) return toast('Open an idle chat to edit notes.');
        const owner=key();
        const target={characterFile:state.activeChar?.file_name??null,groupId:state.activeGroup?.id??null,chatFile:state.activeChatFile};
        const expected=state.transcript.header.chat_metadata?.user_notes??{notes:[],previous:null};
        const d=document.createElement('dialog');
        d.className='rt-sheet rt-notebook';
        d.innerHTML='<h3>My notes</h3><p>Saved with this chat and copied to new branches. Only Compact sends your notes to the model.</p><section></section><button class="ccm-btn-secondary" data-add>+ Add note</button><aside hidden><h4>Preview</h4><textarea rows="6"></textarea></aside><p role="status"></p><footer><button class="ccm-btn-secondary" data-undo>Undo compact</button><button class="ccm-btn-secondary" data-compact>Compact</button><button class="ccm-btn-secondary" data-close>Cancel</button><button class="ccm-btn-primary" data-save>Save</button></footer>';
        const $=s=>d.querySelector(s), list=$('section'), preview=$('aside'), status=$('[role=status]');
        function add(value){
            const row=document.createElement('div');
            row.innerHTML='<textarea rows="3" aria-label="Personal note" placeholder="A thought for later…"></textarea><button aria-label="Remove note">'+glyph('trash')+'</button>';
            row.firstChild.value=value;
            row.lastChild.onclick=()=>row.remove();
            list.append(row);
            return row.firstChild;
        }
        const notes=()=>[...list.querySelectorAll('textarea')].map(t=>t.value).filter(t=>t.trim());
        (expected.notes.length?expected.notes:['']).forEach(add);
        $('[data-add]').onclick=()=>add('').focus();
        $('[data-close]').onclick=()=>d.close();
        d.onclose=()=>d.remove();
        const task=async fn=>{
            if(busy()||key()!==owner) return;
            d.inert=true;
            d.oncancel=e=>e.preventDefault();
            status.textContent='Working…';
            try{await fn();status.textContent='';}
            catch(err){status.textContent=String(err);}
            finally{d.inert=false;d.oncancel=null;}
        };
        function save(book){
            return task(async()=>{
                await invoke('save_personal_notes',{...target,expected,book});
                if(owner===key()) (state.transcript.header.chat_metadata??={}).user_notes=book;
                d.close();
                toast('Notes saved');
            });
        }
        $('[data-undo]').hidden=!expected.previous;
        $('[data-undo]').onclick=async()=>{
            if(await ask('Replace current notes with the version before compaction?', 'Restore')!==null)
                save({notes:expected.previous,previous:null});
        };
        $('[data-compact]').onclick=async()=>{
            const source=notes();
            if(!source.length) return;
            if(await ask('Send all current notes to '+state.settings.model+' for a summary?', 'Send')===null)return;
            task(async()=>{
                const text=await invoke('compact_personal_notes',{notes:source});
                $('aside textarea').value=text;
                preview.hidden=false;
                list.hidden=true;
                $('[data-add]').hidden=true;
                $('[data-save]').textContent='Use summary';
                $('[data-compact]').hidden=true;
                $('[data-close]').textContent='Back';
                $('[data-close]').onclick=()=>{
                    preview.hidden=true;list.hidden=false;
                    $('[data-add]').hidden=false;
                    $('[data-compact]').hidden=false;
                    $('[data-save]').textContent='Save';
                    $('[data-close]').textContent='Cancel';
                    $('[data-close]').onclick=()=>d.close();
                };
            });
        };
        $('[data-save]').onclick=()=>{
            if(preview.hidden) return save({notes:notes(),previous:expected.previous});
            const text=$('aside textarea').value.trim();
            if(text) save({notes:[text],previous:notes()});
        };
        document.body.append(d);
        d.showModal(); floatingSheet(d);
    };
}
