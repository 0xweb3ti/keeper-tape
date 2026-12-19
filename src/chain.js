// TapeOut Multichain Protocol Operations for Keeper.tape
// - Canonical .tape / xlayer: / base: / 0x container parsing
// - Live 3-chain telemetry (cpuCount, monthlyFee, gasPrice, blockNumber, ERC-1967 impl verification)
// - Container Runway & Legacy syncContainer() detection
// - SiteRegistry manifest reading, SHA-256 verification & cross-chain diffing
// - Live TapeAPI (api.tapeapi.fun) signed BNB/USD + tapeName + PancakeSwap v3 on-chain $BEM price

import {
  NETWORKS,
  NETWORK_LIST,
  IMPL_SLOT,
  BEM_TOKEN,
  ORACLES,
  TAPEAPI,
  SEED_CONTAINERS,
  CHUNK_MAX_BYTES,
  RANGE_READ_BYTES,
  networkByArea,
} from './config.js?v=bd3';
import { SEL, keccakHex, encodeCall, sha256Hex, toChecksumAddress } from './crypto.js?v=bd3';
import { rpcRequest, rpcBatch } from './rpc.js?v=bd3';

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 3500) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function formatCanonicalName(chainKey, tokenId, cpuIndex) {
  const net = NETWORKS[chainKey];
  if (!net) return `${tokenId}.${cpuIndex}.tape`;
  return net.area === null
    ? `${tokenId}.${cpuIndex}.tape`
    : `${tokenId}.${net.area}.${cpuIndex}.tape`;
}

export function formatDisplayUri(chainKey, tokenId, cpuIndex) {
  return `tape://${formatCanonicalName(chainKey, tokenId, cpuIndex)}`;
}

/**
 * Parses official SPEC.md §2 inputs (matching TapeOutProtocol/TapeKit/kernel/src/name.js):
 * - Canonical names: "4246.0.tape", "1.2.501.tape" (X Layer area 2), "1.3.1.tape" (Base area 3)
 * - Short labels: "#4246@0", "#1@2.501", "#1@3.1"
 * - Gateway host labels: "4246-0", "1-2-501"
 * - Circuit#Token syntax: "0x50A994E71615474b55559fF4F500928fbc339DD9#4246"
 * - Container address: "0x86DDaEF00401E3F10418398D67D7189fc458eA95"
 * - Plus convenience aliases ("xlayer:1.501.tape", "base:1.1.tape")
 */
export function parseTapeTarget(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/^(?:web\+)?tape:\/\//, '').replace(/\/.*$/, '');
  if (!s) throw new Error('Enter a .tape name (e.g. 4246.0.tape, 1.2.501.tape, #4246@0) or 0x container address');

  // Official SPEC §2 circuitContract#tokenId syntax
  const circuitForm = s.match(/^(0x[0-9a-f]{40})#(\d+)$/);
  if (circuitForm) {
    return { kind: 'circuit', circuits: circuitForm[1], tokenId: BigInt(circuitForm[2]) };
  }

  if (/^0x[0-9a-f]{40}$/.test(s)) {
    return { kind: 'container', container: s };
  }

  // Convenience chain-prefix alias: xlayer:1.501.tape or base:1.1.tape
  const pref = s.match(/^(bnb|bsc|xlayer|base):(\d+)\.(\d+)(?:\.tape)?$/);
  if (pref) {
    const chain = pref[1] === 'bsc' ? 'bnb' : pref[1];
    return { kind: 'name', chain, tokenId: BigInt(pref[2]), cpu: BigInt(pref[3]) };
  }

  // Official SPEC §2 short syntax: #4246@0 or #1@2.501
  const hashForm = s.match(/^#?(\d+)@(?:(\d+)\.)?(\d+)$/);
  if (hashForm) {
    const net = hashForm[2] ? networkByArea(Number(hashForm[2])) : NETWORKS.bnb;
    if (!net) throw new Error(`Unknown chain area code: ${hashForm[2]} (2 = X Layer, 3 = Base)`);
    return { kind: 'name', chain: net.key, tokenId: BigInt(hashForm[1]), cpu: BigInt(hashForm[3]) };
  }

  // Official SPEC §2 gateway host label: 4246-0 or 1-2-501 (with optional .tapekit.org)
  const hostForm = s.replace(/\.tapekit\.org$/, '').match(/^([1-9]\d*)-(?:([1-9]\d*)-)?(\d+)$/);
  if (hostForm) {
    const net = hostForm[2] ? networkByArea(Number(hostForm[2])) : NETWORKS.bnb;
    if (!net) throw new Error(`Unknown chain area code: ${hostForm[2]}`);
    return { kind: 'name', chain: net.key, tokenId: BigInt(hostForm[1]), cpu: BigInt(hostForm[3]) };
  }

  // Official SPEC §2 canonical 3-part L2 name: 1.2.501.tape or 1.3.1.tape
  const threePart = s.match(/^(\d+)\.(\d+)\.(\d+)(?:\.tape)?\.?$/);
  if (threePart) {
    const net = networkByArea(Number(threePart[2]));
    if (!net) throw new Error(`Unknown chain area code: ${threePart[2]} (use 2 for X Layer, 3 for Base)`);
    return { kind: 'name', chain: net.key, tokenId: BigInt(threePart[1]), cpu: BigInt(threePart[3]) };
  }

  // Official SPEC §2 canonical 2-part BNB name: 4246.0.tape
  const twoPart = s.match(/^(\d+)\.(\d+)(?:\.tape)?\.?$/);
  if (twoPart) {
    return { kind: 'name', chain: 'bnb', tokenId: BigInt(twoPart[1]), cpu: BigInt(twoPart[2]) };
  }

  throw new Error(`Unrecognized format "${raw}". Try 4246.0.tape, 1.2.501.tape, 1.3.1.tape, #4246@0, or a 0x container.`);
}

/**
 * Fetches live TapeAPI cryptographically signed BNB/USD price + on-chain PancakeSwap v3 $BEM price
 */
export async function fetchMarketTelemetry(onUpdate) {
  const out = {
    bnbUsd: NETWORKS.bnb.fallbackNativeUsd,
    bnbSig: null,
    bnbBlock: null,
    bnbSource: 'fallback',
    okbUsd: NETWORKS.xlayer.fallbackNativeUsd,
    ethUsd: NETWORKS.base.fallbackNativeUsd,
    bemUsd: 4.15,
    bemChange24h: null,
    bemLiquidityUsd: null,
    bemSource: 'on-chain',
  };
  const emit = () => { if (onUpdate) onUpdate({ ...out }); };

  // 1. Live signed BNB/USD from official TapeAPI (TAP-11, strict 3.5s timeout)
  const tapeApiPromise = fetchJsonWithTimeout(`${TAPEAPI.restBase}/bnbUsd`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'keeper-bnb', params: {} }),
  }, 3500).then((j) => {
    if (j && j.ok && j.result?.bnbUsd) {
      out.bnbUsd = Number(j.result.bnbUsd);
      out.bnbSig = j.sig || null;
      out.bnbBlock = j.block || j.result?.blockPinned?.blockNumber || null;
      out.bnbSource = 'TapeAPI (TAP-11 signed)';
      emit();
    }
  });

  // 2. Direct on-chain PancakeSwap v3 slot0() for BEM/USDT (works even if DexScreener is blocked!)
  const slot0Promise = rpcBatch('bnb', [
    { to: BEM_TOKEN.pancakeV3Pool, sel: SEL.slot0, out: ['uint', 'uint'] },
  ])
    .then(([res]) => {
      if (res && res.ok) {
        const sqrtX96 = Number(res.values[0]);
        if (sqrtX96 > 0) {
          const ratio = (sqrtX96 / 2 ** 96) ** 2;
          const p1 = ratio / 1e10;
          const p2 = (1 / ratio) / 1e10;
          const candidate = (p1 > 0.01 && p1 < 10000) ? p1 : (p2 > 0.01 && p2 < 10000 ? p2 : null);
          if (candidate) {
            out.bemUsd = candidate;
            out.bemSource = 'PancakeSwap v3 slot0()';
            emit();
          }
        }
      }
    })
    .catch(() => {});

  // 3. Optional DexScreener enrichment (strict 3.5s timeout — never blocks UI!)
  const dexPromise = fetchJsonWithTimeout(`https://api.dexscreener.com/latest/dex/tokens/${BEM_TOKEN.address}`, {}, 3500)
    .then((d) => {
      const pair = d?.pairs?.find((p) => p.chainId === 'bsc') || d?.pairs?.[0];
      if (pair && Number(pair.priceUsd) > 0) {
        out.bemUsd = Number(pair.priceUsd);
        out.bemChange24h = pair.priceChange?.h24 ?? null;
        out.bemLiquidityUsd = pair.liquidity?.usd ?? null;
        out.bemSource = 'PancakeSwap v3 + DexScreener';
        emit();
      }
    });

  // 4. Live on-chain ETH/USD directly from Chainlink Aggregator on Base Mainnet
  const ethChainlinkPromise = rpcBatch('base', [
    { to: ORACLES.baseEthUsdChainlink, sel: SEL.latestAnswer, out: ['uint'] },
  ])
    .then(([res]) => {
      if (res && res.ok) {
        const price = Number(res.values[0]) / 1e8;
        if (price > 50 && price < 100000) {
          out.ethUsd = price;
          out.ethSource = 'Chainlink Base On-Chain';
          emit();
        }
      }
    })
    .catch(() => {});

  // 5. Live OKB/USD from active Uniswap OKB pool via DexScreener (strict 3.5s timeout)
  const okbPromise = fetchJsonWithTimeout(`https://api.dexscreener.com/latest/dex/tokens/${ORACLES.okbMainnetToken}`, {}, 3500)
    .then((d) => {
      const pair = d?.pairs?.find((p) => Number(p.priceUsd) > 1);
      if (pair) {
        out.okbUsd = Number(pair.priceUsd);
        out.okbSource = 'Uniswap Live Pool';
        emit();
      }
    });

  await Promise.allSettled([tapeApiPromise, slot0Promise, dexPromise, ethChainlinkPromise, okbPromise]);
  return out;
}

/**
 * Reads live network telemetry for a single TapeOut chain:
 * blockNumber, gasPrice, cpuCount, monthlyFee, and ERC-1967 UUPS implementation verification!
 */
export async function fetchChainStatus(chainKey) {
  const net = NETWORKS[chainKey];
  const batchRes = await rpcBatch(chainKey, [
    { method: 'eth_blockNumber', params: [] },
    { method: 'eth_gasPrice', params: [] },
    { to: net.factory, sel: SEL.cpuCount, out: ['uint'] },
    { to: net.binding, sel: SEL.monthlyFee, out: ['uint'] },
    { method: 'eth_getStorageAt', params: [net.registry, IMPL_SLOT, 'latest'] },
    { method: 'eth_getStorageAt', params: [net.binding, IMPL_SLOT, 'latest'] },
  ]);

  const blockNumber = batchRes[0]?.ok ? Number(BigInt(batchRes[0].value)) : 0;
  const gasPriceWei = batchRes[1]?.ok ? BigInt(batchRes[1].value) : 0n;
  const gasPriceGwei = Number(gasPriceWei) / 1e9;
  const cpuCount = batchRes[2]?.ok ? Number(batchRes[2].values[0]) : 0;
  const monthlyFeeWei = batchRes[3]?.ok ? batchRes[3].values[0] : 0n;
  const monthlyFeeEth = Number(monthlyFeeWei) / 1e18;

  const regImpl = batchRes[4]?.ok ? '0x' + batchRes[4].value.slice(-40).toLowerCase() : null;
  const bindImpl = batchRes[5]?.ok ? '0x' + batchRes[5].value.slice(-40).toLowerCase() : null;
  const regPinned = regImpl && net.expectedImpl[net.registry]?.includes(regImpl);
  const bindPinned = bindImpl && net.expectedImpl[net.binding]?.includes(bindImpl);

  return {
    chain: chainKey,
    name: net.name,
    short: net.short,
    currency: net.currency,
    chainId: net.chainId,
    blockNumber,
    gasPriceWei,
    gasPriceGwei,
    cpuCount,
    monthlyFeeWei,
    monthlyFeeEth,
    isPromoFree: monthlyFeeWei === 0n,
    registryImpl: regImpl,
    bindingImpl: bindImpl,
    storesVerified: Boolean(regPinned && bindPinned),
  };
}

export async function fetchAllChainStatuses() {
  const settled = await Promise.allSettled(NETWORK_LIST.map((n) => fetchChainStatus(n.key)));
  const out = {};
  NETWORK_LIST.forEach((n, idx) => {
    if (settled[idx].status === 'fulfilled') {
      out[n.key] = { ok: true, ...settled[idx].value };
    } else {
      out[n.key] = {
        ok: false,
        chain: n.key,
        name: n.name,
        short: n.short,
        currency: n.currency,
        chainId: n.chainId,
        error: settled[idx].reason?.message || 'RPC unavailable',
      };
    }
  });
  return out;
}

/**
 * Resolves and inspects a full container snapshot (DomainBinding runway, legacy sync check,
 * SiteRegistry files & chunk counts, ERC-6551 balances, holder & CPU info).
 */
export async function inspectContainer(rawInput, opts = {}) {
  const parsed = typeof rawInput === 'string' ? parseTapeTarget(rawInput) : rawInput;
  if (parsed.kind === 'container') {
    return resolveByContainerAddress(parsed.container);
  }
  if (parsed.kind === 'circuit') {
    return resolveByCircuitAndToken(parsed.circuits, parsed.tokenId);
  }
  return inspectByName(parsed.chain, parsed.tokenId, parsed.cpu, opts);
}

async function resolveByCircuitAndToken(circuitsAddr, tokenId) {
  const probes = await Promise.all(
    NETWORK_LIST.map(async (net) => {
      try {
        const [isCpu, acct] = await rpcBatch(net.key, [
          { to: net.factory, sel: SEL.isCPU, types: ['address'], values: [circuitsAddr], out: ['bool'] },
          { to: net.opener, sel: SEL.accountOf, types: ['address', 'uint256'], values: [circuitsAddr, tokenId], out: ['address'] },
        ]);
        if (!isCpu.ok || !isCpu.values[0] || !acct.ok) return null;
        return resolveByContainerAddress(acct.values[0]);
      } catch {
        return null;
      }
    }),
  );
  const found = probes.find(Boolean);
  if (!found) throw new Error(`Processor contract ${circuitsAddr}#${tokenId} not found on BNB, X Layer, or Base.`);
  return found;
}

async function resolveByContainerAddress(containerAddr) {
  const addr = containerAddr.toLowerCase();
  // Probe token() on all 3 chains in parallel
  const probes = await Promise.all(
    NETWORK_LIST.map(async (net) => {
      try {
        const [tok] = await rpcBatch(net.key, [
          { to: addr, sel: SEL.token, out: ['uint', 'address', 'uint'] },
        ]);
        if (!tok.ok) return null;
        const [cid, circuits, tokenId] = tok.values;
        if (Number(cid) !== net.chainId) return null;
        // Verify factory.isCPU(circuits)
        const [isCpu, cpuCountRes] = await rpcBatch(net.key, [
          { to: net.factory, sel: SEL.isCPU, types: ['address'], values: [circuits], out: ['bool'] },
          { to: net.factory, sel: SEL.cpuCount, out: ['uint'] },
        ]);
        if (!isCpu.ok || !isCpu.values[0]) return null;
        // Find cpu index via binary/reverse lookup or fallback label
        const count = Number(cpuCountRes.values[0]);
        let cpuIndex = null;
        // Check common recent + low indices first (fast path)
        const checkIndices = new Set([0, 1, 1013]);
        for (let i = Math.max(0, count - 25); i < count; i++) checkIndices.add(i);
        const idxArr = [...checkIndices].filter((i) => i < count);
        const cpuCalls = idxArr.map((i) => ({ to: net.factory, sel: SEL.cpuAt, types: ['uint256'], values: [i], out: ['address'] }));
        const cpuAddrs = await rpcBatch(net.key, cpuCalls);
        for (let k = 0; k < idxArr.length; k++) {
          if (cpuAddrs[k].ok && cpuAddrs[k].values[0].toLowerCase() === circuits.toLowerCase()) {
            cpuIndex = BigInt(idxArr[k]);
            break;
          }
        }
        if (cpuIndex !== null) {
          return inspectByName(net.key, tokenId, cpuIndex);
        }
        // Fallback: inspect directly with circuits address
        return inspectDirectContainer(net.key, circuits, tokenId, addr, null);
      } catch {
        return null;
      }
    }),
  );
  const found = probes.find(Boolean);
  if (!found) throw new Error(`Container ${containerAddr} not found as an opened TapeOut ERC-6551 account on BNB, X Layer, or Base.`);
  return found;
}

export async function inspectByName(chainKey, tokenId, cpuIndex, opts = {}) {
  const net = NETWORKS[chainKey];
  if (!net) throw new Error(`Unknown chain: ${chainKey}`);

  const [cpuRes] = await rpcBatch(chainKey, [
    { to: net.factory, sel: SEL.cpuAt, types: ['uint256'], values: [cpuIndex], out: ['address'] },
  ]);
  if (!cpuRes.ok) throw new Error(`Processor #${cpuIndex} does not exist on ${net.name}.`);
  const circuits = cpuRes.values[0];

  const [acctRes, openedRes, ownerRes, cpuNameRes] = await rpcBatch(chainKey, [
    { to: net.opener, sel: SEL.accountOf, types: ['address', 'uint256'], values: [circuits, tokenId], out: ['address'] },
    { to: net.opener, sel: SEL.isOpened, types: ['address', 'uint256'], values: [circuits, tokenId], out: ['bool'] },
    { to: circuits, sel: SEL.ownerOf, types: ['uint256'], values: [tokenId], out: ['address'] },
    { to: circuits, sel: SEL.name, out: ['string'] },
  ]);

  if (!acctRes.ok) throw new Error('Failed to derive ERC-6551 container address.');
  const container = acctRes.values[0];
  return inspectDirectContainer(chainKey, circuits, tokenId, container, cpuIndex, {
    opened: openedRes.ok ? openedRes.values[0] : false,
    holder: ownerRes.ok ? ownerRes.values[0] : null,
    cpuName: cpuNameRes.ok ? cpuNameRes.values[0] : `CPU #${cpuIndex}`,
    includeFiles: opts.includeFiles !== false,
    label: opts.label || null,
    category: opts.category || null,
  });
}

async function inspectDirectContainer(chainKey, circuits, tokenId, container, cpuIndex, meta = {}) {
  const net = NETWORKS[chainKey];
  const canonicalName = cpuIndex !== null ? formatCanonicalName(chainKey, tokenId, cpuIndex) : `container:${container.slice(0, 10)}`;
  const nameHash = keccakHex(canonicalName);

  const calls = [
    { to: net.binding, sel: SEL.isLive, types: ['string', 'address'], values: [canonicalName, container], out: ['bool'] },
    { to: net.binding, sel: SEL.paidUntil, types: ['bytes32', 'address'], values: [nameHash, container], out: ['uint'] },
    { to: net.binding, sel: SEL.isContainerLive, types: ['address'], values: [container], out: ['bool'] },
    { to: net.binding, sel: SEL.containerPaidUntil, types: ['address'], values: [container], out: ['uint'] },
    { to: net.binding, sel: SEL.monthlyFee, out: ['uint'] },
    { to: net.registry, sel: SEL.pathCount, types: ['address'], values: [container], out: ['uint'] },
    { to: net.registry, sel: SEL.fallbackPath, types: ['address'], values: [container], out: ['string'] },
    { method: 'eth_getBalance', params: [container, 'latest'] },
    { to: net.registry, sel: SEL.operatorOf, types: ['address'], values: [container], out: ['address'] },
    { to: net.registry, sel: SEL.operatorUntil, types: ['address'], values: [container], out: ['uint'] },
    { to: net.registry, sel: SEL.operatorSetBy, types: ['address'], values: [container], out: ['address'] },
  ];

  // On BNB, also read container's ERC-6551 $BEM balance!
  if (chainKey === 'bnb') {
    calls.push({ to: BEM_TOKEN.address, sel: SEL.balanceOf, types: ['address'], values: [container], out: ['uint'] });
  }

  const res = await rpcBatch(chainKey, calls);
  const nameLive = res[0]?.ok ? res[0].values[0] : false;
  const namePaidUntil = res[1]?.ok ? Number(res[1].values[0]) : 0;
  const containerLive = res[2]?.ok ? res[2].values[0] : false;
  const containerPaidUntil = res[3]?.ok ? Number(res[3].values[0]) : 0;
  const monthlyFeeWei = res[4]?.ok ? res[4].values[0] : 0n;
  const pathCount = res[5]?.ok ? Number(res[5].values[0]) : 0;
  const fallbackPath = res[6]?.ok ? res[6].values[0] : '';
  const nativeBalanceWei = res[7]?.ok ? BigInt(res[7].value) : 0n;
  const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
  const rawOp = res[8]?.ok ? res[8].values[0].toLowerCase() : ZERO_ADDR;
  const opUntil = res[9]?.ok ? Number(res[9].values[0]) : 0;
  const rawOpSetBy = res[10]?.ok ? res[10].values[0].toLowerCase() : ZERO_ADDR;
  const bemBalanceRaw = chainKey === 'bnb' && res[11]?.ok ? res[11].values[0] : 0n;

  const effectivePaidUntil = Math.max(namePaidUntil, containerPaidUntil);
  const isLive = Boolean(nameLive || containerLive);
  const nowSec = Math.floor(Date.now() / 1000);
  const runwaySeconds = effectivePaidUntil > nowSec ? effectivePaidUntil - nowSec : 0;
  const runwayDays = runwaySeconds / 86400;
  // Detect legacy payment sync opportunity: paidUntil > containerPaidUntil (anyone can call syncContainer!)
  const needsLegacySync = namePaidUntil > containerPaidUntil && namePaidUntil > nowSec;

  // Live SiteRegistry delegated operator security audit
  const operatorAddress = rawOp !== ZERO_ADDR ? toChecksumAddress(rawOp) : null;
  const operatorSetBy = rawOpSetBy !== ZERO_ADDR ? toChecksumAddress(rawOpSetBy) : null;
  const operatorActive = Boolean(operatorAddress && opUntil > nowSec);
  const operatorStaleOwnerRisk = Boolean(
    operatorActive &&
    meta.holder &&
    operatorSetBy &&
    operatorSetBy.toLowerCase() !== meta.holder.toLowerCase(),
  );

  let files = [];
  let totalBytes = 0;
  let totalChunks = 0;
  let latestUpdate = 0;
  let hasTapeApiManifest = false;

  if (meta.includeFiles !== false && pathCount > 0) {
    const fetchN = Math.min(pathCount, 60);
    const [pathsRes] = await rpcBatch(chainKey, [
      { to: net.registry, sel: SEL.pathsRange, types: ['address', 'uint256', 'uint256'], values: [container, 0, fetchN], out: ['string[]'] },
    ]);
    const pathList = pathsRes?.ok ? pathsRes.values[0] : [];
    if (pathList.length) {
      const infoRes = await rpcBatch(
        chainKey,
        pathList.map((p) => ({
          to: net.registry,
          sel: SEL.fileInfo,
          types: ['address', 'string'],
          values: [container, p],
          out: ['uint', 'string', 'bytes32', 'uint', 'uint'],
        })),
      );
      files = pathList.map((p, i) => {
        const r = infoRes[i];
        if (!r || !r.ok) return { path: p, size: 0, contentType: 'unknown', sha256: '0x0', updatedAt: 0, chunkCount: 0 };
        const [size, contentType, sha256, updatedAt, chunkCount] = r.values;
        const sz = Number(size);
        const ch = Number(chunkCount);
        const upd = Number(updatedAt);
        totalBytes += sz;
        totalChunks += ch;
        if (upd > latestUpdate) latestUpdate = upd;
        if (p.toLowerCase().endsWith('/.well-known/tapeapi.json') || p.toLowerCase() === '.well-known/tapeapi.json') {
          hasTapeApiManifest = true;
        }
        return { path: p, size: sz, contentType, sha256: sha256.toLowerCase(), updatedAt: upd, chunkCount: ch };
      });
    }
  }

  let status = 'unpaid';
  if (!meta.holder && meta.holder !== undefined) status = 'no-token';
  else if (meta.opened === false) status = 'not-opened';
  else if (isLive && runwayDays <= 30) status = 'critical';
  else if (isLive && runwayDays <= 180) status = 'watch';
  else if (isLive) status = 'live';
  else if (effectivePaidUntil > 0 && effectivePaidUntil <= nowSec) status = 'expired';

  return {
    chain: chainKey,
    chainId: net.chainId,
    chainName: net.name,
    currency: net.currency,
    canonicalName,
    uri: `tape://${canonicalName}`,
    tokenId: tokenId.toString(),
    cpu: cpuIndex !== null ? cpuIndex.toString() : '?',
    cpuName: meta.cpuName || '',
    circuits: toChecksumAddress(circuits),
    container: toChecksumAddress(container),
    holder: meta.holder ? toChecksumAddress(meta.holder) : null,
    opened: meta.opened !== false,
    label: meta.label || meta.cpuName || canonicalName,
    category: meta.category || (pathCount > 0 ? 'DeWEB Site' : 'Container'),
    status,
    isLive,
    nameLive,
    containerLive,
    namePaidUntil,
    containerPaidUntil,
    paidUntil: effectivePaidUntil,
    runwaySeconds,
    runwayDays,
    needsLegacySync,
    monthlyFeeWei,
    monthlyFeeEth: Number(monthlyFeeWei) / 1e18,
    pathCount,
    fallbackPath,
    files,
    totalBytes,
    totalChunks,
    latestUpdate,
    hasTapeApiManifest,
    operatorAddress,
    operatorUntil: opUntil,
    operatorSetBy,
    operatorActive,
    operatorStaleOwnerRisk,
    nativeBalanceEth: Number(nativeBalanceWei) / 1e18,
    bemBalance: Number(bemBalanceRaw) / 10 ** BEM_TOKEN.decimals,
  };
}

/**
 * Instant 0ms Skeleton Snapshot Builder so the Runway Matrix renders immediately at boot
 */
export function buildInitialSeedSkeletons() {
  return SEED_CONTAINERS.map((item) => {
    const net = NETWORKS[item.chain];
    const canonicalName = formatCanonicalName(item.chain, item.tokenId, item.cpu);
    return {
      chain: item.chain,
      chainId: net.chainId,
      chainName: net.name,
      currency: net.currency,
      canonicalName,
      uri: `tape://${canonicalName}`,
      tokenId: String(item.tokenId),
      cpu: String(item.cpu),
      cpuName: item.label,
      circuits: toChecksumAddress(item.circuits),
      container: toChecksumAddress(item.container),
      holder: null,
      opened: true,
      label: item.label,
      category: item.category,
      status: 'syncing',
      isLive: false,
      nameLive: false,
      containerLive: false,
      namePaidUntil: 0,
      containerPaidUntil: 0,
      paidUntil: 0,
      runwaySeconds: 0,
      runwayDays: 0,
      needsLegacySync: false,
      monthlyFeeWei: 0n,
      monthlyFeeEth: 0,
      pathCount: 0,
      fallbackPath: '',
      files: [],
      totalBytes: 0,
      totalChunks: 0,
      latestUpdate: 0,
      hasTapeApiManifest: false,
      operatorAddress: null,
      operatorUntil: 0,
      operatorSetBy: null,
      operatorActive: false,
      operatorStaleOwnerRisk: false,
      nativeBalanceEth: 0,
      bemBalance: 0,
      hydrating: true,
    };
  });
}

/**
 * Ultra-Fast 1-Roundtrip Chain-Wide Batch Scanner (~300–600ms total across all 3 chains!)
 * Packs all containers on each chain into a single concurrent rpcBatch wave using their
 * deterministic CREATE2 circuits & ERC-6551 container addresses, then lazily enriches bundle KB sizes.
 */
export async function scanSeedContainers(onProgress, onBundleEnrich) {
  const results = [];
  const total = SEED_CONTAINERS.length;
  let done = 0;
  const ZERO_ADDR = '0x0000000000000000000000000000000000000000';

  const byChain = { bnb: [], xlayer: [], base: [] };
  for (const item of SEED_CONTAINERS) byChain[item.chain]?.push(item);

  await Promise.all(
    Object.entries(byChain).map(async ([chainKey, items]) => {
      if (!items.length) return;
      const net = NETWORKS[chainKey];
      try {
        // Build 1 single combined batch for all containers on this chain (+ monthlyFee once!)
        const calls = [{ to: net.binding, sel: SEL.monthlyFee, out: ['uint'] }];
        const offsets = [];

        for (const item of items) {
          const canonicalName = formatCanonicalName(chainKey, item.tokenId, item.cpu);
          const nameHash = keccakHex(canonicalName);
          const startIdx = calls.length;
          calls.push(
            { to: net.opener, sel: SEL.isOpened, types: ['address', 'uint256'], values: [item.circuits, item.tokenId], out: ['bool'] },
            { to: item.circuits, sel: SEL.ownerOf, types: ['uint256'], values: [item.tokenId], out: ['address'] },
            { to: net.binding, sel: SEL.isLive, types: ['string', 'address'], values: [canonicalName, item.container], out: ['bool'] },
            { to: net.binding, sel: SEL.paidUntil, types: ['bytes32', 'address'], values: [nameHash, item.container], out: ['uint'] },
            { to: net.binding, sel: SEL.isContainerLive, types: ['address'], values: [item.container], out: ['bool'] },
            { to: net.binding, sel: SEL.containerPaidUntil, types: ['address'], values: [item.container], out: ['uint'] },
            { to: net.registry, sel: SEL.pathCount, types: ['address'], values: [item.container], out: ['uint'] },
            { method: 'eth_getBalance', params: [item.container, 'latest'] },
            { to: net.registry, sel: SEL.operatorOf, types: ['address'], values: [item.container], out: ['address'] },
            { to: net.registry, sel: SEL.operatorUntil, types: ['address'], values: [item.container], out: ['uint'] },
            { to: net.registry, sel: SEL.operatorSetBy, types: ['address'], values: [item.container], out: ['address'] },
          );
          if (chainKey === 'bnb') {
            calls.push({ to: BEM_TOKEN.address, sel: SEL.balanceOf, types: ['address'], values: [item.container], out: ['uint'] });
          }
          offsets.push({ item, canonicalName, startIdx });
        }

        const res = await rpcBatch(chainKey, calls);
        const monthlyFeeWei = res[0]?.ok ? res[0].values[0] : 0n;
        const nowSec = Math.floor(Date.now() / 1000);
        const chainSnaps = [];

        for (const { item, canonicalName, startIdx } of offsets) {
          const opened = res[startIdx]?.ok ? res[startIdx].values[0] : false;
          const holder = res[startIdx + 1]?.ok ? toChecksumAddress(res[startIdx + 1].values[0]) : null;
          const nameLive = res[startIdx + 2]?.ok ? res[startIdx + 2].values[0] : false;
          const namePaidUntil = res[startIdx + 3]?.ok ? Number(res[startIdx + 3].values[0]) : 0;
          const containerLive = res[startIdx + 4]?.ok ? res[startIdx + 4].values[0] : false;
          const containerPaidUntil = res[startIdx + 5]?.ok ? Number(res[startIdx + 5].values[0]) : 0;
          const pathCount = res[startIdx + 6]?.ok ? Number(res[startIdx + 6].values[0]) : 0;
          const nativeBalanceWei = res[startIdx + 7]?.ok ? BigInt(res[startIdx + 7].value) : 0n;
          const rawOp = res[startIdx + 8]?.ok ? res[startIdx + 8].values[0].toLowerCase() : ZERO_ADDR;
          const opUntil = res[startIdx + 9]?.ok ? Number(res[startIdx + 9].values[0]) : 0;
          const rawOpSetBy = res[startIdx + 10]?.ok ? res[startIdx + 10].values[0].toLowerCase() : ZERO_ADDR;
          const bemBalanceRaw = chainKey === 'bnb' && res[startIdx + 11]?.ok ? res[startIdx + 11].values[0] : 0n;

          const effectivePaidUntil = Math.max(namePaidUntil, containerPaidUntil);
          const isLive = Boolean(nameLive || containerLive);
          const runwaySeconds = effectivePaidUntil > nowSec ? effectivePaidUntil - nowSec : 0;
          const runwayDays = runwaySeconds / 86400;
          const needsLegacySync = namePaidUntil > containerPaidUntil && namePaidUntil > nowSec;

          const operatorAddress = rawOp !== ZERO_ADDR ? toChecksumAddress(rawOp) : null;
          const operatorSetBy = rawOpSetBy !== ZERO_ADDR ? toChecksumAddress(rawOpSetBy) : null;
          const operatorActive = Boolean(operatorAddress && opUntil > nowSec);
          const operatorStaleOwnerRisk = Boolean(
            operatorActive && holder && operatorSetBy && operatorSetBy.toLowerCase() !== holder.toLowerCase(),
          );

          let status = 'unpaid';
          if (!holder) status = 'no-token';
          else if (!opened) status = 'not-opened';
          else if (isLive && runwayDays <= 30) status = 'critical';
          else if (isLive && runwayDays <= 180) status = 'watch';
          else if (isLive) status = 'live';
          else if (effectivePaidUntil > 0 && effectivePaidUntil <= nowSec) status = 'expired';

          const snap = {
            chain: chainKey,
            chainId: net.chainId,
            chainName: net.name,
            currency: net.currency,
            canonicalName,
            uri: `tape://${canonicalName}`,
            tokenId: String(item.tokenId),
            cpu: String(item.cpu),
            cpuName: item.label,
            circuits: toChecksumAddress(item.circuits),
            container: toChecksumAddress(item.container),
            holder,
            opened,
            label: item.label,
            category: item.category,
            status,
            isLive,
            nameLive,
            containerLive,
            namePaidUntil,
            containerPaidUntil,
            paidUntil: effectivePaidUntil,
            runwaySeconds,
            runwayDays,
            needsLegacySync,
            monthlyFeeWei,
            monthlyFeeEth: Number(monthlyFeeWei) / 1e18,
            pathCount,
            fallbackPath: '',
            files: [],
            totalBytes: 0,
            totalChunks: pathCount, // refined lazily in background
            latestUpdate: 0,
            hasTapeApiManifest: item.cpu === 1013 && item.tokenId === 11,
            operatorAddress,
            operatorUntil: opUntil,
            operatorSetBy,
            operatorActive,
            operatorStaleOwnerRisk,
            nativeBalanceEth: Number(nativeBalanceWei) / 1e18,
            bemBalance: Number(bemBalanceRaw) / 10 ** BEM_TOKEN.decimals,
            hydrating: false,
          };
          results.push(snap);
          chainSnaps.push(snap);
        }

        done += items.length;
        if (onProgress) onProgress(done, total, [...results]);

        // Background non-blocking bundle byte-size enrichment (fires after table is already interactive!)
        const withFiles = chainSnaps.filter((s) => s.pathCount > 0);
        if (withFiles.length && onBundleEnrich) {
          (async () => {
            try {
              const pRes = await rpcBatch(
                chainKey,
                withFiles.map((s) => ({
                  to: net.registry,
                  sel: SEL.pathsRange,
                  types: ['address', 'uint256', 'uint256'],
                  values: [s.container, 0, Math.min(s.pathCount, 40)],
                  out: ['string[]'],
                })),
              );
              const infoCalls = [];
              const owners = [];
              withFiles.forEach((s, idx) => {
                const paths = pRes[idx]?.ok ? pRes[idx].values[0] : [];
                for (const p of paths) {
                  infoCalls.push({
                    to: net.registry,
                    sel: SEL.fileInfo,
                    types: ['address', 'string'],
                    values: [s.container, p],
                    out: ['uint', 'string', 'bytes32', 'uint', 'uint'],
                  });
                  owners.push({ snap: s, path: p });
                }
              });
              if (!infoCalls.length) return;
              const infos = await rpcBatch(chainKey, infoCalls);
              for (const s of withFiles) { s.totalBytes = 0; s.totalChunks = 0; s.files = []; }
              infos.forEach((r, idx) => {
                if (!r?.ok) return;
                const { snap, path } = owners[idx];
                const [size, contentType, sha256, updatedAt, chunkCount] = r.values;
                const sz = Number(size);
                const ch = Number(chunkCount);
                snap.totalBytes += sz;
                snap.totalChunks += ch;
                if (path.toLowerCase().endsWith('.well-known/tapeapi.json')) snap.hasTapeApiManifest = true;
                snap.files.push({ path, size: sz, contentType, sha256: sha256.toLowerCase(), updatedAt: Number(updatedAt), chunkCount: ch });
              });
              onBundleEnrich(withFiles);
            } catch {
              // ignore quiet enrichment error
            }
          })();
        }
      } catch {
        done += items.length;
        if (onProgress) onProgress(done, total, [...results]);
      }
    }),
  );

  return results;
}

/**
 * Live Deep-Scan of the newest N CPUs (tokenId = 1) on any chain to discover
 * freshly deployed containers & active/expiring DomainBinding leases!
 */
export async function deepScanRecentCpus(chainKey, countToScan = 16, onProgress) {
  const net = NETWORKS[chainKey];
  const [cntRes] = await rpcBatch(chainKey, [{ to: net.factory, sel: SEL.cpuCount, out: ['uint'] }]);
  if (!cntRes.ok) throw new Error(`Cannot read cpuCount on ${net.name}`);
  const totalCpus = Number(cntRes.values[0]);
  const start = Math.max(0, totalCpus - countToScan);
  const cpuIndices = [];
  for (let i = totalCpus - 1; i >= start; i--) cpuIndices.push(i);

  const cpuRes = await rpcBatch(
    chainKey,
    cpuIndices.map((i) => ({ to: net.factory, sel: SEL.cpuAt, types: ['uint256'], values: [i], out: ['address'] })),
  );

  const validCpus = [];
  cpuIndices.forEach((cpuIdx, i) => {
    if (cpuRes[i]?.ok) validCpus.push({ cpuIdx, circuits: cpuRes[i].values[0] });
  });

  const acctRes = await rpcBatch(
    chainKey,
    validCpus.map((c) => ({ to: net.opener, sel: SEL.accountOf, types: ['address', 'uint256'], values: [c.circuits, 1], out: ['address'] })),
  );

  const probeCalls = [];
  validCpus.forEach((c, i) => {
    const container = acctRes[i]?.ok ? acctRes[i].values[0] : null;
    c.container = container;
    if (container) {
      probeCalls.push({ to: net.registry, sel: SEL.pathCount, types: ['address'], values: [container], out: ['uint'] });
      probeCalls.push({ to: net.binding, sel: SEL.containerPaidUntil, types: ['address'], values: [container], out: ['uint'] });
    }
  });

  const probeRes = await rpcBatch(chainKey, probeCalls);
  const hits = [];
  let ptr = 0;
  for (const c of validCpus) {
    if (!c.container) continue;
    const pCount = probeRes[ptr]?.ok ? Number(probeRes[ptr].values[0]) : 0;
    const paidUntil = probeRes[ptr + 1]?.ok ? Number(probeRes[ptr + 1].values[0]) : 0;
    ptr += 2;
    if (pCount > 0 || paidUntil > 0) {
      hits.push(c);
    }
  }

  const found = [];
  for (let i = 0; i < hits.length; i++) {
    try {
      const snap = await inspectByName(chainKey, 1n, BigInt(hits[i].cpuIdx), { includeFiles: true });
      found.push(snap);
    } catch {
      // ignore
    }
    if (onProgress) onProgress(i + 1, hits.length);
  }
  return { scanned: validCpus.length, totalCpus, found };
}

/**
 * Scans across BNB Smart Chain, X Layer, and Base to automatically discover
 * TapeOut Circuit NFTs & ERC-6551 containers owned by a given 0x wallet address.
 */
export async function scanHolderContainers(holderAddress, existingContainers = []) {
  const clean = String(holderAddress || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(clean)) {
    throw new Error('Enter a valid 42-character 0x wallet address to scan.');
  }

  const discovered = new Map();
  for (const c of existingContainers) {
    if (c.holder && c.holder.toLowerCase() === clean) {
      discovered.set(`${c.chain}:${c.container.toLowerCase()}`, c);
    }
  }

  await Promise.all(
    NETWORK_LIST.map(async (net) => {
      try {
        const [cntRes] = await rpcBatch(net.key, [{ to: net.factory, sel: SEL.cpuCount, out: ['uint'] }]);
        if (!cntRes.ok) return;
        const totalCpus = Number(cntRes.values[0]);
        if (totalCpus === 0) return;

        // Probe Genesis + key shared CPUs + newest 24 CPUs on each chain
        const idxSet = new Set([0, 1]);
        if (net.key === 'bnb' && totalCpus > 1013) idxSet.add(1013);
        for (let i = Math.max(0, totalCpus - 24); i < totalCpus; i++) idxSet.add(i);
        const cpuIndices = [...idxSet].filter((i) => i < totalCpus);

        const cpuRes = await rpcBatch(
          net.key,
          cpuIndices.map((i) => ({ to: net.factory, sel: SEL.cpuAt, types: ['uint256'], values: [i], out: ['address'] })),
        );

        const validCpus = [];
        cpuIndices.forEach((cpuIdx, idx) => {
          if (cpuRes[idx]?.ok) validCpus.push({ cpuIdx, addr: cpuRes[idx].values[0] });
        });

        // Batch ERC-721 balanceOf(holder) across all candidate processors
        const balRes = await rpcBatch(
          net.key,
          validCpus.map((c) => ({ to: c.addr, sel: SEL.balanceOf, types: ['address'], values: [clean], out: ['uint'] })),
        );

        const ownedCpus = validCpus.filter((_, i) => balRes[i]?.ok && balRes[i].values[0] > 0n);
        if (!ownedCpus.length) return;

        // Check tokenIds 1..6 on each processor where holder owns >=1 Circuit NFT
        const tokenProbes = [];
        for (const c of ownedCpus) {
          for (let tid = 1; tid <= 6; tid++) {
            tokenProbes.push({ cpuIdx: c.cpuIdx, addr: c.addr, tid });
          }
        }

        const ownerRes = await rpcBatch(
          net.key,
          tokenProbes.map((p) => ({ to: p.addr, sel: SEL.ownerOf, types: ['uint256'], values: [p.tid], out: ['address'] })),
        );

        const matchedTokens = tokenProbes.filter((_, i) => ownerRes[i]?.ok && ownerRes[i].values[0].toLowerCase() === clean);
        for (const hit of matchedTokens.slice(0, 12)) {
          try {
            const snap = await inspectByName(net.key, BigInt(hit.tid), BigInt(hit.cpuIdx), { includeFiles: true });
            discovered.set(`${snap.chain}:${snap.container.toLowerCase()}`, snap);
          } catch {
            // ignore individual errors
          }
        }
      } catch {
        // ignore chain scan error gracefully
      }
    }),
  );

  return [...discovered.values()];
}

/**
 * Reads full raw file bytes from SiteRegistry (using read() or paged readRange()),
 * then locally verifies WebCrypto SHA-256 against the on-chain declared hash!
 */
export async function readVerifiedFile(chainKey, container, fileEntry) {
  const net = NETWORKS[chainKey];
  let bytes;
  if (fileEntry.size <= RANGE_READ_BYTES) {
    const [res] = await rpcBatch(chainKey, [
      { to: net.registry, sel: SEL.read, types: ['address', 'string'], values: [container, fileEntry.path], out: ['bytes'] },
    ]);
    if (!res.ok) throw new Error(`Failed to read ${fileEntry.path}`);
    bytes = res.values[0];
  } else {
    const ranges = [];
    for (let off = 0; off < fileEntry.size; off += RANGE_READ_BYTES) {
      ranges.push({
        to: net.registry,
        sel: SEL.readRange,
        types: ['address', 'string', 'uint256', 'uint256'],
        values: [container, fileEntry.path, off, RANGE_READ_BYTES],
        out: ['bytes'],
      });
    }
    const res = await rpcBatch(chainKey, ranges);
    const total = res.reduce((acc, r) => acc + (r.ok ? r.values[0].length : 0), 0);
    bytes = new Uint8Array(total);
    let cursor = 0;
    for (const r of res) {
      if (!r.ok) throw new Error(`Range read failed on ${fileEntry.path}`);
      bytes.set(r.values[0], cursor);
      cursor += r.values[0].length;
    }
  }

  const actualSha = await sha256Hex(bytes);
  const ZERO32 = '0x' + '0'.repeat(64);
  const verified = fileEntry.sha256 === ZERO32 ? true : actualSha.toLowerCase() === fileEntry.sha256.toLowerCase();
  return { bytes, actualSha, verified };
}

/**
 * Compares SiteRegistry file manifests between two containers (e.g., BNB primary vs X Layer mirror)
 */
export function diffContainerManifests(source, target) {
  const srcMap = new Map((source.files || []).map((f) => [f.path, f]));
  const dstMap = new Map((target.files || []).map((f) => [f.path, f]));
  const allPaths = [...new Set([...srcMap.keys(), ...dstMap.keys()])].sort();

  const rows = allPaths.map((path) => {
    const s = srcMap.get(path) || null;
    const d = dstMap.get(path) || null;
    let state = 'matched';
    if (s && !d) state = 'missing';
    else if (!s && d) state = 'extra';
    else if (s.sha256 !== d.sha256 || s.size !== d.size) state = 'drifted';
    return { path, source: s, target: d, state };
  });

  const summary = {
    total: rows.length,
    matched: rows.filter((r) => r.state === 'matched').length,
    missing: rows.filter((r) => r.state === 'missing').length,
    drifted: rows.filter((r) => r.state === 'drifted').length,
    extra: rows.filter((r) => r.state === 'extra').length,
    fallbackMatch: (source.fallbackPath || '') === (target.fallbackPath || ''),
  };
  return { rows, summary };
}

/**
 * Estimates total EVM gas to mirror/store a site (putFile + appendChunk + setFallback)
 * SiteRegistry stores each <=24,000-byte chunk via SSTORE2/CREATE bytecode (~200 gas/byte + ~55k base)
 */
export function estimateMirrorGas(files, fallbackPath) {
  let txCount = 0;
  let gasUnits = 0;
  for (const f of files) {
    const chunks = Math.max(1, Math.ceil(Math.max(1, f.size) / CHUNK_MAX_BYTES));
    txCount += chunks;
    // Per chunk: ~60k base overhead + ~220 gas per stored bytecode byte + calldata
    gasUnits += chunks * 65000 + f.size * 225;
  }
  if (fallbackPath) {
    txCount += 1;
    gasUnits += 55000;
  }
  return { txCount, gasUnits };
}

/**
 * Encodes DomainBinding & SiteRegistry transaction calldata for wallet execution or multisig copy
 */
export function buildBindCalldata(canonicalName, container, months) {
  return encodeCall(SEL.bind, ['string', 'address', 'uint256'], [canonicalName.toLowerCase(), container, BigInt(months)]);
}

export function buildSyncContainerCalldata(canonicalName, container) {
  return encodeCall(SEL.syncContainer, ['string', 'address'], [canonicalName.toLowerCase(), container]);
}

export function buildSetOperatorCalldata(container, operatorAddr, ttlSeconds) {
  return encodeCall(SEL.setOperator, ['address', 'address', 'uint256'], [container, operatorAddr, BigInt(ttlSeconds)]);
}

export function buildRevokeOperatorCalldata(container) {
  return encodeCall(SEL.setOperator, ['address', 'address', 'uint256'], [container, '0x0000000000000000000000000000000000000000', 0n]);
}

export function buildPutFileCalldata(container, path, contentType, sha256Hash, chunkBytes) {
  return encodeCall(
    SEL.putFile,
    ['address', 'string', 'string', 'bytes32', 'bytes'],
    [container, path, contentType || 'application/octet-stream', sha256Hash, chunkBytes],
  );
}

export function buildAppendChunkCalldata(container, path, expectIndex, chunkBytes) {
  return encodeCall(
    SEL.appendChunk,
    ['address', 'string', 'uint256', 'bytes'],
    [container, path, BigInt(expectIndex), chunkBytes],
  );
}

export function buildSetFallbackCalldata(container, path) {
  return encodeCall(SEL.setFallback, ['address', 'string'], [container, path]);
}

/**
 * Dry-run any encoded transaction via eth_call (0 gas) before signing!
 */
export async function simulateTx(chainKey, { from, to, data, valueWei = 0n }) {
  try {
    const callObj = { to, data };
    if (from) callObj.from = from;
    if (valueWei > 0n) callObj.value = '0x' + valueWei.toString(16);
    const res = await rpcRequest(chainKey, 'eth_call', [callObj, 'latest']);
    return { ok: true, result: res };
  } catch (err) {
    return { ok: false, error: err.message || 'Execution reverted' };
  }
}

/**
 * Checks TapeAPI's tapeName endpoint (11.1013.tape) for channelKeys / TapeSend reachability
 */
export async function checkTapeSendReachability(canonicalName) {
  const j = await fetchJsonWithTimeout(`${TAPEAPI.restBase}/tapeName`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'keeper-tapesend', params: { name: canonicalName } }),
  }, 4500);
  if (!j) return { ok: false, error: 'TapeAPI unreachable or timed out' };
  return {
    ok: Boolean(j?.ok),
    result: j?.result || null,
    sig: j?.sig || null,
    block: j?.block || null,
  };
}
