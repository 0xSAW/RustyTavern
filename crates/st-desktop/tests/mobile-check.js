(async()=>{
    const checks=[];
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const bounds=selector=>{
        const el=document.querySelector(selector);
        const r=el.getBoundingClientRect();
        checks.push([selector,r.x,r.y,r.width,r.height,el.scrollWidth]);
        if(!r.width || r.left< -1 || r.right>innerWidth+1) throw Error(selector);
        return r;
    };
    try{
        window.rtBrowserClient=true;
        document.documentElement.classList.add('rt-web');
        checks.push([innerWidth,innerHeight]);
        await wait(500);
        bounds('#ccm-sidebar');
        bounds('.ccm-mm-continue-last');
        document.querySelector('.ccm-mm-continue-last').click();
        await wait(700);
        bounds('#rt-chat-topbar');
        bounds('#rt-side-characters');
        bounds('.mes_block');
        bounds('#send_form');
        for(const view of ['chars','personas']){
            document.querySelector('#ccm-sb-'+view).click();
            await wait(450);
            const title=bounds('#ccm-grid-title');
            const buttons=bounds('.ccm-action-group');
            if(title.bottom>buttons.top+1 && title.right>buttons.left)throw Error('Overlapping title');
            if(view==='chars')bounds('.ccm-card-img-w');
        }
        checks.push('PASS');
    }catch(e){checks.push(String(e));}
    await window.__TAURI__.event.emit('rt-mobile-result',checks);
})();
