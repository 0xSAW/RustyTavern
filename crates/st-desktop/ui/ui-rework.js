/**
 * ═══════════════════════════════════════════════════════════════════
 *  UI Rework Module (Ported from st-character-manager/ui-rework.js)
 *  - Instagram-style expandable left icon sidebar (#ccm-sidebar)
 *  - Reworked Main Menu (#ccm-main-menu) with per-character grouped chats
 *    and multi-select bulk deletion
 *  - Zoomed Avatar viewer (draggable + scroll-wheel zoom)
 * ═══════════════════════════════════════════════════════════════════
 */

const { invoke } = window.__TAURI__.core;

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

            <button type="button" class="ccm-sb-btn" id="ccm-sb-lore" title="Lorebooks" data-drawer="WorldInfo">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
                </svg>
                <span class="ccm-sb-label">Lorebooks</span>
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

export async function renderMainMenu() {
    const chatEl = document.getElementById('chat');
    if (!chatEl || !deps.isOnWelcomeScreen?.()) return;

    const recentRaw = await invoke('list_all_recent_chats');
    if (!deps.isOnWelcomeScreen?.()) return;

    const groupsMap = new Map();
    for (const item of recentRaw) {
        if (!groupsMap.has(item.character_file)) {
            groupsMap.set(item.character_file, {
                character_file: item.character_file,
                character_name: item.character_name,
                avatar_data_url: item.avatar_data_url,
                lastTs: item.last_mes || 0,
                chats: [],
            });
        }
        groupsMap.get(item.character_file).chats.push(item);
    }
    const grouped = Array.from(groupsMap.values()).sort((a, b) => b.lastTs - a.lastTs);

    let root = document.getElementById('ccm-main-menu');
    if (!root) {
        chatEl.innerHTML = '';
        root = document.createElement('section');
        root.id = 'ccm-main-menu';
        chatEl.prepend(root);
    }

    const prevSearch = document.getElementById('ccm-mm-search')?.value || '';

    root.innerHTML = `
        <header class="ccm-mm-header">
            <div class="ccm-mm-brand">
                <img src="icon.png" alt="RustyTavern" class="ccm-mm-logo" style="width:36px;height:36px;object-fit:contain;border-radius:8px;flex-shrink:0" />
                <div class="ccm-mm-titleblock">
                    <h2>Recent Conversations</h2>
                    <span class="ccm-muted">${grouped.length} character${grouped.length === 1 ? '' : 's'} with saved chats</span>
                </div>
                <div class="ccm-mm-bulkbar">
                    <button type="button" id="ccm-mm-select-toggle" class="ccm-toggle-pill ${selectMode ? 'ccm-toggle-on' : ''}">
                        ${selectMode ? '✕ Cancel Select' : 'Select Chats'}
                    </button>
                </div>
            </div>
        </header>

        <div class="ccm-mm-toolbar">
            <div class="ccm-search-wrap ccm-mm-searchwrap">
                <svg class="ccm-si" viewBox="0 0 24 24" width="15" height="15" fill="none"
                     stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                    <circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/>
                </svg>
                <input id="ccm-mm-search" type="text" value="${deps.esc(prevSearch)}" placeholder="Filter characters or chats…" autocomplete="off" spellcheck="false" />
            </div>

            ${selectMode ? `
                <div class="ccm-mm-selectbar">
                    <span class="ccm-mm-selcount">${selectedChats.size} selected</span>
                    <button type="button" id="ccm-mm-select-clear" class="ccm-btn-ghost" ${selectedChats.size === 0 ? 'disabled' : ''}>Clear</button>
                    <button type="button" id="ccm-mm-bulk-del" class="ccm-btn-danger ccm-btn-sm-pad" ${selectedChats.size === 0 ? 'disabled' : ''}>
                        Delete (${selectedChats.size})
                    </button>
                </div>
            ` : ''}
        </div>

        <div id="ccm-mm-hubs" class="ccm-mm-hubs ${selectMode ? 'ccm-mm-selecting' : ''}"></div>
    `;

    const updateBulkControls = () => {
        const delBtn = document.getElementById('ccm-mm-bulk-del');
        const clrBtn = document.getElementById('ccm-mm-select-clear');
        const cntEl = document.querySelector('.ccm-mm-selcount');
        if (cntEl) cntEl.textContent = `${selectedChats.size} selected`;
        if (delBtn) {
            delBtn.textContent = `Delete (${selectedChats.size})`;
            delBtn.disabled = selectedChats.size === 0;
        }
        if (clrBtn) clrBtn.disabled = selectedChats.size === 0;
    };

    const renderHubs = (query = '') => {
        const hubsEl = document.getElementById('ccm-mm-hubs');
        if (!hubsEl) return;
        const lq = query.trim().toLowerCase();
        const characters = deps.getCharacters?.() || [];

        const filtered = grouped.filter(g => {
            if (!lq) return true;
            if (g.character_name.toLowerCase().includes(lq)) return true;
            return g.chats.some(ch => (ch.title || '').toLowerCase().includes(lq) || ch.file_name.toLowerCase().includes(lq) || ch.preview.toLowerCase().includes(lq));
        });
        const groupsList = (deps.getGroups?.() || []).filter(g => !lq || g.name.toLowerCase().includes(lq));

        if (!filtered.length && !groupsList.length) {
            const quickCards = !grouped.length && characters.length
                ? `<div class="rt-mm-quickstart">
                    ${characters.slice(0, 6).map(ch => `
                        <article class="ccm-card ccm-card-ov rt-mm-quickcard" data-file="${deps.esc(ch.file_name)}">
                            <div class="ccm-card-img-w">
                                <img class="ccm-card-img" src="${ch.avatar_data_url}" alt="${deps.esc(ch.name)}" />
                                <div class="ccm-card-grad"></div>
                            </div>
                            <div class="ccm-card-info">
                                <h3 class="ccm-card-name">${deps.esc(ch.name)}</h3>
                                <p class="ccm-card-desc">${deps.esc(deps.truncate(deps.substituteMacros?.(ch.description || ch.personality || ch.first_mes, ch.name) || '', 80))}</p>
                            </div>
                        </article>`).join('')}
                   </div>`
                : '';
            hubsEl.innerHTML = `
                <div class="ccm-empty-box" style="grid-column:1/-1">
                    <p>${grouped.length ? 'No matches' : 'No recent chats'}</p>
                    <button type="button" id="ccm-mm-empty-chars" class="ccm-btn-primary">Open Character Manager</button>
                    ${quickCards}
                </div>
            `;
            document.getElementById('ccm-mm-empty-chars')?.addEventListener('click', () => deps.openManager('chars'));
            hubsEl.querySelectorAll('.rt-mm-quickcard').forEach(card => {
                card.addEventListener('click', () => {
                    const ch = characters.find(x => x.file_name === card.dataset.file);
                    if (ch) deps.openNewChatForChar(ch);
                });
            });
            return;
        }

        const hubsFrag = document.createDocumentFragment();
        for (const grp of groupsList) {
            const members = (grp.members || []).map(mf => characters.find(c => c.file_name === mf)).filter(Boolean);
            const gCard = document.createElement('div');
            gCard.className = 'ccm-mm-hub';
            gCard.innerHTML = `
                <div class="ccm-mm-hub-head" role="button" tabindex="0">
                    <div class="ccm-mm-hub-portrait">
                        <div class="ccm-group-stack">${members.slice(0, 4).map(m => `<img src="${m.avatar_data_url}" alt="${deps.esc(m.name)}" loading="lazy" decoding="async" />`).join('')}</div>
                    </div>
                    <div class="ccm-mm-hub-meta">
                        <div class="ccm-mm-hub-top">
                            <strong class="ccm-mm-hub-name">${deps.esc(grp.name)}</strong>
                        </div>
                        <div class="ccm-mm-hub-submeta">
                            <span class="ccm-pill">Group · ${members.length}</span>
                            <span class="ccm-mm-hub-date">${deps.esc(grp.activation_strategy || 'natural')}</span>
                        </div>
                        <p class="ccm-mm-hub-preview">${deps.esc(members.map(m => m.name).join(', ') || 'Group Chat')}</p>
                        <div class="ccm-mm-hub-head-actions">
                            <button type="button" class="ccm-btn-sm ccm-btn-continue rt-mm-grp-open">Continue Group</button>
                            <button type="button" class="ccm-btn-sm rt-mm-grp-edit">Edit</button>
                        </div>
                    </div>
                </div>
            `;
            gCard.querySelector('.rt-mm-grp-open')?.addEventListener('click', (e) => { e.stopPropagation(); deps.openGroupSession?.(grp); });
            gCard.querySelector('.rt-mm-grp-edit')?.addEventListener('click', (e) => { e.stopPropagation(); deps.openGroupEditor?.(grp); });
            gCard.querySelector('.ccm-mm-hub-head')?.addEventListener('click', () => deps.openGroupSession?.(grp));
            hubsFrag.appendChild(gCard);
        }
        for (const entry of filtered) {
            const isExpanded = expandedCharFile === entry.character_file;
            const chats = entry.chats;
            const latest = chats[0];
            const charObj = characters.find(c => c.file_name === entry.character_file);
            const avatarSrc = charObj?.avatar_data_url || entry.avatar_data_url || '';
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

            const selectedInGroup = chats.filter(ch => selectedChats.has(keyFor(entry.character_file, ch.file_name))).length;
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
                            <strong class="ccm-mm-hub-name">${deps.esc(entry.character_name)}</strong>
                        </div>
                        <div class="ccm-mm-hub-submeta">
                            <span class="ccm-pill">${chats.length} chat${chats.length === 1 ? '' : 's'}</span>
                            <span class="ccm-mm-hub-date">${deps.formatDate(latest?.last_mes)}</span>
                            <span class="rt-mm-size-meta" title="Total tokens and disk size across ${chats.length} chat(s)">~${totalTokens.toLocaleString()} tok · ${formatBytes(totalBytes)}</span>
                        </div>
                        <div class="ccm-mm-hub-preview" ${previewStyle}>${formatPrev(latest?.preview || 'Click to view chats')}</div>
                        <div class="ccm-mm-hub-head-actions">
                            ${!selectMode ? `
                                <button type="button" class="ccm-btn-sm ccm-btn-continue ccm-mm-continue-last" title="Resume last opened chat">Continue</button>
                                <button type="button" class="ccm-btn-sm ccm-mm-opencard">Card</button>
                            ` : ''}
                        </div>
                    </div>
                </div>
                ${isExpanded ? `
                    <div class="ccm-mm-hub-chats">
                        ${!selectMode ? `
                            <div class="rt-mm-newchat-bar">
                                <button type="button" class="ccm-btn-sm ccm-btn-continue ccm-mm-newchat">+ New Chat</button>
                            </div>
                        ` : ''}
                        ${selectMode && chats.length > 1 ? `
                            <div class="ccm-mm-subselect">
                                <button type="button" class="ccm-btn-xs ccm-mm-sel-all">Select all (${chats.length})</button>
                                <button type="button" class="ccm-btn-xs ccm-mm-sel-none">Deselect all</button>
                            </div>
                        ` : ''}
                        ${chats.map(ch => {
                            const k = keyFor(entry.character_file, ch.file_name);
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
                                            <button type="button" class="ccm-btn-sm ccm-mm-renamechat" title="Name chat session">✎</button>
                                            <button type="button" class="ccm-btn-sm ccm-btn-delete ccm-mm-delchat" title="Delete chat">🗑️</button>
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
                    chats.forEach(ch => selectedChats.delete(keyFor(entry.character_file, ch.file_name)));
                } else {
                    chats.forEach(ch => selectedChats.add(keyFor(entry.character_file, ch.file_name)));
                }
                updateBulkControls();
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
            };

            const toggleExpand = () => {
                expandedCharFile = isExpanded ? null : entry.character_file;
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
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
                const target = chats.find(c => c.file_name === lastOpened) || chats[0];
                if (target) await deps.selectAndOpenChat(entry.character_file, target.file_name);
            });
            card.querySelector('.ccm-mm-newchat')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (charObj) deps.openNewChatForChar(charObj);
            });
            card.querySelector('.ccm-mm-opencard')?.addEventListener('click', (e) => {
                e.stopPropagation();
                if (charObj) deps.openCharDetail(charObj);
            });
            card.querySelector('.ccm-mm-sel-all')?.addEventListener('click', () => {
                chats.forEach(ch => selectedChats.add(keyFor(entry.character_file, ch.file_name)));
                updateBulkControls();
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
            });
            card.querySelector('.ccm-mm-sel-none')?.addEventListener('click', () => {
                chats.forEach(ch => selectedChats.delete(keyFor(entry.character_file, ch.file_name)));
                updateBulkControls();
                renderHubs(document.getElementById('ccm-mm-search')?.value || '');
            });

            card.querySelectorAll('.ccm-mm-chatrow').forEach(row => {
                const k = row.dataset.key;
                const { character_file, file_name } = parseKey(k);
                const curTitle = row.dataset.title || '';
                if (selectMode) {
                    row.addEventListener('click', () => {
                        if (selectedChats.has(k)) selectedChats.delete(k);
                        else selectedChats.add(k);
                        updateBulkControls();
                        renderHubs(document.getElementById('ccm-mm-search')?.value || '');
                    });
                } else {
                    row.querySelector('.ccm-mm-openchat')?.addEventListener('click', async () => {
                        await deps.selectAndOpenChat(character_file, file_name);
                    });
                    row.querySelector('.ccm-mm-renamechat')?.addEventListener('click', (e) => {
                        e.stopPropagation();
                        deps.showDialog(`
                            <div class="ccm-dlg-content">
                                <h3>Name Chat Session</h3>
                                <input type="text" id="ccm-mm-title-inp" class="ccm-field-input" value="${deps.esc(curTitle)}" placeholder="e.g. Midnight library confession…" style="margin:12px 0" />
                                <div class="ccm-dlg-actions">
                                    <button id="ccm-mm-title-ok" class="ccm-btn-primary">Save</button>
                                    <button id="ccm-mm-title-no" class="ccm-btn-secondary">Cancel</button>
                                </div>
                            </div>
                        `);
                        const inp = document.getElementById('ccm-mm-title-inp');
                        inp?.focus();
                        inp?.select();
                        document.getElementById('ccm-mm-title-no').addEventListener('click', deps.closeDialog);
                        document.getElementById('ccm-mm-title-ok').addEventListener('click', async () => {
                            const nextTitle = inp?.value.trim() || '';
                            deps.closeDialog();
                            await invoke('set_chat_title', { characterFile: character_file, chatFile: file_name, title: nextTitle });
                            deps.showToast(nextTitle ? 'Chat named ✓' : 'Chat title cleared');
                            renderMainMenu();
                        });
                    });
                    row.querySelector('.ccm-mm-delchat')?.addEventListener('click', () => {
                        const label = curTitle || deps.formatDate(chats.find(c => c.file_name === file_name)?.last_mes) || stripJsonl(file_name);
                        deps.showDialog(`
                            <div class="ccm-dlg-content">
                                <span class="ccm-dlg-icon">🗑️</span>
                                <h3>Delete Chat?</h3>
                                <p>Permanently delete <strong>${deps.esc(label)}</strong>?</p>
                                <div class="ccm-dlg-actions">
                                    <button id="ccm-mm-del-one-ok" class="ccm-btn-danger">Delete</button>
                                    <button id="ccm-mm-del-one-no" class="ccm-btn-secondary">Cancel</button>
                                </div>
                            </div>
                        `);
                        document.getElementById('ccm-mm-del-one-no').addEventListener('click', deps.closeDialog);
                        document.getElementById('ccm-mm-del-one-ok').addEventListener('click', async () => {
                            deps.closeDialog();
                            await invoke('delete_chat', { characterFile: character_file, chatFile: file_name });
                            deps.showToast('Chat deleted');
                            renderMainMenu();
                        });
                    });
                }
            });

            hubsFrag.appendChild(card);
        }
        hubsEl.replaceChildren(hubsFrag);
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
        if (!items.length) return;
        deps.showDialog(`
            <div class="ccm-dlg-content">
                <span class="ccm-dlg-icon">⚠️</span>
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

    renderHubs(prevSearch);
}

// ─── Zoomed Avatar Viewer (Drag + Scroll Wheel Zoom) ─────────────

export function openZoomedAvatar(src, name = 'Portrait') {
    document.querySelector('.zoomed_avatar')?.remove();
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
    box.querySelector('.dragClose').addEventListener('click', () => box.remove());

    box.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.dragClose')) return;
        const rect = box.getBoundingClientRect();
        if (e.clientX >= rect.right - 22 && e.clientY >= rect.bottom - 22) return;
        e.preventDefault();
        const startX = e.clientX, startY = e.clientY;
        const origLeft = rect.left, origTop = rect.top;
        const onMove = (mv) => {
            box.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, origLeft + mv.clientX - startX))}px`;
            box.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, origTop + mv.clientY - startY))}px`;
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
