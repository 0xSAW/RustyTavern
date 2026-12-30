// Only filenames live in preferences. Never rename or rewrite a conversation to move it.
export function orderedForks(rows, saved = []) {
    const rank = new Map(saved.map((file, index) => [file, index]));
    return [...rows].sort((a,b) => (rank.get(a.file_name) ?? Infinity) - (rank.get(b.file_name) ?? Infinity));
}

export function mergeOrder(saved, visible) {
    // Reserve the slots of archived sessions so restoring them keeps their place.
    const active = new Set(visible);
    let next = 0;
    return saved.map(file => active.has(file) ? visible[next++] : file).concat(visible.slice(next));
}

export function bindForkOrder(list, rows, key, {getPrefs, saveUiState, showToast}) {
    if (!list || rows.length < 2) return;
    const nodes = [...list.children].filter(node => node.matches('div'));
    if (nodes.length !== rows.length) return;
    const files = new Map(nodes.map((node,i) => [node, rows[i].file_name]));
    const current = () => [...list.children].filter(node => files.has(node));
    let drag, frame, saving = false;
    const restore = before => before.forEach(node => list.append(node));

    async function save(before) {
        const after = current();
        const prefs = getPrefs();
        if (!list.isConnected || after.every((node,i) => node === before[i])) return;
        const orders = prefs.fork_order ??= {};
        const previous = orders[key];
        orders[key] = mergeOrder(previous || [], after.map(node => files.get(node)));
        saving = true;
        try {
            await saveUiState();
        } catch {
            if (previous) orders[key] = previous;
            else delete orders[key];
            restore(before);
            showToast('Could not save chat order', true);
        } finally { saving = false; }
    }

    function position() {
        const {row, y, offset} = drag;
        const top = y - offset;
        const center = top + row.offsetHeight / 2;
        const next = current().find(other => {
            if (other === row) return false;
            const r = other.getBoundingClientRect();
            return center < r.top + r.height / 2;
        });
        if (row.nextElementSibling !== (next || null)) list.insertBefore(row, next || null);
        row.style.transform = '';
        row.style.transform = 'translateY(' + (top - row.getBoundingClientRect().top) + 'px)';
    }

    function scroll() {
        if (!drag || !list.isConnected) return;
        const box = drag.scroller.getBoundingClientRect();
        const step = drag.y < box.top + 38 ? -12 : drag.y > box.bottom - 38 ? 12 : 0;
        if (step) {
            drag.scroller.scrollTop += step;
            position();
        }
        frame = requestAnimationFrame(scroll);
    }

    function finish(cancel) {
        const {row, id, before, grip} = drag;
        drag = null;
        cancelAnimationFrame(frame);
        row.style.transform = '';
        row.classList.remove('rt-fork-moving');
        if (list.hasPointerCapture(id)) list.releasePointerCapture(id);
        if (cancel) restore(before);
        else save(before);
        grip.focus({preventScroll:true});
    }

    nodes.forEach((row,i) => {
        const grip = document.createElement('button');
        grip.type = 'button';
        grip.className = 'rt-fork-grip';
        grip.title = 'Drag to reorder · ↑ ↓';
        grip.setAttribute('aria-label', 'Reorder ' + (rows[i].title || rows[i].file_name));
        grip.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown');
        grip.innerHTML = '<svg viewBox="0 0 18 24" width="18" height="24" fill="currentColor" aria-hidden="true">' +
            [6,12,18].map(y => '<circle cx="6" cy="'+y+'" r="1.4"/><circle cx="12" cy="'+y+'" r="1.4"/>').join('') + '</svg>';
        row.prepend(grip);
        grip.onclick = e => e.stopPropagation();
        grip.onkeydown = e => {
            if (saving || drag || !['ArrowUp','ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            const before = current();
            const down = e.key === 'ArrowDown';
            const target = before[before.indexOf(row) + (down ? 1 : -1)];
            if (!target) return;
            list.insertBefore(row, down ? target.nextSibling : target);
            grip.focus();
            save(before);
        };
        row.addEventListener('pointerdown', e => {
            if (saving || drag || !e.isPrimary || e.button !== 0) return;
            if (!grip.contains(e.target) && (e.pointerType !== 'mouse' || e.target.closest('button,input,a,summary,[role="button"]'))) return;
            e.preventDefault();
            let scroller = list;
            while (scroller.parentElement && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
            list.tabIndex = -1;
            list.focus({preventScroll:true});
            list.setPointerCapture(e.pointerId);
            drag = {row, grip, scroller, id:e.pointerId, before:current(), y:e.clientY, offset:e.clientY-row.getBoundingClientRect().top};
            row.classList.add('rt-fork-moving');
            frame = requestAnimationFrame(scroll);
        });
    });
    list.onpointermove = e => {
        if (drag?.id === e.pointerId) { drag.y = e.clientY; position(); }
    };
    list.onpointerup = e => {
        if (drag?.id === e.pointerId) { drag.y = e.clientY; position(); finish(false); }
    };
    list.onpointercancel = list.onlostpointercapture = e => {
        if (drag?.id === e.pointerId) finish(true);
    };
    list.onkeydown = e => {
        if (drag && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(true); }
    };
}
