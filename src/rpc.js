// Resilient Multi-Endpoint JSON-RPC Engine with automatic batch splitting,
// endpoint failover, latency telemetry, and zero CORS-broken defaults.

import { NETWORKS, NETWORK_LIST } from './config.js';
import { encodeCall, decodeResult } from './crypto.js';

const rpcHealth = {};
for (const net of NETWORK_LIST) {
  rpcHealth[net.key] = {
    activeUrl: net.rpcs[0].url,
    activeLabel: net.rpcs[0].label,
    okCount: 0,
    failCount: 0,
    lastMs: null,
    lastError: null,
  };
}

export function getRpcHealth() {
  return structuredClone(rpcHealth);
}

async function postJson(url, payload, timeoutMs = 10000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return { json, ms: Math.round(performance.now() - t0) };
  } finally {
    clearTimeout(timer);
  }
}

export async function rpcRequest(chainKey, method, params = []) {
  const net = NETWORKS[chainKey];
  if (!net) throw new Error(`Unknown chain: ${chainKey}`);
  let lastErr;
  for (const endpoint of net.rpcs) {
    try {
      const { json, ms } = await postJson(endpoint.url, { jsonrpc: '2.0', id: 1, method, params });
      if (json.error) {
        const msg = json.error.message || `RPC error ${json.error.code}`;
        const err = new Error(msg);
        if (json.error.code === 3 || /revert/i.test(msg)) {
          err.isEvmRevert = true;
          throw err;
        }
        throw err;
      }
      rpcHealth[chainKey].activeUrl = endpoint.url;
      rpcHealth[chainKey].activeLabel = endpoint.label;
      rpcHealth[chainKey].okCount++;
      rpcHealth[chainKey].lastMs = ms;
      rpcHealth[chainKey].lastError = null;
      return json.result;
    } catch (err) {
      if (err && err.isEvmRevert) throw err;
      rpcHealth[chainKey].failCount++;
      rpcHealth[chainKey].lastError = String(err.message || err);
      lastErr = err;
    }
  }
  throw lastErr || new Error(`All RPCs failed on ${net.name}`);
}

/**
 * Sends a batch of eth_call / eth_getBalance / eth_getStorageAt requests,
 * respecting each RPC's maxBatch limit and automatically failing over if an endpoint errors.
 * @param {string} chainKey
 * @param {Array<{method?:string, to?:string, sel?:string, types?:string[], values?:any[], out?:string[], params?:any[]}>} items
 * @param {string} blockTag
 */
export async function rpcBatch(chainKey, items, blockTag = 'latest') {
  const net = NETWORKS[chainKey];
  if (!net) throw new Error(`Unknown chain: ${chainKey}`);
  if (!items.length) return [];

  const prepared = items.map((it, idx) => {
    if (it.method) {
      return { req: { jsonrpc: '2.0', id: idx + 1, method: it.method, params: it.params }, raw: true };
    }
    const data = it.data || encodeCall(it.sel, it.types || [], it.values || []);
    return {
      req: { jsonrpc: '2.0', id: idx + 1, method: 'eth_call', params: [{ to: it.to, data }, blockTag] },
      out: it.out || [],
      raw: false,
    };
  });

  const results = new Array(items.length);

  // Pick fastest working RPC first, rotating on failure
  let startIdx = net.rpcs.findIndex((r) => r.url === rpcHealth[chainKey].activeUrl);
  if (startIdx < 0) startIdx = 0;
  const ordered = [...net.rpcs.slice(startIdx), ...net.rpcs.slice(0, startIdx)];

  let cursor = 0;
  while (cursor < prepared.length) {
    let succeeded = false;
    let lastErr;
    for (const endpoint of ordered) {
      const cap = Math.max(1, endpoint.maxBatch || 10);
      const slice = prepared.slice(cursor, cursor + cap);
      try {
        const body = slice.length === 1 ? slice[0].req : slice.map((s) => s.req);
        const { json, ms } = await postJson(endpoint.url, body);
        const arr = Array.isArray(json) ? json : [json];
        if (arr.length !== slice.length) throw new Error('Short batch response');
        const byId = new Map(arr.map((x) => [x.id, x]));
        for (let i = 0; i < slice.length; i++) {
          const item = slice[i];
          const resp = byId.get(item.req.id);
          const idx = cursor + i;
          if (!resp || resp.error) {
            results[idx] = { ok: false, revert: true, error: resp?.error?.message || 'reverted' };
          } else if (item.raw) {
            results[idx] = { ok: true, revert: false, value: resp.result };
          } else if (!resp.result || resp.result === '0x') {
            results[idx] = { ok: false, revert: true, error: 'empty return' };
          } else {
            try {
              results[idx] = { ok: true, revert: false, values: decodeResult(item.out, resp.result), hex: resp.result };
            } catch (decErr) {
              results[idx] = { ok: false, revert: true, error: decErr.message };
            }
          }
        }
        rpcHealth[chainKey].activeUrl = endpoint.url;
        rpcHealth[chainKey].activeLabel = endpoint.label;
        rpcHealth[chainKey].okCount++;
        rpcHealth[chainKey].lastMs = ms;
        rpcHealth[chainKey].lastError = null;
        cursor += slice.length;
        succeeded = true;
        break;
      } catch (err) {
        rpcHealth[chainKey].failCount++;
        rpcHealth[chainKey].lastError = String(err.message || err);
        lastErr = err;
      }
    }
    if (!succeeded) throw lastErr || new Error(`Batch RPC failed on ${net.name}`);
  }
  return results;
}
