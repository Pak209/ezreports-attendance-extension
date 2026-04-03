/** @typedef {'SCRAPE_RESULT' | 'REQUEST_SCRAPE' | 'GET_STATE' | 'STATE_UPDATE' | 'SET_DRY_RUN' | 'GET_DEBUG_LOG' | 'CLEAR_DEBUG_LOG' | 'RECONCILE' | 'NODE_BRIDGE_PING'} MessageType */

/** @enum {MessageType} */
export const MSG = {
  SCRAPE_RESULT: 'SCRAPE_RESULT',
  REQUEST_SCRAPE: 'REQUEST_SCRAPE',
  GET_STATE: 'GET_STATE',
  STATE_UPDATE: 'STATE_UPDATE',
  SET_DRY_RUN: 'SET_DRY_RUN',
  GET_DEBUG_LOG: 'GET_DEBUG_LOG',
  CLEAR_DEBUG_LOG: 'CLEAR_DEBUG_LOG',
  RECONCILE: 'RECONCILE',
  NODE_BRIDGE_PING: 'NODE_BRIDGE_PING',
};

export const STORAGE_KEYS = {
  SESSION_STUDENTS: 'sessionStudents',
  ALL_DAY_STUDENTS: 'allDayStudents',
  ROOM_ROWS: 'roomRows',
  DRY_RUN: 'dryRun',
  URL_PATTERNS: 'urlPatterns',
  SELECTORS: 'selectors',
  DEBUG_LOG: 'debugLog',
  LAST_SCRAPE_META: 'lastScrapeMeta',
  NODE_BRIDGE: 'nodeBridge',
};

/** Default URL substrings; tab URL must include one to treat as EZReports. */
export const DEFAULT_URL_HINTS = ['ezreports', 'ez-report'];

export const DEFAULT_SELECTORS = {
  /** Container for the current session roster (optional). */
  sessionRoot: '[data-ezr-roster="session"], #session-room, .ezr-session-room',
  /** Container for All Day roster (optional). */
  allDayRoot: '[data-ezr-roster="allday"], #all-day-room, .ezr-allday-room',
  /**
   * Rows that hold a student id — each row can optionally carry data-room.
   * Comma-separated in options as one string is parsed in options page.
   */
  studentRow:
    'tr.green-light-block, tr[class*="light-block"], table.dataTable tbody tr, table[id*="DataTable"] tbody tr, [data-student-id], tr[data-student-id], .student-row[data-id]',
  /** Attribute on row or cell containing canonical student id */
  studentIdAttr: 'data-student-id',
  /** Optional: attribute for display name */
  studentNameAttr: 'data-student-name',
  /** Optional: attribute for room label on row or ancestor */
  roomAttr: 'data-room',
  /** Optional: pending sign-out marker (class or attribute) */
  pendingSignOut: '[data-pending-signout="true"], .pending-signout',
  /**
   * Rows that mean “needs sign-out / attention” on EZReports (yellow/warning blocks, etc.).
   * Merged with class heuristics on each student row.
   */
  pendingSignOutRows:
    'tr[class*="yellow-light"], tr[class*="yellow"], tr[class*="Yell"], tr[class*="warning"], tr[class*="orange"], tr.table-warning, tr.bg-warning',
};
