import { MSG, STORAGE_KEYS, DEFAULT_URL_HINTS } from '../shared/constants.js';
import {
  missingFromAllDay,
  pendingSignOuts,
  buildRoomTable,
  buildActionQueue,
} from '../shared/reconciliation.js';
import { loadBridgeConfig, postReconciliation, pingBridge } from '../bridge/node-bridge.js';

const MAX_DEBUG = 200;

chrome.runtime.onInstalled.addListener(async () => {
  await registerScraperScript();
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  const cur = await chrome.storage.sync.get([STORAGE_KEYS.URL_PATTERNS, 'urlHints', STORAGE_KEYS.DRY_RUN]);
  const patch = {};
  if (!cur.urlHints && !cur[STORAGE_KEYS.URL_PATTERNS]) {
    patch.urlHints = DEFAULT_URL_HINTS;
  }
  if (cur[STORAGE_KEYS.DRY_RUN] === undefined) {
    patch[STORAGE_KEYS.DRY_RUN] = true;
  }
  if (Object.keys(patch).length) await chrome.storage.sync.set(patch);
});

async function registerScraperScript() {
  try {
    await chrome.scripting.unregisterContentScripts({ ids: ['ezr-scraper'] });
  } catch {
    /* noop */
  }
  await chrome.scripting.registerContentScripts([
    {
      id: 'ezr-scraper',
      matches: ['http://*/*', 'https://*/*'],
      js: ['src/content/ezreports-scraper.js'],
      runAt: 'document_idle',
      allFrames: false,
    },
  ]);
}

function pushDebug(entry) {
  chrome.storage.local.get(STORAGE_KEYS.DEBUG_LOG, (data) => {
    const log = Array.isArray(data[STORAGE_KEYS.DEBUG_LOG])
      ? data[STORAGE_KEYS.DEBUG_LOG]
      : [];
    log.unshift({ ...entry, t: Date.now() });
    chrome.storage.local.set({
      [STORAGE_KEYS.DEBUG_LOG]: log.slice(0, MAX_DEBUG),
    });
  });
}

/**
 * @param {{ id: string; name?: string; room?: string }[]} sessionStudents
 * @param {{ id: string; name?: string; room?: string }[]} allDayStudents
 * @param {string[]} pendingIds
 */
async function persistDerived(sessionStudents, allDayStudents, pendingIds) {
  const explicitPending = new Set(pendingIds.map((x) => String(x).trim()));
  const roomRows = buildRoomTable(sessionStudents, allDayStudents, explicitPending);
  const sessionIds = sessionStudents.map((s) => s.id);
  const allDayIds = allDayStudents.map((s) => s.id);
  const actions = buildActionQueue(sessionIds, allDayIds, pendingIds);

  await chrome.storage.local.set({
    [STORAGE_KEYS.ROOM_ROWS]: roomRows,
    pendingActions: actions,
    pendingSignOutIds: pendingIds,
    derived: {
      missingFromAllDay: missingFromAllDay(sessionIds, allDayIds),
      pendingSignOuts: pendingSignOuts(sessionIds, allDayIds, pendingIds),
    },
  });

  const cfg = await loadBridgeConfig();
  if (cfg.enabled) {
    try {
      await postReconciliation(cfg, {
        sessionStudents,
        allDayStudents,
        roomRows,
        actions,
      });
    } catch (e) {
      pushDebug({ level: 'warn', msg: 'Node bridge reconcile failed', detail: String(e) });
    }
  }

  chrome.runtime.sendMessage({ type: MSG.STATE_UPDATE, payload: { roomRows, actions } }).catch(
    () => {}
  );
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return;

  if (message.type === MSG.SCRAPE_RESULT && message.payload) {
    const p = message.payload;
    const tabId = sender.tab?.id;
    const pendingIds = Array.isArray(p.pendingSignOutIds) ? p.pendingSignOutIds : [];
    const ps = Array.isArray(p.sessionStudents) ? p.sessionStudents : [];
    const pa = Array.isArray(p.allDayStudents) ? p.allDayStudents : [];
    const view =
      p.sourceView === 'allday' ? 'allday' : p.sourceView === 'session' ? 'session' : 'both';

    chrome.storage.local.get(
      [STORAGE_KEYS.SESSION_STUDENTS, STORAGE_KEYS.ALL_DAY_STUDENTS],
      (existing) => {
        let sessionStudents = existing[STORAGE_KEYS.SESSION_STUDENTS] || [];
        let allDayStudents = existing[STORAGE_KEYS.ALL_DAY_STUDENTS] || [];

        if (view === 'allday') {
          allDayStudents = pa.length ? pa : ps;
        } else if (view === 'session') {
          sessionStudents = ps;
        } else {
          sessionStudents = ps;
          allDayStudents = pa;
        }

        chrome.storage.local.set(
          {
            [STORAGE_KEYS.SESSION_STUDENTS]: sessionStudents,
            [STORAGE_KEYS.ALL_DAY_STUDENTS]: allDayStudents,
            [STORAGE_KEYS.LAST_SCRAPE_META]: {
              url: sender.tab?.url || p.url,
              tabId,
              ts: Date.now(),
              errors: p.errors || [],
              scrapeStats: p.scrapeStats || null,
              sourceView: view,
            },
          },
          () => {
            persistDerived(sessionStudents, allDayStudents, pendingIds);
          }
        );

        pushDebug({
          level: 'info',
          msg: 'Scrape stored',
          tabId,
          sourceView: view,
          counts: {
            session: sessionStudents.length,
            allDay: allDayStudents.length,
          },
        });
      }
    );

    sendResponse({ ok: true });
    return true;
  }

  if (message.type === MSG.REQUEST_SCRAPE) {
    const tabId = message.tabId;
    if (!tabId) {
      sendResponse({ ok: false, error: 'No tab' });
      return;
    }
    chrome.tabs.sendMessage(tabId, { type: MSG.REQUEST_SCRAPE }, (r) => {
      sendResponse(r || { ok: false });
    });
    return true;
  }

  if (message.type === MSG.GET_STATE) {
    chrome.storage.local.get(null, (data) => {
      sendResponse({ ok: true, data });
    });
    return true;
  }

  if (message.type === MSG.SET_DRY_RUN) {
    chrome.storage.sync.set(
      { [STORAGE_KEYS.DRY_RUN]: !!message.value },
      () => sendResponse({ ok: true })
    );
    return true;
  }

  if (message.type === MSG.GET_DEBUG_LOG) {
    chrome.storage.local.get(STORAGE_KEYS.DEBUG_LOG, (data) => {
      sendResponse({ ok: true, log: data[STORAGE_KEYS.DEBUG_LOG] || [] });
    });
    return true;
  }

  if (message.type === MSG.CLEAR_DEBUG_LOG) {
    chrome.storage.local.set({ [STORAGE_KEYS.DEBUG_LOG]: [] }, () =>
      sendResponse({ ok: true })
    );
    return true;
  }

  if (message.type === MSG.RECONCILE) {
    chrome.storage.local.get(
      [
        STORAGE_KEYS.SESSION_STUDENTS,
        STORAGE_KEYS.ALL_DAY_STUDENTS,
        'pendingSignOutIds',
      ],
      async (data) => {
        const sessionStudents = data[STORAGE_KEYS.SESSION_STUDENTS] || [];
        const allDayStudents = data[STORAGE_KEYS.ALL_DAY_STUDENTS] || [];
        const pendingIds = data.pendingSignOutIds || [];
        try {
          await persistDerived(sessionStudents, allDayStudents, pendingIds);
          sendResponse({ ok: true });
        } catch (e) {
          sendResponse({ ok: false, error: String(e) });
        }
      }
    );
    return true;
  }

  if (message.type === MSG.NODE_BRIDGE_PING) {
    loadBridgeConfig().then(async (cfg) => {
      const r = await pingBridge(cfg);
      sendResponse({ ok: true, ...r });
    });
    return true;
  }

  return undefined;
});
