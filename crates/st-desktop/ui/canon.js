// UI only. Storage resolves the actual branch and validates the message on save.
export function splitStories(chats, owner, index, collections = false, named = () => false) {
    const buckets = new Map();
    for (const chat of chats) {
        const record = index.get(JSON.stringify([owner || chat.character_file, chat.file_name]));
        const collection = collections && record?.collection && !named(record.story) ? record.collection : null;
        const story = collection || record?.story || JSON.stringify([owner || chat.character_file, chat.file_name]);
        if (!buckets.has(story)) buckets.set(story, []);
        buckets.get(story).push({...chat, record});
    }
    return [...buckets].map(([story, chapters]) => ({story, chats: chapters}));
}

function preview(value, limit) {
    const text = String(value ?? '').slice(0, 256).trim().replace(/\s+/gu, ' ');
    const chars = Array.from(text);
    return chars.length > limit ? chars.slice(0, limit - 1).join('').trimEnd() + '…' : text;
}

export function messageLabel(message, index) {
    const speaker = preview(message.name, 12);
    const excerpt = preview(message.mes, 23);
    return [String(index + 1), speaker, excerpt].filter(Boolean).join(' · ');
}

export function bindKeywords(input, list, initial = []) {
    const tags = new Set();
    function render() {
        list.replaceChildren();
        for (const tag of tags) {
            const chip = document.createElement('span');
            chip.textContent = tag;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '\u00d7';
            remove.setAttribute('aria-label', 'Remove ' + tag);
            remove.onclick = () => {
                tags.delete(tag);
                render();
                input.focus();
            };
            chip.append(remove);
            list.append(chip);
        }
        input.required = !tags.size;
    }
    function accept(value) {
        for (const part of value.split(/[,\r\n]+/)) {
            const key = part.trim();
            if (key) tags.add(key);
        }
        input.value = '';
        render();
    }
    accept(initial.join(','));
    input.onkeydown = e => {
        if (e.isComposing || e.keyCode === 229 || !['Enter', ','].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        accept(input.value);
    };
    input.onpaste = e => {
        const pasted = e.clipboardData?.getData('text/plain');
        if (!pasted || !/[,\r\n]/.test(pasted)) return;
        e.preventDefault();
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        accept([input.value.slice(0,start), pasted, input.value.slice(end)].join(','));
    };
    input.oninput = e => {
        if (!e.isComposing && input.value.includes(',')) accept(input.value);
    };
    return () => {
        if (input.value) accept(input.value);
        return [...tags].join(', ');
    };
}

export function canonEditor(deps, invoke, chats, event = {}, refresh = () => {}) {
    const {esc} = deps;
    const initial = Math.max(0, chats.findIndex(c => c.record.id === event.origin));
    deps.showDialog(`
        <form class="ccm-dlg-content rt-canon-form" id="rt-canon-form" autocomplete="off">
            <h3>${event.id ? 'Edit' : 'Add'} canon event</h3>
            <label>Title<input class="ccm-field-input" name="heading" required maxlength="120"></label>
            <label>What happened?<textarea name="description" class="ccm-field-edit" rows="4" required maxlength="6000"></textarea></label>
            <div class="rt-keyword-editor">
                <label>Keywords<input class="ccm-field-input" name="keywords" enterkeyhint="done" aria-describedby="rt-keyword-help"></label>
                <div class="rt-keyword-tags" aria-live="polite"></div>
                <small class="ccm-muted" id="rt-keyword-help">Press Enter or comma to add a keyword. Paste a comma-separated list to add several.</small>
            </div>

            <label>Chapter<select name="chapter" class="ccm-field-input">${chats.map((c,i)=>`<option value="${i}">${esc(c.title || deps.formatDate?.(c.last_mes) || c.file_name)}</option>`).join('')}</select></label>
            <label>From message<select class="ccm-field-input" name="point" required></select></label>
            <small role="alert"></small>
            <div class="ccm-dlg-actions">
                ${event.id ? '<button type="button" class="ccm-btn-secondary" data-remove>Remove</button>' : ''}
                <button type="button" class="ccm-btn-secondary" data-cancel>Cancel</button>
                <button type="submit" class="ccm-btn-primary" disabled>Save event</button>
            </div>
        </form>`);
    const form=document.getElementById('rt-canon-form');
    const {heading,description,keywords,chapter,point}=form.elements;
    const status=form.querySelector('[role=alert]'), save=form.querySelector('[type=submit]');
    heading.value=event.title||'';
    description.value=event.description||'';
    const readKeywords=bindKeywords(keywords,form.querySelector('.rt-keyword-tags'),event.keywords);
    chapter.value=String(initial);
    let request=0, messages=[];
    chapter.onchange=async()=>{
        const ticket=++request;
        save.disabled=true;
        const {group,owner,file}=chats[chapter.value].record.session;
        point.replaceChildren();
        status.textContent='Loading messages…';
        try {
            const chat=await invoke(group?'load_group_chat':'load_chat',{[group?'groupId':'characterFile']:owner,chatFile:file});
            if(ticket!==request)return;
            messages=chat.messages;
            messages.forEach((m,i)=>point.add(new Option(messageLabel(m,i),i)));
            point.value=String(+chapter.value===initial && event.point!=null ? event.point : messages.length-1);
            status.textContent=messages.length?'':'Choose a chapter with messages.';
            save.disabled=!messages.length;
        } catch(err){status.textContent=String(err);}
    };
    chapter.onchange();
    heading.focus();
    form.querySelector('[data-cancel]').onclick=deps.closeDialog;
    async function submit(remove){
        const keys=remove ? '' : readKeywords();
        if(!remove && !keys){keywords.reportValidity();return;}
        save.disabled=true;
        const session=chats[chapter.value].record.session;
        try {
            await invoke('save_canon',{session,input:{id:event.id,remove,title:heading.value,description:description.value,keywords:keys,point:Number(point.value),expected:messages[point.value]?.mes}});
            deps.closeDialog();
            deps.showToast('Canon event '+(remove?'removed':'saved'));
            await refresh();
        } catch(err){status.textContent=String(err);save.disabled=false;}
    }
    form.onsubmit=e=>{e.preventDefault();submit(false);};
    const del=form.querySelector('[data-remove]');
    if(del)del.onclick=()=>{if(del.dataset.confirm)submit(true);else{del.dataset.confirm='1';del.textContent='Confirm removal';}};
}

export function addCanonPanel(card,chats,deps,invoke,refresh) {
    if(!chats.length || chats.some(c=>!c.record))return;
    const mixed=new Set(chats.map(c=>c.record.story)).size>1;
    const panel=document.createElement('details');
    panel.className='rt-canon';
    const events=chats.flatMap(c=>c.record.events);
    panel.innerHTML=`<summary>Canon events · ${events.length}</summary>
        <small class="ccm-muted">${mixed?'Separate stories. Events follow the selected chapter and its continuations only.':'Remember story changes only when their keywords appear.'}</small>`;
    for(const event of [...events,null]){
        const button=document.createElement('button');
        button.className='ccm-btn-ghost';
        const chapter=event && chats.find(c=>c.record.id===event.origin);
        button.textContent=event ? event.title+' · '+event.keywords.join(', ') : '+ Add event';
        if(chapter){
            const hint=document.createElement('small');
            hint.className='ccm-muted';
            hint.style.display='block';
            hint.textContent=(chapter.title || deps.formatDate(chapter.last_mes))+' · Message '+(event.point+1);
            button.append(hint);
        }
        button.onclick=()=>canonEditor(deps,invoke,chapter?chats.filter(c=>c.record.story===chapter.record.story):chats,event||{},refresh);
        panel.append(button);
    }
    card.append(panel);
}
