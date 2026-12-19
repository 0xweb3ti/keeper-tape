// Resilient Multi-Endpoint JSON-RPC Engine with Hedged Parallel Racing,
// strict 4.5s timeouts, automatic batch splitting, and latency telemetry.

import { NETWORKS, NETWORK_LIST } from './config.js?v=bd2';
import { encodeCall, decodeResult } from './crypto.js?v=bd2';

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
  return JSON.parse(JSON.stringify(rpcHealth));
}

async function postJson(url, payload, timeoutMs = 4500) {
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

function orderedEndpoints(chainKey) {
  const net = NETWORKS[chainKey];
  let idx = net.rpcs.findIndex((r) => r.url === rpcHealth[chainKey].activeUrl);
  if (idx < 0) idx = 0;
  return [...net.rpcs.slice(idx), ...net.rpcs.slice(0, idx)];
}

/**
 * Races the primary RPC against a backup RPC after a 1100ms hedge delay so a regional ISP
 * stall on one node never blocks the UI.
 */
async function hedgedPost(chainKey, endpoints, buildPayload) {
  const primary = endpoints[0];
  const backups = endpoints.slice(1);

  const tryEndpoint = async (ep) => {
    const payload = buildPayload(ep);
    const { json, ms } = await postJson(ep.url, payload, 4500);
    if (!Array.isArray(json) && json?.error) {
      const msg = json.error.message || `RPC error ${json.error.code}`;
      const err = new Error(msg);
      if (json.error.code === 3 || /revert/i.test(msg)) {
        err.isEvmRevert = true;
      }
      throw err;
    }
    rpcHealth[chainKey].activeUrl = ep.url;
    rpcHealth[chainKey].activeLabel = ep.label;
    rpcHealth[chainKey].okCount++;
    rpcHealth[chainKey].lastMs = ms;
    rpcHealth[chainKey].lastError = null;
    return { ep, json };
  };

  if (!backups.length) return tryEndpoint(primary);

  return new Promise((resolve, reject) => {
    let settled = false;
    let pending = 1;
    let lastErr = null;
    let hedgeTimer = null;

    const onSuccess = (val) => {
      if (settled) return;
      settled = true;
      if (hedgeTimer) clearTimeout(hedgeTimer);
      resolve(val);
    };

    const onFail = (err) => {
      if (settled) return;
      if (err?.isEvmRevert) {
        settled = true;
        if (hedgeTimer) clearTimeout(hedgeTimer);
        reject(err);
        return;
      }
      rpcHealth[chainKey].failCount++;
      rpcHealth[chainKey].lastError = String(err?.message || err);
      lastErr = err;
      pending--;
      if (pending === 0 && !hedgeTimer) {
        settled = true;
        reject(lastErr || new Error('All RPC endpoints failed'));
      }
    };

    const launchBackups = () => {
      hedgeTimer = null;
      if (settled) return;
      for (const bp of backups.slice(0, 2)) {
        pending++;
        tryEndpoint(bp).then(onSuccess, onFail);
      }
      if (pending === 0) {
        settled = true;
        reject(lastErr || new Error('All RPC endpoints failed'));
      }
    };

    // If primary hasn't answered in 1100ms (or fails early), fire backup endpoints concurrently
    hedgeTimer = setTimeout(launchBackups, 1100);
    tryEndpoint(primary).then(onSuccess, (err) => {
      if (hedgeTimer) {
        clearTimeout(hedgeTimer);
        launchBackups();
      }
      onFail(err);
    });
  });
}

export async function rpcRequest(chainKey, method, params = []) {
  const net = NETWORKS[chainKey];
  if (!net) throw new Error(`Unknown chain: ${chainKey}`);
  const endpoints = orderedEndpoints(chainKey);
  const { json } = await hedgedPost(chainKey, endpoints, () => ({
    jsonrpc: '2.0',
    id: 1,
    method,
    params,
  }));
  return json.result;
}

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
  // Use chunk size 10 and execute up to 5 chunks concurrently so an entire chain's containers resolve in 1 round-trip!
  const CHUNK = 10;
  const chunks = [];
  for (let cursor = 0; cursor < prepared.length; cursor += CHUNK) {
    chunks.push({ cursor, slice: prepared.slice(cursor, cursor + CHUNK) });
  }

  const MAX_PARALLEL_CHUNKS = 5;
  let cIdx = 0;
  const runChunkWorker = async () => {
    while (cIdx < chunks.length) {
      const { cursor, slice } = chunks[cIdx++];
      const endpoints = orderedEndpoints(chainKey);
      const eligible = endpoints.filter((e) => (e.maxBatch || 10) >= slice.length);
      const pool = eligible.length ? eligible : endpoints;

      const { json } = await hedgedPost(chainKey, pool, () => (
        slice.length === 1 ? slice[0].req : slice.map((s) => s.req)
      ));

      const arr = Array.isArray(json) ? json : [json];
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
    }
  };

  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_CHUNKS, chunks.length) }, runChunkWorker));
  return results;
}
