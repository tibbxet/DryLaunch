/* DryLaunch Relay popup: pair with a DryLaunch server and show live relay status. */
const $ = (id) => document.getElementById(id);
const els = {
  statusPill: $('statusPill'), statusText: $('statusText'),
  pairSection: $('pairSection'), connectedSection: $('connectedSection'),
  serverUrl: $('serverUrl'), pairCode: $('pairCode'), label: $('label'),
  pairBtn: $('pairBtn'), pairBtnText: $('pairBtnText'),
  connTitle: $('connTitle'), connSub: $('connSub'), liveDot: $('liveDot'),
  mServer: $('mServer'), mSession: $('mSession'), mTab: $('mTab'), mSeen: $('mSeen'), mProtocol: $('mProtocol'),
  openBtn: $('openBtn'), reconnectBtn: $('reconnectBtn'), disconnectBtn: $('disconnectBtn'),
  errorBox: $('errorBox'), errorText: $('errorText'),
};

let lastStatus = null;
let busy = false;

function send(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(res || { ok: false, error: 'No response from background worker' });
    });
  });
}

function showError(msg) {
  if (!msg) {
    els.errorBox.classList.add('hidden');
    els.errorText.textContent = '';
    return;
  }
  els.errorText.textContent = msg;
  els.errorBox.classList.remove('hidden');
}

function timeAgo(ts) {
  if (!ts) return '—';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return `${m}m ago`;
}

function setPill(tone, text) {
  els.statusPill.className = 'badge badge-' + tone;
  els.statusText.textContent = text;
}

function render(status) {
  lastStatus = status;
  const paired = Boolean(status.paired);
  const connected = Boolean(status.connected);
  els.pairSection.classList.toggle('hidden', paired);
  els.connectedSection.classList.toggle('hidden', !paired);

  if (!paired) {
    const pairing = status.status === 'pairing';
    setPill(pairing ? 'warn' : 'muted', pairing ? 'Pairing…' : 'Not paired');
    if (status.serverUrl && !els.serverUrl.value) els.serverUrl.value = status.serverUrl;
  } else {
    setPill(connected ? 'ok' : 'bad', connected ? 'Connected' : 'Offline');
    els.connTitle.textContent = status.label ? `Connected · ${status.label}` : 'Connected';
    const tab = status.tabInfo;
    els.connSub.textContent = connected
      ? (tab ? 'Dedicated relay tab is open and waiting for commands.' : 'Preparing the dedicated relay tab…')
      : 'The relay is not running. Click Reconnect.';
    els.liveDot.className = 'dot ' + (connected ? 'on' : 'off');
    els.mServer.textContent = status.serverUrl || '—';
    els.mServer.title = status.serverUrl || '';
    els.mSession.textContent = status.sessionId ? status.sessionId.slice(0, 12) + '…' : '—';
    els.mTab.textContent = tab ? `${tab.title || 'Untitled'}${tab.url ? ' — ' + tab.url : ''}` : 'Not open';
    els.mTab.title = tab ? `${tab.title || ''} ${tab.url || ''}`.trim() : '';
    els.mSeen.textContent = status.lastPollAt ? timeAgo(status.lastPollAt) : 'awaiting first poll';
    els.mProtocol.textContent = `CDP ${status.protocol || '1.3'} · long-poll`;
    els.openBtn.disabled = !status.serverUrl;
  }
  showError(status.lastError || '');
}

async function refresh() {
  const st = await send({ type: 'status' });
  if (st && st.ok !== false) render(st);
  else if (st && st.error) showError(st.error);
}

async function connect() {
  if (busy) return;
  const serverUrl = els.serverUrl.value.trim();
  const code = els.pairCode.value.trim();
  if (!serverUrl) { showError('Enter your DryLaunch server URL, for example http://localhost:8787'); return; }
  if (!code) { showError('Enter the pairing code from DryLaunch Settings → Browser Relay.'); return; }
  busy = true;
  els.pairBtn.disabled = true;
  els.pairBtnText.textContent = 'Connecting…';
  showError('');
  try {
    const res = await send({ type: 'pair', serverUrl, code, label: els.label.value.trim() });
    if (!res.ok) { showError(res.error || 'Pairing failed'); return; }
    els.pairCode.value = '';
    await refresh();
  } finally {
    busy = false;
    els.pairBtn.disabled = false;
    els.pairBtnText.textContent = 'Connect';
  }
}

els.pairBtn.addEventListener('click', () => { void connect(); });
els.pairCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') void connect(); });
els.serverUrl.addEventListener('keydown', (e) => { if (e.key === 'Enter') els.pairCode.focus(); });

els.reconnectBtn.addEventListener('click', async () => {
  els.reconnectBtn.disabled = true;
  try {
    const res = await send({ type: 'resume' });
    if (!res.ok) showError(res.error || 'Could not reconnect');
    await refresh();
  } finally { els.reconnectBtn.disabled = false; }
});

els.disconnectBtn.addEventListener('click', async () => {
  els.disconnectBtn.disabled = true;
  try {
    const res = await send({ type: 'disconnect' });
    if (!res.ok) showError(res.error || 'Could not disconnect');
    await refresh();
  } finally { els.disconnectBtn.disabled = false; }
});

els.openBtn.addEventListener('click', () => {
  const url = lastStatus && lastStatus.serverUrl;
  if (url) chrome.tabs.create({ url });
});

// Keep the service worker warm while the popup is open and refresh status frequently.
setInterval(() => { void send({ type: 'keepalive' }); void refresh(); }, 1500);
void refresh();
