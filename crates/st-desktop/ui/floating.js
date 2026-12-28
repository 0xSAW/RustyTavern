export function floatingSheet(dialog) {
    let drag;
    function move(x,y) {
        const r=dialog.getBoundingClientRect();
        const v=window.visualViewport;
        const left=v?.offsetLeft||0, top=v?.offsetTop||0;
        Object.assign(dialog.style,{
            position:'fixed', margin:'0', right:'auto', bottom:'auto',
            left:Math.max(left,Math.min(x,left+(v?.width||innerWidth)-r.width))+'px',
            top:Math.max(top,Math.min(y,top+(v?.height||innerHeight)-r.height))+'px',
        });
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
    function fit(){
        if(!dialog.style.left) return;
        const r=dialog.getBoundingClientRect();
        move(r.left,r.top);
    }
    const observer=new ResizeObserver(fit);
    observer.observe(dialog);
    window.addEventListener('resize',fit);
    window.visualViewport?.addEventListener('resize',fit);
    dialog.addEventListener('close',()=>{
        observer.disconnect();
        window.removeEventListener('resize',fit);
        window.visualViewport?.removeEventListener('resize',fit);
    },{once:true});
}
