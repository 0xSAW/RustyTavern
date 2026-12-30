import {popup} from './actions.js';

export function withoutRecent(saved, provider, model) {
    const history = {...saved.recent_models};
    history[provider] = (history[provider] || []).filter(id => id !== model);
    return {...saved, recent_models:history};
}

// Keep each provider’s history independent of the chat shortcut limit. Never store connection secrets.
export function withHistory(previous,next){
    const recent_models={...previous.recent_models};
    for(const {api_provider:id,model} of [previous,next]){
        if(id && model?.trim())
            recent_models[id]=[...new Set([model.trim(),...(recent_models[id]||[])])];
    }
    return {...next,recent_models};
}
export function alternatives(saved,choice,limit=3){
    const history=withHistory(saved,saved).recent_models[choice.api_provider]||[];
    return history.filter(id=>id!==choice.model).slice(0,limit);
}

export function bindRecent(deps,read,identity,choose,switchModel,remove){
    const quick=document.getElementById('rt-recent-models');
    const panel=document.getElementById('api-recent');
    const search=document.getElementById('api-history-search');
    const count=document.getElementById('api-history-count');
    let lastProvider;
    function draw(container,choice,action){
        const isQuick=container===quick;
        const limit=isQuick?Math.min(10,Math.max(1,Number(deps.getPrefs?.()?.quick_swap_limit)||3)):Infinity;
        if(!isQuick && lastProvider!==choice.api_provider){
            if(search) search.value='';
            lastProvider=choice.api_provider;
        }
        const query=isQuick?'':(search?.value||'').trim().toLowerCase();
        const models=alternatives(deps.getSettings(),choice,limit);
        if(!isQuick && count) count.textContent=String(models.length);
        const matches=models.filter(id=>id.toLowerCase().includes(query));
        let shown=0;
        const renderButton=model=>{
            const btn=document.createElement('button');
            btn.type='button';
            btn.innerHTML=identity.icon({...choice,model});
            const label=document.createElement('span');
            label.textContent=model;
            btn.title=model;
            btn.append(label);
            btn.onclick=()=>action(model);
            if (container===panel && remove) {
                btn.oncontextmenu=event=>popup(event,[
                    ['Remove from history','trash',()=>remove(choice.api_provider,model)]
                ],deps.showToast);
            }
            return btn;
        };
        // Keep the entire history searchable without building thousands of icon nodes.
        const appendPage=()=>{
            const page=matches.slice(shown,shown+60);
            shown+=page.length;
            container.append(...page.map(renderButton));
            if(shown<matches.length)container.append(more);
        };
        const buttons=matches.slice(0,60).map(renderButton);
        shown=buttons.length;
        container.replaceChildren(...buttons);
        if(shown===matches.length) {
            if(query && !shown) container.textContent='No matching models';
            return;
        }
        const more=document.createElement('button');
        more.type='button';
        more.textContent='Show more';
        more.onclick=()=>{more.remove();appendPage();};
        container.append(more);
    }
    const refresh=()=>{draw(quick,deps.getSettings(),switchModel);draw(panel,read(),choose);};
    quick.parentElement.onpointerenter=()=>draw(quick,deps.getSettings(),switchModel);
    search?.addEventListener?.('input',()=>draw(panel,read(),choose));
    search?.addEventListener?.('keydown',e=>{if(e.key==='Enter')e.preventDefault();});
    return refresh;
}
