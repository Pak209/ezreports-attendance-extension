/**
 * Pure reconciliation helpers — safe to reuse from a future Node.js helper
 * (same module can be copied or imported via a small shared package).
 */

/**
 * @param {string[]} sessionIds
 * @param {string[]} allDayIds
 * @returns {string[]} In session roster but not on All Day roster (may need "Add").
 */
export function missingFromAllDay(sessionIds, allDayIds) {
  const ad = new Set(allDayIds.map(normalizeId));
  return unique(sessionIds.map(normalizeId).filter((id) => !ad.has(id)));
}

/**
 * @param {string[]} sessionIds
 * @param {string[]} allDayIds
 * @returns {string[]} On All Day roster but not in current session view (possible pending sign-out or elsewhere).
 */
export function pendingSignOutCandidates(sessionIds, allDayIds) {
  const s = new Set(sessionIds.map(normalizeId));
  return unique(allDayIds.map(normalizeId).filter((id) => !s.has(id)));
}

/**
 * @param {string[]} sessionIds
 * @param {string[]} allDayIds
 * @param {string[]} explicitPendingIds - scraped from DOM if available
 */
export function pendingSignOuts(sessionIds, allDayIds, explicitPendingIds = []) {
  if (explicitPendingIds.length) {
    return unique(explicitPendingIds.map(normalizeId));
  }
  return pendingSignOutCandidates(sessionIds, allDayIds);
}

/**
 * @typedef {{ id: string; name?: string; room?: string }} StudentRef
 * @typedef {'ok' | 'warn' | 'bad'} RoomStatus
 */

/**
 * Build per-room rows with traffic-light status for dashboard table.
 * - ok: on both rosters (or only all-day when not in session — configurable via flags)
 * - warn: pending sign-out marker or mismatch
 * - bad: in session but missing from all day
 *
 * @param {StudentRef[]} sessionStudents
 * @param {StudentRef[]} allDayStudents
 * @param {Set<string>} [explicitPending]
 * @returns {Array<{ room: string; students: Array<{ id: string; name?: string; status: RoomStatus; note?: string }> }>}
 */
export function buildRoomTable(
  sessionStudents,
  allDayStudents,
  explicitPending = new Set()
) {
  const byRoom = new Map();
  const sessionSet = new Set(sessionStudents.map((s) => normalizeId(s.id)));
  const allDaySet = new Set(allDayStudents.map((s) => normalizeId(s.id)));
  const missing = new Set(missingFromAllDay([...sessionSet], [...allDaySet]));

  function add(room, ref, status, note) {
    const r = room || 'Default';
    if (!byRoom.has(r)) byRoom.set(r, []);
    byRoom.get(r).push({
      id: ref.id,
      name: ref.name,
      status,
      note,
    });
  }

  for (const s of sessionStudents) {
    const id = normalizeId(s.id);
    const room = s.room || 'Session';
    let status = /** @type {RoomStatus} */ ('ok');
    let note;
    if (missing.has(id)) {
      status = 'bad';
      note = 'Missing from All Day';
    } else if (explicitPending.has(id)) {
      status = 'warn';
      note = 'Pending sign-out';
    }
    add(room, s, status, note);
  }

  for (const a of allDayStudents) {
    const id = normalizeId(a.id);
    if (sessionSet.has(id)) continue;
    const room = a.room || 'All Day';
    const pend = explicitPending.has(id);
    const status = /** @type {RoomStatus} */ ('warn');
    const note = pend ? 'Pending sign-out' : 'Not in session view';
    add(room, a, status, note);
  }

  return [...byRoom.entries()].map(([room, students]) => ({
    room,
    students: students.sort((x, y) => x.id.localeCompare(y.id)),
  }));
}

/**
 * Suggested actions for a human or future automation.
 * @param {string[]} sessionIds
 * @param {string[]} allDayIds
 * @param {string[]} explicitPendingIds
 */
export function buildActionQueue(sessionIds, allDayIds, explicitPendingIds = []) {
  /** @type {Array<{ type: 'ADD_TO_ALL_DAY' | 'SIGN_OUT'; studentId: string; reason: string }>} */
  const actions = [];
  for (const id of missingFromAllDay(sessionIds, allDayIds)) {
    actions.push({
      type: 'ADD_TO_ALL_DAY',
      studentId: id,
      reason: 'Present in session but not on All Day roster',
    });
  }
  for (const id of pendingSignOuts(sessionIds, allDayIds, explicitPendingIds)) {
    actions.push({
      type: 'SIGN_OUT',
      studentId: id,
      reason: explicitPendingIds.length
        ? 'Marked pending sign-out in page'
        : 'On All Day but not in current session view',
    });
  }
  return actions;
}

export function normalizeId(id) {
  return String(id || '').trim();
}

function unique(arr) {
  return [...new Set(arr)];
}
