// High-Velocity JSON-RPC + Multicall3 Engine
// - Collapses 100+ eth_call / eth_getBalance reads per chain into ONE single Multicall3 HTTP request (~300ms!)
// - Uses 1600ms hedged parallel failover across CORS-verified global Anycast RPCs (zero rate-limit storms)

import { NETWORKS, NETWORK_LIST, MULTICALL3_ADDRESS } from './config.js?v=bd4';
import { SEL, encodeCall, decodeResult, encodeMulticall3, decodeMulticall3 } from './crypto.js?v=bd4';
import { t } from './i18n.js?v=bd4';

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

async function postJson(url, payload, timeoutMs = 4000) {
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

async function hedgedPost(chainKey, endpoints, buildPayload) {
  const primary = endpoints[0];
  const backups = endpoints.slice(1);

  const tryEndpoint = async (ep) => {
    const payload = buildPayload(ep);
    const { json, ms } = await postJson(ep.url, payload, 4000);
    if (!Array.isArray(json) && json?.error) {
      const msg = json.error.message || `RPC error ${json.error.code}`;
      const err = new Error(msg);
      if (json.error.code === 3 || /revert/i.test(msg)) err.isEvmRevert = true;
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

    hedgeTimer = setTimeout(launchBackups, 1500);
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
  if (!net) throw new Error(t('err.unknownChain', { chain: chainKey }));
  const endpoints = orderedEndpoints(chainKey);
  const { json } = await hedgedPost(chainKey, endpoints, () => ({
    jsonrpc: '2.0',
    id: 1,
    method,
    params,
  }));
  return json.result;
}

/**
 * Executes a batch of reads. Whenever >= 3 items are eth_call / eth_getBalance,
 * automatically packs up to 60 calls per Multicall3.aggregate3 request (1 single HTTP round-trip!).
 */
export async function rpcBatch(chainKey, items, blockTag = 'latest') {
  const net = NETWORKS[chainKey];
  if (!net) throw new Error(t('err.unknownChain', { chain: chainKey }));
  if (!items.length) return [];

  const canMulticall = items.length >= 3 && items.every((it) => !it.method || it.method === 'eth_getBalance');
  if (canMulticall) {
    try {
      const MC_CHUNK = 55;
      const outResults = new Array(items.length);
      const groups = [];
      for (let start = 0; start < items.length; start += MC_CHUNK) {
        groups.push({ start, slice: items.slice(start, start + MC_CHUNK) });
      }
      await Promise.all(
        groups.map(async ({ start, slice }) => {
          const mcCalls = slice.map((it) => {
            if (it.method === 'eth_getBalance') {
              return {
                target: MULTICALL3_ADDRESS,
                callData: encodeCall(SEL.getEthBalance, ['address'], [it.params[0]]),
              };
            }
            return {
              target: it.to,
              callData: it.data || encodeCall(it.sel, it.types || [], it.values || []),
            };
          });
          const aggData = encodeMulticall3(mcCalls);
          const rawHex = await rpcRequest(chainKey, 'eth_call', [{ to: MULTICALL3_ADDRESS, data: aggData }, blockTag]);
          const decoded = decodeMulticall3(rawHex);
          for (let i = 0; i < slice.length; i++) {
            const it = slice[i];
            const r = decoded[i];
            const idx = start + i;
            if (!r || !r.success || !r.returnHex || r.returnHex === '0x') {
              outResults[idx] = { ok: false, revert: true, error: 'reverted' };
            } else if (it.method === 'eth_getBalance') {
              const [bal] = decodeResult(['uint'], r.returnHex);
              outResults[idx] = { ok: true, revert: false, value: '0x' + bal.toString(16) };
            } else {
              try {
                outResults[idx] = { ok: true, revert: false, values: decodeResult(it.out || [], r.returnHex), hex: r.returnHex };
              } catch (decErr) {
                outResults[idx] = { ok: false, revert: true, error: decErr.message };
              }
            }
          }
        }),
      );
      return outResults;
    } catch {
      // Fallback transparently to JSON-RPC batch below if Multicall3 fails on any huge read()
    }
  }

  // Standard JSON-RPC batch fallback (used for eth_getStorageAt or large file byte reads)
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
  const CHUNK = 10;
  const chunks = [];
  for (let cursor = 0; cursor < prepared.length; cursor += CHUNK) {
    chunks.push({ cursor, slice: prepared.slice(cursor, cursor + CHUNK) });
  }

  let cIdx = 0;
  const worker = async () => {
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
  await Promise.all(Array.from({ length: Math.min(3, chunks.length) }, worker));
  return results;
}
