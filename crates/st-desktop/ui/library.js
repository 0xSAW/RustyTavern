const byId = id => document.getElementById(id);
const rows = () => [...byId('wi-world-list').querySelectorAll('.rt-wi-row')];

export function openLibraryPage(name) {
    for (const pane of document.querySelectorAll('[data-library-page]')) pane.hidden = pane.dataset.libraryPage !== name;
    for (const button of byId('library-tabs').children) button.setAttribute('aria-pressed', button.dataset.page === name);
    byId('WorldInfo').querySelector('.rt-drawer-body').scrollTop = 0;
}

export function setupLibrary() {
    for (const button of byId('library-tabs').children) button.onclick = () => openLibraryPage(button.dataset.page);
    byId('lib-search').oninput = byId('lib-filter').onchange = filterBooks;
}

export function filterBooks() {
    const query = byId('lib-search').value.trim().toLowerCase();
    const mode = byId('lib-filter').value;
    const books = rows();
    for (const row of books) {
        const {file,category,favorite} = row.dataset;
        const text = [row.querySelector('.rt-wi-name').textContent,file,category,row.querySelector(".lib-owners")?.textContent].join(' ').toLowerCase();
        const match = mode === 'all' || (mode === 'favorites' && favorite === 'true') ||
            (mode === 'active' && row.querySelector('.rt-wi-toggle').checked) || mode === 'category:' + category && category;
        row.hidden = !match || !text.includes(query);
    }
    byId('lib-empty').hidden = !books.length || books.some(row => !row.hidden);
}

export function bookActions(list,deps,ask,glyph,refresh) {
    const owners=new Map();
    const normalize=value=>String(value||'').trim().toLowerCase().replace(/\.json$/,'');
    for(const char of deps.getCharacters()||[]){
        const key=normalize(char.linked_world);
        if(!key)continue;
        if(!owners.has(key))owners.set(key,new Set());
        owners.get(key).add(char.name);
    }
    for (const row of rows()) {
        const file = row.dataset.file;
        const linked=new Set([...(owners.get(normalize(file))||[]),
            ...(owners.get(normalize(row.querySelector('.rt-wi-name').textContent))||[])]);
        if(linked.size){
            const names=document.createElement('small');
            names.className='lib-owners';
            names.textContent=[...linked].join(', ');
            names.title=names.textContent;
            row.querySelector('.rt-wi-meta').append(names);
        }
        const prefs = deps.getPrefs();
        const favorites = new Set(prefs.library_favorites);
        const category = prefs.library_categories?.[file] || '';
        const pinned = favorites.has(file);
        row.dataset.favorite = String(pinned);
        row.dataset.category = category;
        const favorite = document.createElement('button');
        favorite.type = 'button';
        favorite.className = 'ccm-ibtn lib-favorite';
        favorite.setAttribute('aria-pressed',pinned);
        favorite.title = pinned ? 'Remove favorite' : 'Favorite book';
        favorite.innerHTML = glyph('heart');
        row.prepend(favorite);
        const tag = document.createElement('button');
        tag.type = 'button';
        tag.className = 'lib-category';
        tag.textContent = category || '+ Category';
        row.querySelector('.rt-wi-meta').append(tag);
        async function save(field,value) {
            if (!list.isConnected || !row.isConnected) return;
            const current = deps.getPrefs();
            const old = current[field];
            current[field] = value;
            try { await deps.saveUiState(); }
            catch { current[field]=old; deps.showToast('Could not save library preferences',true); return; }
            await refresh();
        }
        favorite.onclick = () => {
            if (pinned) favorites.delete(file); else favorites.add(file);
            return save('library_favorites',[...favorites]);
        };
        tag.onclick = async () => {
            const name = await ask('Category · Leave blank to clear','Save',category);
            if (name === null) return;
            const labels = {...deps.getPrefs().library_categories};
            if (name.trim()) labels[file]=name.trim(); else delete labels[file];
            await save('library_categories',labels);
        };
        if (pinned) row.style.order = '-1';
    }
}

export function parseFlags(raw) {
    return [...new Set(raw.split(/[,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean))];
}

export function refreshLibrary(deps,worlds,invoke,latest) {
    const prefs=deps.getPrefs();
    const filter=byId('lib-filter'), old=filter.value;
    const categories=new Set(worlds.map(w=>prefs.library_categories?.[w.file_name]).filter(Boolean));
    filter.replaceChildren(new Option('All books','all'),new Option('Favorites','favorites'),new Option('Active','active'),
        ...[...categories].sort().map(label=>new Option(label,'category:'+label)));
    if([...filter.options].some(opt=>opt.value===old)) filter.value=old;
    byId('lib-empty').hidden=true;
}
