import {popup,ask} from './actions.js';
const svg = path => `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" aria-hidden="true"><path d="${path}"/></svg>`;
export const boxIcon = svg('M3 4h18v5H3zM5 9v11h14V9M10 13h4');
const star = svg('M12 2l3 6.5 7 1-5 5 1 7-6-3.5-6 3.5 1-7-5-5 7-1Z');
const back = svg('M20 12H4m7-7-7 7 7 7');
const invoke = (cmd, args) => (window.rtInvoke ?? window.__TAURI__.core.invoke)(cmd, args);
const key = s => JSON.stringify([s.group, s.owner, s.file]);

export function sortedChats(rows, query, order) {
    const q = query.trim().toLowerCase();
    return rows.filter(r => [r.name, r.alias, r.chat.title, r.session.file].some(v => v?.toLowerCase().includes(q)))
        .sort((a,b) => (order === 'rating' ? (b.rating || 0) - (a.rating || 0) :
            order === 'activity' ? b.chat.last_mes - a.chat.last_mes : 0) ||
            b.archived_at - a.archived_at || key(a.session).localeCompare(key(b.session)));
}

export function collections(rows) {
    const groups = new Map();
    for (const row of rows) {
        const id = JSON.stringify([row.session.group, row.session.owner]);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(row);
    }
    return [...groups.values()].map(items => {
        const latest = items.reduce((a,b) => a.chat.last_mes >= b.chat.last_mes ? a : b);
        return {...latest, items, rating:latest.collection_rating ?? null,
            archived_at:items.reduce((t,r) => Math.max(t,r.archived_at),0),
            chat:{...latest.chat, title:latest.alias || latest.name}};
    });
}

// Only recorded relationships determine ancestry. Older chats stay independent.
export function chapterOrder(items) {
    const ordered = sortedChats(items, '', 'activity').reverse();
    const byFile = new Map(ordered.map(r => [r.session.file,r]));
    const seen = new Set(), result = [];
    for (let item of ordered) {
        const chain = [];
        while (item && !seen.has(item)) {
            seen.add(item);
            chain.push(item);
            item = byFile.get(item.parent_file);
        }
        result.push(...chain.reverse());
    }
    return result;
}

export function sharedCount(parent, child) {
    const branch = child.header?.chat_metadata?.rt_branch;
    if (!parent || !branch || branch.version !== 1) return 0;
    const {start,count,operation} = branch;
    if (!Number.isSafeInteger(count) || count < 1 || count > child.messages.length ||
        !Number.isSafeInteger(start) || start < 0 || start + count > parent.messages.length) return 0;
    if (operation === 'wipe' ? count !== 1 || start !== parent.messages.length-1 :
        operation !== 'fork' || start !== 0) return 0;
    for (let i=0;i<count;i++) {
        if (JSON.stringify(parent.messages[start+i]) !== JSON.stringify(child.messages[i])) return 0;
    }
    return count;
}

function stars(value) {
    return [1,2,3,4,5].map(n => `<button type="button" data-score="${n}" aria-label="${n} ${n === 1 ? 'star' : 'stars'}" aria-pressed="${value === n}" class="${value >= n ? 'filled' : ''}">${star}</button>`).join('');
}

function notice(message, undo) {
    document.getElementById('rt-archive-notice')?.remove();
    const bar = document.createElement('div');
    bar.id = 'rt-archive-notice';
    bar.setAttribute('role','status');
    bar.textContent = message;
    const btn = document.createElement('button');
    btn.textContent = 'Undo';
    bar.append(btn);
    document.body.append(bar);
    const timer = setTimeout(() => bar.remove(), 8000);
    btn.onclick = async () => {
        clearTimeout(timer);
        btn.disabled = true;
        try { await undo(); bar.remove(); }
        catch { bar.textContent = 'Could not undo. Restore from Archived chats.'; setTimeout(() => bar.remove(), 4000); }
    };
}

export function archiveDialog(deps, sessions, refresh, collection = '') {
    if (!sessions.length || deps.archiveBusy()) return deps.showToast('Wait for the active operation to finish.', true);
    const single = sessions.length === 1;
    const label = collection ? 'Archive collection' : single ? 'Archive chat' : 'Archive ' + sessions.length + ' chats';
    deps.showDialog(`<div class="ccm-dlg-content" id="rt-archive-confirm">
        <h3>${label}</h3>
        <p class="ccm-muted">${collection ? deps.esc(collection)+' · '+sessions.length+' active chat'+(single?'':'s')+'. Rate the collection below. ' : ''}You can restore ${single ? 'it' : 'them'} from Archived chats.</p>
        ${single || collection ? '<div class="arc-stars" aria-label="Optional rating">' + stars(null) + '</div>' : ''}
        <div class="ccm-dlg-actions"><button class="ccm-btn-secondary">Cancel</button><button class="ccm-btn-primary">Archive</button></div>
    </div>`);
    const form = document.getElementById('rt-archive-confirm');
    let rating = null;
    form.querySelector('.arc-stars')?.addEventListener('click', e => {
        const n = Number(e.target.closest('button')?.dataset.score);
        if (!n) return;
        rating = rating === n ? null : n;
        e.currentTarget.innerHTML = stars(rating);
        e.currentTarget.querySelector('[data-score="'+n+'"]').focus();
    });
    form.querySelector('.ccm-btn-secondary').onclick = deps.closeDialog;
    form.querySelector('.ccm-btn-primary').onclick = async e => {
        if (deps.archiveBusy()) return deps.showToast('Wait for generation to finish.', true);
        const button = e.currentTarget;
        button.disabled = true;
        try {
            await invoke('set_chats_archived',{sessions,archived:true,rating,collection:Boolean(collection)});
        } catch (error) {
            button.disabled = false;
            deps.showToast('Archive failed. ' + error, true);
            return;
        }
        deps.closeDialog();
        deps.onArchived(sessions);
        notice(collection ? 'Collection archived' : single ? 'Chat archived' : sessions.length + ' chats archived', async () => {
            await invoke('set_chats_archived',{sessions,archived:false,rating:null});
            await refresh();
        });
        await refresh();
    };
}

function bindChapterOrder(list, chapters, title, formatDate, esc) {
    const grip = svg('M8 5h.2M8 12h.2M8 19h.2M15.8 5h.2M15.8 12h.2M15.8 19h.2');
    list.innerHTML = chapters.map(r => `<div tabindex="0" role="listitem" aria-keyshortcuts="ArrowUp ArrowDown">
        ${grip}<span><b></b>${esc(title(r))}<small>${esc([r.operation==='fork'?'Fork':r.operation==='wipe'?'Continuation':'',
            formatDate(r.chat.last_mes)].filter(Boolean).join(' · '))}</small></span></div>`).join('');
    const nodes = [...list.children];
    const records = new Map(nodes.map((node,i)=>[node,chapters[i]]));
    function numberRows() {
        [...list.children].forEach((node,i)=>{
            node.querySelector('b').textContent = `${i+1} · `;
            node.setAttribute('aria-posinset',i+1);
            node.setAttribute('aria-setsize',nodes.length);
        });
    }
    numberRows();
    let drag=null, frame=0;
    function commit() {
        chapters.splice(0,chapters.length,...[...list.children].map(node=>records.get(node)));
        numberRows();
    }
    function position() {
        const {row,y,offset}=drag;
        const center=y-offset+row.offsetHeight/2;
        const next=[...list.children].find(other=>{
            if(other===row) return false;
            const box=other.getBoundingClientRect();
            return center < box.top + box.height/2;
        }) || null;
        if (row.nextElementSibling!==next) list.insertBefore(row,next);
        row.style.transform='';
        row.style.transform=`translateY(${y-offset-row.getBoundingClientRect().top}px)`;
    }
    function scroll() {
        if (!drag || !list.isConnected) return;
        const rect=list.getBoundingClientRect();
        const edge=Math.min(36,rect.height/4);
        const dy=drag.y<rect.top+edge ? -1 : drag.y>rect.bottom-edge ? 1 : 0;
        if (dy) {
            const before=list.scrollTop;
            list.scrollTop+=dy*8;
            if (before!==list.scrollTop) position();
        }
        frame=requestAnimationFrame(scroll);
    }
    function finish(cancel) {
        if (!drag) return;
        const {row,id}=drag;
        drag=null;
        cancelAnimationFrame(frame);
        row.style.transform='';
        row.classList.remove('arc-dragging');
        if (list.hasPointerCapture(id)) list.releasePointerCapture(id);
        if (cancel) list.replaceChildren(...nodes); else commit();
        row.focus({preventScroll:true});
        row.scrollIntoView({block:'nearest'});
    }
    list.onpointerdown=e=>{
        const row=e.target.closest('[role="listitem"]');
        if (!row || drag || e.button!==0 || !e.isPrimary) return;
        e.preventDefault();
        nodes.splice(0,nodes.length,...list.children);
        list.setPointerCapture(e.pointerId);
        drag={row,id:e.pointerId,y:e.clientY,offset:e.clientY-row.getBoundingClientRect().top};
        row.classList.add('arc-dragging');
        list.focus({preventScroll:true});
    };
    list.onpointermove=e=>{
        if (drag?.id!==e.pointerId) return;
        drag.y=e.clientY;
        position();
        if (!frame) frame=requestAnimationFrame(scroll);
    };
    list.onpointerup=e=>{
        if (drag?.id!==e.pointerId) return;
        drag.y=e.clientY;
        position();
        finish(false);
    };
    list.onpointercancel=list.onlostpointercapture=e=>{
        if (drag?.id===e.pointerId) finish(true);
    };
    list.onkeydown=e=>{
        if (drag) {
            if (e.key==='Escape') {e.preventDefault();e.stopPropagation();finish(true);}
            return;
        }
        const row=e.target.closest('[role="listitem"]');
        if (!row || !['ArrowUp','ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const up=e.key==='ArrowUp';
        const other=up?row.previousElementSibling:row.nextElementSibling;
        if (!other) return;
        list.insertBefore(row,up?other:other.nextElementSibling);
        commit();
        row.focus();
        row.scrollIntoView({block:'nearest'});
    };
}

export async function openArchive(root, deps, home) {
    const {esc,formatDate} = deps;
    let data;
    try { data = await invoke('list_archived_chats'); }
    catch (err) { deps.showToast('Could not open archive. ' + err,true); return; }
    if (!root.isConnected || !deps.isOnWelcomeScreen() || root.querySelector('.arc-view')) return;
    document.getElementById('rt-archive-notice')?.remove();
    function describe(data){
    const chars = new Map(deps.getCharacters().map(c => [c.file_name,c]));
    const groups = new Map(deps.getGroups().map(g => [g.id,g]));
    return data.map(r => {
        const {owner,group} = r.session;
        const item = group ? groups.get(owner) : chars.get(owner);
        const avatar = group ? chars.get(item?.members?.[0]) : item;
        return {...r,name:item?.name || owner,alias:group ? '' : deps.getCollectionName(owner),
            avatar:avatar?.avatar_data_url || 'icon.png'};
    });
    }
    let rows=describe(data);
    const previous = [...root.childNodes], scroll = root.scrollTop;
    const view = document.createElement('div');
    view.className = 'arc-view';
    view.innerHTML = `<header class="ccm-mm-header">
        <button class="ccm-ibtn" aria-label="Back to Home" data-back>${back}</button><h2>Archived chats</h2>
        <input class="ccm-field-input" type="search" aria-label="Search archive" placeholder="Search archive">
        <button class="ccm-btn-ghost" data-select>Select</button></header>
        <div class="arc-tools"><span></span><button class="ccm-btn-primary" data-restore hidden>Restore selected</button>
        <button class="ccm-btn-secondary" data-all hidden>Read together</button>
        <select class="ccm-field-input" aria-label="Sort archived chats">
          <option value="date">Recently archived</option><option value="activity">Latest activity</option><option value="rating">Highest rated</option></select></div>
        <div class="arc-grid"></div>`;
    root.replaceChildren(view);
    root.scrollTop = 0;
    const $ = selector => view.querySelector(selector);
    const grid = $('.arc-grid'), query = $('input'), order = $('select');
    const selected = new Map();
    let selecting = false, pending = false, editor = null;
    const title = r => r.chat.title || formatDate(r.chat.last_mes) || r.session.file;
    const readAll = $('[data-all]');
    const heading = $('h2');
    let folder = null, saved = null, current = [];
    const belongs = r => r.session.group === folder.session.group && r.session.owner === folder.session.owner;
    const members = () => rows.filter(belongs);
    const reset = () => { selecting=false; selected.clear(); editor=null; };
    function enter(r) {
        saved = {query:query.value, order:order.value, pos:root.scrollTop};
        folder=r;
        query.value='';
        order.value='activity';
        reset();
        draw();
        root.scrollTop=0;
    }
    function leave() {
        folder=null;
        query.value=saved.query;
        order.value=saved.order;
        reset();
        draw();
        root.scrollTop=saved.pos;
    }
    function draw() {
        const items = folder ? members() : rows;
        const byFile = new Map(items.map(r=>[r.session.file,r]));
        const matches = sortedChats(items,query.value,order.value);
        const visible = new Set(matches);
        current = folder ? matches : sortedChats(collections(rows).filter(c=>c.items.some(r=>visible.has(r))), '', order.value);
        const noun = folder ? 'chat' : 'collection';
        heading.textContent=folder ? title(folder) : 'Archived chats';
        heading.title=heading.textContent;
        $('[data-back]').setAttribute('aria-label',folder?'Back to archive':'Back to Home');
        query.placeholder=folder?'Search chats':'Search archive';
        readAll.hidden=!folder || items.length<2 || selecting;
        $('.arc-tools span').textContent=selecting ? selected.size+' selected' :
            current.length+' '+noun+(current.length===1?'':'s');
        $('[data-restore]').hidden=!selecting;
        $('[data-restore]').disabled=!selected.size;
        $('[data-select]').textContent=selecting?'Cancel':'Select';
        grid.classList.toggle('arc-sessions',!!folder);
        grid.innerHTML=current.map((r,i)=>{
            const active=selected.has(r.session.owner + (folder?'/'+r.session.file:''));
            const parent=byFile.get(r.parent_file);
            const origin=r.operation==='fork'?'Fork':r.operation==='wipe'?'Continuation':'';
            const label=folder ? (origin ? origin+(parent?' · '+title(parent):'') : formatDate(r.chat.last_mes)) :
                `${r.items.length} chat${r.items.length===1?'':'s'} · ${r.session.group?'Group · ':''}${r.name}`;
            const edit=editor===r.session;
            return `<article data-id="${i}" class="${active?'chosen':''}">
                <button class="arc-main" data-read ${selecting?'aria-pressed="'+active+'"':''}>
                    ${folder?'':`<img loading="lazy" src="${esc(r.avatar)}" alt="">`}
                    <span><small title="${esc(label)}">${esc(label)}</small>
                    <strong>${esc(title(r))}</strong><small>${esc(r.chat.preview || 'No messages')}</small></span>
                </button>
                <footer><small>${order.value==='activity'?'Active '+formatDate(r.chat.last_mes):'Archived '+formatDate(r.archived_at)}</small>
                ${selecting?'':`<button class="arc-rate ${r.rating?'filled':''}" data-rate aria-label="Rate ${esc(title(r))}" aria-expanded="${edit}">${star} ${r.rating||'Unrated'}</button>
                <button data-one>${folder?'Restore':'Restore all'}</button>`}</footer>
                ${edit?'<div class="arc-stars">'+stars(r.rating)+'<button data-score="0">Clear</button></div>':''}
            </article>`;
        }).join('') || `<p class="ccm-muted">${rows.length?'No matches':'No archived chats yet.'}</p>`;
    }
    view.refreshShared=async()=>{
        if(pending||selecting||editor)return;
        rows=describe(await invoke('list_archived_chats'));
        if(folder && !members().length) leave();
        else draw();
    };
    function toggle(r) {
        const id=r.session.owner+(folder?'/'+r.session.file:'');
        if (selected.has(id)) selected.delete(id); else selected.set(id,r);
        draw();
    }
    async function restore(list) {
        if (!list.length || pending) return;
        const items=new Set(list.flatMap(r=>r.items||[r]));
        pending=true;
        try {
            await invoke('set_chats_archived',{sessions:[...items].map(r=>r.session),archived:false,rating:null});
            rows=rows.filter(r=>!items.has(r));
            reset();
            if (folder && !members().length) leave(); else draw();
            deps.showToast(items.size===1?'Chat restored':items.size+' chats restored');
        } catch(err) { deps.showToast('Restore failed. '+err,true); }
        finally {pending=false;}
    }
    function read(chapters) {
        const pos=root.scrollTop;
        const reader=document.createElement('section');
        reader.className='arc-reader';
        const together=chapters.length>1;
        reader.innerHTML=`<header class="ccm-mm-header"><button class="ccm-ibtn" aria-label="Back to chats">${back}</button><h3>${esc(title(together?folder:chapters[0]))}</h3><small>Read only</small></header>`;
        reader.querySelector('button').onclick=()=>{root.replaceChildren(view);root.scrollTop=pos;};
        const more=document.createElement('button');
        more.className='ccm-btn-secondary';
        const rendered=new Map();
        let index=0, transcript=null, cursor=0;
        const fetchChat=r=>invoke('read_archived_chat',{session:r.session});
        more.onclick=async()=>{
            more.disabled=true;
            try {
                let budget=100;
                while (index<chapters.length && budget>0) {
                    const r=chapters[index];
                    if (!transcript) {
                        more.textContent='Loading…';
                        const next=await fetchChat(r);
                        if (!reader.isConnected) return;
                        const parent=rendered.get(r.parent_file);
                        let count=0;
                        if (parent && next.header?.chat_metadata?.rt_branch?.parent_file===r.parent_file) {
                            const source=await fetchChat(parent);
                            if (!reader.isConnected) return;
                            count=sharedCount(source,next);
                        }
                        transcript=next;
                        cursor=count;
                        if (together) {
                            const origin=r.operation==='fork'?'Fork':r.operation==='wipe'?'Continuation':'';
                            const note=origin+(origin && parent?' · '+title(parent):'');
                            more.insertAdjacentHTML('beforebegin',`<h4>${index+1} · ${esc(title(r))}</h4><small>${esc(note)}</small>`);
                            budget--;
                        }
                        if (count) {
                            const reveal=document.createElement('button');
                            reveal.className='ccm-btn-ghost arc-shared';
                            let start=0;
                            reveal.textContent=`Show ${count} shared message${count===1?'':'s'}`;
                            reveal.onclick=()=>{
                                const batch=next.messages.slice(start,Math.min(start+100,count));
                                deps.appendArchiveMessages(reveal,batch,r.session);
                                start+=batch.length;
                                if (start===count) reveal.remove();
                                else reveal.textContent='Show more shared messages';
                            };
                            more.before(reveal);
                        }
                        if (!next.messages.length) more.insertAdjacentHTML('beforebegin','<p>No messages</p>');
                    }
                    const batch=transcript.messages.slice(cursor,cursor+budget);
                    deps.appendArchiveMessages(more,batch,r.session);
                    cursor+=batch.length;
                    budget-=batch.length;
                    if (cursor>=transcript.messages.length) {
                        rendered.set(r.session.file,r);
                        transcript=null;
                        index++;
                    }
                }
                more.hidden=index===chapters.length;
                more.textContent='Read more';
            } catch(err) {
                more.textContent='Retry';
                deps.showToast('Could not read this chapter. '+err,true);
            } finally {more.disabled=false;}
        };
        reader.append(more);
        root.replaceChildren(reader);
        root.scrollTop=0;
        more.click();
    }
    readAll.onclick=()=>{
        if (pending || !folder) return;
        const chapters=chapterOrder(members());
        deps.showDialog(`<div class="ccm-dlg-content arc-plan">
            <h3>Read together</h3>
            <p class="ccm-muted">Drag chapters into reading order. You can also focus a chapter and use the arrow keys.</p>
            <div class="arc-order" role="list" aria-label="Chapter order" tabindex="-1"></div>
            <div class="ccm-dlg-actions"><button class="ccm-btn-secondary">Cancel</button><button class="ccm-btn-primary">Read</button></div></div>`);
        const plan=document.querySelector('.arc-plan'), list=plan.querySelector('.arc-order');
        bindChapterOrder(list, chapters, title, formatDate, esc);
        plan.querySelector('.ccm-btn-secondary').onclick=deps.closeDialog;
        plan.querySelector('.ccm-btn-primary').onclick=()=>{deps.closeDialog();if(view.isConnected)read(chapters);};
    };
    grid.oncontextmenu=e=>{
        const card=e.target.closest('article');
        if(!card || selecting || pending)return;
        const r=current[Number(card.dataset.id)], items=r.items||[r];
        popup(e,[
            ['Read full story','notes',()=>{if(!folder) enter(r);readAll.onclick();}],
            ['Restore to Home','undo',()=>restore([r])],
            ['Delete '+(r.items?'collection':'chat'),'trash',async()=>{
                if(await ask('Permanently delete '+items.length+' archived chat(s)?','Delete')===null)return;
                pending=true;
                try{
                    for(const item of items){
                        await invoke('manage_session',{action:'delete',session:item.session,archived:true});
                        rows=rows.filter(x=>x!==item);
                    }
                } finally {
                    pending=false;
                    reset();
                    if(folder&&!members().length) leave();else draw();
                }
            }]
        ],deps.showToast);
    };
    grid.onclick=async e=>{
        const card=e.target.closest('article'), btn=e.target.closest('button');
        if(!card || !btn || pending) return;
        const r=current[Number(card.dataset.id)];
        if(selecting) return toggle(r);
        if(btn.hasAttribute('data-one')) return restore([r]);
        if(btn.hasAttribute('data-read')) return folder ? read([r]) : enter(r);
        if(btn.hasAttribute('data-rate')) {
            editor=editor===r.session ? null : r.session;
            draw();
            grid.querySelector('[data-id="'+card.dataset.id+'"] '+(editor?'[data-score]':'[data-rate]'))?.focus();
            return;
        }
        if(!btn.hasAttribute('data-score')) return;
        pending=true;
        try {
            const rating=Number(btn.dataset.score)||null;
            await invoke(folder?'set_chat_rating':'set_collection_rating',{session:r.session,rating});
            if (folder) r.rating=rating;
            else r.items.forEach(item=>{item.collection_rating=rating;});
            editor=null;
            draw();
            const idx=current.findIndex(item=>item.session===r.session);
            grid.querySelector('[data-id="'+idx+'"] [data-rate]')?.focus({preventScroll:true});
        } catch(err){deps.showToast('Could not update archive. '+err,true);}
        finally {pending=false;}
    };
    query.oninput=order.onchange=()=>{editor=null;draw();root.scrollTop=0;};
    $('[data-select]').onclick=()=>{selecting=!selecting;editor=null;selected.clear();draw();};
    $('[data-restore]').onclick=()=>restore([...selected.values()]);
    $('[data-back]').onclick=async()=>{
        if(pending)return;
        if(folder) return leave();
        root.replaceChildren(...previous);
        await home();
        root.scrollTop=scroll;
    };
    draw();
}
