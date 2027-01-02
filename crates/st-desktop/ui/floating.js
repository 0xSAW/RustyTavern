export function floatingSheet(dialog) {
    let drag;
    function move(x,y) {
        Object.assign(dialog.style,{position:'fixed', margin:'0', right:'auto', bottom:'auto'});
        positionWindow(dialog,x,y);
    }
    dialog.addEventListener('pointerdown', e=>{
        if(!e.isPrimary || e.button!==0 || !e.target.closest('h3')) return;
        const r=dialog.getBoundingClientRect();
        drag=[e.clientX-r.left,e.clientY-r.top];
        dialog.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    dialog.addEventListener('pointermove',e=>{
        if(drag && dialog.hasPointerCapture(e.pointerId)) move(e.clientX-drag[0],e.clientY-drag[1]);
    });
    dialog.addEventListener('lostpointercapture',()=>{drag=null;});
    dialog.addEventListener('close',()=>forgetWindow(dialog),{once:true});
}
// Viewport coordinates are CSS pixels, including after zoom or a soft keyboard resize.
export function fitPosition(x, y, width, height, view, gap = 8) {
    function axis(value, size, origin, extent) {
        const room = Math.max(0, extent - size);
        const inset = Math.min(gap, room / 2);
        return Math.max(origin + inset, Math.min(value, origin + room - inset));
    }
    return [axis(x, width, view.offsetLeft || 0, view.width),
            axis(y, height, view.offsetTop || 0, view.height)];
}

export function placeFloating(element, x, y) {
    const view = window.visualViewport || { width: innerWidth, height: innerHeight };
    const style = window.getComputedStyle(element);
    const leftInset = parseFloat(style.getPropertyValue('--nav-left')) || 0;
    const rightInset = parseFloat(style.getPropertyValue('--nav-right')) || 0;
    const workspace = {
        offsetLeft: (view.offsetLeft || 0) + leftInset,
        offsetTop: view.offsetTop,
        width: view.width - leftInset - rightInset,
        height: view.height,
    };
    const [left, top] = fitPosition(x, y, element.offsetWidth, element.offsetHeight, workspace);
    element.style.setProperty('left', Math.round(left) + 'px', 'important');
    element.style.setProperty('top', Math.round(top) + 'px', 'important');
}

// Keep the preferred position intact when temporarily fitting a smaller display.
const preferred = new Map();
let observer;
export function refitWindows() {
    for (const [node, point] of preferred) {
        if (node.offsetWidth) placeFloating(node, ...point);
    }
}
export function positionWindow(element, x, y) {
    if (!observer) {
        const fit = node => {
            const point = preferred.get(node);
            if (!point || !node.offsetWidth) return;
            placeFloating(node, ...point);
        };
        observer = new ResizeObserver(entries => entries.forEach(entry => fit(entry.target)));
        let frame;
        function resize() {
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                refitWindows();
            });
        }
        window.addEventListener('resize', resize);
        window.visualViewport?.addEventListener('resize', resize);
        window.visualViewport?.addEventListener('scroll', resize);
    }
    if (!preferred.has(element)) observer.observe(element);
    preferred.set(element, [x, y]);
    placeFloating(element, x, y);
}

export function forgetWindow(element) {
    if (preferred.delete(element)) observer.unobserve(element);
    element.style.removeProperty('left');
    element.style.removeProperty('top');
}
