(function () {
  let debounceTimer = 0;
  /** @type {MutationObserver | null} */
  let domObserver = null;
  /** Serialize scrape+send so overlapping runs cannot race after reload. */
  let sendPipeline = Promise.resolve();

  const MSG = {
    SCRAPE_RESULT: 'SCRAPE_RESULT',
    REQUEST_SCRAPE: 'REQUEST_SCRAPE',
  };

  const DEFAULT_URL_HINTS = ['ezreports', 'ez-report'];

  const DEFAULT_SELECTORS = {
    sessionRoot: '[data-ezr-roster="session"], #session-room, .ezr-session-room',
    allDayRoot: '[data-ezr-roster="allday"], #all-day-room, .ezr-allday-room',
    /**
     * EZReports attendee grids: one <tr> per student (e.g. tr.green-light-block). Do not use the inner "Details" <div>.
     */
    studentRow:
      'tr.green-light-block, tr[class*="light-block"], table.dataTable tbody tr, table[id*="DataTable"] tbody tr, [data-student-id], tr[data-student-id], .student-row[data-id]',
    studentIdAttr: 'data-student-id',
    studentNameAttr: 'data-student-name',
    roomAttr: 'data-room',
    pendingSignOut: '[data-pending-signout="true"], .pending-signout',
    pendingSignOutRows:
      'tr[class*="yellow-light"], tr[class*="yellow"], tr[class*="Yell"], tr[class*="warning"], tr[class*="orange"], tr.table-warning, tr.bg-warning',
  };

  /** District / state student IDs are usually 6–12 digits; avoids years and short codes. */
  const ID_CELL_RE = /^(\d{6,12})$/;
  const ID_TOKEN_RE = /\b(\d{6,12})\b/g;

  /**
   * @param {string} text
   */
  function cellText(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  /**
   * EZReports often shows the district ID in a responsive block:
   * <span class="d-block d-lg-none text-muted"><i class="fal fa-id-badge …"></i>2991480</span>
   * @param {Element} root - usually a table row
   * @returns {string | null}
   */
  function findStudentIdFromIdBadge(root) {
    const iconSelectors = [
      'i[class*="id-badge"]',
      'i.fa-id-badge',
      '.fa-id-badge',
      'svg[class*="id-badge"]',
    ];
    for (const sel of iconSelectors) {
      let icons;
      try {
        icons = root.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const icon of icons) {
        const wrap = icon.closest('span') || icon.parentElement;
        if (!wrap) continue;
        const raw = cellText(wrap.textContent || '');
        const m = raw.match(/\b(\d{6,12})\b/);
        if (m) return m[1];
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 6 && digits.length <= 12) return digits;
      }
    }
    for (const span of root.querySelectorAll(
      'span[class*="d-lg-none"], span[class*="d-md-none"], span.text-muted'
    )) {
      if (!span.querySelector('i[class*="id-badge"], i.fa-id-badge')) continue;
      const raw = cellText(span.textContent || '');
      const m = raw.match(/\b(\d{6,12})\b/);
      if (m) return m[1];
      const digits = raw.replace(/\D/g, '');
      if (digits.length >= 6 && digits.length <= 12) return digits;
    }
    return null;
  }

  /**
   * @param {HTMLTableRowElement} tr
   * @returns {string | null}
   */
  function findIdInTableRow(tr) {
    if (tr.tagName !== 'TR') return null;
    if (tr.closest('thead')) return null;
    const tds = tr.querySelectorAll('td');
    if (tds.length === 0) return null;

    if (tds.length >= 2) {
      for (const td of tds) {
        const t = cellText(td.textContent || '');
        if (ID_CELL_RE.test(t)) return t.match(ID_CELL_RE)[1];
      }
      for (const td of tds) {
        const t = cellText(td.textContent || '');
        const m = t.match(/\b(\d{6,12})\b/);
        if (m) return m[1];
      }
    }

    const fromBadge = findStudentIdFromIdBadge(tr);
    if (fromBadge) return fromBadge;

    const rowBlob = cellText(tr.textContent || '');
    const matches = rowBlob.match(ID_TOKEN_RE);
    if (matches?.length) {
      const scored = matches.map((raw) => raw).sort((a, b) => {
        const da = Math.abs(a.length - 7);
        const db = Math.abs(b.length - 7);
        return da - db;
      });
      return scored[0];
    }
    return null;
  }

  /**
   * EZReports (and similar) often put checkbox columns first; text becomes "false false 525597".
   * @param {string} t
   */
  function cellLooksLikeBooleanNoise(t) {
    const s = t.trim();
    if (!s) return true;
    if (/^(true|false)(\s+(true|false))+\s*$/i.test(s)) return true;
    if (/^(true|false)(\s+(true|false))*\s+\d{4,12}\s*$/i.test(s)) return true;
    if (/^(true|false)(\s+(true|false)){1,4}\s*$/i.test(s)) return true;
    return false;
  }

  /**
   * @param {HTMLTableRowElement} tr
   * @returns {string | undefined}
   */
  function findNameInTableRow(tr) {
    if (tr.tagName !== 'TR') return undefined;
    for (const td of tr.querySelectorAll('td')) {
      const t = cellText(td.textContent || '');
      if (!t || ID_CELL_RE.test(t)) continue;
      if (cellLooksLikeBooleanNoise(t)) continue;
      if (/,\s*[A-Za-z]/.test(t) && /[A-Za-z]{2,}/.test(t)) {
        return t.length > 120 ? `${t.slice(0, 117)}…` : t;
      }
    }
    for (const td of tr.querySelectorAll('td')) {
      const t = cellText(td.textContent || '');
      if (!t || ID_CELL_RE.test(t)) continue;
      if (cellLooksLikeBooleanNoise(t)) continue;
      if (/^\d{1,2}:\d{2}/.test(t)) continue;
      if (/[A-Za-z]/.test(t) && t.length > 2) {
        return t.length > 120 ? `${t.slice(0, 117)}…` : t;
      }
    }
    return undefined;
  }

  /**
   * @returns {'session' | 'allday'}
   */
  function detectSourceView() {
    try {
      const u = location.href.toLowerCase();
      const path = location.pathname.toLowerCase();
      if (path.includes('allday') || u.includes('allday') || u.includes('all-day')) {
        return 'allday';
      }
      const h = document.querySelector('h1, h2');
      const ht = (h?.textContent || '').toLowerCase();
      if (/\ball\s*day\b/.test(ht)) return 'allday';
      if (document.title.toLowerCase().includes('all day')) return 'allday';
    } catch (_) {
      /* noop */
    }
    return 'session';
  }

  /**
   * @param {string} sel
   * @returns {string[]}
   */
  function splitSelectors(sel) {
    return sel
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /**
   * @param {Element | Document} root
   * @param {string} csv
   * @returns {Element | null}
   */
  function firstMatch(root, csv) {
    for (const s of splitSelectors(csv)) {
      try {
        const el = root.querySelector(s);
        if (el) return el;
      } catch {
        /* invalid selector */
      }
    }
    return null;
  }

  /**
   * @param {Element} row
   * @param {string} idAttr
   * @param {string} nameAttr
   * @param {string} roomAttr
   * @returns {{ id: string; name?: string; room?: string } | null}
   */
  function rowToStudent(row, idAttr, nameAttr, roomAttr) {
    const tr =
      row.tagName === 'TR'
        ? /** @type {HTMLTableRowElement} */ (row)
        : /** @type {HTMLTableRowElement | null} */ (row.closest('tr'));

    let id =
      row.getAttribute(idAttr) ||
      row.getAttribute('data-id') ||
      row.getAttribute('data-value') ||
      row.getAttribute('data-key') ||
      row.getAttribute('data-studentid') ||
      row.getAttribute('data-student-id') ||
      row.querySelector?.(`[${idAttr}]`)?.getAttribute(idAttr);

    if (!id && tr) {
      id = findIdInTableRow(tr);
    }
    if (!id) {
      id = findStudentIdFromIdBadge(row);
    }
    if (!id) {
      const t = cellText(row.textContent || '');
      const m = t.match(/\b(\d{6,12})\b/);
      if (m) id = m[1];
    }
    if (!id) return null;

    let name =
      row.getAttribute(nameAttr) ||
      row.querySelector?.(`[${nameAttr}]`)?.getAttribute(nameAttr) ||
      undefined;
    if (name === 'true' || name === 'false') name = undefined;
    if (!name && tr) {
      name = findNameInTableRow(tr);
    }
    let room =
      row.getAttribute(roomAttr) ||
      row.closest(`[${roomAttr}]`)?.getAttribute(roomAttr) ||
      undefined;
    if (!room) {
      const sec = row.closest('[data-ezr-roster]');
      const roster = sec?.getAttribute('data-ezr-roster');
      if (roster === 'session' || roster === 'allday') room = roster;
    }
    return { id: String(id).trim(), name: name || undefined, room: room || undefined };
  }

  /**
   * @param {Element | Document} root
   * @param {typeof DEFAULT_SELECTORS} sel
   * @param {'session' | 'allday'} scope
   */
  function collectFromRoot(root, sel, scope) {
    const out = [];
    const errors = [];
    for (const part of splitSelectors(sel.studentRow)) {
      let rows;
      try {
        rows = root.querySelectorAll(part);
      } catch (e) {
        errors.push(String(e));
        continue;
      }
      rows.forEach((row) => {
        try {
          const st = rowToStudent(row, sel.studentIdAttr, sel.studentNameAttr, sel.roomAttr);
          if (st) {
            if (!st.room) st.room = scope === 'session' ? 'Session' : 'All Day';
            out.push(st);
          }
        } catch (_) {
          /* host page DOM edge cases */
        }
      });
    }
    return { students: dedupeStudents(out), errors };
  }

  /**
   * @param {{ id: string; name?: string; room?: string }[]} list
   */
  function dedupeStudents(list) {
    const map = new Map();
    for (const s of list) {
      const k = s.id;
      if (!map.has(k)) map.set(k, s);
    }
    return [...map.values()];
  }

  /**
   * EZReports uses row background classes (e.g. yellow-light-block vs green-light-block).
   * @param {Element} row
   */
  function rowMatchesPendingSignOutHeuristic(row) {
    if (row.tagName !== 'TR' || row.closest('thead')) return false;
    const cn = String(row.className || '');
    if (
      /yellow|yell|warning|warn|orange|amber|danger|needs-att|unsigned|no-?show|incomplete/i.test(cn)
    ) {
      return true;
    }
    if (/\b(table-warning|bg-warning|table-danger|bg-danger)\b/i.test(cn)) return true;
    return false;
  }

  /**
   * @param {typeof DEFAULT_SELECTORS} sel
   * @param {string[]} errors
   * @returns {string[]}
   */
  function collectAllPendingSignOutIds(sel, errors) {
    const ids = [];
    const pushFromRow = (row) => {
      const st = rowToStudent(row, sel.studentIdAttr, sel.studentNameAttr, sel.roomAttr);
      if (st) ids.push(st.id);
    };

    const firstRowSel = splitSelectors(sel.studentRow)[0] || 'tr';

    try {
      document.querySelectorAll(sel.pendingSignOut).forEach((el) => {
        const row = el.closest(firstRowSel) || el.closest('tr');
        if (row && !row.closest('thead')) pushFromRow(row);
      });
    } catch (e) {
      errors.push(String(e));
    }

    try {
      for (const part of splitSelectors(sel.pendingSignOutRows || '')) {
        document.querySelectorAll(part).forEach((hit) => {
          const row = hit.tagName === 'TR' ? hit : hit.closest('tr');
          if (row && !row.closest('thead')) pushFromRow(row);
        });
      }
    } catch (e) {
      errors.push(String(e));
    }

    for (const part of splitSelectors(sel.studentRow)) {
      let rows;
      try {
        rows = document.querySelectorAll(part);
      } catch (e) {
        errors.push(String(e));
        continue;
      }
      rows.forEach((row) => {
        if (row.tagName !== 'TR' || row.closest('thead')) return;
        if (rowMatchesPendingSignOutHeuristic(row)) pushFromRow(row);
      });
    }

    return [...new Set(ids)];
  }

  /**
   * @param {typeof DEFAULT_SELECTORS} sel
   */
  function scrape(sel) {
    const errors = [];
    let sessionStudents = [];
    let allDayStudents = [];

    const sessionEl = firstMatch(document, sel.sessionRoot);
    const allDayEl = firstMatch(document, sel.allDayRoot);

    if (sessionEl) {
      const r = collectFromRoot(sessionEl, sel, 'session');
      sessionStudents = r.students;
      errors.push(...r.errors);
    }
    if (allDayEl) {
      const r = collectFromRoot(allDayEl, sel, 'allday');
      allDayStudents = r.students;
      errors.push(...r.errors);
    }

    if (!sessionEl && !allDayEl) {
      const all = collectFromRoot(document, sel, 'session');
      errors.push(...all.errors);
      const rostered = { session: [], allday: [] };
      for (const s of all.students) {
        const r = s.room?.toLowerCase();
        if (r === 'allday' || r === 'all day' || r === 'all-day') rostered.allday.push(s);
        else if (r === 'session') rostered.session.push(s);
        else rostered.session.push(s);
      }
      sessionStudents = rostered.session.length ? rostered.session : all.students;
      allDayStudents = rostered.allday.length ? rostered.allday : [];
    }

    const pendingSignOutIds = collectAllPendingSignOutIds(sel, errors);

    let rawRowCount = 0;
    for (const part of splitSelectors(sel.studentRow)) {
      try {
        rawRowCount += document.querySelectorAll(part).length;
      } catch {
        /* ignore */
      }
    }

    return {
      sessionStudents,
      allDayStudents,
      pendingSignOutIds,
      errors,
      url: location.href,
      scrapeStats: {
        sessionRootFound: !!sessionEl,
        allDayRootFound: !!allDayEl,
        studentRowSelectorMatches: rawRowCount,
        pendingSignOutMatches: pendingSignOutIds.length,
        path: location.pathname,
      },
    };
  }

  function isContextInvalidated(err) {
    const s = String(err && err.message ? err.message : err || '');
    return (
      s.includes('Extension context invalidated') ||
      s.includes('message port closed') ||
      s.includes('Could not establish connection') ||
      s.includes('Receiving end does not exist')
    );
  }

  /**
   * Chrome often blames random sync lines (e.g. rowToStudent) for async extension errors.
   * Swallow only the known "dead extension" failures so the extensions error page stays clean.
   */
  function installUnhandledRejectionTrap() {
    window.addEventListener(
      'unhandledrejection',
      (ev) => {
        if (isContextInvalidated(ev.reason)) {
          ev.preventDefault();
          stopDomObserver();
        }
      },
      true
    );
  }

  /**
   * Use callback + lastError only — the Promise returned by sendMessage can still
   * reject as "uncaught (in promise)" on some Chrome versions after extension reload.
   * @param {object} payload
   * @returns {Promise<boolean>} true if message was delivered
   */
  function sendScrapeResult(payload) {
    return new Promise((resolve) => {
      if (!extensionUsable()) {
        stopDomObserver();
        resolve(false);
        return;
      }
      try {
        chrome.runtime.sendMessage({ type: MSG.SCRAPE_RESULT, payload }, () => {
          const le = chrome.runtime.lastError;
          if (le) {
            const msg = le.message || '';
            if (isContextInvalidated(msg)) {
              stopDomObserver();
            }
            resolve(false);
            return;
          }
          resolve(true);
        });
      } catch (e) {
        if (isContextInvalidated(e)) stopDomObserver();
        resolve(false);
      }
    });
  }

  function stopDomObserver() {
    if (domObserver) {
      try {
        domObserver.disconnect();
      } catch (_) {
        /* noop */
      }
      domObserver = null;
    }
    clearTimeout(debounceTimer);
    debounceTimer = 0;
  }

  function extensionUsable() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch (_) {
      return false;
    }
  }

  async function loadSelectors() {
    return new Promise((resolve) => {
      if (!extensionUsable()) {
        resolve(DEFAULT_SELECTORS);
        return;
      }
      try {
        chrome.storage.sync.get(['selectors'], (data) => {
          if (chrome.runtime.lastError) {
            resolve(DEFAULT_SELECTORS);
            return;
          }
          resolve({ ...DEFAULT_SELECTORS, ...(data.selectors || {}) });
        });
      } catch (_) {
        resolve(DEFAULT_SELECTORS);
      }
    });
  }

  async function urlMatchesPage() {
    return new Promise((resolve) => {
      if (!extensionUsable()) {
        resolve(false);
        return;
      }
      try {
        chrome.storage.sync.get(['urlHints', 'urlPatterns'], (data) => {
          if (chrome.runtime.lastError) {
            resolve(false);
            return;
          }
          const patterns = data.urlPatterns;
          if (Array.isArray(patterns) && patterns.length) {
            const ok = patterns.some((p) => {
              try {
                return new RegExp(p).test(location.href);
              } catch {
                return false;
              }
            });
            resolve(ok);
            return;
          }
          const h = data.urlHints;
          const hints = Array.isArray(h) && h.length ? h : DEFAULT_URL_HINTS;
          const lower = location.href.toLowerCase();
          resolve(hints.some((x) => lower.includes(String(x).toLowerCase())));
        });
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function runAndSend() {
    try {
      if (!extensionUsable()) {
        stopDomObserver();
        return;
      }
      if (!(await urlMatchesPage())) {
        return;
      }
      const selectors = await loadSelectors();
      let payload;
      try {
        payload = scrape(selectors);
      } catch (e) {
        console.warn('[ezreports-scraper] scrape failed', e);
        return;
      }
      payload.sourceView = detectSourceView();
      if (payload.scrapeStats && typeof payload.scrapeStats === 'object') {
        payload.scrapeStats.sourceView = payload.sourceView;
      }
      await sendScrapeResult(payload);
    } catch (e) {
      if (isContextInvalidated(e)) {
        stopDomObserver();
        return;
      }
      console.warn('[ezreports-scraper]', e);
    }
  }

  function enqueueRunAndSend() {
    sendPipeline = sendPipeline
      .then(() => runAndSend())
      .catch((e) => {
        if (isContextInvalidated(e)) stopDomObserver();
      });
  }

  async function boot() {
    installUnhandledRejectionTrap();

    chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
      if (msg?.type === MSG.REQUEST_SCRAPE) {
        runAndSend()
          .then(() => {
            try {
              sendResponse({ ok: true });
            } catch (_) {
              /* context may be gone */
            }
          })
          .catch((e) => {
            try {
              sendResponse({ ok: false, error: String(e) });
            } catch (_) {
              /* noop */
            }
          });
        return true;
      }
      return undefined;
    });

    if (!(await urlMatchesPage())) {
      return;
    }

    domObserver = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => enqueueRunAndSend(), 800);
    });
    domObserver.observe(document.documentElement, { subtree: true, childList: true, attributes: true });

    enqueueRunAndSend();
  }

  boot().catch((e) => {
    if (isContextInvalidated(e)) return;
    console.warn('[ezreports-scraper] boot', e);
  });
})();
