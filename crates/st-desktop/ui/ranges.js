// The range is the canonical control. Both entry methods use its native bounds
// and existing input/change handlers, including live preview and persistence.
export function syncRange(range) {
    const number = document.getElementById(range.id + '-number');
    if (!number) return;
    const fraction = (range.valueAsNumber - Number(range.min)) / (range.max - range.min);
    range.style.setProperty('--fill', fraction * 100 + '%');
    number.value = range.value;
    range.setAttribute('aria-valuetext', range.value + number.nextElementSibling.textContent);
}

export function bindRanges(panel) {
    for (const range of panel.querySelectorAll('.rt-setting-range input[type=range]')) {
        const number = document.getElementById(range.id + '-number');
        for (const key of ['min', 'max', 'step']) number[key] = range[key];
        syncRange(range);
        range.addEventListener('input', () => syncRange(range));
        number.addEventListener('change', () => {
            if (!Number.isFinite(number.valueAsNumber)) return syncRange(range);
            range.value = number.value;
            range.dispatchEvent(new Event('input', {bubbles:true}));
            range.dispatchEvent(new Event('change', {bubbles:true}));
        });
        number.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                syncRange(range);
            }
            if (e.key === 'Enter') {
                e.preventDefault();
                number.blur();
            }
        }, true);
    }
}
