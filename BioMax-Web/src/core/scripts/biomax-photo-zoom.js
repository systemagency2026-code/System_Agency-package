/* PR41: visor con imagen original, zoom táctil y controles; sin reescalado destructivo. */
(() => {
  for (const toolbar of document.querySelectorAll("[data-zoom-for]")) {
    const img = document.getElementById(toolbar.dataset.zoomFor);
    if (!img) continue;
    let scale = 1, startDistance = 0, startScale = 1;
    const indicator = toolbar.querySelector('[data-zoom="reset"]');
    const update = () => { if (indicator) indicator.textContent = `${Math.round(scale * 100)}%`; img.style.transformOrigin = "center center"; img.style.transform = `scale(${scale})`; };
    const reset = () => { scale = 1; update(); };
    const link = toolbar.querySelector('[data-zoom="original"]');
    // Las fotos se almacenan también como data:image/...; los navegadores
    // bloquean abrir esos data: URL directamente en otra pestaña.
    // Crear un blob: temporal conserva los bytes originales de la foto.
    let originalBlobUrl = null;
    const refreshLink = () => {
      if (originalBlobUrl) { URL.revokeObjectURL(originalBlobUrl); originalBlobUrl = null; }
      const source = img.currentSrc || img.src || "";
      if (link) {
        link.removeAttribute("href");
        if (source.startsWith("data:image/")) {
          try {
            const comma = source.indexOf(",");
            const meta = source.slice(5, comma);
            const mime = meta.split(";")[0] || "image/jpeg";
            const payload = source.slice(comma + 1);
            const binary = meta.includes(";base64") ? atob(payload) : decodeURIComponent(payload);
            const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
            originalBlobUrl = URL.createObjectURL(new Blob([bytes], {type: mime}));
            link.href = originalBlobUrl;
          } catch (error) { console.warn("No se pudo preparar la foto original", error); }
        } else if (source && !source.startsWith("data:")) {
          link.href = source;
        }
      }
      reset();
    };
    img.addEventListener("load", refreshLink);
    toolbar.addEventListener("click", ev => {
      const btn = ev.target.closest("[data-zoom]"); if (!btn || btn.tagName === "A") return;
      if (btn.dataset.zoom === "reset") reset();
      else { scale = Math.max(1, Math.min(8, scale * (btn.dataset.zoom === "in" ? 1.5 : 1/1.5))); update(); }
    });
    const distance = e => Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);
    img.addEventListener("touchstart", e => {if(e.touches.length===2){startDistance=distance(e);startScale=scale;}}, {passive:true});
    img.addEventListener("touchmove", e => {if(e.touches.length===2 && startDistance){scale=Math.max(1,Math.min(8,startScale*distance(e)/startDistance));update();e.preventDefault();}}, {passive:false});
    img.addEventListener("touchend", e => {if(e.touches.length<2)startDistance=0;}, {passive:true});
    img.addEventListener("wheel", e => {if(!e.ctrlKey)return;e.preventDefault();scale=Math.max(1,Math.min(8,scale*(e.deltaY<0?1.15:1/1.15)));update();}, {passive:false});
    new MutationObserver(refreshLink).observe(img,{attributes:true,attributeFilter:["src"]});
    refreshLink();
  }
})();
