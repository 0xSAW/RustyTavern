// Native windows use Tauri directly. Only paired tabs use the HTTP bridge.
if (!window.__TAURI__?.core) await pair();
const nativeInvoke = window.__TAURI__.core.invoke;
window.rtInvoke = async (cmd,args) => {
    const value=await nativeInvoke(cmd,args);
    if(!window.rtBrowserClient && /^(save|set|delete|upload|replace|import|create|edit|append|update|toggle|switch|generate|rename|fork|wipe|duplicate|manage|purge)_/.test(cmd) && (cmd!=='set_prompt_guidance_mode' || args?.force)){
        nativeInvoke('browser_changed').catch(() => console.warn('Could not notify paired browsers'));
    }
    return value;
};
await import('./app.js');

async function pair() {
    document.documentElement.classList.add('rt-web');
    window.rtBrowserClient = true;
    const fit = ()=>document.documentElement.style.setProperty('--rt-height',(window.visualViewport?.height||innerHeight)+'px');
    window.visualViewport?.addEventListener('resize',fit);
    fit();
    sessionStorage.removeItem('rt-pair');
    window.rtDisconnect = async () => {
        const response=await fetch('/rt/invoke',{method:'POST',headers:{'X-RT-Client':'1','X-RT-Disconnect':'1'}});
        if(response.ok||response.status===401) location.reload();
    };
    const client=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    let code = '';
    let connected = false;
    const local = new Map(Object.entries({
        get_api_key: '', get_machine_info: {}, get_server_config: {}, list_user_profiles: [],
        list_system_tts_voices: [], get_window_fullscreen: false, is_window_focused: true,
        resolve_model_lineage: null,
    }));
    async function invoke(cmd, args = {}) {
        if (local.has(cmd)) return local.get(cmd);
        if (cmd === 'set_prompt_guidance_mode' && !args.force) return null;
        const response = await fetch('/rt/invoke', {
            method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
            headers: { 'Content-Type': 'application/json', 'X-RT-Client':'1', ...(code?{'X-Rusty-Code':code}:{}) },
            body: JSON.stringify({cmd, args, client}),
        });
        if (response.status === 401) {
            if (connected) location.reload();
            throw new Error('Check the code in Settings → Browser Mode.');
        }
        if (!response.ok) throw new Error('Browser Mode unavailable (' + response.status + ')');
        const payload = await response.json();
        if (payload.error) throw new Error(payload.error);
        return payload.value;
    }
    const dialog = document.createElement('dialog');
    dialog.id = 'bm-pair';
    dialog.innerHTML = `<form>
        <h2>RustyTavern</h2>
        <p>Enter the pairing code from Settings → Browser Mode on your PC.</p>
        <input type="password" class="ccm-field-input" aria-label="Pairing code" autocomplete="off" autocapitalize="none" required autofocus>
        <button class="ccm-btn-secondary">Connect</button>
        <small role="alert"></small>
    </form>`;
    document.body.append(dialog);
    dialog.oncancel = e => e.preventDefault();

    const input = dialog.querySelector('input');
    input.value = code;
    const version = await invoke('ping').catch(()=>new Promise(resolve => {
        dialog.showModal();
        const form = dialog.querySelector('form');
        form.onsubmit = async e => {
            e.preventDefault();
            code = input.value.trim();
            form.querySelector('button').disabled = true;
            try { resolve(await invoke('ping')); }
            catch (error) {
                dialog.querySelector('small').textContent = error.message;
                input.select();
            } finally { form.querySelector('button').disabled = false; }
        };
    }));
    code='';
    connected = true;
    let after='';
    window.watchRusty=async refresh=>{
        while(true){
            try{
                const [rev,source]=await invoke('watch',{after});
                if(after!==rev && source!==client) refresh();
                after=rev;
            }catch{
                await new Promise(resolve=>setTimeout(resolve,2000));
            }
        }
    };
    dialog.close();
    dialog.remove();
    window.__TAURI__ = {
        core: { invoke }, event: { listen: async () => () => {}, emit: async () => {} },
        app: { getVersion: async () => version },
    };
}
