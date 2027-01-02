import { positionWindow, forgetWindow, refitWindows } from './floating.js';
import {splitStories,addCanonPanel} from './canon.js';
import { orderedForks, bindForkOrder } from './fork-order.js';
import {popup,ask,glyph} from './actions.js';
/**
 * ═══════════════════════════════════════════════════════════════════
 *  UI Layout & Navigation Module
 *  - Expandable left/right icon sidebar (#ccm-sidebar)
 *  - Home Screen (#ccm-main-menu) with per-character grouped chats
 *    and multi-select bulk deletion
 *  - Zoomed Avatar viewer (draggable + scroll-wheel zoom)
 * ═══════════════════════════════════════════════════════════════════
 */

import { archiveDialog, boxIcon, openArchive } from './archive.js';
import { UI_ICONS } from './icons.js';

const invoke = window.rtInvoke ?? window.__TAURI__.core.invoke;

let deps = {};
let sidebarHideTimer = null;
let selectedChats = new Set(); // key: `${charFile}|${fileName}`
let selectMode = false;
let expandedCharFile = null;

function keyFor(charFile, fileName) {
    return `${encodeURIComponent(charFile)}|${encodeURIComponent(fileName)}`;
}

function parseKey(k) {
    const [character_file = '', file_name = ''] = String(k || '').split('|').map(s => {
        try { return decodeURIComponent(s); } catch { return s; }
    });
    return { character_file, file_name };
}

function stripJsonl(name) {
    return String(name || '').replace(/\.jsonl?$/i, '');
}

function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function applyUiReworkClasses() {
    const prefs = deps.getPrefs?.();
    if (!prefs) return;

    const useSidebar = prefs.instagram_sidebar !== false;
    const useAutoSidebar = useSidebar && Boolean(prefs.auto_hide_sidebar);
    const isRight = prefs.sidebar_position === 'right';

    document.body.classList.toggle('ccm-sidebar-nav', useSidebar);
    document.body.classList.toggle('ccm-sidebar-autohide', useAutoSidebar);
    document.body.classList.toggle('ccm-sidebar-right', isRight);
    document.body.classList.add('ccm-rework-menu', 'ccm-clean-ui');
    refitWindows();

    if (useSidebar) {
        buildInstagramSidebar();
        updateSidebarState();
        const sbHot = document.getElementById('ccm-sidebar-hotzone');
        const sbPill = document.getElementById('ccm-sidebar-pill');
        if (sbHot) sbHot.style.display = useAutoSidebar ? '' : 'none';
        if (sbPill) sbPill.style.display = useAutoSidebar ? '' : 'none';
        if (!useAutoSidebar) document.body.classList.remove('ccm-sidebar-open');
    }

    if (deps.isOnWelcomeScreen?.() && !document.getElementById('ccm-main-menu')) {
        renderMainMenu();
    }
}

function revealSidebar() {
    clearTimeout(sidebarHideTimer);
    if (deps.getPrefs?.()?.auto_hide_sidebar) {
        document.body.classList.add('ccm-sidebar-open');
    }
}

function scheduleHideSidebar() {
    clearTimeout(sidebarHideTimer);
    if (!deps.getPrefs?.()?.auto_hide_sidebar) return;
    sidebarHideTimer = setTimeout(() => {
        const nav = document.getElementById('ccm-sidebar');
        const hot = document.getElementById('ccm-sidebar-hotzone');
        if (nav?.matches(':hover') || hot?.matches(':hover')) return;
        document.body.classList.remove('ccm-sidebar-open');
    }, 260);
}

function toggleManagerMode(mode) {
    deps.closeAllDrawers?.(null);
    const fs = document.getElementById('ccm-fs');
    if (fs?.classList.contains('ccm-open') && deps.getGridMode?.() === mode) {
        deps.closeManager?.();
    } else {
        deps.openManager(mode);
    }
    updateSidebarState();
}

export function goHomeMainMenu() {
    deps.closeAllDrawers?.(null);
    deps.closeManager?.();
    deps.closeActiveChat?.();
    renderMainMenu();
    updateSidebarState();
}

function buildInstagramSidebar() {
    if (document.getElementById('ccm-sidebar')) return;
    const persona = deps.getActivePersona?.();

    const nav = document.createElement('aside');
    nav.id = 'ccm-sidebar';
    nav.setAttribute('aria-label', 'Main navigation');

    nav.innerHTML = `
        <div class="ccm-sb-top">
            <button type="button" class="ccm-sb-btn ccm-sb-brand" id="ccm-sb-home" title="Home / Recent Conversations">
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>
                </svg>
                <span class="ccm-sb-label">Home</span>
            </button>
        </div>

        <div class="ccm-sb-mid">
            <button type="button" class="ccm-sb-btn" id="ccm-sb-chars" title="Characters">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/>
                    <rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>
                </svg>
                <span class="ccm-sb-label">Characters</span>
            </button>

            <button type="button" class="ccm-sb-btn" id="ccm-sb-groups" title="Groups">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
                    <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                </svg>
                <span class="ccm-sb-label">Groups</span>
            </button>

            <button type="button" class="ccm-sb-btn" id="ccm-sb-bgs" title="Backgrounds" data-drawer="Backgrounds">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/>
                    <path d="M21 15l-5-5L5 20"/>
                </svg>
                <span class="ccm-sb-label">Backgrounds</span>
            </button>

            <button type="button" class="ccm-sb-btn" id="ccm-sb-lore" title="Library" aria-label="Library" data-drawer="WorldInfo">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
                </svg>
                <span class="ccm-sb-label">Library</span>
            </button>

            <button type="button" class="ccm-sb-btn" id="ccm-sb-aiconfig" title="Generation" data-drawer="left-nav-panel">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/>
                    <line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/>
                    <line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/>
                    <line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>
                </svg>
                <span class="ccm-sb-label">Generation</span>
            </button>

            <button type="button" class="ccm-sb-btn" id="ccm-sb-formatting" title="Advanced Formatting" data-drawer="AdvancedFormatting">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>
                </svg>
                <span class="ccm-sb-label">Formatting</span>
            </button>

            <button type="button" class="ccm-sb-btn" id="ccm-sb-api" title="API" data-drawer="rm_api_block">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/>
                    <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>
                </svg>
                <span class="ccm-sb-label">API</span>
            </button>

            <button type="button" class="ccm-sb-btn ccm-sb-avatar-btn" id="ccm-sb-personas" title="Personas">
                <img id="ccm-sb-avatar-img" src="${persona?.avatar_data_url || ''}" alt="Persona" />
                <span class="ccm-sb-label" id="ccm-sb-persona-label">${deps.esc(persona?.name || 'Persona')}</span>
            </button>
        </div>

        <div class="ccm-sb-bot">
            <button type="button" class="ccm-sb-btn" id="ccm-sb-ext" title="Settings" data-drawer="rm_extensions_block">
                <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 2l3 3h4v4l3 3-3 3v4h-4l-3 3-3-3H5v-4l-3-3 3-3V5h4l3-3z"/>
                    <circle cx="12" cy="12" r="3"/>
                </svg>
                <span class="ccm-sb-label">Settings</span>
            </button>
        </div>
    `;

    document.body.appendChild(nav);
    nav.addEventListener('mouseenter', revealSidebar);
    nav.addEventListener('mouseleave', scheduleHideSidebar);

    if (!document.getElementById('ccm-sidebar-hotzone')) {
        const hot = document.createElement('div');
        hot.id = 'ccm-sidebar-hotzone';
        document.body.appendChild(hot);
        hot.addEventListener('mouseenter', revealSidebar);
        hot.addEventListener('mouseleave', scheduleHideSidebar);
    }
    if (!document.getElementById('ccm-sidebar-pill')) {
        const pill = document.createElement('div');
        pill.id = 'ccm-sidebar-pill';
        pill.title = 'Show navigation';
        document.body.appendChild(pill);
        pill.addEventListener('mouseenter', revealSidebar);
        pill.addEventListener('click', revealSidebar);
    }
    if (!document.body.dataset.ccmLeftProximity) {
        document.body.dataset.ccmLeftProximity = '1';
        document.addEventListener('mousemove', (e) => {
            const prefs = deps.getPrefs?.();
            if (!prefs?.auto_hide_sidebar) return;
            const isRight = prefs.sidebar_position === 'right';
            if (isRight ? e.clientX >= window.innerWidth - 10 : e.clientX <= 10) {
                revealSidebar();
            }
        }, { passive: true });
    }

    document.getElementById('ccm-sb-home').addEventListener('click', goHomeMainMenu);
    document.getElementById('ccm-sb-chars').addEventListener('click', () => toggleManagerMode('chars'));
    document.getElementById('ccm-sb-groups').addEventListener('click', () => toggleManagerMode('groups'));
    document.getElementById('ccm-sb-personas').addEventListener('click', () => toggleManagerMode('personas'));
    document.getElementById('ccm-sb-bgs').addEventListener('click', () => deps.toggleDrawer('Backgrounds'));
    document.getElementById('ccm-sb-lore').addEventListener('click', () => deps.toggleDrawer('WorldInfo'));
    document.getElementById('ccm-sb-aiconfig').addEventListener('click', () => deps.toggleDrawer('left-nav-panel'));
    document.getElementById('ccm-sb-formatting').addEventListener('click', () => deps.toggleDrawer('AdvancedFormatting'));
    document.getElementById('ccm-sb-api').addEventListener('click', () => deps.toggleDrawer('rm_api_block'));
    document.getElementById('ccm-sb-ext').addEventListener('click', () => deps.toggleDrawer('rm_extensions_block'));
}

export function updateSidebarState() {
    const sb = document.getElementById('ccm-sidebar');
    if (!sb) return;
    const persona = deps.getActivePersona?.();
    const img = document.getElementById('ccm-sb-avatar-img');
    const lbl = document.getElementById('ccm-sb-persona-label');
    const pBtn = document.getElementById('ccm-sb-personas');
    if (img && persona?.avatar_data_url) img.src = persona.avatar_data_url;
    if (lbl && persona) lbl.textContent = persona.name || 'Persona';
    if (pBtn && persona) pBtn.title = `Personas (${persona.name})`;

    const mgrOpen = Boolean(document.getElementById('ccm-fs')?.classList.contains('ccm-open'));
    const curMode = deps.getGridMode?.();

    sb.querySelectorAll('[data-drawer]').forEach(btn => {
        const target = document.getElementById(btn.dataset.drawer);
        btn.classList.toggle('ccm-sb-active', !mgrOpen && Boolean(target?.classList.contains('openDrawer')));
    });
    document.getElementById('ccm-sb-chars')?.classList.toggle('ccm-sb-active', mgrOpen && curMode === 'chars');
    document.getElementById('ccm-sb-groups')?.classList.toggle('ccm-sb-active', mgrOpen && curMode === 'groups');
    document.getElementById('ccm-sb-personas')?.classList.toggle('ccm-sb-active', mgrOpen && curMode === 'personas');
    document.getElementById('ccm-sb-home')?.classList.toggle('ccm-sb-active', !mgrOpen && Boolean(deps.isOnWelcomeScreen?.()));
}

// ─── Reworked Main Menu (#ccm-main-menu) ─────────────────────────

function renameCollection(entry, refresh) {
    deps.showDialog(`
        <form id="rt-collection-form" class="ccm-dlg-content">
            <h3>Rename ${entry.story.endsWith(".png")||entry.story.endsWith(".json")?"collection":"story"}</h3>
            <input class="ccm-field-input" aria-label="Collection name" maxlength="100" style="margin:16px 0 6px"
                placeholder="${deps.esc(entry.character_name)}" value="${deps.esc(deps.getCollectionName(entry.story))}" />
            <p class="ccm-muted">Leave blank to use the character’s name.</p>
            <div class="ccm-dlg-actions">
                <button type="button" class="ccm-btn-secondary">Cancel</button>
                <button type="submit" class="ccm-btn-primary">Save</button>
            </div>
        </form>
    `);
    const form = document.getElementById('rt-collection-form');
    const input = form.querySelector('input');
    const save = form.querySelector('[type=submit]');
    form.querySelector('[type=button]').onclick = deps.closeDialog;
    form.onsubmit = async event => {
        event.preventDefault();
        if (save.disabled) return;
        save.disabled = true;
        try {
            await deps.setCollectionName(entry.story, input.value);
        } catch {
            save.disabled = false;
            deps.showToast('Could not save the collection name.', true);
            return;
        }
        if (form.isConnected) deps.closeDialog();
        refresh();
    };
    input.focus();
    input.select();
}

export async function renderMainMenu() {
    const chatEl = document.getElementById('chat');
    if (!chatEl || !deps.isOnWelcomeScreen?.()) return;

    const activeView = () => chatEl.querySelector?.('.arc-view, .arc-reader');
    const initialView = activeView();
    let recentRaw, groupRows, catalog;
    try {
        recentRaw = await invoke('list_all_recent_chats');
        if (!deps.isOnWelcomeScreen?.()) return;
        groupRows = deps.getGroups?.()?.length ? await invoke('list_group_sessions') : [];
        const sessions=recentRaw.map(c=>({owner:c.character_file,file:c.file_name,group:false}));
        for(const g of groupRows) for(const c of g.chats) sessions.push({owner:g.id,file:c.file_name,group:true});
        catalog=await invoke('story_catalog',{sessions});
    } catch (err) {
        deps.showToast('Could not load recent chats. ' + err, true);
        return;
    }
    if (!deps.isOnWelcomeScreen?.() || activeView() !== initialView) return;
    const groupData = new Map(groupRows.map(g => [g.id, g]));
    const index=new Map(catalog.map(c=>[JSON.stringify([c.session.owner,c.session.file]),c]));
    const collections=!deps.getPrefs().split_legacy_stories;
    const buckets=(rows,owner)=>splitStories(rows,owner,index,collections,id=>deps.getCollectionName(id));
    const grouped=buckets(recentRaw,null).map(part=>({...part.chats[0],...part,lastTs:part.chats[0].last_mes||0})).sort((a,b)=>b.lastTs-a.lastTs);
    const storyName=(id,name,chats)=>deps.getCollectionName(id)||(id===chats[0]?.record?.collection?name:name+' — '+(chats[0]?.title||deps.formatDate(chats[0]?.last_mes)||'New story'));

    let root = document.getElementById('ccm-main-menu');
    if (!root) {
        chatEl.innerHTML = '';
        root = document.createElement('section');
        root.id = 'ccm-main-menu';
        let hideScrollbar;
        root.addEventListener('scroll', () => {
            root.classList.add('rt-scrolling');
            clearTimeout(hideScrollbar);
            hideScrollbar = setTimeout(() => root.classList.remove('rt-scrolling'), 850);
        }, { passive: true });
        chatEl.prepend(root);
        chatEl.scrollTop = 0;
    }

    const prevSearch = document.getElementById('ccm-mm-search')?.value || '';

    const library = deps.getCharacters?.() || [];
    root.innerHTML = `
        <header class="ccm-mm-header">
            <div class="ccm-mm-brand">
                <img src="icon.png" alt="" class="ccm-mm-logo" />
                <h2>Home</h2>
            </div>
            <div class="ccm-search-wrap ccm-mm-searchwrap">
                <svg class="ccm-si" viewBox="0 0 24 24" width="15" height="15" fill="none"
                     stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                    <circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/>
                </svg>
                <input id="ccm-mm-search" type="text" value="${deps.esc(prevSearch)}" placeholder="Search conversations" aria-label="Search characters, groups and chats" autocomplete="off" spellcheck="false" />
            </div>

            <button type="button" id="rt-archive-open" class="ccm-btn-ghost" aria-label="Archived chats" title="Archived chats">${boxIcon} Archive</button>
            <button type="button" id="ccm-mm-select-toggle" class="ccm-toggle-pill" aria-pressed="${selectMode}">
                ${selectMode ? 'Cancel' : 'Select'}
            </button>
        </header>
        <div class="ccm-mm-toolbar">
            <h3>Conversations</h3>
            ${selectMode ? `
                <div class="ccm-mm-selectbar">
                    <span class="ccm-mm-selcount">${selectedChats.size} selected</span>
                    <button type="button" id="ccm-mm-select-clear" class="ccm-btn-ghost" ${selectedChats.size === 0 ? 'disabled' : ''}>Clear</button>
                    <button type="button" id="rt-archive-bulk" class="ccm-btn-secondary" disabled>Archive</button>
                    <button type="button" id="ccm-mm-bulk-del" class="ccm-btn-danger ccm-btn-sm-pad" ${selectedChats.size === 0 ? 'disabled' : ''}>
                        Delete (${selectedChats.size})
                    </button>
                </div>
            ` : ''}
        </div>

        <div id="ccm-mm-hubs" class="ccm-mm-hubs ${selectMode ? 'ccm-mm-selecting' : ''}"></div>
    `;

    if(!selectMode && catalog.some(c=>c.collection)){
        const view=document.createElement('select');
        view.id='rt-home-view';
        view.className='ccm-btn-ghost';
        view.setAttribute('aria-label','Group conversations');
        view.add(new Option('Collections','collections'));
        view.add(new Option('By story','stories'));
        view.value=collections?'collections':'stories';
        root.querySelector('.ccm-mm-toolbar').append(view);
        view.onchange=async ()=>{
            const prefs=deps.getPrefs();
            const previous=prefs.split_legacy_stories;
            prefs.split_legacy_stories=view.value==='stories';
            try{await deps.saveUiState();}
            catch(err){prefs.split_legacy_stories=previous;deps.showToast(String(err),true);}
            await renderMainMenu();
        };
    }
    const sessionFor = k => {
        const {character_file:owner,file_name:file}=parseKey(k);
        return {owner,file,group:owner.endsWith('.json')};
    };
    const archive = (sessions, collection = '') => archiveDialog(deps,sessions,async () => {
        selectedChats.clear();
        selectMode=false;
        if (deps.isOnWelcomeScreen() && !root.querySelector('.arc-view,.arc-reader')) await renderMainMenu();
    }, collection);
    const archiveButton = '<button type="button" class="ccm-btn-sm arc-collection" title="Archive collection" aria-label="Archive collection">' + boxIcon + '</button>';
    const starred=new Set(deps.getPrefs().starred_chats||[]);
    const ordered=(owner,chats)=>[...chats].sort((a,b)=>
        Number(starred.has(keyFor(owner,b.file_name)))-Number(starred.has(keyFor(owner,a.file_name))));
    function participants(host,chats){
        const people=deps.getPersonas(), seen=new Set();
        const strip=document.createElement('div');
        strip.className='rt-people';
        for(const [id,name] of chats.flatMap(c=>c.participants||[])){
            const candidates=people.filter(p=>id?p.avatar_id===id:p.name===name);
            const person=candidates.length===1?candidates[0]:null;
            const key=person?.avatar_id||id||name;
            if(!key||seen.has(key))continue;
            seen.add(key);
            const chip=document.createElement('button');
            chip.type='button';
            if(person?.avatar_data_url) {
                const img=document.createElement('img');
                img.src=person.avatar_data_url;
                img.alt='';
                chip.append(img);
            }
            const label=person?.name||name||id;
            if(!chip.childElementCount) chip.textContent=Array.from(label)[0].toUpperCase();
            chip.setAttribute('aria-label',label+' · Persona');
            chip.title=label+' · '+(person?'View Persona':'Persona unavailable');
            chip.disabled=!person;
            chip.onclick=e=>{e.stopPropagation();deps.openPersona(person.avatar_id);};
            strip.append(chip);
        }
        if(deps.getPrefs().show_side_characters!==false){
            const cast=new Map();
            for(const [name,photo] of chats.flatMap(c=>c.cast||[])){
                const key=name.trim().toLowerCase();
                if(key && (!cast.has(key)||!cast.get(key).photo))cast.set(key,{name,photo});
            }
            for(const {name,photo} of cast.values()){
                const b=document.createElement('button');
                b.type='button';
                b.className='rt-extra';
                b.title=name+' · Side Character';
                b.setAttribute('aria-label',b.title);
                b.textContent=Array.from(name)[0].toUpperCase();
                if(photo?.startsWith('data:image/jpeg;base64,')){
                    const img=new Image();
                    img.alt='';
                    img.src=photo;
                    b.replaceChildren(img);
                }
                b.onclick=e=>{e.stopPropagation();b.classList.toggle('named');};
                b.dataset.name=name;
                strip.append(b);
            }
        }
        if(strip.childElementCount)host.append(strip);
    }
    function chatActions(row,k,chat,collection){
        const session=sessionFor(k), favorite=starred.has(k);
        const toggle=async()=>{
            const prefs=deps.getPrefs(), previous=prefs.starred_chats;
            if(favorite)starred.delete(k);else starred.add(k);
            prefs.starred_chats=[...starred];
            try{await deps.saveUiState();}
            catch(error){
                prefs.starred_chats=previous;
                if(favorite)starred.add(k);else starred.delete(k);
                throw error;
            }
            renderHubs(root.querySelector('#ccm-mm-search')?.value||'');
        };
        const manage=async action=>{
            if(deps.archiveBusy())return;
            const label=chat.title||chat.file_name;
            const title=action==='rename'?await ask('Rename chat','Save',chat.title||''):undefined;
            if(title===null || action==='delete' && await ask('Permanently delete '+label+'?', 'Delete')===null)return;
            await invoke('manage_session',{session,action,title,archived:false});
            if(action==='delete'&&favorite){
                starred.delete(k);
                deps.getPrefs().starred_chats=[...starred];
                await deps.saveUiState();
            }
            await renderMainMenu();
        };
        for(const [selector,action] of [['.ccm-mm-renamechat','rename'],['.ccm-mm-delchat','delete']]){
            const button=row.querySelector(selector);
            if(button)button.onclick=()=>manage(action).catch(err=>deps.showToast(String(err),true));
        }
        const heart=document.createElement('button');
        heart.className='rt-star';
        heart.title=(favorite?'Unfavorite ':'Favorite ')+(chat.title||chat.file_name);
        heart.setAttribute('aria-label',heart.title);
        heart.setAttribute('aria-pressed',favorite);
        heart.innerHTML=glyph('heart');
        heart.onclick=e=>{e.stopPropagation();toggle().catch(err=>deps.showToast(String(err),true));};
        (row.querySelector('.ccm-mm-hub-head-actions,.ccm-mm-chat-btns')||row).append(heart);
        row.oncontextmenu=e=>popup(e,[
            [favorite?'Remove favorite':'Favorite chat','heart',toggle],
            ['Rename chat','edit',()=>manage('rename')],
            !session.group && library.length>1 && ['Fork with another character','fork',()=>{
                deps.showDialog(`<form class="ccm-dlg-content rt-canon-form" id="rt-change-cast"><h3>Fork with another character</h3><p>Keep this story and its events. The original chapter stays unchanged.</p><select class="ccm-field-input" required></select><button type="submit" class="ccm-btn-primary">Create chapter</button><button type="button" class="ccm-btn-secondary">Cancel</button></form>`);
                const form=document.getElementById('rt-change-cast'),select=form.querySelector('select');
                for(const c of library) if(c.file_name!==session.owner)select.add(new Option(c.name,c.file_name));
                form.querySelector('[type=button]').onclick=deps.closeDialog;
                form.onsubmit=async e=>{
                    e.preventDefault();
                    const target=select.value;
                    const submit=form.querySelector('[type=submit]');
                    submit.disabled=true;
                    try{
                        const fork=await invoke('fork_chat',{characterFile:session.owner,chatFile:session.file,targetCharacter:target});
                        deps.closeDialog();
                        await deps.selectAndOpenChat(target,fork.chat_file);
                    }catch(err){deps.showToast(String(err),true);submit.disabled=false;}
                };
            }],
            ['Duplicate chat','copy',()=>manage('duplicate')],
            ['Archive chat','archive',()=>archive([session])],
            collection && ['Archive collection','archive',()=>collection.click()],
            ['Delete chat','trash',()=>manage('delete')]
        ],deps.showToast);
    }
    function bindArchive(card, owner, group, chats, name) {
        if(!selectMode && chats.length){
            card.dataset.star=Number(starred.has(keyFor(chats[0].character_file||owner,chats[0].file_name)));
            const head=card.querySelector('.ccm-mm-hub-head');
            chatActions(head,keyFor(chats[0].character_file||owner,chats[0].file_name),chats[0],head.querySelector('.arc-collection'));
            participants(head.querySelector('.ccm-mm-hub-head-actions'),chats);
        }
        card.querySelector('.arc-collection')?.addEventListener('click', event => {
            event.stopPropagation();
            archive(chats.map(c => ({owner:c.character_file||owner,group,file:c.file_name})), chats.some(c=>c.character_file && c.character_file!==owner)?'':name || owner);
        });
    }
    root.querySelector('#rt-archive-open').onclick = () => openArchive(root,deps,renderMainMenu);
    const bulk = root.querySelector('#rt-archive-bulk');
    if (bulk) bulk.onclick = () => archive([...selectedChats].map(sessionFor));
    const updateBulkControls = () => {
        if(bulk) bulk.disabled = !selectedChats.size;
        const delBtn = document.getElementById('ccm-mm-bulk-del');
        const clrBtn = document.getElementById('ccm-mm-select-clear');
        const cntEl = document.querySelector('.ccm-mm-selcount');
        if (cntEl) cntEl.textContent = `${selectedChats.size} selected`;
        if (delBtn) {
            delBtn.textContent = `Delete (${selectedChats.size})`;
            delBtn.disabled = !selectedChats.size || [...selectedChats].some(k=>sessionFor(k).group);
        }
        if (clrBtn) clrBtn.disabled = selectedChats.size === 0;
    };

    const renderHubs = (query = '') => {
        const hubsEl = document.getElementById('ccm-mm-hubs');
        if (!hubsEl) return;
        const lq = query.trim().toLowerCase();
        const characters = library;
        const filtered = grouped.filter(g => {
            if (!lq) return true;
            if (storyName(g.story,g.character_name,g.chats).toLowerCase().includes(lq)) return true;
            if (g.character_name.toLowerCase().includes(lq)) return true;
            return g.chats.some(ch => (ch.title || '').toLowerCase().includes(lq) || ch.file_name.toLowerCase().includes(lq) || ch.preview.toLowerCase().includes(lq));
        });
        const groupsList = (deps.getGroups?.() || []).filter(g => {
            const data = groupData.get(g.id);
            if (!data?.chats.length && (data?.has_archived || selectMode)) return false;
            return !lq || buckets(data?.chats||[],g.id).some(p=>deps.getCollectionName(p.story).toLowerCase().includes(lq)) || g.name.toLowerCase().includes(lq) || data?.chats.some(c => (c.title || c.file_name).toLowerCase().includes(lq));
        });

        if (!filtered.length && !groupsList.length) {
            hubsEl.innerHTML = `
                <div class="ccm-empty-box" style="grid-column:1/-1">
                    <p>${grouped.length ? 'No matches' : 'No recent chats'}</p>
                    <button type="button" id="ccm-mm-empty-chars" class="ccm-btn-primary">Open Character Manager</button>
                </div>
            `;
            document.getElementById('ccm-mm-empty-chars')?.addEventListener('click', () => deps.openManager('chars'));
            return;
        }

        const hubsFrag = document.createDocumentFragment();
        for (const grp of groupsList) {
            const parts=buckets(groupData.get(grp.id)?.chats||[],grp.id);
            if (!parts.length) parts.push({story:grp.id,chats:[]});
            for(const part of parts){
            const label=part.chats.length?storyName(part.story,grp.name,part.chats):grp.name;
            const members = (grp.members || []).map(mf => characters.find(c => c.file_name === mf)).filter(Boolean);
            const gCard = document.createElement('div');
            gCard.className = 'ccm-mm-hub rt-home-group';
            gCard.innerHTML = `
                <div class="ccm-mm-hub-head" role="button" tabindex="0">
                    <div class="ccm-mm-hub-portrait">
                        <div class="ccm-group-stack">${members.slice(0, 4).map(m => `<img src="${m.avatar_data_url}" alt="${deps.esc(m.name)}" loading="lazy" decoding="async" />`).join('')}</div>
                    </div>
                    <div class="ccm-mm-hub-meta">
                        <div class="ccm-mm-hub-top">
                            <strong class="ccm-mm-hub-name">${deps.esc(label)}</strong>
                        </div>
                        <div class="ccm-mm-hub-submeta">
                            <span class="ccm-pill">Group · ${members.length}</span>
                            <span class="ccm-mm-hub-date">${deps.esc(grp.activation_strategy || 'natural')}</span>
                        </div>
                        <p class="ccm-mm-hub-preview">${deps.esc(members.map(m => m.name).join(', ') || 'Group Chat')}</p>
                        <div class="ccm-mm-hub-head-actions">
                            <button type="button" class="ccm-btn-sm ccm-btn-continue rt-mm-grp-open">Continue</button>
                            <button type="button" class="ccm-btn-sm rt-mm-grp-edit">Edit</button>
                            ${!selectMode && groupData.get(grp.id)?.chats.length ? archiveButton : ""}
                        </div>
                    </div>
                </div>
            `;
            gCard.querySelector('.rt-mm-grp-open')?.addEventListener('click', (e) => { e.stopPropagation(); deps.openGroupSession?.(grp,part.chats[0]?.file_name); });
            gCard.querySelector('.rt-mm-grp-edit')?.addEventListener('click', (e) => { e.stopPropagation(); deps.openGroupEditor?.(grp); });
            gCard.querySelector('.ccm-mm-hub-head')?.addEventListener('click', () => deps.openGroupSession?.(grp,part.chats[0]?.file_name));
            const original = ordered(grp.id,part.chats);
            const orderKey = part.story===grp.id?'group:'+grp.id:'story:'+part.story;
            const sessions = orderedForks(original, deps.getPrefs().fork_order?.[orderKey] || deps.getPrefs().fork_order?.['group:'+grp.id]);
            bindArchive(gCard,grp.id,true,original,grp.name);
            if (sessions.length) {
                const details = document.createElement('details');
                details.className = 'arc-group-list';
                details.open = selectMode;
                details.innerHTML = '<summary>' + sessions.length + (sessions.length === 1 ? ' session' : ' sessions') + '</summary>';
                for (const chat of sessions) {
                    const k = keyFor(grp.id,chat.file_name);
                    const row = document.createElement('div');
                    const title = chat.title || deps.formatDate(chat.last_mes) || chat.file_name;
                    row.innerHTML = `<button class="ccm-btn-ghost" aria-pressed="${selectedChats.has(k)}">${deps.esc(title)}</button>` +
                        (selectMode ? '' : `<button class="ccm-ibtn" title="Archive chat" aria-label="Archive ${deps.esc(title)}">${boxIcon}</button>`);
                    row.firstElementChild.onclick = () => {
                        if (!selectMode) return deps.openGroupSession(grp,chat.file_name);
                        if(selectedChats.has(k)) selectedChats.delete(k); else selectedChats.add(k);
                        row.firstElementChild.setAttribute('aria-pressed',selectedChats.has(k));
                        updateBulkControls();
                    };
                    if (!selectMode) row.lastElementChild.onclick = () => archive([sessionFor(k)]);
                    if(!selectMode){chatActions(row,k,chat);participants(row,[chat]);}
                    details.append(row);
                }
                if (!selectMode) bindForkOrder(details, sessions, orderKey, deps);
                gCard.append(details);
            }
            if(!selectMode && original.length){
                const rename=document.createElement('button');
                rename.className='ccm-btn-sm';
                rename.textContent='Rename story';
                rename.onclick=e=>{e.stopPropagation();renameCollection({story:part.story,character_name:grp.name},renderMainMenu);};
                gCard.querySelector('.ccm-mm-hub-head-actions').append(rename);
                addCanonPanel(gCard,original,deps,invoke,renderMainMenu);
            }
            hubsFrag.appendChild(gCard);
            }
        }
        for (const entry of filtered) {
            const isExpanded = expandedCharFile === entry.story;
            const original = ordered(entry.character_file, entry.chats);
            const orderKey = entry.story===original[0].record?.collection?'solo:'+entry.story:'story:'+entry.story;
            const chats = orderedForks(original, deps.getPrefs().fork_order?.[orderKey] || deps.getPrefs().fork_order?.['solo:'+entry.character_file]);
            const latest = entry.chats[0];
            const charObj = characters.find(c => c.file_name === entry.character_file);
            const avatarSrc = charObj?.avatar_data_url || entry.avatar_data_url || 'icon.png';
            const label = storyName(entry.story,entry.character_name,entry.chats);
            const totalTokens = chats.reduce((acc, c) => acc + (Number(c.token_count) || 0), 0);
            const totalBytes = chats.reduce((acc, c) => acc + (Number(c.file_size_bytes) || 0), 0);
            const qColor = deps.getCharDialogueColor?.(entry.character_file) || '';
            const previewStyle = qColor ? `style="--rt-preview-q:${deps.esc(qColor)}"` : '';
            const formatPrev = (raw) => {
                if (deps.formatPreviewHtml) {
                    return deps.formatPreviewHtml(raw || '', entry.character_name);
                }
                return deps.esc(deps.truncate(deps.substituteMacros?.(raw || '', entry.character_name) || '', 110));
            };

            const selectedInGroup = chats.filter(ch => selectedChats.has(keyFor(ch.character_file, ch.file_name))).length;
            const allGroupSelected = chats.length > 0 && selectedInGroup === chats.length;
            const someGroupSelected = selectedInGroup > 0 && selectedInGroup < chats.length;

            const card = document.createElement('div');
            card.className = `ccm-mm-hub ${isExpanded ? 'ccm-mm-hub-open' : ''} ${allGroupSelected ? 'ccm-mm-hub-selected' : ''}`;
            card.innerHTML = `
                <div class="ccm-mm-hub-head" role="button" tabindex="0" aria-expanded="${isExpanded}">
                    ${selectMode ? `
                        <span class="ccm-mm-checkbadge ccm-mm-group-cb ${allGroupSelected ? 'ccm-cb-on' : (someGroupSelected ? 'ccm-cb-part' : '')}">
                            ${allGroupSelected ? '✓' : (someGroupSelected ? '−' : '')}
                        </span>
                    ` : ''}
                    <div class="ccm-mm-hub-portrait">
                        <img class="ccm-mm-hub-avatar" src="${avatarSrc}" alt="${deps.esc(entry.character_name)}" loading="lazy" decoding="async" />
                    </div>
                    <div class="ccm-mm-hub-meta">
                        <div class="ccm-mm-hub-top">
                            <strong class="ccm-mm-hub-name" title="${deps.esc(label)}">${deps.esc(label)}</strong>
                        </div>
                        <div class="ccm-mm-hub-submeta">
                            <span class="ccm-pill">${chats.length} chat${chats.length === 1 ? '' : 's'}</span>
                            <span class="ccm-mm-hub-date">· ${deps.formatDate(latest?.last_mes)}</span>
                            <span class="rt-mm-size-meta" title="Total tokens and disk size across ${chats.length} chat(s)">~${totalTokens.toLocaleString()} tok · ${formatBytes(totalBytes)}</span>
                        </div>
                        <div class="ccm-mm-hub-preview" ${previewStyle}>${formatPrev(latest?.preview || 'Click to view chats')}</div>
                        <div class="ccm-mm-hub-head-actions">
                            ${!selectMode ? `
                                <button type="button" class="ccm-btn-sm ccm-btn-continue ccm-mm-continue-last" title="Resume last opened chat">Continue</button>
                                ${archiveButton}
                                <button type="button" class="ccm-btn-sm rt-rename-collection" title="Rename story" aria-label="Rename story for ${deps.esc(entry.character_name)}">${UI_ICONS.rename}</button>
                                <button type="button" class="ccm-btn-sm ccm-mm-opencard" title="View character" aria-label="View character"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/></svg></button>
                            ` : ''}
                        </div>
                    </div>
                </div>
                ${isExpanded ? `
                    <div class="ccm-mm-hub-chats">
                        ${selectMode && chats.length > 1 ? `
                            <div class="ccm-mm-subselect">
                                <button type="button" class="ccm-btn-xs ccm-mm-sel-all">Select all (${chats.length})</button>
                                <button type="button" class="ccm-btn-xs ccm-mm-sel-none">Deselect all</button>
                            </div>
                        ` : ''}
                        ${chats.map(ch => {
                            const k = keyFor(ch.character_file, ch.file_name);
                            const checked = selectedChats.has(k);
                            const hasTitle = Boolean((ch.title || '').trim());
                            const dateStr = deps.formatDate(ch.last_mes);
                            return `
                                <div class="ccm-mm-chatrow ${checked ? 'ccm-mm-chatrow-sel' : ''}" data-key="${deps.esc(k)}" data-title="${deps.esc(ch.title || '')}">
                                    ${selectMode ? `<span class="ccm-mm-checkbadge ccm-mm-row-cb ${checked ? 'ccm-cb-on' : ''}">${checked ? '✓' : ''}</span>` : ''}
                                    <div class="ccm-mm-chat-info">
                                        <div class="ccm-mm-chat-top">
                                            ${hasTitle
                                                ? `<span class="ccm-mm-chat-title">${deps.esc(ch.title)}</span><span class="ccm-muted" style="font-size:0.75rem">${dateStr}</span>`
                                                : `<span class="ccm-mm-chat-title">${dateStr}</span>`}
                                            <span class="ccm-muted" style="font-size:0.75rem">· ${ch.message_count} msgs · ~${Number(ch.token_count || 0).toLocaleString()} tok</span>
                                            <span class="rt-mm-size-meta">· ${formatBytes(ch.file_size_bytes)}</span>
                                        </div>
                                        <div class="ccm-mm-chat-prev" ${previewStyle}>${formatPrev(ch.preview || 'No messages yet')}</div>
                                    </div>
                                    ${!selectMode ? `
                                        <div class="ccm-mm-chat-btns">
                                            <button type="button" class="ccm-btn-sm ccm-btn-continue ccm-mm-openchat">Continue</button>
                                            <button type="button" class="ccm-btn-sm arc-action" title="Archive chat" aria-label="Archive chat">${boxIcon}</button>
                                            <button type="button" class="ccm-btn-sm ccm-mm-renamechat" title="Rename chat">${UI_ICONS.rename}</button>
                                            <button type="button" class="ccm-btn-sm ccm-btn-delete ccm-mm-delchat" title="Delete chat">${UI_ICONS.trash}</button>
                                        </div>
                                    ` : ''}
                                </div>
                            `;
                        }).join('')}
                    </div>
                ` : ''}
            `;

            const toggleGroup = () => {
                if (allGroupSelected) {
                    chats.forEach(ch => selectedChats.delete(keyFor(ch.character_file, ch.file_name)));
                } else {
                    chats.forEach(ch => selectedChats.add(keyFor(ch.character_file, ch.file_name)));
                }
                updateBulkControls();
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
            };

            const toggleExpand = () => {
                expandedCharFile = isExpanded ? null : entry.story;
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
                const current = hubsEl.querySelectorAll('.ccm-mm-hub:not(.rt-home-group)')[filtered.indexOf(entry)];
                current?.querySelector('.ccm-mm-hub-head')?.focus({ preventScroll: true });
                current?.scrollIntoView({ block: isExpanded ? 'nearest' : 'start' });
            };

            card.querySelector('.ccm-mm-group-cb')?.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleGroup();
            });
            card.querySelector('.ccm-mm-hub-head')?.addEventListener('click', (e) => {
                if (e.target.closest('button, input')) return;
                if (selectMode) toggleGroup();
                else toggleExpand();
            });
            card.querySelector('.ccm-mm-continue-last')?.addEventListener('click', async (e) => {
                e.stopPropagation();
                const lastOpened = deps.getLastOpenedChat?.(entry.character_file);
                const target = chats.find(c => c.file_name === lastOpened) || latest;
                if (target) await deps.selectAndOpenChat(target.character_file, target.file_name);
            });
            bindArchive(card,entry.character_file,false,original,label);
            if (!selectMode) bindForkOrder(card.querySelector('.ccm-mm-hub-chats'), chats, orderKey, deps);
            card.querySelector('.rt-rename-collection')?.addEventListener('click', e => {
                e.stopPropagation();
                renameCollection(entry, () => {
                    if (root.isConnected) renderHubs(document.getElementById('ccm-mm-search')?.value || '');
                });
            });
            card.querySelector('.ccm-mm-opencard')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (charObj) deps.openCharDetail(charObj);
            });
            card.querySelector('.ccm-mm-sel-all')?.addEventListener('click', () => {
                chats.forEach(ch => selectedChats.add(keyFor(ch.character_file, ch.file_name)));
                updateBulkControls();
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
            });
            card.querySelector('.ccm-mm-sel-none')?.addEventListener('click', () => {
                chats.forEach(ch => selectedChats.delete(keyFor(ch.character_file, ch.file_name)));
                updateBulkControls();
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
            });

            const byFilename=new Map(chats.map(c=>[c.file_name,c]));
            card.querySelectorAll('.ccm-mm-chatrow').forEach(row => {
                const k = row.dataset.key;
                const { character_file, file_name } = parseKey(k);
                if (selectMode) {
                    row.addEventListener('click', () => {
                        if (selectedChats.has(k)) selectedChats.delete(k);
                        else selectedChats.add(k);
                        updateBulkControls();
                        renderHubs(document.getElementById('ccm-mm-search')?.value || '');
                    });
                } else {
                    const chat=byFilename.get(file_name);
                    chatActions(row,k,chat);
                    participants(row.querySelector('.ccm-mm-chat-info'),[chat]);
                    row.querySelector('.ccm-mm-openchat')?.addEventListener('click', async () => {
                        await deps.selectAndOpenChat(character_file, file_name);
                    });
                    row.querySelector('.arc-action').onclick = () => archive([sessionFor(k)]);

                }
            });

            if(!selectMode) addCanonPanel(card,entry.chats,deps,invoke,renderMainMenu);
            hubsFrag.appendChild(card);
        }
        hubsEl.replaceChildren(...Array.from(hubsFrag.children).sort((x,y)=>(+y.dataset.star||0)-(+x.dataset.star||0)));
        hubsEl.querySelectorAll('.ccm-mm-hub-head').forEach(head => {
            head.onkeydown = e => {
                if (e.target !== head || !['Enter', ' '].includes(e.key)) return;
                e.preventDefault();
                head.click();
            };
        });
    };

    const searchInp = document.getElementById('ccm-mm-search');
    let searchTimer = null;
    searchInp.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => renderHubs(searchInp.value), 80);
    });

    document.getElementById('ccm-mm-select-toggle').addEventListener('click', () => {
        selectMode = !selectMode;
        if (!selectMode) selectedChats.clear();
        renderMainMenu();
    });

    document.getElementById('ccm-mm-select-clear')?.addEventListener('click', () => {
        selectedChats.clear();
        renderMainMenu();
    });

    document.getElementById('ccm-mm-bulk-del')?.addEventListener('click', () => {
        const items = Array.from(selectedChats).map(parseKey);
        if (!items.length || [...selectedChats].some(k=>sessionFor(k).group)) return;
        deps.showDialog(`
            <div class="ccm-dlg-content">

                <h3>Delete ${items.length} Selected Chat${items.length === 1 ? '' : 's'}?</h3>
                <p>This permanently deletes the selected chat files. This cannot be undone.</p>
                <div class="ccm-dlg-actions">
                    <button id="ccm-mm-bulk-ok" class="ccm-btn-danger">Delete ${items.length} Chats</button>
                    <button id="ccm-mm-bulk-no" class="ccm-btn-secondary">Cancel</button>
                </div>
            </div>
        `);
        document.getElementById('ccm-mm-bulk-no').addEventListener('click', deps.closeDialog);
        document.getElementById('ccm-mm-bulk-ok').addEventListener('click', async () => {
            deps.closeDialog();
            const count = await invoke('delete_multiple_chats', { items });
            selectedChats.clear();
            selectMode = false;
            deps.showToast(`Deleted ${count} chat${count === 1 ? '' : 's'} ✓`);
            renderMainMenu();
        });
    });

    updateBulkControls();
    renderHubs(prevSearch);
}

// ─── Zoomed Avatar Viewer (Drag + Scroll Wheel Zoom) ─────────────

export function openZoomedAvatar(src, name = 'Portrait') {
    const previous = document.querySelector('.zoomed_avatar');
    if (previous) { forgetWindow(previous); previous.remove(); }
    const box = document.createElement('div');
    box.className = 'zoomed_avatar';
    box.innerHTML = `
        <div class="panelControlBar">
            <button type="button" class="dragClose" title="Close">✕</button>
        </div>
        <div class="zoomed_avatar_container">
            <img class="zoomed_avatar_img" src="${src}" alt="${deps.esc(name)}" draggable="false" />
        </div>
    `;
    document.body.appendChild(box);
    positionWindow(box, box.offsetLeft, box.offsetTop);
    box.querySelector('.dragClose').addEventListener('click', () => { forgetWindow(box); box.remove(); });

    box.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.dragClose')) return;
        const rect = box.getBoundingClientRect();
        if (e.clientX >= rect.right - 22 && e.clientY >= rect.bottom - 22) return;
        e.preventDefault();
        const startX = e.clientX, startY = e.clientY;
        const origLeft = rect.left, origTop = rect.top;
        const onMove = (mv) => {
            positionWindow(box, origLeft + mv.clientX - startX, origTop + mv.clientY - startY);
        };
        const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    });

    box.addEventListener('wheel', (e) => {
        e.preventDefault();
        const img = box.querySelector('.zoomed_avatar_img');
        const container = box.querySelector('.zoomed_avatar_container');
        const prevScale = Number(box.dataset.ccmScale || 1);
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const nextScale = Math.max(1, Math.min(5, +(prevScale * factor).toFixed(3)));
        if (nextScale <= 1.01) {
            box.dataset.ccmScale = '1';
            box.dataset.ccmTx = '0';
            box.dataset.ccmTy = '0';
            img.style.transform = '';
            return;
        }
        const rect = container.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const ratio = nextScale / prevScale;
        let nextTx = Math.max(rect.width * (1 - nextScale), Math.min(0, cx - (cx - Number(box.dataset.ccmTx || 0)) * ratio));
        let nextTy = Math.max(rect.height * (1 - nextScale), Math.min(0, cy - (cy - Number(box.dataset.ccmTy || 0)) * ratio));
        box.dataset.ccmScale = String(nextScale);
        box.dataset.ccmTx = String(nextTx);
        box.dataset.ccmTy = String(nextTy);
        img.style.transform = `translate(${nextTx}px, ${nextTy}px) scale(${nextScale})`;
    }, { passive: false });
}

export function initUiRework(depObj) {
    deps = depObj;
    applyUiReworkClasses();

    // Click on main viewport outside open drawers closes them
    document.getElementById('sheld')?.addEventListener('mousedown', (e) => {
        if (e.target.closest('#ccm-sidebar')) return;
        if (document.querySelector('#top-settings-holder .drawer-content.openDrawer')) {
            deps.closeAllDrawers?.(null);
            updateSidebarState();
        }
    });
}
