import { MSG, STORAGE_KEYS } from '../shared/constants.js';

const $ = (id) => document.getElementById(id);

function fmtTime(ts) {
  if (!ts) return 'Never synced';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

function renderRooms(roomRows) {
  const host = $('roomTables');
  const meta = $('roomMeta');
  host.innerHTML = '';
  if (!Array.isArray(roomRows) || !roomRows.length) {
    meta.textContent = 'No room rows yet';
    host.innerHTML =
      '<p class="hint" style="padding:12px;color:var(--muted)">Open an EZReports tab or tune selectors in Options.</p>';
    return;
  }
  meta.textContent = `${roomRows.length} room(s)`;
  for (const block of roomRows) {
    const wrap = document.createElement('div');
    wrap.className = 'room-block';
    const h = document.createElement('h3');
    h.textContent = block.room;
    wrap.appendChild(h);
    const table = document.createElement('table');
    table.innerHTML = `
      <thead><tr><th>Status</th><th>ID</th><th>Name</th><th>Note</th></tr></thead>
      <tbody></tbody>`;
    const tb = table.querySelector('tbody');
    for (const s of block.students || []) {
      const tr = document.createElement('tr');
      tr.dataset.status = s.status || 'ok';
      tr.innerHTML = `
        <td><span class="status-dot">${labelStatus(s.status)}</span></td>
        <td>${escapeHtml(s.id)}</td>
        <td>${escapeHtml(s.name || '—')}</td>
        <td>${escapeHtml(s.note || '')}</td>`;
      tb.appendChild(tr);
    }
    wrap.appendChild(table);
    host.appendChild(wrap);
  }
}

function labelStatus(st) {
  if (st === 'bad') return 'Red';
  if (st === 'warn') return 'Yellow';
  return 'Green';
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderActions(actions, dryRun) {
  const ul = $('actionQueue');
  ul.innerHTML = '';
  if (!Array.isArray(actions) || !actions.length) {
    ul.innerHTML =
      '<li style="border:none;background:transparent;color:var(--muted)">No suggested actions.</li>';
    return;
  }
  for (const a of actions) {
    const li = document.createElement('li');
    const isAdd = a.type === 'ADD_TO_ALL_DAY';
    li.innerHTML = `
      <span class="badge ${isAdd ? 'add' : 'out'}">${isAdd ? 'Add' : 'Sign out'}</span>
      <div class="action-body">
        <div class="action-id">${escapeHtml(a.studentId)}${dryRun ? ' <span style="color:var(--muted)">(dry run)</span>' : ''}</div>
        <div class="action-reason">${escapeHtml(a.reason || '')}</div>
      </div>`;
    ul.appendChild(li);
  }
}

async function loadFullState() {
  return new Promise((resolve) => {
    chrome.storage.local.get(null, (data) => resolve(data));
  });
}

async function loadDryRun() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(STORAGE_KEYS.DRY_RUN, (d) => {
      resolve(d[STORAGE_KEYS.DRY_RUN] !== false);
    });
  });
}

async function applyState(data) {
  const session = data[STORAGE_KEYS.SESSION_STUDENTS] || [];
  const allDay = data[STORAGE_KEYS.ALL_DAY_STUDENTS] || [];
  const derived = data.derived || {};
  $('mSession').textContent = String(session.length);
  $('mAllDay').textContent = String(allDay.length);
  $('mMissing').textContent = String((derived.missingFromAllDay || []).length);
  $('mPending').textContent = String((derived.pendingSignOuts || []).length);
  renderRooms(data[STORAGE_KEYS.ROOM_ROWS] || []);
  const dry = await loadDryRun();
  /** @type {HTMLInputElement} */ ($('dryRun')).checked = dry;
  updateDryBanner(dry);
  renderActions(data.pendingActions || [], dry);
  const meta = data[STORAGE_KEYS.LAST_SCRAPE_META];
  $('lastSync').textContent = meta?.ts ? `Last scrape: ${fmtTime(meta.ts)}` : 'Never synced';
  $('debugMeta').textContent = JSON.stringify(
    {
      url: meta?.url,
      tabId: meta?.tabId,
      scrapeStats: meta?.scrapeStats || null,
      errors: meta?.errors || [],
      counts: { session: session.length, allDay: allDay.length },
      hint:
        (meta?.scrapeStats?.studentRowSelectorMatches ?? 0) === 0
          ? 'No rows matched "Student rows" selectors. Open a page that lists each student (not only session totals), then tune Options → Selectors.'
          : undefined,
    },
    null,
    2
  );
}

async function refreshFromTab() {
  const btn = $('btnRefresh');
  btn.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    await chrome.runtime.sendMessage({ type: MSG.REQUEST_SCRAPE, tabId: tab.id });
  } catch (e) {
    console.warn(e);
  } finally {
    btn.disabled = false;
  }
}

function wire() {
  $('btnRefresh').addEventListener('click', () => refreshFromTab());

  $('dryRun').addEventListener('change', async (e) => {
    const v = /** @type {HTMLInputElement} */ (e.target).checked;
    await chrome.runtime.sendMessage({ type: MSG.SET_DRY_RUN, value: v });
    updateDryBanner(v);
    const data = await loadFullState();
    renderActions(data.pendingActions || [], v);
  });

  $('btnDebug').addEventListener('click', async () => {
    const p = $('debugPanel');
    p.classList.toggle('hidden');
    const log = await chrome.runtime.sendMessage({ type: MSG.GET_DEBUG_LOG });
    const ul = $('debugLog');
    ul.innerHTML = '';
    (log.log || []).forEach((entry) => {
      const li = document.createElement('li');
      li.textContent = `${fmtTime(entry.t)} · ${entry.msg || ''} ${entry.detail || ''}`.trim();
      ul.appendChild(li);
    });
  });

  $('btnClearLog').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: MSG.CLEAR_DEBUG_LOG });
    $('debugLog').innerHTML = '';
  });

  $('openOptions').addEventListener('click', (e) => {
    e.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') {
      loadFullState().then((d) => applyState(d));
    }
    if (area === 'sync' && changes[STORAGE_KEYS.DRY_RUN]) {
      loadFullState().then((d) => applyState(d));
    }
  });
}

function updateDryBanner(on) {
  $('dryBanner').classList.toggle('hidden', !on);
}

async function init() {
  wire();
  const data = await loadFullState();
  await applyState(data);
}

init();
