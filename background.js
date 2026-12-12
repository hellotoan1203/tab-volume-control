// Source of truth: chrome.storage.local -> { volumes: { "youtube.com": 0.3, ... } }
// chrome.storage.local is stored on disk in the Chrome profile, so it survives restarts.

const MENU_ID = 'tabvol-slider';

// ---------- root domain ("www.youtube.com", "music.youtube.com" -> "youtube.com") ----------

// Second-level labels used under country TLDs: news.zing.com.vn -> zing.com.vn, bbc.co.uk -> bbc.co.uk
const CC_SECOND_LEVEL = new Set([
  'com', 'net', 'org', 'edu', 'gov', 'co', 'ac', 'info', 'biz', 'name', 'mil', 'int',
  'ne', 'or', 'go', 'gob', 'nic', 'ltd', 'plc', 'me', 'sch', 'nom', 'health', 'pro'
]);

// Shared hosting where each subdomain belongs to a different owner -> keep one level more
const SHARED_SUFFIXES = [
  'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev',
  'web.app', 'firebaseapp.com', 'herokuapp.com', 'blogspot.com', 'azurewebsites.net',
  'cloudfront.net', 'onrender.com', 'glitch.me', 'repl.co', 'wordpress.com', 'tumblr.com'
];

function rootDomain(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  // IPs, localhost, single-label intranet names: keep as is
  if (/^[\d.]+$/.test(h) || h.includes(':') || !h.includes('.')) return h;

  const labels = h.split('.');
  for (const s of SHARED_SUFFIXES) {
    if (h === s) return h;
    if (h.endsWith('.' + s)) return labels.slice(-(s.split('.').length + 1)).join('.');
  }
  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];
  if (labels.length >= 3 && tld.length === 2 && CC_SECOND_LEVEL.has(sld)) {
    return labels.slice(-3).join('.');
  }
  return labels.slice(-2).join('.');
}

function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return 'file';
    return /^https?:$/.test(u.protocol) && u.hostname ? rootDomain(u.hostname) : null;
  } catch { return null; }
}

// One-time migration: old keys saved per full hostname -> merge into root domain
async function migrateKeys() {
  const volumes = await getVolumes();
  const merged = {};
  for (const [h, v] of Object.entries(volumes)) {
    const r = h === 'file' ? h : rootDomain(h);
    // if several subdomains collapse into one, keep the quietest
    merged[r] = r in merged ? Math.min(merged[r], v) : v;
  }
  await chrome.storage.local.set({ volumes: merged });
  await trySyncSave(merged);
}

const SYNC_DOMAIN_LIMIT = 100;

async function trySyncSave(volumes) {
  try {
    const keys = Object.keys(volumes);
    const syncVols = keys.length <= SYNC_DOMAIN_LIMIT
      ? volumes
      : Object.fromEntries(keys.slice(0, SYNC_DOMAIN_LIMIT).map(k => [k, volumes[k]]));
    await chrome.storage.sync.set({ volumes: syncVols });
  } catch (_) {}
}

async function getVolumes() {
  const { volumes: syncVols } = await chrome.storage.sync.get('volumes');
  if (syncVols && Object.keys(syncVols).length > 0) return syncVols;
  const { volumes: localVols = {} } = await chrome.storage.local.get('volumes');
  return localVols;
}

async function getVolume(host) {
  if (!host) return 1;
  const volumes = await getVolumes();
  return typeof volumes[host] === 'number' ? volumes[host] : 1;
}

async function saveVolume(host, v) {
  if (!host) return;
  const volumes = await getVolumes();
  if (v === 1) delete volumes[host]; else volumes[host] = v;
  await chrome.storage.local.set({ volumes });
  await trySyncSave(volumes);
}

function setBadge(tabId, v) {
  chrome.action.setBadgeText({ tabId, text: v === 1 ? '' : String(Math.round(v * 100)) });
  chrome.action.setBadgeBackgroundColor({ tabId, color: v === 0 ? '#c0392b' : '#3b6fd8' });
}

// Set badge whenever a tab navigates to a new URL (fixes badge not showing on new tabs)
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url) return;
  const host = hostOf(changeInfo.url);
  if (!host) return;
  const v = await getVolume(host);
  setBadge(tabId, v);
});

// Push a volume to every frame of every open tab on that site
async function broadcast(host, v) {
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (hostOf(t.url) !== host) continue;
    try {
      await chrome.tabs.sendMessage(t.id, { type: 'apply', volume: v });
    } catch {
      try { await ensureInjected(t.id); await chrome.tabs.sendMessage(t.id, { type: 'apply', volume: v }); } catch (_) {}
    }
    setBadge(t.id, v);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  migrateKeys();
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id: MENU_ID,
    title: '🔊 Tab volume…',
    contexts: ['all']
  }));
});

// Tabs opened before the extension was installed have no content script yet
async function ensureInjected(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, files: ['page-hook.js'], world: 'MAIN'
  });
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, files: ['content.js']
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  const host = hostOf(tab.url);
  if (!host) return;
  const volume = await getVolume(host);
  const msg = { type: 'showSlider', volume, host };
  try {
    await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });
  } catch {
    try {
      await ensureInjected(tab.id);
      await chrome.tabs.sendMessage(tab.id, { type: 'apply', volume });
      await chrome.tabs.sendMessage(tab.id, msg, { frameId: 0 });
    } catch (e) { console.warn('Cannot open slider on this page:', e); }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === 'get') {
      // Key by the TOP-level site, so iframes (e.g. YouTube embeds) follow the page they're on
      const host = hostOf(sender.tab?.url);
      const volume = await getVolume(host);
      if (msg.isTop && sender.tab) setBadge(sender.tab.id, volume);
      sendResponse({ volume, host });
    } else if (msg.type === 'getForTab') {
      const tab = await chrome.tabs.get(msg.tabId);
      const host = hostOf(tab.url);
      sendResponse({ host, volume: await getVolume(host) });
    } else if (msg.type === 'set') {
      const v = Math.min(3, Math.max(0, Number(msg.volume)));
      await broadcast(msg.host, v);
      if (msg.save) await saveVolume(msg.host, v);
      sendResponse({ ok: true });
    } else if (msg.type === 'reloadAll') {
      // After import / delete in the options page (imported keys may be full hostnames)
      await migrateKeys();
      const volumes = await getVolumes();
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        const h = hostOf(t.url);
        if (!h) continue;
        const v = typeof volumes[h] === 'number' ? volumes[h] : 1;
        chrome.tabs.sendMessage(t.id, { type: 'apply', volume: v }).catch(() => {});
        setBadge(t.id, v);
      }
      sendResponse({ ok: true });
    }
  })();
  return true; // async response
});
