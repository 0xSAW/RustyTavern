import {floatingSheet} from './floating.js';
import {ask, glyph} from './actions.js';
import {thumbnail} from './model-identity.js';

export function compactCard(invoke, card) {
    return invoke('compact_side_character', {name:card.name.trim(), description:card.description.trim()});
}

export function bindSideCharacters(state, invoke, key, busy, toast) {
    const trigger = document.getElementById('rt-side-characters');
    trigger.querySelector('.rt-fork-icon').innerHTML = glyph('user');
    trigger.onclick = () => {
        if (!state.activeChatFile || !state.transcript || busy()) return toast('Open an idle chat first.');
        const owner = key();
        const target = {characterFile:state.activeChar?.file_name ?? null,
            groupId:state.activeGroup?.id ?? null, chatFile:state.activeChatFile};
        let expected = state.transcript.header.chat_metadata?.side_characters ?? [];
        const dialog = document.createElement('dialog');
        dialog.className = 'rt-sheet rt-cast';
        dialog.setAttribute('aria-label','Side Characters');
        const $ = selector => dialog.querySelector(selector);
        const button = (label, action, primary=false) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = primary ? 'ccm-btn-primary' : 'ccm-btn-secondary';
            b.textContent = label;
            b.onclick = action;
            return b;
        };
        let working = false;
        async function task(label, action) {
            if (working) return;
            const status = $('[role=status]');
            if (busy() || key() !== owner) {
                status.textContent = 'Chat changed or busy. Reopen this panel.';
                return;
            }
            working = true;
            status.textContent = label;
            $('section').inert = true;
            $('footer').inert = true;
            try {
                await action();
                status.textContent = '';
            } catch (error) {
                status.textContent = String(error);
            } finally {
                working = false;
                $('section').inert = false;
                $('footer').inert = false;
            }
        }
        function save(cards) {
            return task('Saving…', async () => {
                await invoke('save_side_characters',{...target,expected,cards});
                if (key() !== owner) return dialog.close();
                const metadata = state.transcript.header.chat_metadata ??= {};
                if (cards.length) metadata.side_characters = cards;
                else delete metadata.side_characters;
                expected = cards;
                list();
            });
        }
        function list() {
            dialog.innerHTML = '<h3>Side Characters</h3><section></section><p role="status"></p><footer></footer>';
            if (!expected.length) $('section').innerHTML = '<p>Keep a private cast for this chat. New branches inherit a copy.</p>';
            expected.forEach((card,index) => {
                const row = button('',()=>edit(index));
                row.className = 'rt-cast-row';
                if (card.photo?.startsWith('data:image/jpeg;base64,')) {
                    const img = document.createElement('img');
                    img.src = card.photo;
                    img.alt = '';
                    row.append(img);
                }
                const text = document.createElement('span');
                const name = document.createElement('strong');
                const desc = document.createElement('small');
                name.textContent = card.name;
                desc.textContent = card.description;
                text.append(name,desc);
                row.append(text);
                $('section').append(row);
            });
            $('footer').append(button('Close',()=>dialog.close()), button('Add character',()=>edit(-1),true));
        }
        function edit(index) {
            const original = expected[index] ?? {name:'',description:'',photo:null};
            let photo = original.photo ?? null;
            dialog.innerHTML = `<h3>Side Characters</h3><section>
                <div class="rt-cast-name"><input class="ccm-field-input" placeholder="Character name" aria-label="Character name">
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden>
                <button class="ccm-ibtn" data-photo title="Add photo" aria-label="Add photo"></button>
                <button class="ccm-ibtn" data-remove title="Remove photo" aria-label="Remove photo" hidden>×</button></div>
                <textarea class="ccm-field-input" rows="8" placeholder="Description" aria-label="Description"></textarea>
                <aside hidden><h4>Preview</h4><textarea class="ccm-field-input" rows="7" aria-label="Compacted description"></textarea></aside>
                </section><p role="status" aria-live="polite"></p><footer></footer>`;
            const name = $('input'), description = $('textarea'), picker = $('[type=file]');
            const image = $('[data-photo]'), remove = $('[data-remove]'), preview = $('aside textarea');
            name.value = original.name;
            description.value = original.description;
            const card = () => ({name:name.value.trim(),description:description.value.trim(),photo});
            const valid = () => {
                const missing = !name.value.trim() ? name : !description.value.trim() ? description : null;
                if (missing) { missing.focus(); $('[role=status]').textContent = 'Enter a name and description.'; }
                return !missing;
            };
            function paint() {
                remove.hidden = !photo;
                image.title = photo ? 'Change photo' : 'Add photo';
                image.setAttribute('aria-label',image.title);
                image.innerHTML = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>';
                if (photo?.startsWith('data:image/jpeg;base64,')) {
                    const img = document.createElement('img');
                    img.alt = '';
                    img.src = photo;
                    image.replaceChildren(img);
                }
            }
            paint();
            image.onclick = ()=>picker.click();
            remove.onclick = ()=>{photo=null;paint();};
            picker.onchange = ()=>{
                const file = picker.files[0];
                picker.value = '';
                if (file) task('Preparing photo…',async()=>{photo=await thumbnail(file,192,'image/jpeg');paint();});
            };
            function actions() {
                $('aside').hidden = true;
                description.hidden = false;
                $('.rt-cast-name').inert = false;
                $('footer').replaceChildren();
                if (index >= 0) $('footer').append(button('Delete',async()=>{
                    if (await ask('Delete this side character?', 'Delete') !== null)
                        save(expected.filter((_,i)=>i!==index));
                }));
                $('footer').append(button('Compact',async()=>{
                    if (!valid()) return;
                    const source = card();
                    if (await ask('Send only the name and description of '+source.name+' to '+state.settings.model+'?', 'Compact') === null) return;
                    await task('Compacting '+source.name+'…',async()=>{
                        preview.value = await compactCard(invoke, source);
                        description.hidden = true;
                        $('.rt-cast-name').inert = true;
                        $('aside').hidden = false;
                        $('footer').replaceChildren(button('Back',actions),button('Use description',()=>{
                            if (!preview.value.trim()) return;
                            description.value = preview.value;
                            actions();
                        },true));
                    });
                }),button('Cancel',list),button('Save',()=>{
                    if (!valid()) return;
                    const cards = [...expected];
                    cards[index < 0 ? cards.length : index] = card();
                    save(cards);
                },true));
            }
            actions();
            name.focus();
        }
        dialog.oncancel = e=>{if(working)e.preventDefault();};
        dialog.onclose = ()=>dialog.remove();
        list();
        document.body.append(dialog);
        dialog.showModal(); floatingSheet(dialog);
    };
}
