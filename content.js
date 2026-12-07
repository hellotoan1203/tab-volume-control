// Isolated-world content script: talks to the background, draws the floating slider.
(() => {
  if (window.__tabVolContentInstalled) return;
  window.__tabVolContentInstalled = true;

  const isTop = window === window.top;
  let lastPos = null;

  function applyToPage(v) {
    document.dispatchEvent(new CustomEvent('tabvol:set', { detail: v }));
  }

  // Load saved volume for this site as soon as the page starts (with retry)
  function fetchAndApply(retries) {
    chrome.runtime.sendMessage({ type: 'get', isTop }, (res) => {
      if (chrome.runtime.lastError) {
        if (retries > 0) setTimeout(() => fetchAndApply(retries - 1), 150);
        return;
      }
      if (res && typeof res.volume === 'number') {
        try { sessionStorage.setItem('__tabvol__', String(res.volume)); } catch (_) {}
        applyToPage(res.volume);
      }
    });
  }
  fetchAndApply(3);

  if (isTop) {
    document.addEventListener('contextmenu', (e) => {
      lastPos = { x: e.clientX, y: e.clientY };
    }, true);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'apply') applyToPage(msg.volume);
    if (msg.type === 'showSlider' && isTop) showSlider(msg.volume, msg.host);
  });

  // ---------- floating slider ----------
  let host = null;

  function closeSlider() {
    if (host) { host.remove(); host = null; }
    document.removeEventListener('mousedown', outsideClick, true);
    document.removeEventListener('keydown', onKey, true);
  }
  function outsideClick(e) { if (host && !e.composedPath().includes(host)) closeSlider(); }
  function onKey(e) { if (e.key === 'Escape') closeSlider(); }

  function showSlider(volume, siteHost) {
    closeSlider();
    host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });

    const W = 260, H = 112;
    const pos = lastPos || { x: window.innerWidth - W - 16, y: 16 };
    host.style.left = Math.max(8, Math.min(pos.x, window.innerWidth - W - 8)) + 'px';
    host.style.top = Math.max(8, Math.min(pos.y, window.innerHeight - H - 8)) + 'px';

    root.innerHTML = `
      <style>
        .box{width:${W}px;box-sizing:border-box;padding:12px 14px;border-radius:12px;
          background:#1f2125;color:#eee;font:13px/1.3 system-ui,sans-serif;
          box-shadow:0 8px 28px rgba(0,0,0,.35);}
        .top{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
        .site{opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:170px}
        .x{cursor:pointer;opacity:.6;border:0;background:none;color:inherit;font-size:16px}
        .row{display:flex;align-items:center;gap:10px}
        input{flex:1;accent-color:#5b9cff;cursor:pointer}
        .pct{width:42px;text-align:right;font-variant-numeric:tabular-nums;font-weight:600}
        .btns{display:flex;gap:6px;margin-top:10px}
        button.b{flex:1;padding:5px 0;border-radius:7px;border:1px solid #3a3d44;
          background:#2a2d33;color:#eee;cursor:pointer;font:12px system-ui,sans-serif}
        button.b:hover{background:#34383f}
      </style>
      <div class="box">
        <div class="top"><span class="site"></span><button class="x" title="Close">✕</button></div>
        <div class="row">
          <span>🔊</span>
          <input type="range" min="0" max="300" step="1">
          <span class="pct"></span>
        </div>
        <div class="btns">
          <button class="b" data-v="0">Mute</button>
          <button class="b" data-v="100">100%</button>
          <button class="b" data-v="200">200%</button>
        </div>
      </div>`;

    const range = root.querySelector('input');
    const pct = root.querySelector('.pct');
    root.querySelector('.site').textContent = siteHost || location.hostname;
    range.value = Math.round(volume * 100);
    pct.textContent = range.value + '%';

    const send = (save) => {
      const v = Number(range.value) / 100;
      pct.textContent = range.value + '%';
      applyToPage(v);
      chrome.runtime.sendMessage({ type: 'set', host: siteHost, volume: v, save });
    };

    range.addEventListener('input', () => send(false));
    range.addEventListener('change', () => send(true));
    range.addEventListener('wheel', (e) => {
      e.preventDefault();
      range.value = Number(range.value) + (e.deltaY < 0 ? 5 : -5);
      send(true);
    }, { passive: false });
    root.querySelectorAll('button.b').forEach((b) =>
      b.addEventListener('click', () => { range.value = b.dataset.v; send(true); }));
    root.querySelector('.x').addEventListener('click', closeSlider);

    (document.body || document.documentElement).appendChild(host);
    range.focus();
    document.addEventListener('mousedown', outsideClick, true);
    document.addEventListener('keydown', onKey, true);
  }
})();
