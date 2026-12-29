import {popup} from './actions.js';

export function withoutRecent(saved, provider, model) {
    const history = {...saved.recent_models};
    history[provider] = (history[provider] || []).filter(id => id !== model);
    return {...saved, recent_models:history};
}

// Keep three alternatives plus the current choice. Never store connection secrets.
export function withHistory(previous,next){
    const recent_models={...previous.recent_models};
    for(const {api_provider:id,model} of [previous,next]){
        if(id && model?.trim())
            recent_models[id]=[...new Set([model.trim(),...(recent_models[id]||[])])].slice(0,4);
    }
    return {...next,recent_models};
}
export function alternatives(saved,choice){
    const history=withHistory(saved,saved).recent_models[choice.api_provider]||[];
    return history.filter(id=>id!==choice.model).slice(0,3);
}

export function bindRecent(deps,read,identity,choose,switchModel,remove){
    const quick=document.getElementById('rt-recent-models');
    const panel=document.getElementById('api-recent');
    function draw(container,choice,action){
        const buttons=alternatives(deps.getSettings(),choice).map(model=>{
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
        });
        container.replaceChildren(...buttons);
    }
    const refresh=()=>{draw(quick,deps.getSettings(),switchModel);draw(panel,read(),choose);};
    quick.parentElement.onpointerenter=()=>draw(quick,deps.getSettings(),switchModel);
    return refresh;
}
