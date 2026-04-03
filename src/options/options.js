import { STORAGE_KEYS, DEFAULT_URL_HINTS, DEFAULT_SELECTORS } from '../shared/constants.js';

const $ = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));

function load() {
  chrome.storage.sync.get(
    ['urlHints', STORAGE_KEYS.URL_PATTERNS, STORAGE_KEYS.SELECTORS, STORAGE_KEYS.DRY_RUN, STORAGE_KEYS.NODE_BRIDGE],
    (data) => {
      const hints = data.urlHints || DEFAULT_URL_HINTS;
      $('urlHints').value = Array.isArray(hints) ? hints.join(', ') : String(hints);

      const patterns = data[STORAGE_KEYS.URL_PATTERNS];
      $('urlPatterns').value = Array.isArray(patterns) ? patterns.join('\n') : '';

      const sel = { ...DEFAULT_SELECTORS, ...(data[STORAGE_KEYS.SELECTORS] || {}) };
      $('sessionRoot').value = sel.sessionRoot;
      $('allDayRoot').value = sel.allDayRoot;
      $('studentRow').value = sel.studentRow;
      $('studentIdAttr').value = sel.studentIdAttr;
      $('studentNameAttr').value = sel.studentNameAttr;
      $('roomAttr').value = sel.roomAttr;
      $('pendingSignOut').value = sel.pendingSignOut;
      $('pendingSignOutRows').value = sel.pendingSignOutRows || DEFAULT_SELECTORS.pendingSignOutRows;

      $('dryRunDefault').checked = data[STORAGE_KEYS.DRY_RUN] !== false;

      const nb = data[STORAGE_KEYS.NODE_BRIDGE] || {};
      $('nodeEnabled').checked = !!nb.enabled;
      $('nodeBase').value = nb.baseUrl || 'http://127.0.0.1:17300';
    }
  );
}

function parseHints(raw) {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parsePatterns(raw) {
  const lines = raw
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  return lines;
}

document.getElementById('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const selectors = {
    sessionRoot: $('sessionRoot').value.trim(),
    allDayRoot: $('allDayRoot').value.trim(),
    studentRow: $('studentRow').value.trim(),
    studentIdAttr: $('studentIdAttr').value.trim(),
    studentNameAttr: $('studentNameAttr').value.trim(),
    roomAttr: $('roomAttr').value.trim(),
    pendingSignOut: $('pendingSignOut').value.trim(),
    pendingSignOutRows: $('pendingSignOutRows').value.trim(),
  };

  const patterns = parsePatterns($('urlPatterns').value);
  const payload = {
    urlHints: parseHints($('urlHints').value),
    [STORAGE_KEYS.SELECTORS]: selectors,
    [STORAGE_KEYS.DRY_RUN]: $('dryRunDefault').checked,
    [STORAGE_KEYS.NODE_BRIDGE]: {
      enabled: $('nodeEnabled').checked,
      baseUrl: $('nodeBase').value.trim() || 'http://127.0.0.1:17300',
    },
  };
  if (patterns.length) {
    payload[STORAGE_KEYS.URL_PATTERNS] = patterns;
  }

  const done = () => {
    chrome.storage.sync.set(payload, () => {
      const st = document.getElementById('status');
      st.textContent = 'Saved.';
      setTimeout(() => {
        st.textContent = '';
      }, 2000);
    });
  };

  if (patterns.length) {
    done();
  } else {
    chrome.storage.sync.remove(STORAGE_KEYS.URL_PATTERNS, done);
  }
});

document.getElementById('reset').addEventListener('click', () => {
  $('sessionRoot').value = DEFAULT_SELECTORS.sessionRoot;
  $('allDayRoot').value = DEFAULT_SELECTORS.allDayRoot;
  $('studentRow').value = DEFAULT_SELECTORS.studentRow;
  $('studentIdAttr').value = DEFAULT_SELECTORS.studentIdAttr;
  $('studentNameAttr').value = DEFAULT_SELECTORS.studentNameAttr;
  $('roomAttr').value = DEFAULT_SELECTORS.roomAttr;
  $('pendingSignOut').value = DEFAULT_SELECTORS.pendingSignOut;
  $('pendingSignOutRows').value = DEFAULT_SELECTORS.pendingSignOutRows;
});

load();
