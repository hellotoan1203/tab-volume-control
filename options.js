const list = document.getElementById('list');

async function load() {
  return (await chrome.storage.local.get('volumes')).volumes || {};
}
async function save(volumes) {
  await chrome.storage.local.set({ volumes });
  await chrome.runtime.sendMessage({ type: 'reloadAll' });
  render();
}

async function render() {
  const volumes = await load();
  const hosts = Object.keys(volumes).sort();
  list.innerHTML = '';
  if (!hosts.length) {
    list.innerHTML = '<tr><td colspan="3" class="muted">No websites saved yet.</td></tr>';
    return;
  }
  for (const h of hosts) {
    const tr = document.createElement('tr');
    const tdH = document.createElement('td'); tdH.textContent = h;
    const tdV = document.createElement('td'); tdV.className = 'v';
    tdV.textContent = Math.round(volumes[h] * 100) + '%';
    const tdB = document.createElement('td');
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.onclick = async () => { const v = await load(); delete v[h]; save(v); };
    tdB.appendChild(del);
    tr.append(tdH, tdV, tdB);
    list.appendChild(tr);
  }
}

document.getElementById('export').onclick = async () => {
  const data = JSON.stringify({ version: 1, volumes: await load() }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'tab-volume-backup.json'; a.click();
  URL.revokeObjectURL(url);
};

const file = document.getElementById('file');
document.getElementById('importBtn').onclick = () => file.click();
file.onchange = async () => {
  try {
    const json = JSON.parse(await file.files[0].text());
    const incoming = json.volumes || json;
    const clean = {};
    for (const [h, v] of Object.entries(incoming)) {
      const n = Number(v);
      if (typeof h === 'string' && n >= 0 && n <= 3) clean[h] = n;
    }
    await save({ ...(await load()), ...clean });
    alert(`Imported ${Object.keys(clean).length} website(s).`);
  } catch (e) {
    alert('Invalid file: ' + e.message);
  }
  file.value = '';
};

document.getElementById('clear').onclick = async () => {
  if (confirm('Delete all saved volume settings?')) save({});
};

render();
