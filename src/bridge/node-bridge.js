/**
 * Future local Node.js helper integration.
 * Keeps HTTP surface small and typed for reconciliation + notifications.
 */

import { STORAGE_KEYS } from '../shared/constants.js';

const DEFAULT_ENDPOINT = 'http://127.0.0.1:17300';

/**
 * @typedef {{ enabled?: boolean; baseUrl?: string; reconciliationPath?: string; notifyPath?: string }} NodeBridgeConfig
 */

/**
 * @param {NodeBridgeConfig} config
 * @param {Record<string, unknown>} payload
 */
export async function postReconciliation(config, payload) {
  const base = config.baseUrl || DEFAULT_ENDPOINT;
  const path = config.reconciliationPath || '/reconcile';
  const url = `${base.replace(/\/$/, '')}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, source: 'chrome-extension', ts: Date.now() }),
  });
  if (!res.ok) throw new Error(`Node bridge: ${res.status} ${res.statusText}`);
  return res.json().catch(() => ({}));
}

/**
 * @param {NodeBridgeConfig} config
 * @param {{ title: string; message: string; level?: 'info' | 'warn' | 'error' }} notification
 */
export async function postNotification(config, notification) {
  const base = config.baseUrl || DEFAULT_ENDPOINT;
  const path = config.notifyPath || '/notify';
  const url = `${base.replace(/\/$/, '')}${path}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...notification, ts: Date.now() }),
  });
  if (!res.ok) throw new Error(`Node notify: ${res.status}`);
  return res.json().catch(() => ({}));
}

/**
 * @param {NodeBridgeConfig} config
 */
export async function pingBridge(config) {
  const base = config.baseUrl || DEFAULT_ENDPOINT;
  const url = `${base.replace(/\/$/, '')}/health`;
  const res = await fetch(url, { method: 'GET' }).catch(() => null);
  return { ok: !!res?.ok, status: res?.status ?? 0 };
}

/**
 * @returns {Promise<NodeBridgeConfig>}
 */
export async function loadBridgeConfig() {
  const data = await chrome.storage.sync.get(STORAGE_KEYS.NODE_BRIDGE);
  return /** @type {NodeBridgeConfig} */ (data[STORAGE_KEYS.NODE_BRIDGE] || {});
}
