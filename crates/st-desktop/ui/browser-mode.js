export function bindBrowserMode(invoke, toast) {
    const el = id => document.getElementById('bm-' + id);
    if (window.rtBrowserClient) {
        el('host').hidden = true;
        el('disconnect').hidden = false;
        el('disconnect').onclick = window.rtDisconnect;
        return;
    }
    let running = false;
    const options = () => ({ port: el('port').valueAsNumber, lan: el('lan').checked, auto: el('auto').checked });
    function render(data) {
        running = data.running;
        el('start').textContent = running ? 'Stop' : 'Start';
        el('status').className=running?'online':'offline';
        el('status').textContent = data.error || (running ? 'Running' : 'Offline');
        el('access').hidden = !running;
        el('url').textContent = running ? 'http://' + data.addresses.at(-1) : '';
        el('code').textContent = data.code || '';
        el('port').value = data.options.port;
        for (const id of ['lan','auto']) el(id).checked = data.options[id];
    }
    async function update(action) {
        if (action && action !== 'stop' && !el('port').reportValidity()) return;
        const args = { options: options(), action };
        for (const id of ['start','port','lan','auto']) el(id).disabled = true;
        try {
            render(await (action ? invoke('browser_control', args) : invoke('browser_status')));
        } catch (error) {
            el('status').className=running?'online':'offline';
        el('status').textContent = String(error);
            toast(String(error), true);
        } finally {
            el('port').disabled = el('lan').disabled = running;
            el('auto').disabled = el('start').disabled = false;
        }
    }
    el('start').onclick = () => update(running ? 'stop' : 'start');
    for (const id of ['port','lan','auto']) el(id).onchange = () => update('save');
    el('open').onclick = () => invoke('open_browser').catch(e => toast(String(e), true));
    el('copy').onclick = async () => {
        try { await navigator.clipboard.writeText(el('code').textContent); toast('Code copied'); }
        catch { toast('Select the code to copy it manually.', true); }
    };
    update();
    if(!window.__TAURI__) return;
    let last;
    async function devices(revoke) {
        try {
            const rows=await invoke('browser_devices',{revoke});
            const next=JSON.stringify(rows);
            if(next===last) return;
            last=next;
            const list=el('devices');
            list.replaceChildren();
            if(!rows.length)list.textContent='No devices paired';
            for(const d of rows.sort((a,b)=>b.paired-a.paired)){
                const row=document.createElement('div'), info=document.createElement('span');
                const token=document.createElement('code'),remove=document.createElement('button');
                info.textContent=d.name+' · '+new Date(d.paired*1000).toLocaleString();
                token.textContent=d.login;
                info.append(token);
                remove.textContent='Revoke';
                remove.className='ccm-btn-secondary';
                remove.onclick=()=>devices(d.id);
                row.append(info,remove);
                list.append(row);
            }
            if(running)el('code').textContent=(await invoke('browser_status')).code;
        }catch(error){toast(String(error),true);}
    }
    setInterval(()=>{if(el('devices').getClientRects().length)devices();},1500);
    devices();
}
