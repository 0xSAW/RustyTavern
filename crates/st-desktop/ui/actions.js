const paths = {
    brush:'M9 13c2-4 8-10 11-11 1-.3 2 .7 1.6 1.8C20.5 7 15 13 11 15M10.8 15c.8 4-3.1 7-8.8 6 3-1.8 1.6-4.1 3.5-6.4a3.5 3.5 0 0 1 5.3.4Z',
    accessibility:'M14.5 4a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM3 8l9 2 9-2M12 10v5m-5 7 5-7 5 7',
    heart:'M12 21 3 12C-2 5 7-1 12 6c5-7 14-1 9 6Z',
    copy:'M8 8h13v13H8zM4 16H3V3h13v1',
    archive:'M3 4h18v4H3zM5 8v12h14V8m-9 4h4',
    trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    edit:'M4 16 17 3l4 4-13 13-5 1zM14 6l4 4',
    ghost:'M4 21V10a8 8 0 0 1 16 0v11l-4-3-4 3-4-3zM9 10v2m6-2v2',
    fork:'M6 3v18M6 14Q18 14 18 6m-4 1 4-4 4 4',
    notes:'M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8m-8 4h4',
    undo:'M8 4 3 9l5 5M3 9h11a6 6 0 0 1 0 12h-3',
    chat:'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
    grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    audio:'M4 9h4l5-5v16l-5-5H4zM16 8q4 4 0 8m3-11q6 7 0 14',
    user:'M7 8a5 5 0 1 0 10 0 5 5 0 1 0-10 0M3 21q1-10 18 0',
    theme:'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z',
    plus:'M5 12h14M12 5v14', minus:'M5 12h14',
};
export function glyph(key) {
    return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[key]+'"/></svg>';
}

let dismiss;
export function popup(event, items, onError) {
    event.preventDefault();
    event.stopPropagation();
    dismiss?.();
    const box=document.createElement('div');
    box.className='rt-actions';
    box.setAttribute('role','menu');
    const controller=new AbortController();
    const close=()=>{controller.abort();box.remove();dismiss=null;};
    dismiss=close;
    for (const [label,icon,run] of items.filter(Boolean)) {
        const button=document.createElement('button');
        button.type='button';
        button.setAttribute('role','menuitem');
        button.innerHTML=glyph(icon);
        button.append(label);
        if(icon==='trash') button.className='destructive';
        button.onclick=async()=>{close();try{await run();}catch(err){onError(String(err),true);}};
        box.append(button);
    }
    document.body.append(box);
    box.style.left=Math.max(6,Math.min(event.clientX,innerWidth-box.offsetWidth-6))+'px';
    box.style.top=Math.max(6,Math.min(event.clientY,innerHeight-box.offsetHeight-6))+'px';
    for(const type of ['pointerdown','scroll','resize','blur']) {
        window.addEventListener(type,e=>{
            if(type==='blur' && e.target!==window) return;
            if(!e.composedPath().includes(box)) close();
        },{capture:true,signal:controller.signal});
    }
    document.addEventListener('keydown',e=>{
        if(['Escape','Tab'].includes(e.key)){e.stopPropagation();close();}
        if(['ArrowUp','ArrowDown'].includes(e.key)){
            e.preventDefault();
            const buttons=[...box.children], ix=buttons.indexOf(document.activeElement);
            buttons[(ix+buttons.length+(e.key==='ArrowUp'?-1:1))%buttons.length].focus();
        }
    },{capture:true,signal:controller.signal});
    box.firstChild.focus({preventScroll:true});
}

export function ask(label, action, value) {
    return new Promise(resolve=>{
        const d=document.createElement('dialog');
        d.className='rt-sheet';
        d.innerHTML='<form method="dialog"><h3></h3><input class="ccm-field-input"><footer><button type="button" class="ccm-btn-secondary">Cancel</button><button class="ccm-btn-primary" value="ok"></button></footer></form>';
        d.querySelector('h3').textContent=label;
        const input=d.querySelector('input');
        input.hidden=value===undefined;
        input.value=value??'';
        d.querySelector('button').onclick=()=>d.close();
        d.querySelector('[value=ok]').textContent=action;
        if(action==='Delete') d.querySelector('[value=ok]').className='ccm-btn-danger';
        d.onclose=()=>{d.remove();resolve(d.returnValue==='ok'?input.value:null);};
        document.body.append(d);
        d.showModal();
        if(!input.hidden) input.select();
    });
}
