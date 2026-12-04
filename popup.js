(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { host, volume } = await chrome.runtime.sendMessage({ type: 'getForTab', tabId: tab.id });
  const site = document.getElementById('site');
  const r = document.getElementById('r');
  const p = document.getElementById('p');

  if (!host) {
    site.textContent = 'Volume cannot be controlled on this page.';
    site.className = 'site na';
    document.getElementById('row').style.display = 'none';
    return;
  }

  site.textContent = host;
  r.value = Math.round(volume * 100);
  p.textContent = r.value + '%';

  const send = (save) => {
    p.textContent = r.value + '%';
    chrome.runtime.sendMessage({ type: 'set', host, volume: Number(r.value) / 100, save });
  };
  r.addEventListener('input', () => send(false));
  r.addEventListener('change', () => send(true));
})();
