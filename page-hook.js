// Runs in the page's own JS world (MAIN) so it can intercept <video>/<audio> and Web Audio.
// The page keeps seeing the volume it set itself; the real output is multiplied by `factor`.
(() => {
  if (window.__tabVolHookInstalled) return;
  window.__tabVolHookInstalled = true;

  let factor = 1;
  let origMES = null;
  let _autoCtx = null;

  // Apply cached volume immediately (before the async message round-trip)
  try {
    const cached = sessionStorage.getItem('__tabvol__');
    if (cached !== null) factor = Math.min(3, Math.max(0, Number(cached)));
  } catch (_) {}

  // ---------- <video> / <audio> ----------
  const volDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
  const intended = new WeakMap();   // element -> volume the page wants (0..1)
  const routed = new WeakSet();     // elements piped into Web Audio (gain handled there)
  const tracked = new Set();        // WeakRefs to every element we've seen (incl. new Audio())

  function track(el) {
    if (!intended.has(el)) {
      intended.set(el, volDesc.get.call(el));
      tracked.add(new WeakRef(el));
    }
  }

  function applyTo(el) {
    track(el);
    // Auto-route through Web Audio when boosting above 100% so GainNode can amplify
    if (!routed.has(el) && factor > 1 && origMES) {
      try {
        if (!_autoCtx) _autoCtx = new AudioContext();
        const src = origMES.call(_autoCtx, el);
        routed.add(el);
        origConnect.call(src, masterGain(_autoCtx));
      } catch (_) {}
    }
    const f = routed.has(el) ? 1 : factor;
    try { volDesc.set.call(el, Math.min(1, Math.max(0, intended.get(el) * f))); } catch (_) {}
  }

  Object.defineProperty(HTMLMediaElement.prototype, 'volume', {
    configurable: true,
    enumerable: volDesc.enumerable,
    get() {
      track(this);
      return intended.get(this);
    },
    set(v) {
      const n = Number(v);
      if (!(n >= 0 && n <= 1)) return volDesc.set.call(this, v); // let native throw
      track(this);
      intended.set(this, n);
      applyTo(this);
    }
  });

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    applyTo(this);
    return origPlay.apply(this, args);
  };

  // Autoplay elements never call play() from JS
  document.addEventListener('play', (e) => {
    if (e.target instanceof HTMLMediaElement) applyTo(e.target);
  }, true);
  document.addEventListener('loadedmetadata', (e) => {
    if (e.target instanceof HTMLMediaElement) applyTo(e.target);
  }, true);

  // ---------- Web Audio (games, some players) ----------
  const ctxGain = new WeakMap(); // AudioContext -> master GainNode
  const ctxRefs = new Set();
  const origConnect = AudioNode.prototype.connect;
  const origDisconnect = AudioNode.prototype.disconnect;

  function masterGain(ctx) {
    let g = ctxGain.get(ctx);
    if (!g) {
      g = ctx.createGain();
      g.gain.value = factor;
      origConnect.call(g, ctx.destination);
      ctxGain.set(ctx, g);
      ctxRefs.add(new WeakRef(ctx));
    }
    return g;
  }

  function isLiveDestination(node) {
    return node instanceof AudioDestinationNode &&
      typeof AudioContext !== 'undefined' && node.context instanceof AudioContext;
  }

  AudioNode.prototype.connect = function (dest, ...rest) {
    if (isLiveDestination(dest)) {
      try {
        origConnect.call(this, masterGain(dest.context), ...rest);
        return dest;
      } catch (_) { /* fall through to native behaviour */ }
    }
    return origConnect.call(this, dest, ...rest);
  };

  AudioNode.prototype.disconnect = function (dest, ...rest) {
    if (isLiveDestination(dest) && ctxGain.has(dest.context)) {
      return origDisconnect.call(this, ctxGain.get(dest.context), ...rest);
    }
    return origDisconnect.apply(this, arguments);
  };

  if (typeof AudioContext !== 'undefined') {
    origMES = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (el) {
      routed.add(el);
      applyTo(el);
      return origMES.call(this, el);
    };
  }

  // ---------- apply new factor everywhere ----------
  function applyAll() {
    document.querySelectorAll('video, audio').forEach(applyTo);
    for (const ref of tracked) {
      const el = ref.deref();
      if (el) applyTo(el); else tracked.delete(ref);
    }
    for (const ref of ctxRefs) {
      const ctx = ref.deref();
      if (!ctx) { ctxRefs.delete(ref); continue; }
      const g = ctxGain.get(ctx);
      try { g.gain.setTargetAtTime(factor, ctx.currentTime, 0.015); } catch (_) { g.gain.value = factor; }
    }
  }

  // Messages from the isolated content script
  document.addEventListener('tabvol:set', (e) => {
    const v = Number(e.detail);
    if (!(v >= 0 && v <= 3)) return;
    factor = v;
    applyAll();
    // Re-apply for lazy-loaded players / iframes that initialise after the event
    setTimeout(applyAll, 800);
    setTimeout(applyAll, 3000);
  });
})();
