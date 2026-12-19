// Keeper.tape — Main Interactive Application Controller
// 100% Zero-Web2-Pure ES Module Application for TapeOut Multichain Runway & Mirror Ops

import {
  NETWORKS,
  NETWORK_LIST,
  CHUNK_MAX_BYTES,
  OPERATOR_TTL_MAX_SEC,
  TAPEAPI,
} from './config.js?v=bd2';
import { getRpcHealth } from './rpc.js?v=bd2';
import {
  fetchMarketTelemetry,
  fetchChainStatus,
  buildInitialSeedSkeletons,
  scanSeedContainers,
  deepScanRecentCpus,
  scanHolderContainers,
  inspectContainer,
  readVerifiedFile,
  diffContainerManifests,
  estimateMirrorGas,
  buildBindCalldata,
  buildSyncContainerCalldata,
  buildSetOperatorCalldata,
  buildRevokeOperatorCalldata,
  buildPutFileCalldata,
  buildAppendChunkCalldata,
  buildSetFallbackCalldata,
  simulateTx,
  checkTapeSendReachability,
} from './chain.js?v=bd2';
import {
  buildZipBlob,
  triggerDownload,
  buildExpiryIcs,
  analyzeCodePurity,
  renderProofCardDataUrl,
} from './tools.js?v=bd2';
import {
  getWalletState,
  onWalletChange,
  connectWallet,
  sendWalletTx,
} from './wallet.js?v=bd2';

const WATCH_STORAGE_KEY = 'keeper_tape_watchlist_v1';
const THEME_STORAGE_KEY = 'keeper_tape_theme_v2';
const SESSION_CACHE_KEY = 'keeper_tape_fast_snap_v2';

const state = {
  tab: 'radar',
  loadingRadar: true,
  radarProgress: { done: 0, total: 18 },
  deepScanning: false,
  chains: {},
  market: {
    bnbUsd: 455,
    okbUsd: 52,
    ethUsd: 2650,
    bemUsd: 4.10,
    bnbSig: null,
    bnbBlock: null,
    bnbSource: 'loading',
    bemSource: 'loading',
  },
  containers: [], // Map-like deduplicated array keyed by `${chain}:${container}`
  filters: {
    chain: 'all',
    urgency: 'all',
    sort: 'shortest',
    search: '',
    holderOnly: '',
  },
  holderDrawerOpen: false,
  holderScanInput: '',
  holderScanning: false,
  // Renew & Lock Desk state
  inspected: null,
  inspectLoading: false,
  inspectError: null,
  renewMonths: 120,
  simResult: null,
  revokeSimResult: null,
  backingUpZip: false,
  backupProgress: '',
  operatorAddr: '',
  operatorTtlDays: 7,
  proofPngUrl: null,
  proofFilename: 'keeper-proof.png',
  fileModalTab: 'source',
  // MultiTape Mirror state
  mirror: {
    sourceQuery: '4246.0.tape',
    targetQuery: '',
    destChain: 'xlayer',
    sourceSnap: null,
    targetSnap: null,
    loading: false,
    error: null,
    diff: null,
    mirrorLog: [],
    executing: false,
  },
  // Perpetual Lab state
  perpetual: {
    chain: 'bnb',
    useStandardFee: true,
    customMonthlyFee: 0.08,
    rigs: 3,
    yieldPerRigDay: 0.355,
    treasuryBem: 25,
  },
  // Alerts & Watchlist state
  watchlist: [],
  alertThresholdDays: 180,
  alertTargetName: '4246.0.tape',
  tapeSendCheck: null,
  tapeSendNote: 'Runway advisory: your .tape container lease is approaching renewal threshold. Lock up to 120 months while BNB/X Layer monthlyFee is 0.',
};

// ---------------- Utility Helpers ----------------

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortAddr(addr) {
  if (!addr || addr.length < 12) return addr || '—';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUtcDate(tsSec) {
  if (!tsSec) return '—';
  const d = new Date(tsSec * 1000);
  return d.toISOString().slice(0, 10);
}

function formatCountdown(paidUntilSec) {
  if (!paidUntilSec) return 'Unpaid';
  const diff = paidUntilSec - Math.floor(Date.now() / 1000);
  if (diff <= 0) return 'Expired';
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (days >= 365) {
    const yrs = (days / 365.25).toFixed(1);
    return `${yrs}y (${days.toLocaleString()}d)`;
  }
  return `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
}

function runwayBarPct(days) {
  if (!days || days <= 0) return 0;
  // Scale logarithmically/smoothly up to 10 years (3650d) with good visibility under 1 year
  return Math.max(4, Math.min(100, Math.round((Math.min(days, 3650) / 3650) * 100)));
}

function nativeUsdOf(chainKey) {
  if (chainKey === 'bnb') return state.market.bnbUsd;
  if (chainKey === 'xlayer') return state.market.okbUsd;
  return state.market.ethUsd;
}

function formatUsd(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 0.01 && n > 0) return `<$0.01`;
  return `$${Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatNative(ethVal, sym) {
  if (!ethVal || ethVal === 0) return `0 ${sym}`;
  if (ethVal < 0.00001) return `<0.00001 ${sym}`;
  return `${ethVal.toFixed(ethVal < 0.01 ? 5 : 4)} ${sym}`;
}

function toast(msg, kind = 'ok') {
  const stack = document.getElementById('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function copyText(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    toast('Clipboard permission denied', 'warn');
  }
}

function mergeContainers(incoming) {
  const byKey = new Map(state.containers.map((c) => [`${c.chain}:${c.container.toLowerCase()}`, c]));
  for (const item of incoming) {
    if (!item || !item.container) continue;
    const key = `${item.chain}:${item.container.toLowerCase()}`;
    const prev = byKey.get(key);
    // Preserve friendly curated label if newly scanned
    if (prev && prev.label && prev.label !== prev.canonicalName && item.label === item.canonicalName) {
      item.label = prev.label;
      item.category = prev.category;
    }
    byKey.set(key, item);
  }
  state.containers = [...byKey.values()];
  updateNavBadges();
}

function loadWatchlist() {
  try {
    const raw = localStorage.getItem(WATCH_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length) return arr;
    }
  } catch {}
  return [
    { name: '4246.0.tape', note: 'Tapekit Browser Kernel (BNB)' },
    { name: '11.1013.tape', note: 'TapeAPI Official Public Node' },
    { name: '1.2.501.tape', note: 'Krisis Scam Detector (X Layer)' },
  ];
}

function saveWatchlist() {
  try {
    localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(state.watchlist));
  } catch {}
  updateNavBadges();
}

function isWatched(canonicalName) {
  return state.watchlist.some((w) => w.name.toLowerCase() === String(canonicalName || '').toLowerCase());
}

function toggleWatch(canonicalName, note = '') {
  const lower = canonicalName.toLowerCase();
  const idx = state.watchlist.findIndex((w) => w.name.toLowerCase() === lower);
  if (idx >= 0) {
    state.watchlist.splice(idx, 1);
    toast(`Removed ${canonicalName} from Guardian Watchlist`);
  } else {
    state.watchlist.push({ name: canonicalName, note: note || 'Tracked container' });
    toast(`Added ${canonicalName} to Guardian Watchlist`);
  }
  saveWatchlist();
  renderCurrentTab();
}

// ---------------- Navigation & Header Updates ----------------

function setTab(tab, pushHash = true) {
  state.tab = tab;
  document.querySelectorAll('.mode-tab, .dock-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  if (pushHash) {
    const nextHash = tab === 'renew' && state.inspected ? `#/renew/${state.inspected.canonicalName}` : `#/${tab}`;
    if (window.location.hash !== nextHash) history.replaceState(null, '', nextHash);
  }
  renderCurrentTab();
}

function updateHeaderTelemetry() {
  const bemEl = document.getElementById('tickerBem');
  const bnbEl = document.getElementById('tickerBnb');
  const ethEl = document.getElementById('tickerEth');
  const tapTag = document.getElementById('tickerTap11');
  if (bemEl) {
    const chg = state.market.bemChange24h;
    const chgTxt = chg !== null && chg !== undefined ? ` ${chg >= 0 ? '+' : ''}${Number(chg).toFixed(1)}%` : '';
    bemEl.textContent = `$${state.market.bemUsd.toFixed(2)}${chgTxt}`;
  }
  if (bnbEl) {
    bnbEl.textContent = `$${state.market.bnbUsd.toFixed(2)}`;
  }
  if (ethEl) {
    ethEl.textContent = `$${state.market.ethUsd.toFixed(0)}`;
  }
  if (tapTag) {
    tapTag.textContent = state.market.bnbSig ? 'TAP-11 ✓' : 'RPC';
  }
}

function updateSidebarRpc() {
  const el = document.getElementById('sidebarRpcStatus');
  if (!el) return;
  const health = getRpcHealth();
  el.innerHTML = NETWORK_LIST.map((net) => {
    const st = state.chains[net.key];
    const h = health[net.key];
    const ms = h?.lastMs ? `${h.lastMs}ms` : '—';
    const okTxt = st?.ok ? (st.storesVerified ? `✓ ${ms}` : `⚠ ${ms}`) : '…';
    const color = st?.ok ? (st.storesVerified ? 'var(--emerald)' : 'var(--amber)') : 'var(--muted)';
    return `<span class="uups-node">
      <span class="chain-dot ${net.key}"></span>
      <span>${esc(net.short)}</span>
      <span style="color:${color};">${esc(okTxt)}</span>
    </span>`;
  }).join('');

  const promoBadge = document.getElementById('navBadgePromo');
  if (promoBadge) {
    const anyFree = state.chains.bnb?.isPromoFree || state.chains.xlayer?.isPromoFree;
    promoBadge.textContent = anyFree ? '0 FEE' : 'VAULT';
  }
}

function updateNavBadges() {
  const rEl = document.getElementById('navCountRadar');
  const wEl = document.getElementById('navCountWatch');
  if (rEl) rEl.textContent = String(state.containers.length);
  if (wEl) wEl.textContent = String(state.watchlist.length);
}

function updateWalletUi() {
  const w = getWalletState();
  const btn = document.getElementById('connectWalletBtn');
  const txt = document.getElementById('walletBtnText');
  if (!btn || !txt) return;
  if (w.connected && w.address) {
    btn.classList.add('connected');
    txt.textContent = shortAddr(w.address);
  } else {
    btn.classList.remove('connected');
    txt.textContent = 'CONNECT WALLET';
  }
}

// ---------------- Open & Inspect Container Flow ----------------

function computeMaxTopUpMonths(paidUntilSec) {
  const nowSec = Math.floor(Date.now() / 1000);
  const maxHorizon = nowSec + 120 * 30 * 86400; // SPEC §3.4: max 10 years ahead
  const baseStart = Math.max(nowSec, paidUntilSec || 0);
  const remainingSec = maxHorizon - baseStart;
  if (remainingSec < 30 * 86400) return 0;
  // Leave a 1-month safety margin for block timestamp drift so eth_call / tx never clips the 10Y cap
  return Math.max(1, Math.min(120, Math.floor(remainingSec / (30 * 86400)) - (paidUntilSec > nowSec ? 1 : 0)));
}

async function openRenewInspector(target) {
  state.inspectLoading = true;
  state.inspectError = null;
  state.simResult = null;
  setTab('renew');
  try {
    const snap = await inspectContainer(target, { includeFiles: true });
    // Preserve friendly seeded label if known
    const existing = state.containers.find((x) => x.chain === snap.chain && x.container.toLowerCase() === snap.container.toLowerCase());
    if (existing && existing.label && existing.label !== existing.canonicalName) {
      snap.label = existing.label;
      snap.category = existing.category;
    }
    state.inspected = snap;
    mergeContainers([snap]);
    // Auto-select max allowed top-up months (under 10Y cap) if promo free, else 12 months
    const maxTopUp = computeMaxTopUpMonths(snap.paidUntil);
    state.renewMonths = snap.monthlyFeeWei === 0n ? Math.max(1, maxTopUp) : Math.min(12, Math.max(1, maxTopUp));
    history.replaceState(null, '', `#/renew/${snap.canonicalName}`);
  } catch (err) {
    state.inspectError = err.message || 'Failed to inspect target';
    toast(state.inspectError, 'error');
  } finally {
    state.inspectLoading = false;
    renderCurrentTab();
  }
}

async function openMirrorForSource(target) {
  state.mirror.sourceQuery = target;
  setTab('mirror');
  await loadMirrorComparison();
}

function setFileModalTab(tab) {
  state.fileModalTab = tab;
  document.querySelectorAll('#fileModalTabs [data-fmodal-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.fmodalTab === tab);
  });
  document.getElementById('fileModalContent')?.classList.toggle('hidden', tab !== 'source');
  document.getElementById('fileModalPreviewWrap')?.classList.toggle('hidden', tab !== 'preview');
  document.getElementById('fileModalPurityWrap')?.classList.toggle('hidden', tab !== 'purity');
}

function openProofCardModal(snap) {
  const modal = document.getElementById('proofModal');
  const title = document.getElementById('proofModalTitle');
  const img = document.getElementById('proofModalImg');
  if (!modal || !img) return;
  const dataUrl = renderProofCardDataUrl(snap, state.chains[snap.chain], state.market);
  state.proofPngUrl = dataUrl;
  state.proofFilename = `keeper-proof-${snap.canonicalName.replace(/[^a-z0-9.-]/gi, '_')}.png`;
  title.textContent = `${snap.uri} — Runway Proof Card`;
  img.src = dataUrl;
  modal.classList.remove('hidden');
}

async function downloadContainerZipBackup(snap) {
  if (!snap || !snap.files?.length) return toast('No files stored in SiteRegistry to back up', 'warn');
  state.backingUpZip = true;
  state.backupProgress = `0/${snap.files.length}`;
  renderCurrentTab();
  try {
    const entries = [];
    const manifestRecords = [];
    for (let i = 0; i < snap.files.length; i++) {
      const f = snap.files[i];
      state.backupProgress = `${i + 1}/${snap.files.length} (${f.path})`;
      renderCurrentTab();
      const { bytes, actualSha, verified } = await readVerifiedFile(snap.chain, snap.container, f);
      entries.push({ name: `site/${f.path.replace(/^\/+/, '')}`, bytes });
      manifestRecords.push({
        path: f.path,
        contentType: f.contentType,
        size: bytes.length,
        chunks: f.chunkCount,
        declaredSha256: f.sha256,
        computedSha256: actualSha,
        verified,
        updatedAt: f.updatedAt,
      });
    }
    const proofManifest = {
      generator: 'Keeper.tape Cold Backup Archiver',
      exportedAt: new Date().toISOString(),
      uri: snap.uri,
      chain: snap.chainName,
      chainId: snap.chainId,
      container: snap.container,
      holder: snap.holder,
      paidUntil: snap.paidUntil,
      fallbackPath: snap.fallbackPath,
      allFilesSha256Verified: manifestRecords.every((r) => r.verified),
      files: manifestRecords,
    };
    entries.push({
      name: 'manifest-proof.json',
      bytes: new TextEncoder().encode(JSON.stringify(proofManifest, null, 2)),
    });
    const zipBlob = buildZipBlob(entries);
    const fname = `${snap.canonicalName.replace(/[^a-z0-9.-]/gi, '_')}-cold-backup.zip`;
    triggerDownload(zipBlob, fname);
    toast(`Verified & packed ${snap.files.length} file(s) + manifest-proof.json → ${fname}`);
  } catch (err) {
    toast(`Cold backup failed: ${err.message}`, 'error');
  } finally {
    state.backingUpZip = false;
    state.backupProgress = '';
    renderCurrentTab();
  }
}

async function openVerifiedFileModal(chainKey, container, fileEntry) {
  const modal = document.getElementById('fileModal');
  const meta = document.getElementById('fileModalMeta');
  const title = document.getElementById('fileModalTitle');
  const shaStrip = document.getElementById('fileModalShaStrip');
  const content = document.getElementById('fileModalContent');
  const iframe = document.getElementById('fileModalIframe');
  const purityWrap = document.getElementById('fileModalPurityWrap');

  modal.classList.remove('hidden');
  setFileModalTab('source');
  meta.textContent = `${NETWORKS[chainKey].name.toUpperCase()} · SITE REGISTRY BYTE-VERIFIED READ`;
  title.textContent = fileEntry.path;
  shaStrip.innerHTML = `<span class="muted">Reading ${formatBytes(fileEntry.size)} (${fileEntry.chunkCount} chunk${fileEntry.chunkCount === 1 ? '' : 's'}) &amp; computing local WebCrypto SHA-256...</span>`;
  content.textContent = 'Fetching raw bytes from on-chain SiteRegistry...';
  if (iframe) iframe.srcdoc = '<p style="font-family:sans-serif;padding:20px;color:#64748b;">Loading verified on-chain bytes...</p>';
  if (purityWrap) purityWrap.innerHTML = '<div class="muted">Analyzing Zero-Web2 purity...</div>';

  try {
    const { bytes, actualSha, verified } = await readVerifiedFile(chainKey, container, fileEntry);
    const isText = /text|json|javascript|xml|svg|html|css/i.test(fileEntry.contentType || '') || /\.(html|js|mjs|css|json|txt|svg|md)$/i.test(fileEntry.path);
    const decoded = isText ? new TextDecoder('utf-8', { fatal: false }).decode(bytes) : '';
    const purity = isText ? analyzeCodePurity(decoded, fileEntry.path) : { score: 100, grade: 'A+', isHtml: false, leaks: [], externalCount: 0, rpcCount: 0 };

    const purityPillClass = purity.score === 100 ? 'pill-live' : purity.score >= 70 ? 'pill-watch' : 'pill-critical';
    shaStrip.innerHTML = `
      <span class="pill ${verified ? 'pill-live' : 'pill-critical'}">${verified ? '✓ SHA-256 VERIFIED' : '✕ HASH MISMATCH'}</span>
      <span class="pill ${purityPillClass}">PURITY ${purity.grade} (${purity.score}/100)</span>
      <span class="mono muted" style="font-size:11.5px;">SHA: ${esc(actualSha.slice(0, 18))}…</span>
      <span class="pill">${esc(fileEntry.contentType || 'application/octet-stream')} · ${formatBytes(bytes.length)}</span>
    `;

    if (isText) {
      content.textContent = decoded.length > 60000 ? `${decoded.slice(0, 60000)}\n\n... [truncated preview at 60 KB; full ${formatBytes(bytes.length)} SHA-256 verified]` : decoded;
      if (iframe) {
        if (purity.isHtml) {
          iframe.srcdoc = decoded;
        } else {
          iframe.srcdoc = `<!doctype html><html><body style="font-family:monospace;padding:18px;background:#0c1118;color:#e2e8f0;white-space:pre-wrap;">${esc(decoded.slice(0, 20000))}</body></html>`;
        }
      }
    } else {
      content.textContent = `[Binary asset: ${fileEntry.contentType || 'binary'}, ${bytes.length.toLocaleString()} bytes]\nSHA-256: ${actualSha}`;
      if (iframe) iframe.srcdoc = `<p style="font-family:sans-serif;padding:24px;color:#334155;">Binary asset (${esc(fileEntry.contentType || 'binary')}, ${formatBytes(bytes.length)}) — SHA-256 verified.</p>`;
    }

    if (purityWrap) {
      purityWrap.innerHTML = `
        <div class="grid-3" style="margin-bottom:14px;">
          <div class="metric-box">
            <span class="metric-label">Zero-Web2 Purity Score</span>
            <span class="metric-val mono" style="font-size:20px;color:${purity.score === 100 ? 'var(--emerald)' : purity.score >= 70 ? 'var(--amber)' : 'var(--crimson)'};">${purity.grade} · ${purity.score}/100</span>
            <span class="metric-sub">${purity.externalCount === 0 ? 'Zero external Web2 leaks ✓' : `${purity.externalCount} external Web2 link(s) found`}</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Allowed RPC / TapeAPI Calls</span>
            <span class="metric-val mono">${purity.rpcCount}</span>
            <span class="metric-sub">Direct chain / TapeAPI endpoints</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Byte Integrity</span>
            <span class="metric-val mono" style="color:${verified ? 'var(--emerald)' : 'var(--crimson)'};">${verified ? 'MATCHED ✓' : 'MISMATCH ✕'}</span>
            <span class="metric-sub">${formatBytes(bytes.length)} locally hashed</span>
          </div>
        </div>
        ${purity.leaks.length === 0 ? `
          <div class="audit-box clean">
            <strong style="color:var(--emerald);">✓ 100% Self-Contained On-Chain File</strong>
            <div class="muted" style="font-size:12.5px;margin-top:4px;">No external <code>http://</code> or <code>https://</code> script tags, stylesheets, CDN fonts, or external media links detected in <code>${esc(fileEntry.path)}</code>.</div>
          </div>
        ` : purity.leaks.map((l) => `
          <div class="leak-row">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <strong style="font-size:12.5px;">${esc(l.kind)}</strong>
              <span class="pill ${l.penalty === 0 ? 'pill-live' : l.severity === 'critical' ? 'pill-critical' : 'pill-watch'}">${l.penalty === 0 ? 'ALLOWED RPC' : `-${l.penalty} PTS`}</span>
            </div>
            <div class="mono" style="font-size:11.5px;word-break:break-all;">${esc(l.url)}</div>
            <div class="muted" style="font-size:11.5px;margin-top:3px;">${esc(l.note)}</div>
          </div>
        `).join('')}
      `;
    }
  } catch (err) {
    shaStrip.innerHTML = `<span class="pill pill-critical">Read failed</span>`;
    content.textContent = err.message || 'Error reading file from SiteRegistry';
  }
}

// ---------------- Render View 1: Runway Radar ----------------

function statusPillHtml(c) {
  if (c.status === 'syncing') return `<span class="pill">SYNCING…</span>`;
  if (c.needsLegacySync) return `<span class="pill pill-watch" title="Pre-upgrade payment found; anyone can call syncContainer()">⚠ SYNC NEEDED</span>`;
  if (c.status === 'critical') return `<span class="pill pill-critical">CRITICAL</span>`;
  if (c.status === 'watch') return `<span class="pill pill-watch">EXPIRING SOON</span>`;
  if (c.status === 'live') return `<span class="pill pill-live">LIVE</span>`;
  if (c.status === 'expired') return `<span class="pill pill-critical">EXPIRED</span>`;
  if (c.status === 'not-opened') return `<span class="pill">NOT OPENED</span>`;
  return `<span class="pill">UNPAID</span>`;
}

function getFilteredContainers() {
  const { chain, urgency, sort, search, holderOnly } = state.filters;
  const q = search.trim().toLowerCase();
  const hFilter = holderOnly.trim().toLowerCase();
  let list = state.containers.filter((c) => {
    if (hFilter && (!c.holder || c.holder.toLowerCase() !== hFilter)) return false;
    if (chain !== 'all' && c.chain !== chain) return false;
    if (urgency === 'short' && !(c.isLive && c.runwayDays <= 365)) return false;
    if (urgency === 'long' && !(c.isLive && c.runwayDays > 365)) return false;
    if (urgency === 'unpaid' && c.isLive && !c.needsLegacySync) return false;
    if (q) {
      const hay = `${c.canonicalName} ${c.label} ${c.container} ${c.holder || ''} ${c.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    if (sort === 'shortest') {
      // Live expiring soonest first, then unpaid/expired, then longest
      const score = (x) => (x.isLive ? x.runwayDays : 999999);
      return score(a) - score(b);
    }
    if (sort === 'files') return (b.pathCount || 0) - (a.pathCount || 0);
    if (sort === 'bytes') return (b.totalBytes || 0) - (a.totalBytes || 0);
    if (sort === 'treasury') {
      const vA = a.nativeBalanceEth * nativeUsdOf(a.chain) + a.bemBalance * state.market.bemUsd;
      const vB = b.nativeBalanceEth * nativeUsdOf(b.chain) + b.bemBalance * state.market.bemUsd;
      return vB - vA;
    }
    return 0;
  });
  return list;
}

function renderRadarView() {
  const bnb = state.chains.bnb;
  const xl = state.chains.xlayer;
  const base = state.chains.base;
  const promoOpen = bnb?.isPromoFree || xl?.isPromoFree;
  const filtered = getFilteredContainers();

  const liveCount = state.containers.filter((c) => c.isLive).length;
  const criticalCount = state.containers.filter((c) => c.isLive && c.runwayDays <= 30).length;
  const underYear = state.containers.filter((c) => c.isLive && c.runwayDays <= 365).length;
  const singleChainSites = state.containers.filter((c) => c.pathCount > 0).length;

  return `
    <!-- Asymmetric Black Diamond Monolith Hero + Bento Vault Matrix -->
    <section class="diamond-monolith">
      <div>
        <div class="hero-kicker"><span class="pulse-gem"></span> BLACK DIAMOND // MULTICHAIN LEASE CHRONOMETER</div>
        <h1 class="hero-title">Preserve, Lock &amp; Mirror TapeOut Containers Forever</h1>
        <p class="hero-desc">
          Real-time on-chain <code>DomainBinding</code> expiry intelligence, 10-year zero-fee lease vaulting,
          <code>SiteRegistry</code> operator security auditing, and SHA-256 cross-chain mirroring across BNB Smart Chain, X Layer &amp; Base.
        </p>
        <div class="hero-actions">
          <button class="btn btn-primary" type="button" id="heroLockBtn">◆ LOCK 10 YEARS (0 FEE)</button>
          <button class="btn btn-ghost-dark" type="button" id="heroMirrorBtn">MULTITAPE MIRROR →</button>
        </div>
      </div>

      <div class="bento-kpis">
        <div class="bento-tile">
          <div class="micro-label">INDEXED VAULTS</div>
          <div class="bento-val mono">${state.containers.length}</div>
          <div class="bento-sub">${liveCount} active leases · ${singleChainSites} DeWEB apps</div>
        </div>
        <div class="bento-tile">
          <div class="micro-label">CRITICAL &lt; 30 DAYS</div>
          <div class="bento-val mono" style="color:${criticalCount > 0 ? '#f87171' : '#34d399'};">${criticalCount}</div>
          <div class="bento-sub">Immediate renewal required</div>
        </div>
        <div class="bento-tile">
          <div class="micro-label">RUNWAY &lt; 1 YEAR</div>
          <div class="bento-val mono" style="color:#e5c07b;">${underYear}</div>
          <div class="bento-sub">Eligible for 10Y free lock</div>
        </div>
        <div class="bento-tile">
          <div class="micro-label">MULTI-CHAIN MIRRORS</div>
          <div class="bento-val mono" style="color:#7dd3fc;">0 / ${singleChainSites}</div>
          <div class="bento-sub">100% single-chain exposure</div>
        </div>
      </div>
    </section>

    ${promoOpen ? `
      <div class="promo-strip">
        <div class="promo-strip-text">
          <strong>◆ PROTOCOL LOCK WINDOW OPEN:</strong> <code>DomainBinding.monthlyFee()</code> is currently <strong>0</strong> on
          ${bnb?.isPromoFree ? 'BNB Smart Chain' : ''}${bnb?.isPromoFree && xl?.isPromoFree ? ' &amp; ' : ''}${xl?.isPromoFree ? 'X Layer' : ''}
          (vs. <code>0.08 BNB/mo</code> in SPEC §3.4 and <code>0.0012 ETH/mo</code> on Base).
          Circuit holders can execute <code>bind(..., 120)</code> today to lock <strong>10 years of runway</strong> for gas only.
        </div>
        <button class="btn btn-sm btn-gold" type="button" id="promoOpenLockBtn">ENTER LOCK VAULT →</button>
      </div>
    ` : ''}

    <!-- 3-Chain Faceted Telemetry Blades -->
    <div class="grid-3">
      ${NETWORK_LIST.map((net) => {
        const st = state.chains[net.key];
        const feeText = st?.ok
          ? (st.isPromoFree ? `FREE (0 ${net.currency})` : `${st.monthlyFeeEth} ${net.currency}/mo`)
          : 'syncing...';
        const feeSub = st?.ok
          ? (st.isPromoFree ? `120 mo lock = $0.00 fee` : `≈ ${formatUsd(st.monthlyFeeEth * nativeUsdOf(net.key))}/mo`)
          : '—';
        return `
          <div class="card chain-card">
            <div class="chain-card-top">
              <div class="chain-name">
                <span class="chain-dot ${net.key}"></span>
                ${esc(net.name)}
                <span class="mono muted" style="font-size:11px;">#${net.chainId}</span>
              </div>
              <span class="pill ${st?.ok ? (st.storesVerified ? 'pill-live' : 'pill-watch') : ''}">
                ${st?.ok ? (st.storesVerified ? 'UUPS PINNED ✓' : 'UNPINNED') : 'SYNCING'}
              </span>
            </div>
            <div class="chain-metrics">
              <div class="metric-box">
                <span class="metric-label">DomainBinding Fee</span>
                <span class="metric-val mono" style="${st?.isPromoFree ? 'color:var(--emerald);' : ''}">${esc(feeText)}</span>
                <span class="metric-sub">${esc(feeSub)}</span>
              </div>
              <div class="metric-box">
                <span class="metric-label">Deployed CPUs</span>
                <span class="metric-val mono">${st?.ok ? st.cpuCount.toLocaleString() : '—'}</span>
                <span class="metric-sub">Block ${st?.ok ? `#${st.blockNumber.toLocaleString()}` : '—'}</span>
              </div>
              <div class="metric-box">
                <span class="metric-label">Live Gas Price</span>
                <span class="metric-val mono">${st?.ok ? `${st.gasPriceGwei.toFixed(4)} gwei` : '—'}</span>
                <span class="metric-sub">Area ${net.area === null ? 'Home (none)' : `Code .${net.area}.`}</span>
              </div>
              <div class="metric-box">
                <span class="metric-label">Chain Discovery</span>
                <button class="btn btn-sm" style="width:100%;margin-top:4px;" type="button" data-deepscan="${net.key}" ${state.deepScanning ? 'disabled' : ''}>
                  ${state.deepScanning ? 'Scanning…' : `Scan Latest CPUs`}
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('')}
    </div>

    <!-- Live Multichain Runway Table -->
    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Live Multichain <code>DomainBinding</code> Runway Board</h2>
          <div class="muted" style="font-size:12px;margin-top:2px;">
            Sorted by urgency—every row verified live from <code>DomainBinding</code> + <code>SiteRegistry</code> RPCs.
          </div>
        </div>
        ${state.loadingRadar ? `
          <div style="min-width:190px;">
            <div class="mono muted" style="font-size:11px;">Hydrating ${state.radarProgress.done}/${state.radarProgress.total} containers…</div>
            <div class="scan-progress"><div class="scan-progress-bar" style="width:${Math.round((state.radarProgress.done / Math.max(1, state.radarProgress.total)) * 100)}%"></div></div>
          </div>
        ` : `<span class="pill pill-live">LIVE ON-CHAIN · ${filtered.length} SHOWN</span>`}
      </div>

      <div class="toolbar">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <div class="seg-group" id="chainFilterGroup">
            ${['all', 'bnb', 'xlayer', 'base'].map((ch) => `
              <button type="button" class="seg-btn ${state.filters.chain === ch ? 'active' : ''}" data-filter-chain="${ch}">
                ${ch === 'all' ? 'All Chains' : NETWORKS[ch].short}
              </button>
            `).join('')}
          </div>
          <div class="seg-group" id="urgencyFilterGroup">
            ${[
              ['all', 'All'],
              ['short', '< 1 Year'],
              ['long', '1Y+ Locked'],
              ['unpaid', 'Unpaid / Sync'],
            ].map(([val, lbl]) => `
              <button type="button" class="seg-btn ${state.filters.urgency === val ? 'active' : ''}" data-filter-urgency="${val}">${lbl}</button>
            `).join('')}
          </div>
        </div>

        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm ${state.filters.holderOnly ? 'btn-gold' : ''}" id="toggleHolderFinderBtn">
            ◆ ${state.filters.holderOnly ? `HOLDER: ${shortAddr(state.filters.holderOnly)} ✕` : 'MY WALLET VAULTS'}
          </button>
          <input type="text" class="input" id="radarFilterSearch" style="width:185px;height:32px;font-size:12.5px;" placeholder="Filter name or 0x..." value="${esc(state.filters.search)}" />
          <select class="select select-inline" id="radarSortSelect">
            <option value="shortest" ${state.filters.sort === 'shortest' ? 'selected' : ''}>Sort: Shortest Runway</option>
            <option value="files" ${state.filters.sort === 'files' ? 'selected' : ''}>Sort: Most Files</option>
            <option value="bytes" ${state.filters.sort === 'bytes' ? 'selected' : ''}>Sort: Largest Bundle</option>
            <option value="treasury" ${state.filters.sort === 'treasury' ? 'selected' : ''}>Sort: Highest Treasury</option>
          </select>
        </div>
      </div>

      ${state.holderDrawerOpen ? `
        <div class="audit-box" style="margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div style="flex:1;min-width:240px;">
            <div class="micro-label" style="color:var(--champagne);">◆ 3-CHAIN WALLET CONTAINER AUTO-FINDER</div>
            <div class="muted" style="font-size:12px;margin-top:2px;">Scans BNB, X Layer &amp; Base processors for Circuit NFTs &amp; <code>.tape</code> vaults held by your connected wallet or any <code>0x</code> address.</div>
          </div>
          <div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;">
            <input type="text" class="input mono" id="holderScanAddrInput" style="width:280px;height:32px;font-size:12px;" placeholder="0x holder wallet address..." value="${esc(state.holderScanInput || getWalletState().address || '')}" />
            <button type="button" class="btn btn-sm btn-primary" id="runHolderScanBtn" ${state.holderScanning ? 'disabled' : ''}>
              ${state.holderScanning ? 'Scanning 3 Chains…' : 'Find Vaults'}
            </button>
            <button type="button" class="chip" id="demoHolderScanBtn" title="Scan TapeOut deployer 0x571d…aF15">Demo: 0x571d…aF15</button>
          </div>
        </div>
      ` : ''}

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Container / .tape URI</th>
              <th>Status</th>
              <th>Lease Runway &amp; Expiry (UTC)</th>
              <th>SiteRegistry Bundle</th>
              <th>ERC-6551 Treasury</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `
              <tr><td colspan="6" class="empty-state">${state.loadingRadar ? 'Querying BNB Smart Chain, X Layer & Base RPCs...' : 'No containers match your current filter. Use the top search bar or click "Scan Latest CPUs" above.'}</td></tr>
            ` : filtered.map((c) => {
              const barClass = c.status === 'critical' ? 'critical' : c.status === 'watch' ? 'watch' : c.isLive ? 'live' : 'unpaid';
              const watched = isWatched(c.canonicalName);
              return `
                <tr>
                  <td>
                    <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                      <span class="chain-dot ${c.chain}" title="${esc(c.chainName)}"></span>
                      <button type="button" class="uri-link mono" data-action-inspect="${esc(c.canonicalName)}">${esc(c.canonicalName)}</button>
                      ${c.hasTapeApiManifest ? `<span class="pill pill-cobalt" style="padding:1px 5px;font-size:9.5px;">TAP-11</span>` : ''}
                      ${c.operatorActive ? `<span class="pill ${c.operatorStaleOwnerRisk ? 'pill-critical' : 'pill-watch'}" style="padding:1px 5px;font-size:9.5px;" title="Delegated SiteRegistry operator active">${c.operatorStaleOwnerRisk ? 'STALE OP!' : 'OP ACTIVE'}</span>` : ''}
                    </div>
                    <div class="muted" style="font-size:11.5px;margin-top:2px;">
                      ${esc(c.label)} · <span class="mono">${shortAddr(c.container)}</span>
                    </div>
                  </td>
                  <td>${statusPillHtml(c)}</td>
                  <td class="runway-cell">
                    <div class="runway-top">
                      <span class="mono" style="font-weight:700;" data-countdown="${c.paidUntil}">${esc(formatCountdown(c.paidUntil))}</span>
                      <span class="mono muted" style="font-size:11px;">${formatUtcDate(c.paidUntil)}</span>
                    </div>
                    <div class="runway-bar"><div class="runway-fill ${barClass}" style="width:${runwayBarPct(c.runwayDays)}%"></div></div>
                  </td>
                  <td>
                    <div class="mono" style="font-weight:650;">${c.status === 'syncing' ? '…' : `${c.pathCount} file${c.pathCount === 1 ? '' : 's'}`}</div>
                    <div class="muted mono" style="font-size:11.5px;">${c.totalBytes > 0 ? `${formatBytes(c.totalBytes)} · ${c.totalChunks} ch` : (c.pathCount > 0 ? 'verified on-chain' : '0 B')}</div>
                  </td>
                  <td>
                    <div class="mono" style="font-weight:650;">${formatNative(c.nativeBalanceEth, c.currency)}</div>
                    ${c.chain === 'bnb' && c.bemBalance > 0 ? `<div class="mono" style="font-size:11.5px;color:var(--emerald);">${c.bemBalance.toFixed(2)} $BEM</div>` : `<div class="muted mono" style="font-size:11px;">${formatUsd(c.nativeBalanceEth * nativeUsdOf(c.chain))}</div>`}
                  </td>
                  <td>
                    <div class="row-actions">
                      <button type="button" class="btn btn-sm btn-primary" data-action-inspect="${esc(c.canonicalName)}">Renew</button>
                      ${c.pathCount > 0 ? `<button type="button" class="btn btn-sm" data-action-mirror="${esc(c.canonicalName)}">Mirror</button>` : ''}
                      <button type="button" class="btn btn-sm" data-action-watch="${esc(c.canonicalName)}" data-watch-note="${esc(c.label)}" title="${watched ? 'Remove from Watchlist' : 'Add to Watchlist'}">
                        ${watched ? '★' : '☆'}
                      </button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ---------------- Render View 2: Renew & Lock Desk ----------------

function renderRenewView() {
  const c = state.inspected;
  const wallet = getWalletState();

  if (state.inspectLoading) {
    return `
      <div class="card empty-state">
        <div class="micro-label">QUERYING ON-CHAIN CONTRACTS</div>
        <h3 style="margin:8px 0 4px;">Resolving Container, DomainBinding &amp; SiteRegistry…</h3>
        <p class="muted">Checking ERC-6551 opener, ownerOf, paidUntil, containerPaidUntil, and file manifest.</p>
      </div>
    `;
  }

  if (!c) {
    return `
      <div class="card">
        <h2 class="card-title">Renew &amp; 10-Year Lock Desk</h2>
        <p class="muted">Enter any <code>.tape</code> domain or ERC-6551 container address to inspect its live lease state, verify legacy sync status, and generate or execute a <code>DomainBinding.bind()</code> renewal.</p>
        <div style="display:flex;gap:10px;max-width:560px;margin-top:12px;">
          <input type="text" class="input mono" id="renewLookupInput" placeholder="e.g. 4246.0.tape, 1.2.501.tape, 1.3.1.tape, #4246@0, or 0x..." value="4246.0.tape" />
          <button type="button" class="btn btn-primary" id="renewLookupBtn">Inspect Live</button>
        </div>
        ${state.inspectError ? `<p style="color:var(--crimson);margin-top:10px;font-size:12.5px;">${esc(state.inspectError)}</p>` : ''}
        <div class="quick-chips" style="margin-top:14px;">
          <button type="button" class="chip" data-inspect="4246.0.tape">4246.0.tape (Tapekit)</button>
          <button type="button" class="chip" data-inspect="1.1498.tape">1.1498.tape (Critical &lt;9d)</button>
          <button type="button" class="chip" data-inspect="1.2.501.tape">1.2.501.tape (Krisis · X Layer)</button>
          <button type="button" class="chip" data-inspect="1.3.1.tape">1.3.1.tape (Base)</button>
        </div>
      </div>
    `;
  }

  const net = NETWORKS[c.chain];
  const maxTopUp = computeMaxTopUpMonths(c.paidUntil);
  const sliderMax = Math.max(1, maxTopUp || 120);
  const months = Math.max(1, Math.min(sliderMax, Number(state.renewMonths) || Math.min(12, sliderMax)));
  const valueWei = c.monthlyFeeWei * BigInt(months);
  const valueEth = Number(valueWei) / 1e18;
  const valueUsd = valueEth * nativeUsdOf(c.chain);
  const calldata = buildBindCalldata(c.canonicalName, c.container, months);
  const syncCalldata = buildSyncContainerCalldata(c.canonicalName, c.container);

  const nowSec = Math.floor(Date.now() / 1000);
  const baseStart = Math.max(nowSec, c.paidUntil || 0);
  const maxCapSec = nowSec + 120 * 30 * 86400; // SPEC §3.4: max 10 years ahead
  const projectedUntil = Math.min(maxCapSec, baseStart + months * 30 * 86400);
  const isHolder = wallet.connected && c.holder && wallet.address.toLowerCase() === c.holder.toLowerCase();
  const presetValues = [...new Set([1, 6, 12, 36, 60, sliderMax].filter((m) => m <= sliderMax))].sort((a, b) => a - b);

  // Operator calldata preview (clamped strictly to on-chain SiteRegistry.OPERATOR_TTL_MAX = 2,592,000s = 30d)
  const validOp = /^0x[0-9a-fA-F]{40}$/.test(state.operatorAddr.trim());
  const clampedOpDays = Math.min(30, Math.max(1, Number(state.operatorTtlDays) || 7));
  const opTtlSec = Math.min(OPERATOR_TTL_MAX_SEC, Math.max(3600, Math.round(clampedOpDays * 86400)));
  const opCalldata = validOp ? buildSetOperatorCalldata(c.container, state.operatorAddr.trim(), opTtlSec) : null;

  return `
    <div class="card">
      <div class="card-head" style="margin-bottom:10px;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="chain-dot ${c.chain}"></span>
            <h2 class="card-title mono" style="font-size:19px;">${esc(c.uri)}</h2>
            ${statusPillHtml(c)}
            <span class="pill">${esc(c.chainName)}</span>
            ${c.hasTapeApiManifest ? `<span class="pill pill-cobalt">TAP-11 Manifest Found</span>` : ''}
          </div>
          <div class="muted" style="font-size:12.5px;margin-top:4px;">
            ${esc(c.label)} · CPU #${esc(c.cpu)} · Token #${esc(c.tokenId)}
          </div>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="openProofCardBtn">Proof Card PNG</button>
          <button type="button" class="btn btn-sm" id="downloadIcsBtn">Calendar (.ics)</button>
          ${c.pathCount > 0 ? `<button type="button" class="btn btn-sm" id="downloadZipBtn" ${state.backingUpZip ? 'disabled' : ''}>${state.backingUpZip ? `Packing ${esc(state.backupProgress)}…` : 'Cold Backup (.zip)'}</button>` : ''}
          ${c.pathCount > 0 ? `<button type="button" class="btn btn-sm btn-primary" data-action-mirror="${esc(c.canonicalName)}">Mirror →</button>` : ''}
          <button type="button" class="btn btn-sm" id="renewRefreshBtn" title="Re-read chain">↻</button>
          <button type="button" class="btn btn-sm" data-action-watch="${esc(c.canonicalName)}" data-watch-note="${esc(c.label)}">
            ${isWatched(c.canonicalName) ? '★' : '☆'}
          </button>
        </div>
      </div>

      <div class="grid-4" style="margin-top:12px;">
        <div class="metric-box">
          <span class="metric-label">Effective Runway</span>
          <span class="metric-val mono" data-countdown="${c.paidUntil}">${esc(formatCountdown(c.paidUntil))}</span>
          <span class="metric-sub">Expires ${formatUtcDate(c.paidUntil)} UTC</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Name vs Container Lease</span>
          <span class="metric-val mono">${c.nameLive ? 'Name ✓' : 'Name —'} / ${c.containerLive ? 'Cont ✓' : 'Cont —'}</span>
          <span class="metric-sub">Cont: ${formatUtcDate(c.containerPaidUntil)}</span>
        </div>
        <div class="metric-box">
          <span class="metric-label">ERC-6551 Container</span>
          <span class="metric-val mono" style="font-size:12.5px;">${shortAddr(c.container)}</span>
          <span class="metric-sub">${c.opened ? 'Opened ✓' : 'Not Opened'} · <a href="${net.explorer}/address/${c.container}" target="_blank" rel="noopener" style="color:var(--cobalt);">Explorer ↗</a></span>
        </div>
        <div class="metric-box">
          <span class="metric-label">Circuit NFT Holder</span>
          <span class="metric-val mono" style="font-size:12.5px;">${shortAddr(c.holder)}</span>
          <span class="metric-sub">${isHolder ? '<strong style="color:var(--emerald);">Connected Wallet = Holder ✓</strong>' : `${formatNative(c.nativeBalanceEth, c.currency)}${c.bemBalance > 0 ? ` · ${c.bemBalance.toFixed(1)} $BEM` : ''}`}</span>
        </div>
      </div>

      ${c.needsLegacySync ? `
        <div class="promo-strip" style="margin-top:14px;background:var(--amber-bg);border-color:var(--amber-border);">
          <div class="promo-strip-text">
            <strong style="color:var(--amber);">LEGACY PAYMENT DETECTED:</strong> Name lease (<code>${formatUtcDate(c.namePaidUntil)}</code>) exceeds
            <code>containerPaidUntil</code> (<code>${formatUtcDate(c.containerPaidUntil)}</code>). Anyone can permissionlessly call
            <code>DomainBinding.syncContainer()</code> to upgrade container-level status!
          </div>
          <button type="button" class="btn btn-sm btn-amber" id="execSyncContainerBtn">Execute syncContainer()</button>
        </div>
      ` : ''}
    </div>

    <div class="grid-split">
      <!-- DomainBinding.bind() Renewal Builder -->
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title"><code>DomainBinding.bind()</code> Renewal &amp; 10Y Lock</h3>
            <div class="muted" style="font-size:12px;">Contract: <span class="mono">${shortAddr(net.binding)}</span> · Fee: <span class="mono">${c.monthlyFeeWei === 0n ? `FREE (0 ${c.currency})` : `${c.monthlyFeeEth} ${c.currency}/mo`}</span></div>
          </div>
          ${c.monthlyFeeWei === 0n ? `<span class="pill pill-live">FREE LOCK ACTIVE</span>` : `<span class="pill pill-cobalt">PAID LEASE</span>`}
        </div>

        <div class="field">
          <label>
            <span>Select Renewal Duration (Max allowed top-up: ${maxTopUp}m under 10Y cap)</span>
            <span class="mono" style="color:var(--emerald);">${months} mo (${(months / 12).toFixed(1)} yrs)</span>
          </label>
          <div class="month-presets" style="margin-bottom:8px;grid-template-columns:repeat(${presetValues.length},minmax(0,1fr));">
            ${presetValues.map((m) => `
              <button type="button" class="preset-btn ${months === m ? 'active' : ''}" data-months="${m}">${m === sliderMax ? `${m}m MAX` : `${m}m`}</button>
            `).join('')}
          </div>
          <input type="range" id="renewMonthsSlider" min="1" max="${sliderMax}" value="${months}" />
        </div>

        <div class="grid-2" style="margin-bottom:12px;">
          <div class="metric-box">
            <span class="metric-label">Required msg.value</span>
            <span class="metric-val mono">${formatNative(valueEth, c.currency)}</span>
            <span class="metric-sub">${c.monthlyFeeWei === 0n ? '$0.00 protocol fee (+ gas only)' : `≈ ${formatUsd(valueUsd)}`}</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Projected New Expiry</span>
            <span class="metric-val mono" style="color:var(--emerald);">${formatUtcDate(projectedUntil)}</span>
            <span class="metric-sub">SPEC §3.4 cap: max 10y ahead</span>
          </div>
        </div>

        <div class="field">
          <label>
            <span>Encoded Calldata (<code>bind(string,address,uint256)</code>)</span>
            <button type="button" class="chip" id="copyBindCalldataBtn">Copy Calldata</button>
          </label>
          <div class="calldata-box">${esc(calldata)}</div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
          <button type="button" class="btn" id="simBindBtn">0-Gas Simulate (eth_call)</button>
          <button type="button" class="btn btn-emerald" id="execBindBtn">
            ${wallet.connected ? `Sign &amp; Lock ${months}m on ${net.short}` : 'Connect Wallet &amp; Sign'}
          </button>
          <button type="button" class="btn" id="copySyncCalldataBtn" title="Copy permissionless syncContainer() calldata">Copy syncContainer</button>
        </div>

        ${state.simResult ? `
          <div class="metric-box" style="margin-top:12px;border-color:${state.simResult.ok ? 'var(--emerald-border)' : 'var(--crimson-border)'};background:${state.simResult.ok ? 'var(--emerald-bg)' : 'var(--crimson-bg)'};">
            <span class="metric-label">${state.simResult.ok ? '✓ SIMULATION PASSED (0 GAS)' : '✕ SIMULATION REVERTED'}</span>
            <span class="mono" style="font-size:12px;display:block;margin-top:3px;">${esc(state.simResult.message)}</span>
          </div>
        ` : ''}
      </div>

      <!-- Keeper Operator Security Audit & Delegation (SiteRegistry.operatorOf / setOperator) -->
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">Live Operator Security Audit &amp; <code>setOperator</code></h3>
            <div class="muted" style="font-size:12px;">Audits deployed <code>operatorOf()</code>, <code>operatorUntil()</code> &amp; <code>operatorSetBy()</code> on <code>SiteRegistry</code>.</div>
          </div>
          <span class="pill ${c.operatorStaleOwnerRisk ? 'pill-critical' : c.operatorActive ? 'pill-watch' : 'pill-live'}">
            ${c.operatorStaleOwnerRisk ? 'STALE OP RISK' : c.operatorActive ? 'OP ACTIVE' : 'CLEAN ✓'}
          </span>
        </div>

        <div class="audit-box ${c.operatorStaleOwnerRisk ? 'danger' : c.operatorActive ? 'warn' : 'clean'}">
          ${c.operatorActive ? `
            <div style="font-weight:700;font-size:13px;color:${c.operatorStaleOwnerRisk ? 'var(--crimson)' : 'var(--amber)'};">
              ${c.operatorStaleOwnerRisk ? '⚠ CRITICAL: Previous Owner Delegated Operator Still Active!' : '⚠ Active Delegated Operator Detected'}
            </div>
            <div class="mono" style="font-size:12px;margin-top:5px;">
              Operator: ${esc(c.operatorAddress)}<br/>
              Set By: ${shortAddr(c.operatorSetBy)} · Expires: ${formatUtcDate(c.operatorUntil)} UTC
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
              <button type="button" class="btn btn-sm btn-amber" id="execRevokeOpBtn">1-Click Emergency Revoke</button>
              <button type="button" class="btn btn-sm" id="simRevokeOpBtn">0-Gas Simulate Revoke</button>
              <button type="button" class="btn btn-sm" id="copyRevokeOpBtn">Copy Revoke Calldata</button>
            </div>
            ${state.revokeSimResult ? `<div class="mono" style="font-size:11.5px;margin-top:8px;">${esc(state.revokeSimResult)}</div>` : ''}
          ` : `
            <div style="font-weight:700;font-size:13px;color:var(--emerald);">✓ No Active Delegated Operator</div>
            <div class="muted" style="font-size:12px;margin-top:3px;">
              Only the Circuit NFT holder (<span class="mono">${shortAddr(c.holder)}</span>) can publish or mutate files in <code>SiteRegistry</code>.
              ${c.operatorAddress ? ` (Historical operator <span class="mono">${shortAddr(c.operatorAddress)}</span> expired ${formatUtcDate(c.operatorUntil)}.)` : ''}
            </div>
          `}
        </div>

        <div class="field">
          <label><span>Delegate New Operator Wallet (0x…)</span></label>
          <input type="text" class="input mono" id="operatorAddrInput" placeholder="0x... (CI deployer or keeper wallet)" value="${esc(state.operatorAddr)}" />
        </div>

        <div class="field">
          <label>
            <span>Authorization TTL (Max 30d per on-chain <code>OPERATOR_TTL_MAX</code>)</span>
            <span class="mono">${clampedOpDays} day${clampedOpDays === 1 ? '' : 's'} (${opTtlSec.toLocaleString()}s)</span>
          </label>
          <div class="month-presets" style="grid-template-columns:repeat(4,1fr);">
            ${[1, 3, 7, 30].map((d) => `
              <button type="button" class="preset-btn ${clampedOpDays === d ? 'active' : ''}" data-op-days="${d}">${d === 30 ? '30d MAX' : `${d}d`}</button>
            `).join('')}
          </div>
        </div>

        ${opCalldata ? `
          <div class="field">
            <label>
              <span><code>setOperator(container, op, ttl)</code></span>
              <button type="button" class="chip" id="copyOpCalldataBtn">Copy</button>
            </label>
            <div class="calldata-box">${esc(opCalldata)}</div>
          </div>
          <button type="button" class="btn btn-primary" id="execSetOpBtn">Authorize Operator via Wallet</button>
        ` : `<p class="muted" style="font-size:12px;">Enter a valid 42-character <code>0x</code> address above to encode <code>SiteRegistry.setOperator()</code>.</p>`}

        <div class="sidebar-divider" style="margin:16px 0;"></div>
        <div class="micro-label" style="margin-bottom:6px;">INSPECT ANOTHER CONTAINER</div>
        <div style="display:flex;gap:8px;">
          <input type="text" class="input mono" id="renewLookupInput" placeholder="4246.0.tape or 1.2.501.tape" />
          <button type="button" class="btn" id="renewLookupBtn">Load</button>
        </div>
      </div>
    </div>

    <!-- SiteRegistry On-Chain File Manifest -->
    <div class="card">
      <div class="card-head">
        <div>
          <h3 class="card-title">On-Chain <code>SiteRegistry</code> Manifest (${c.pathCount} Files · ${formatBytes(c.totalBytes)})</h3>
          <div class="muted" style="font-size:12px;">Fallback route: <code class="mono">${esc(c.fallbackPath || '(none)')}</code> · Click any file to fetch raw bytes &amp; locally verify WebCrypto SHA-256.</div>
        </div>
      </div>
      ${c.files.length === 0 ? `
        <div class="empty-state">No files published in <code>SiteRegistry</code> for this container yet.</div>
      ` : `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Path</th>
                <th>MIME Type</th>
                <th>Size / Chunks</th>
                <th>On-Chain SHA-256</th>
                <th>Updated (UTC)</th>
                <th style="text-align:right;">Verify</th>
              </tr>
            </thead>
            <tbody>
              ${c.files.map((f, idx) => `
                <tr>
                  <td class="mono" style="font-weight:650;">${esc(f.path)}</td>
                  <td class="mono muted" style="font-size:12px;">${esc(f.contentType || '—')}</td>
                  <td class="mono">${formatBytes(f.size)} · ${f.chunkCount} ch</td>
                  <td class="mono muted" style="font-size:12px;">${esc(f.sha256.slice(0, 14))}…${esc(f.sha256.slice(-6))}</td>
                  <td class="mono muted" style="font-size:12px;">${formatUtcDate(f.updatedAt)}</td>
                  <td style="text-align:right;">
                    <button type="button" class="btn btn-sm" data-read-file-idx="${idx}">Read &amp; Verify</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;
}

// ---------------- Render View 3: MultiTape Cross-Chain Mirror ----------------

async function loadMirrorComparison() {
  state.mirror.loading = true;
  state.mirror.error = null;
  state.mirror.diff = null;
  renderCurrentTab();
  try {
    const src = await inspectContainer(state.mirror.sourceQuery, { includeFiles: true });
    state.mirror.sourceSnap = src;
    mergeContainers([src]);
    // Pick a different default destination chain if identical
    if (state.mirror.destChain === src.chain) {
      state.mirror.destChain = src.chain === 'bnb' ? 'xlayer' : 'bnb';
    }
    if (state.mirror.targetQuery.trim()) {
      const dst = await inspectContainer(state.mirror.targetQuery.trim(), { includeFiles: true });
      state.mirror.targetSnap = dst;
      state.mirror.destChain = dst.chain;
      state.mirror.diff = diffContainerManifests(src, dst);
      mergeContainers([dst]);
    } else {
      state.mirror.targetSnap = null;
    }
  } catch (err) {
    state.mirror.error = err.message || 'Mirror load failed';
    toast(state.mirror.error, 'error');
  } finally {
    state.mirror.loading = false;
    renderCurrentTab();
  }
}

async function executeMirrorQueue() {
  const src = state.mirror.sourceSnap;
  const dst = state.mirror.targetSnap;
  if (!src || !src.files.length) return toast('Load a source site with files first', 'warn');
  if (!dst) return toast('Enter & load your destination container (you must own it on the target chain) first', 'warn');

  state.mirror.executing = true;
  state.mirror.mirrorLog = [];
  renderCurrentTab();

  const log = (msg) => {
    state.mirror.mirrorLog.push(msg);
    renderCurrentTab();
  };

  try {
    const diff = state.mirror.diff || diffContainerManifests(src, dst);
    const toSync = diff.rows.filter((r) => r.state === 'missing' || r.state === 'drifted').map((r) => r.source);
    if (!toSync.length && diff.summary.fallbackMatch) {
      log('✓ Target container is already 100% byte-identical (SHA-256 matched). No transactions needed.');
      return;
    }

    const destNet = NETWORKS[dst.chain];
    log(`Preparing to mirror ${toSync.length} file(s) from ${src.uri} (${src.chainName}) → ${dst.uri} (${dst.chainName})...`);

    for (const fileEntry of toSync) {
      log(`Reading & SHA-256 verifying ${fileEntry.path} (${formatBytes(fileEntry.size)}) from ${src.chainName}...`);
      const { bytes, actualSha, verified } = await readVerifiedFile(src.chain, src.container, fileEntry);
      if (!verified) throw new Error(`Aborted: SHA-256 verification failed on source file ${fileEntry.path}`);
      log(`✓ Verified ${fileEntry.path} (${actualSha.slice(0, 14)}…) — splitting into <=24 KB chunks...`);

      const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_MAX_BYTES));
      for (let ci = 0; ci < totalChunks; ci++) {
        const slice = bytes.slice(ci * CHUNK_MAX_BYTES, (ci + 1) * CHUNK_MAX_BYTES);
        const data = ci === 0
          ? buildPutFileCalldata(dst.container, fileEntry.path, fileEntry.contentType, actualSha, slice)
          : buildAppendChunkCalldata(dst.container, fileEntry.path, ci, slice);
        log(`Signing tx [${ci + 1}/${totalChunks}] for ${fileEntry.path} on ${destNet.name}...`);
        const { txHash } = await sendWalletTx(dst.chain, { to: destNet.registry, data, valueWei: 0n });
        log(`✓ Broadcasted tx ${txHash.slice(0, 14)}…`);
      }
    }

    if (src.fallbackPath && src.fallbackPath !== dst.fallbackPath) {
      log(`Setting fallback route "${src.fallbackPath}" on ${destNet.name}...`);
      const data = buildSetFallbackCalldata(dst.container, src.fallbackPath);
      const { txHash } = await sendWalletTx(dst.chain, { to: destNet.registry, data, valueWei: 0n });
      log(`✓ Fallback synced: ${txHash.slice(0, 14)}…`);
    }

    toast('Cross-chain mirror transactions submitted!');
  } catch (err) {
    log(`✕ Stopped: ${err.message || err}`);
    toast(err.message || 'Mirror aborted', 'error');
  } finally {
    state.mirror.executing = false;
    renderCurrentTab();
  }
}

function renderMirrorView() {
  const m = state.mirror;
  const src = m.sourceSnap;
  const dst = m.targetSnap;

  // Compute live 3-Chain Storage & 1Y Lease Cost Matrix
  const sampleFiles = src?.files?.length
    ? src.files
    : [{ size: 48000 }, { size: 72000 }]; // Default 120 KB sample site
  const sampleBytes = sampleFiles.reduce((s, f) => s + f.size, 0);
  const { txCount, gasUnits } = estimateMirrorGas(sampleFiles, src?.fallbackPath || '/index.html');

  const matrixRows = NETWORK_LIST.map((net) => {
    const st = state.chains[net.key];
    const gasWei = st?.ok ? BigInt(gasUnits) * st.gasPriceWei : 0n;
    const gasEth = Number(gasWei) / 1e18;
    const gasUsd = gasEth * nativeUsdOf(net.key);
    const lease12mEth = st?.ok ? st.monthlyFeeEth * 12 : 0;
    const lease12mUsd = lease12mEth * nativeUsdOf(net.key);
    return {
      net,
      ok: Boolean(st?.ok),
      gasGwei: st?.gasPriceGwei || 0,
      gasEth,
      gasUsd,
      lease12mEth,
      lease12mUsd,
      totalYear1Usd: gasUsd + lease12mUsd,
      isPromoFree: Boolean(st?.isPromoFree),
    };
  }).sort((a, b) => a.totalYear1Usd - b.totalYear1Usd);

  return `
    <section class="hero-banner">
      <div>
        <div class="hero-kicker"><span class="dot-live" style="background:#60a5fa;box-shadow:0 0 0 3px rgba(96,165,250,.25);"></span> MULTITAPE CROSS-CHAIN FAILOVER ENGINE</div>
        <h1 class="hero-title">Clone &amp; Verify <code>SiteRegistry</code> Apps Across BNB, X Layer &amp; Base</h1>
        <p class="hero-desc">
          Every live DeWEB app today exists on only one chain. Compare real-time 24 KB chunk gas costs across all 3 chains,
          detect SHA-256 byte drift between mirrors, and clone verified bundles to a backup chain.
        </p>
      </div>
    </section>

    <!-- Live 3-Chain Gas & Storage Arbitrage Matrix -->
    <div class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title">Live 3-Chain Storage &amp; Gas Arbitrage Matrix</h2>
          <div class="muted" style="font-size:12px;">
            Calculated live for <strong>${src ? esc(src.uri) : 'Sample 120 KB DeWEB App'}</strong> (${formatBytes(sampleBytes)} · ${txCount} tx${txCount === 1 ? '' : 's'} · ~${(gasUnits / 1e6).toFixed(2)}M gas).
          </div>
        </div>
        <span class="pill pill-cobalt">LIVE GAS PRICES</span>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Target Chain</th>
              <th>Live Gas Price</th>
              <th>Est. Mirror Upload Gas</th>
              <th>12-Month DomainBinding</th>
              <th>Total Year-1 Cost</th>
              <th>Ranking</th>
            </tr>
          </thead>
          <tbody>
            ${matrixRows.map((row, idx) => `
              <tr>
                <td>
                  <span class="chain-dot ${row.net.key}" style="display:inline-block;margin-right:7px;"></span>
                  <strong>${esc(row.net.name)}</strong>
                </td>
                <td class="mono">${row.ok ? `${row.gasGwei.toFixed(4)} gwei` : '—'}</td>
                <td>
                  <div class="mono" style="font-weight:650;">${formatNative(row.gasEth, row.net.currency)}</div>
                  <div class="muted mono" style="font-size:11.5px;">${formatUsd(row.gasUsd)}</div>
                </td>
                <td>
                  <div class="mono" style="font-weight:650;color:${row.isPromoFree ? 'var(--emerald)' : 'inherit'};">
                    ${row.isPromoFree ? `FREE (0 ${row.net.currency})` : formatNative(row.lease12mEth, row.net.currency)}
                  </div>
                  <div class="muted mono" style="font-size:11.5px;">${formatUsd(row.lease12mUsd)}</div>
                </td>
                <td class="mono" style="font-weight:750;">${formatUsd(row.totalYear1Usd)}</td>
                <td>
                  ${idx === 0 ? `<span class="pill pill-live">★ CHEAPEST NOW</span>` : `<span class="pill">#${idx + 1}</span>`}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <!-- Cross-Chain Comparator & Mirror Workbench -->
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Cross-Chain Manifest Diff &amp; Guided Cloner</h3>
      </div>

      <div class="grid-2">
        <div class="field">
          <label><span>Source Live Container (SPEC §2 Canonical Name)</span></label>
          <input type="text" class="input mono" id="mirrorSourceInput" placeholder="e.g. 4246.0.tape or 1.2.501.tape" value="${esc(m.sourceQuery)}" />
        </div>
        <div class="field">
          <label><span>Destination Mirror Container (Optional — for SHA-256 Diff &amp; Sync)</span></label>
          <input type="text" class="input mono" id="mirrorTargetInput" placeholder="e.g. 1.2.0.tape or 1.3.1.tape" value="${esc(m.targetQuery)}" />
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <button type="button" class="btn btn-primary" id="mirrorLoadBtn" ${m.loading ? 'disabled' : ''}>
          ${m.loading ? 'Reading On-Chain Manifests…' : 'Compare &amp; Estimate Mirror'}
        </button>
        <button type="button" class="chip" data-mirror-preset="4246.0.tape|1.2.0.tape">Demo: BNB 4246.0.tape → X Layer 1.2.0.tape</button>
        <button type="button" class="chip" data-mirror-preset="1.2.501.tape|1.3.1.tape">Demo: X Layer 1.2.501.tape → Base 1.3.1.tape</button>
      </div>

      ${m.error ? `<p style="color:var(--crimson);font-size:12.5px;margin-top:10px;">${esc(m.error)}</p>` : ''}

      ${src ? `
        <div class="grid-2" style="margin-top:16px;">
          <div class="metric-box">
            <span class="metric-label">SOURCE (${esc(src.chainName.toUpperCase())})</span>
            <span class="metric-val mono">${esc(src.uri)}</span>
            <span class="metric-sub">${src.pathCount} files · ${formatBytes(src.totalBytes)} · ${src.totalChunks} chunks · fallback: <code>${esc(src.fallbackPath || 'none')}</code></span>
          </div>
          <div class="metric-box">
            <span class="metric-label">TARGET MIRROR ${dst ? `(${esc(dst.chainName.toUpperCase())})` : '(NOT SPECIFIED)'}</span>
            <span class="metric-val mono">${dst ? esc(dst.uri) : 'Ready for target container'}</span>
            <span class="metric-sub">${dst ? `${dst.pathCount} files · ${formatBytes(dst.totalBytes)} · ${dst.isLive ? 'Lease Live ✓' : 'Lease Unpaid'}` : 'Enter a destination container you own to compare SHA-256 hashes & push chunks.'}</span>
          </div>
        </div>

        ${m.diff ? `
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0;">
            <span class="pill pill-live">Matched: ${m.diff.summary.matched}</span>
            <span class="pill pill-watch">Missing on Target: ${m.diff.summary.missing}</span>
            <span class="pill pill-critical">SHA-256 Drifted: ${m.diff.summary.drifted}</span>
            <span class="pill pill-cobalt">Extra on Target: ${m.diff.summary.extra}</span>
            <span class="pill">${m.diff.summary.fallbackMatch ? 'Fallback Matched ✓' : 'Fallback Differs'}</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>File Path</th>
                  <th>Source SHA-256</th>
                  <th>Target SHA-256</th>
                  <th>Sync Status</th>
                </tr>
              </thead>
              <tbody>
                ${m.diff.rows.map((r) => `
                  <tr>
                    <td class="mono" style="font-weight:650;">${esc(r.path)}</td>
                    <td class="mono muted" style="font-size:12px;">${r.source ? `${esc(r.source.sha256.slice(0, 14))}… (${formatBytes(r.source.size)})` : '—'}</td>
                    <td class="mono muted" style="font-size:12px;">${r.target ? `${esc(r.target.sha256.slice(0, 14))}… (${formatBytes(r.target.size)})` : '—'}</td>
                    <td class="mono diff-${r.state}">${r.state.toUpperCase()}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>

          <div style="margin-top:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <button type="button" class="btn btn-emerald" id="execMirrorBtn" ${m.executing ? 'disabled' : ''}>
              ${m.executing ? 'Mirroring Chunks…' : `Sync ${m.diff.summary.missing + m.diff.summary.drifted} File(s) to ${esc(dst.chainName)} via Wallet`}
            </button>
            <span class="muted" style="font-size:12px;">Verifies source bytes via WebCrypto SHA-256 before encoding <code>putFile</code> / <code>appendChunk</code>.</span>
          </div>
        ` : `
          <div class="table-wrap" style="margin-top:14px;">
            <table>
              <thead><tr><th>Source Path</th><th>Size</th><th>Chunks (&le;24KB)</th><th>Declared SHA-256</th></tr></thead>
              <tbody>
                ${src.files.map((f) => `
                  <tr>
                    <td class="mono" style="font-weight:650;">${esc(f.path)}</td>
                    <td class="mono">${formatBytes(f.size)}</td>
                    <td class="mono">${f.chunkCount}</td>
                    <td class="mono muted" style="font-size:12px;">${esc(f.sha256.slice(0, 18))}…</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}

        ${m.mirrorLog.length ? `
          <div class="calldata-box" style="margin-top:12px;max-height:180px;white-space:pre-line;">${esc(m.mirrorLog.join('\n'))}</div>
        ` : ''}
      ` : ''}
    </div>
  `;
}

// ---------------- Render View 4: Perpetual Runway Lab ----------------

function renderPerpetualView() {
  const p = state.perpetual;
  const net = NETWORKS[p.chain];
  const chainSt = state.chains[p.chain];
  const nativeUsd = nativeUsdOf(p.chain);
  const bemUsd = state.market.bemUsd;

  const liveMonthlyNative = chainSt?.ok ? chainSt.monthlyFeeEth : 0;
  const refFee = net.specReferenceFeeEth !== null ? net.specReferenceFeeEth : Number(p.customMonthlyFee || 0);
  const effectiveMonthlyNative = p.useStandardFee ? refFee : liveMonthlyNative;
  const monthlyUsd = effectiveMonthlyNative * nativeUsd;
  const annualUsd = monthlyUsd * 12;
  const monthlyBemNeeded = bemUsd > 0 ? monthlyUsd / bemUsd : 0;

  const dailyBemEarned = Number(p.rigs) * Number(p.yieldPerRigDay);
  const monthlyBemEarned = dailyBemEarned * 30;
  const monthlyEarnedUsd = monthlyBemEarned * bemUsd;

  const coverageRatio = monthlyUsd === 0 ? Infinity : monthlyEarnedUsd / monthlyUsd;
  const rigsNeededForPerpetual = monthlyUsd === 0 ? 0 : Math.ceil(monthlyBemNeeded / (Math.max(0.001, Number(p.yieldPerRigDay)) * 30));

  const treasuryUsd = Number(p.treasuryBem) * bemUsd;
  const treasuryMonthsCovered = monthlyUsd === 0 ? Infinity : treasuryUsd / monthlyUsd;
  const tenYearSavingsNative = liveMonthlyNative === 0 && refFee > 0 ? refFee * 120 : 0;
  const tenYearSavingsUsd = tenYearSavingsNative * nativeUsd;

  return `
    <section class="hero-banner">
      <div>
        <div class="hero-kicker"><span class="dot-live"></span> SELF-PAYING DEWEB ECONOMICS</div>
        <h1 class="hero-title">Perpetual Website Yield &amp; 10-Year Lock Calculator</h1>
        <p class="hero-desc">
          Simulate how <code>$BEM</code> container reserves or PoD Mining Rigs cover on-chain <code>DomainBinding</code> renewals—powered by live
          TAP-11 signed BNB, Chainlink Base ETH ($${state.market.ethUsd.toFixed(0)}), OKB ($${state.market.okbUsd.toFixed(2)}), and PancakeSwap v3 <code>$BEM</code> pricing.
        </p>
      </div>
      <div class="metric-box" style="background:var(--obsidian-2);border-color:var(--obsidian-border);min-width:240px;">
        <span class="metric-label" style="color:#94a3b8;">LIVE ON-CHAIN ORACLES</span>
        <span class="metric-val mono" style="color:#34d399;">$BEM $${bemUsd.toFixed(2)} · BNB $${state.market.bnbUsd.toFixed(2)}</span>
        <span class="metric-sub" style="color:#94a3b8;">
          ETH $${state.market.ethUsd.toFixed(2)} (Chainlink) · OKB $${state.market.okbUsd.toFixed(2)}
        </span>
      </div>
    </section>

    <div class="grid-split">
      <!-- Controls -->
      <div class="card">
        <h3 class="card-title" style="margin-bottom:14px;">Container Yield &amp; Lease Parameters</h3>

        <div class="field">
          <label><span>Target Chain</span></label>
          <div class="seg-group" style="width:100%;display:grid;grid-template-columns:repeat(3,1fr);">
            ${NETWORK_LIST.map((n) => `
              <button type="button" class="seg-btn ${p.chain === n.key ? 'active' : ''}" data-perp-chain="${n.key}">${n.short}</button>
            `).join('')}
          </div>
        </div>

        <div class="field">
          <label>
            <span>Fee Regime</span>
            <span class="mono">${effectiveMonthlyNative} ${net.currency}/mo</span>
          </label>
          <div class="seg-group" style="width:100%;display:grid;grid-template-columns:1fr 1fr;">
            <button type="button" class="seg-btn ${!p.useStandardFee ? 'active' : ''}" data-perp-regime="live">
              Live On-Chain (${liveMonthlyNative} ${net.currency})
            </button>
            <button type="button" class="seg-btn ${p.useStandardFee ? 'active' : ''}" data-perp-regime="standard">
              ${net.specReferenceFeeEth !== null ? `SPEC §3.4 / Ref (${net.specReferenceFeeEth} ${net.currency})` : `What-If Fee (${refFee} ${net.currency})`}
            </button>
          </div>
        </div>

        ${p.useStandardFee && net.specReferenceFeeEth === null ? `
          <div class="field">
            <label><span>Hypothetical Future Monthly Fee (${net.currency}/mo — X Layer has no non-zero fee in SPEC.md)</span></label>
            <input type="number" step="0.01" min="0" class="input mono" id="perpCustomFeeInput" value="${p.customMonthlyFee}" />
          </div>
        ` : ''}

        <div class="field">
          <label>
            <span>Simulated PoD Mining Rigs</span>
            <span class="mono">${p.rigs} rig${p.rigs === 1 ? '' : 's'}</span>
          </label>
          <input type="range" id="perpRigsSlider" min="0" max="50" value="${p.rigs}" />
        </div>

        <div class="grid-2">
          <div class="field">
            <label><span>User Est. Yield / Rig / Day ($BEM)</span></label>
            <input type="number" step="0.01" min="0" class="input mono" id="perpYieldInput" value="${p.yieldPerRigDay}" />
          </div>
          <div class="field">
            <label><span>Container $BEM Reserve</span></label>
            <input type="number" step="1" min="0" class="input mono" id="perpTreasuryInput" value="${p.treasuryBem}" />
          </div>
        </div>
      </div>

      <!-- Outputs -->
      <div class="card">
        <h3 class="card-title" style="margin-bottom:14px;">Perpetual Sustainability Verdict</h3>

        <div class="grid-2" style="margin-bottom:12px;">
          <div class="metric-box">
            <span class="metric-label">Monthly Renewal Burn</span>
            <span class="metric-val mono">${formatUsd(monthlyUsd)}</span>
            <span class="metric-sub">${formatNative(effectiveMonthlyNative, net.currency)} · ${monthlyBemNeeded.toFixed(2)} $BEM/mo</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Monthly Rig Yield</span>
            <span class="metric-val mono" style="color:var(--emerald);">${formatUsd(monthlyEarnedUsd)}</span>
            <span class="metric-sub">${monthlyBemEarned.toFixed(2)} $BEM/mo (${dailyBemEarned.toFixed(2)}/d)</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Self-Funding Ratio</span>
            <span class="metric-val mono" style="color:${coverageRatio >= 1 ? 'var(--emerald)' : 'var(--amber)'};">
              ${coverageRatio === Infinity ? '∞ (FREE)' : `${coverageRatio.toFixed(2)}x`}
            </span>
            <span class="metric-sub">${coverageRatio >= 1 ? 'Perpetually self-paying ✓' : `Needs ${rigsNeededForPerpetual} rig(s) total`}</span>
          </div>
          <div class="metric-box">
            <span class="metric-label">Reserve-Only Runway</span>
            <span class="metric-val mono">${treasuryMonthsCovered === Infinity ? '∞ yrs' : `${(treasuryMonthsCovered / 12).toFixed(1)} yrs`}</span>
            <span class="metric-sub">${p.treasuryBem} $BEM (${formatUsd(treasuryUsd)})</span>
          </div>
        </div>

        <div class="promo-strip" style="margin-top:8px;">
          <div class="promo-strip-text">
            <strong>10-Year Lock Arbitrage on ${esc(net.short)}:</strong>
            ${liveMonthlyNative === 0
              ? `Locking 120 months while <code>monthlyFee == 0</code> saves <strong>${tenYearSavingsNative.toFixed(2)} ${net.currency} (${formatUsd(tenYearSavingsUsd)})</strong> compared to ${net.specReferenceFeeEth !== null ? `SPEC §3.4 fee (<code>${refFee} ${net.currency}/mo</code>)` : `a ${refFee} ${net.currency}/mo fee`}!`
              : `Annual renewal budget on ${esc(net.short)} is <strong>${formatUsd(annualUsd)}/yr</strong> (${(annualUsd / Math.max(0.01, bemUsd)).toFixed(1)} $BEM/yr) — only <strong>${rigsNeededForPerpetual} rig${rigsNeededForPerpetual === 1 ? '' : 's'}</strong> keeps it alive forever.`}
          </div>
        </div>
      </div>
    </div>
  `;
}

// ---------------- Render View 5: Guardian Alerts & TapeSend ----------------

function renderAlertsView() {
  const byName = new Map(state.containers.map((c) => [c.canonicalName.toLowerCase(), c]));
  const rows = state.watchlist.map((w) => ({
    ...w,
    snap: byName.get(w.name.toLowerCase()) || null,
  }));

  const tsPayload = JSON.stringify({
    protocol: 'TAP-10/TapeSend',
    relay: `${TAPEAPI.relayBase}@${TAPEAPI.relayContainer}`,
    target: state.alertTargetName,
    severity: 'RUNWAY_ADVISORY',
    thresholdDays: state.alertThresholdDays,
    message: state.tapeSendNote,
    generatedAt: new Date().toISOString(),
    source: 'Keeper.tape',
  }, null, 2);

  return `
    <div class="grid-split">
      <!-- Watchlist Card -->
      <div class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Guardian Runway Watchlist</h2>
            <div class="muted" style="font-size:12px;">Track critical containers and highlight leases falling below your threshold.</div>
          </div>
          <div style="display:flex;gap:6px;">
            <select class="select select-inline" id="alertThresholdSelect" style="min-width:130px;">
              ${[30, 90, 180, 365].map((d) => `<option value="${d}" ${Number(state.alertThresholdDays) === d ? 'selected' : ''}>Warn &lt; ${d}d</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm" id="exportWatchBtn">Export JSON</button>
          </div>
        </div>

        <form id="addWatchForm" style="display:flex;gap:8px;margin-bottom:14px;">
          <input type="text" class="input mono" id="addWatchInput" placeholder="Add .tape name (e.g. 1.1502.tape or 1.2.502.tape)" />
          <button type="submit" class="btn btn-primary">Add</button>
        </form>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Container</th>
                <th>Runway Status</th>
                <th style="text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rows.length === 0 ? `<tr><td colspan="3" class="empty-state">Your watchlist is empty.</td></tr>` : rows.map((r) => {
                const s = r.snap;
                const below = s && (!s.isLive || s.runwayDays < state.alertThresholdDays);
                return `
                  <tr>
                    <td>
                      <div class="mono" style="font-weight:700;">${esc(r.name)}</div>
                      <div class="muted" style="font-size:11.5px;">${esc(s?.label || r.note)}</div>
                    </td>
                    <td>
                      ${s ? `
                        <span class="pill ${below ? 'pill-watch' : 'pill-live'}">${esc(formatCountdown(s.paidUntil))}</span>
                        <div class="mono muted" style="font-size:11px;margin-top:2px;">Exp ${formatUtcDate(s.paidUntil)}</div>
                      ` : `<span class="pill">Click Inspect to hydrate</span>`}
                    </td>
                    <td>
                      <div class="row-actions">
                        <button type="button" class="btn btn-sm" data-action-inspect="${esc(r.name)}">Renew</button>
                        ${s ? `<button type="button" class="btn btn-sm" data-watch-ics="${esc(r.name)}" title="Download .ics calendar reminder">.ics</button>` : ''}
                        <button type="button" class="btn btn-sm" data-ping-target="${esc(r.name)}">Ping</button>
                        <button type="button" class="btn btn-sm" data-action-watch="${esc(r.name)}">✕</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- TapeSend (TAP-10) Expiry Ping Composer -->
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title"><code>TapeSend</code> (TAP-10) Expiry Ping Composer</h3>
            <div class="muted" style="font-size:12px;">Verify container channel keys via <code>api.tapeapi.fun</code> &amp; craft a <code>relay.tapeapi.fun</code> expiry alert.</div>
          </div>
        </div>

        <div class="field">
          <label><span>Target Canonical Name</span></label>
          <div style="display:flex;gap:8px;">
            <input type="text" class="input mono" id="tapeSendTargetInput" value="${esc(state.alertTargetName)}" />
            <button type="button" class="btn btn-primary" id="checkTapeSendBtn">Check Reachability</button>
          </div>
        </div>

        ${state.tapeSendCheck ? `
          <div class="metric-box" style="margin-bottom:12px;">
            <span class="metric-label">TAPEAPI RESOLVE PROOF (11.1013.TAPE)</span>
            ${state.tapeSendCheck.ok && state.tapeSendCheck.result ? `
              <div class="mono" style="font-size:12px;margin-top:4px;">
                Container: ${shortAddr(state.tapeSendCheck.result.container)} · Holder: ${shortAddr(state.tapeSendCheck.result.holder)}<br/>
                Opened: ${state.tapeSendCheck.result.opened ? 'Yes ✓' : 'No'} ·
                ChannelKeys: ${state.tapeSendCheck.result.channelKeys ? '<strong style="color:var(--emerald);">Published (E2E Ready ✓)</strong>' : '<span class="muted">Not published yet (use on-chain owner contact)</span>'}
              </div>
            ` : `<div class="mono" style="font-size:12px;color:var(--amber);margin-top:4px;">${esc(state.tapeSendCheck.error || 'Name not indexed on BNB TapeAPI node (L2 containers resolve via RPC directly).')}</div>`}
          </div>
        ` : ''}

        <div class="field">
          <label><span>Advisory Note</span></label>
          <textarea class="textarea" rows="3" id="tapeSendNoteInput">${esc(state.tapeSendNote)}</textarea>
        </div>

        <div class="field">
          <label>
            <span>Structured TAP-10 Relay Payload</span>
            <button type="button" class="chip" id="copyTapeSendPayloadBtn">Copy JSON</button>
          </label>
          <div class="calldata-box" style="white-space:pre;">${esc(tsPayload)}</div>
        </div>
      </div>
    </div>
  `;
}

// ---------------- Main Render Dispatcher & Event Binding ----------------

function renderCurrentTab() {
  const canvas = document.getElementById('mainCanvas');
  if (!canvas) return;
  if (state.tab === 'radar') canvas.innerHTML = renderRadarView();
  else if (state.tab === 'renew') canvas.innerHTML = renderRenewView();
  else if (state.tab === 'mirror') canvas.innerHTML = renderMirrorView();
  else if (state.tab === 'perpetual') canvas.innerHTML = renderPerpetualView();
  else if (state.tab === 'alerts') canvas.innerHTML = renderAlertsView();
  bindCanvasEvents();
}

function bindCanvasEvents() {
  const canvas = document.getElementById('mainCanvas');
  if (!canvas) return;

  // Shared delegated actions
  canvas.querySelectorAll('[data-action-inspect]').forEach((btn) => {
    btn.addEventListener('click', () => openRenewInspector(btn.dataset.actionInspect));
  });
  canvas.querySelectorAll('[data-inspect]').forEach((btn) => {
    btn.addEventListener('click', () => openRenewInspector(btn.dataset.inspect));
  });
  canvas.querySelectorAll('[data-action-mirror]').forEach((btn) => {
    btn.addEventListener('click', () => openMirrorForSource(btn.dataset.actionMirror));
  });
  canvas.querySelectorAll('[data-action-watch]').forEach((btn) => {
    btn.addEventListener('click', () => toggleWatch(btn.dataset.actionWatch, btn.dataset.watchNote || ''));
  });

  // Radar events
  document.getElementById('heroLockBtn')?.addEventListener('click', () => openRenewInspector('4246.0.tape'));
  document.getElementById('promoOpenLockBtn')?.addEventListener('click', () => openRenewInspector('4246.0.tape'));
  document.getElementById('heroMirrorBtn')?.addEventListener('click', () => setTab('mirror'));

  canvas.querySelectorAll('[data-filter-chain]').forEach((b) => {
    b.addEventListener('click', () => { state.filters.chain = b.dataset.filterChain; renderCurrentTab(); });
  });
  canvas.querySelectorAll('[data-filter-urgency]').forEach((b) => {
    b.addEventListener('click', () => { state.filters.urgency = b.dataset.filterUrgency; renderCurrentTab(); });
  });
  const radarSearch = document.getElementById('radarFilterSearch');
  if (radarSearch) {
    radarSearch.addEventListener('input', (e) => {
      state.filters.search = e.target.value;
      const pos = e.target.selectionStart;
      renderCurrentTab();
      const next = document.getElementById('radarFilterSearch');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
  }
  document.getElementById('radarSortSelect')?.addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    renderCurrentTab();
  });

  const execHolderScan = async (addr) => {
    const clean = String(addr || '').trim();
    if (!clean) return toast('Connect wallet or enter a 0x holder address', 'warn');
    state.holderScanInput = clean;
    state.holderScanning = true;
    renderCurrentTab();
    try {
      toast(`Scanning BNB, X Layer & Base processors for ${shortAddr(clean)}...`);
      const found = await scanHolderContainers(clean, state.containers);
      mergeContainers(found);
      state.filters.holderOnly = clean;
      state.filters.chain = 'all';
      state.filters.urgency = 'all';
      toast(`Found ${found.length} container(s) owned by ${shortAddr(clean)} across 3 chains.`);
    } catch (err) {
      toast(err.message || 'Wallet scan failed', 'error');
    } finally {
      state.holderScanning = false;
      renderCurrentTab();
    }
  };

  document.getElementById('toggleHolderFinderBtn')?.addEventListener('click', () => {
    if (state.filters.holderOnly) {
      state.filters.holderOnly = '';
      state.holderDrawerOpen = false;
      renderCurrentTab();
      return;
    }
    const w = getWalletState();
    if (w.connected && w.address && !state.holderDrawerOpen) {
      state.holderDrawerOpen = true;
      execHolderScan(w.address);
    } else {
      state.holderDrawerOpen = !state.holderDrawerOpen;
      renderCurrentTab();
    }
  });
  document.getElementById('runHolderScanBtn')?.addEventListener('click', () => {
    const val = document.getElementById('holderScanAddrInput')?.value.trim();
    execHolderScan(val);
  });
  document.getElementById('demoHolderScanBtn')?.addEventListener('click', () => {
    execHolderScan('0x571d447f4f24688eC35Ccf07f1D6993655F6aF15');
  });

  canvas.querySelectorAll('[data-deepscan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ch = btn.dataset.deepscan;
      state.deepScanning = true;
      renderCurrentTab();
      try {
        toast(`Deep-scanning newest 20 CPUs on ${NETWORKS[ch].name}...`);
        const res = await deepScanRecentCpus(ch, 20);
        mergeContainers(res.found);
        toast(`Scanned ${res.scanned} recent CPUs on ${NETWORKS[ch].name}: found ${res.found.length} active container(s).`);
      } catch (err) {
        toast(`Deep scan error: ${err.message}`, 'error');
      } finally {
        state.deepScanning = false;
        renderCurrentTab();
      }
    });
  });

  // Renew Desk events
  const renewLookup = () => {
    const inp = document.getElementById('renewLookupInput');
    if (inp && inp.value.trim()) openRenewInspector(inp.value.trim());
  };
  document.getElementById('renewLookupBtn')?.addEventListener('click', renewLookup);
  document.getElementById('renewLookupInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') renewLookup(); });
  document.getElementById('renewRefreshBtn')?.addEventListener('click', () => {
    if (state.inspected) openRenewInspector(state.inspected.canonicalName);
  });
  document.getElementById('openProofCardBtn')?.addEventListener('click', () => {
    if (state.inspected) openProofCardModal(state.inspected);
  });
  document.getElementById('downloadIcsBtn')?.addEventListener('click', () => {
    if (!state.inspected) return;
    const blob = buildExpiryIcs(state.inspected);
    triggerDownload(blob, `renew-${state.inspected.canonicalName}.ics`);
    toast(`Downloaded calendar reminder (.ics) with 30d & 7d alerts for ${state.inspected.uri}`);
  });
  document.getElementById('downloadZipBtn')?.addEventListener('click', () => {
    if (state.inspected) downloadContainerZipBackup(state.inspected);
  });
  document.getElementById('copyRevokeOpBtn')?.addEventListener('click', () => {
    if (!state.inspected) return;
    copyText(buildRevokeOperatorCalldata(state.inspected.container), 'Copied emergency revoke calldata');
  });
  document.getElementById('simRevokeOpBtn')?.addEventListener('click', async () => {
    const c = state.inspected;
    if (!c) return;
    const data = buildRevokeOperatorCalldata(c.container);
    const fromAddr = getWalletState().address || c.holder;
    const res = await simulateTx(c.chain, { from: fromAddr, to: NETWORKS[c.chain].registry, data, valueWei: 0n });
    state.revokeSimResult = res.ok ? `✓ Revoke simulation passed as ${shortAddr(fromAddr)}` : `✕ Reverted: ${res.error}`;
    renderCurrentTab();
  });
  document.getElementById('execRevokeOpBtn')?.addEventListener('click', async () => {
    const c = state.inspected;
    if (!c) return;
    try {
      const data = buildRevokeOperatorCalldata(c.container);
      const { txHash } = await sendWalletTx(c.chain, { to: NETWORKS[c.chain].registry, data, valueWei: 0n });
      toast(`Emergency operator revoke sent: ${txHash.slice(0, 14)}…`);
    } catch (err) {
      toast(err.message || 'Revoke cancelled', 'error');
    }
  });

  canvas.querySelectorAll('[data-months]').forEach((b) => {
    b.addEventListener('click', () => {
      state.renewMonths = Number(b.dataset.months);
      state.simResult = null;
      renderCurrentTab();
    });
  });
  document.getElementById('renewMonthsSlider')?.addEventListener('input', (e) => {
    state.renewMonths = Number(e.target.value);
    state.simResult = null;
    renderCurrentTab();
  });

  document.getElementById('copyBindCalldataBtn')?.addEventListener('click', () => {
    if (!state.inspected) return;
    copyText(buildBindCalldata(state.inspected.canonicalName, state.inspected.container, state.renewMonths), 'Copied bind() calldata');
  });
  document.getElementById('copySyncCalldataBtn')?.addEventListener('click', () => {
    if (!state.inspected) return;
    copyText(buildSyncContainerCalldata(state.inspected.canonicalName, state.inspected.container), 'Copied syncContainer() calldata');
  });

  document.getElementById('simBindBtn')?.addEventListener('click', async () => {
    const c = state.inspected;
    if (!c) return;
    const net = NETWORKS[c.chain];
    const data = buildBindCalldata(c.canonicalName, c.container, state.renewMonths);
    const valueWei = c.monthlyFeeWei * BigInt(state.renewMonths);
    const fromAddr = getWalletState().address || c.holder;
    toast(`Simulating bind(${state.renewMonths}m) via 0-gas eth_call...`);
    const res = await simulateTx(c.chain, { from: fromAddr, to: net.binding, data, valueWei });
    state.simResult = {
      ok: res.ok,
      message: res.ok
        ? `bind("${c.canonicalName}", ${shortAddr(c.container)}, ${state.renewMonths}) succeeded as ${shortAddr(fromAddr)}!`
        : `Reverted: ${res.error} (Note: only the effective Circuit NFT holder can call bind, and renewal cannot exceed 10 years ahead).`,
    };
    renderCurrentTab();
  });

  document.getElementById('execBindBtn')?.addEventListener('click', async () => {
    const c = state.inspected;
    if (!c) return;
    const net = NETWORKS[c.chain];
    try {
      const data = buildBindCalldata(c.canonicalName, c.container, state.renewMonths);
      const valueWei = c.monthlyFeeWei * BigInt(state.renewMonths);
      const { txHash } = await sendWalletTx(c.chain, { to: net.binding, data, valueWei });
      toast(`Renewal tx sent! ${txHash.slice(0, 14)}…`);
    } catch (err) {
      toast(err.message || 'Transaction cancelled', 'error');
    }
  });

  document.getElementById('execSyncContainerBtn')?.addEventListener('click', async () => {
    const c = state.inspected;
    if (!c) return;
    try {
      const data = buildSyncContainerCalldata(c.canonicalName, c.container);
      const { txHash } = await sendWalletTx(c.chain, { to: NETWORKS[c.chain].binding, data, valueWei: 0n });
      toast(`syncContainer() submitted: ${txHash.slice(0, 14)}…`);
    } catch (err) {
      toast(err.message || 'Transaction failed', 'error');
    }
  });

  const opInput = document.getElementById('operatorAddrInput');
  if (opInput) {
    opInput.addEventListener('input', (e) => {
      state.operatorAddr = e.target.value;
      const pos = e.target.selectionStart;
      renderCurrentTab();
      const next = document.getElementById('operatorAddrInput');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
  }
  canvas.querySelectorAll('[data-op-days]').forEach((b) => {
    b.addEventListener('click', () => { state.operatorTtlDays = Number(b.dataset.opDays); renderCurrentTab(); });
  });
  document.getElementById('copyOpCalldataBtn')?.addEventListener('click', () => {
    if (!state.inspected) return;
    const ttl = Math.min(OPERATOR_TTL_MAX_SEC, Math.round(Math.min(30, state.operatorTtlDays) * 86400));
    copyText(buildSetOperatorCalldata(state.inspected.container, state.operatorAddr.trim(), ttl), 'Copied setOperator() calldata');
  });
  document.getElementById('execSetOpBtn')?.addEventListener('click', async () => {
    const c = state.inspected;
    if (!c) return;
    try {
      const ttl = Math.min(OPERATOR_TTL_MAX_SEC, Math.round(Math.min(30, state.operatorTtlDays) * 86400));
      const data = buildSetOperatorCalldata(c.container, state.operatorAddr.trim(), ttl);
      const { txHash } = await sendWalletTx(c.chain, { to: NETWORKS[c.chain].registry, data, valueWei: 0n });
      toast(`Operator authorized! Tx ${txHash.slice(0, 14)}…`);
    } catch (err) {
      toast(err.message || 'Transaction failed', 'error');
    }
  });

  canvas.querySelectorAll('[data-read-file-idx]').forEach((b) => {
    b.addEventListener('click', () => {
      const idx = Number(b.dataset.readFileIdx);
      const c = state.inspected;
      if (c && c.files[idx]) openVerifiedFileModal(c.chain, c.container, c.files[idx]);
    });
  });

  // Mirror events
  document.getElementById('mirrorLoadBtn')?.addEventListener('click', () => {
    state.mirror.sourceQuery = document.getElementById('mirrorSourceInput')?.value.trim() || '';
    state.mirror.targetQuery = document.getElementById('mirrorTargetInput')?.value.trim() || '';
    loadMirrorComparison();
  });
  canvas.querySelectorAll('[data-mirror-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      const [s, t] = b.dataset.mirrorPreset.split('|');
      state.mirror.sourceQuery = s;
      state.mirror.targetQuery = t;
      loadMirrorComparison();
    });
  });
  document.getElementById('execMirrorBtn')?.addEventListener('click', executeMirrorQueue);

  // Perpetual Lab events
  canvas.querySelectorAll('[data-perp-chain]').forEach((b) => {
    b.addEventListener('click', () => { state.perpetual.chain = b.dataset.perpChain; renderCurrentTab(); });
  });
  canvas.querySelectorAll('[data-perp-regime]').forEach((b) => {
    b.addEventListener('click', () => { state.perpetual.useStandardFee = b.dataset.perpRegime === 'standard'; renderCurrentTab(); });
  });
  document.getElementById('perpRigsSlider')?.addEventListener('input', (e) => {
    state.perpetual.rigs = Number(e.target.value);
    renderCurrentTab();
  });
  document.getElementById('perpYieldInput')?.addEventListener('change', (e) => {
    state.perpetual.yieldPerRigDay = Math.max(0, Number(e.target.value) || 0);
    renderCurrentTab();
  });
  document.getElementById('perpTreasuryInput')?.addEventListener('change', (e) => {
    state.perpetual.treasuryBem = Math.max(0, Number(e.target.value) || 0);
    renderCurrentTab();
  });
  document.getElementById('perpCustomFeeInput')?.addEventListener('change', (e) => {
    state.perpetual.customMonthlyFee = Math.max(0, Number(e.target.value) || 0);
    renderCurrentTab();
  });

  // Alerts events
  document.getElementById('alertThresholdSelect')?.addEventListener('change', (e) => {
    state.alertThresholdDays = Number(e.target.value);
    renderCurrentTab();
  });
  document.getElementById('exportWatchBtn')?.addEventListener('click', () => {
    copyText(JSON.stringify(state.watchlist, null, 2), 'Exported Watchlist JSON to clipboard');
  });
  document.getElementById('addWatchForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = document.getElementById('addWatchInput')?.value.trim();
    if (!val) return;
    try {
      const snap = await inspectContainer(val, { includeFiles: false });
      mergeContainers([snap]);
      if (!isWatched(snap.canonicalName)) {
        state.watchlist.push({ name: snap.canonicalName, note: snap.label });
        saveWatchlist();
      }
      toast(`Added ${snap.canonicalName} to Watchlist`);
      renderCurrentTab();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  canvas.querySelectorAll('[data-ping-target]').forEach((b) => {
    b.addEventListener('click', () => {
      state.alertTargetName = b.dataset.pingTarget;
      state.tapeSendCheck = null;
      renderCurrentTab();
    });
  });
  canvas.querySelectorAll('[data-watch-ics]').forEach((b) => {
    b.addEventListener('click', () => {
      const target = b.dataset.watchIcs.toLowerCase();
      const snap = state.containers.find((x) => x.canonicalName.toLowerCase() === target);
      if (snap) {
        triggerDownload(buildExpiryIcs(snap), `renew-${snap.canonicalName}.ics`);
        toast(`Downloaded .ics reminder for ${snap.uri}`);
      }
    });
  });
  document.getElementById('checkTapeSendBtn')?.addEventListener('click', async () => {
    state.alertTargetName = document.getElementById('tapeSendTargetInput')?.value.trim() || state.alertTargetName;
    toast(`Checking ${state.alertTargetName} on api.tapeapi.fun...`);
    state.tapeSendCheck = await checkTapeSendReachability(state.alertTargetName);
    renderCurrentTab();
  });
  document.getElementById('tapeSendNoteInput')?.addEventListener('change', (e) => {
    state.tapeSendNote = e.target.value;
    renderCurrentTab();
  });
  document.getElementById('copyTapeSendPayloadBtn')?.addEventListener('click', () => {
    const box = canvas.querySelector('.calldata-box');
    if (box) copyText(box.textContent, 'Copied TAP-10 Relay Payload JSON');
  });
}

// Coalesce rapid streaming RPC updates into a single 60fps animation frame
let rafPending = false;
function scheduleRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    // Do not interrupt user typing inside an active input field on the canvas
    const active = document.activeElement;
    if (active && document.getElementById('mainCanvas')?.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      return;
    }
    renderCurrentTab();
  });
}

function saveFastSessionCache() {
  try {
    const serializable = JSON.stringify(
      { ts: Date.now(), market: state.market, containers: state.containers },
      (_, v) => (typeof v === 'bigint' ? v.toString() : v),
    );
    sessionStorage.setItem(SESSION_CACHE_KEY, serializable);
  } catch {}
}

function restoreFastSessionCache() {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.ts > 120_000) return false;
    if (parsed.market) state.market = { ...state.market, ...parsed.market };
    if (Array.isArray(parsed.containers) && parsed.containers.length) {
      state.containers = parsed.containers.map((c) => ({
        ...c,
        monthlyFeeWei: BigInt(c.monthlyFeeWei || 0),
      }));
      return true;
    }
  } catch {}
  return false;
}

// ---------------- Boot & Non-Blocking Parallel Live Sync ----------------

async function refreshAllLiveTelemetry() {
  const btn = document.getElementById('globalRefreshBtn');
  btn?.classList.add('spinning');
  state.loadingRadar = true;
  state.radarProgress = { done: 0, total: 17 };
  scheduleRender();

  // 1. Stream each chain status card independently (0 blocking between chains!)
  const chainJobs = NETWORK_LIST.map((net) =>
    fetchChainStatus(net.key)
      .then((val) => {
        state.chains[net.key] = { ok: true, ...val };
        updateSidebarRpc();
        scheduleRender();
      })
      .catch((err) => {
        state.chains[net.key] = {
          ok: false,
          chain: net.key,
          name: net.name,
          short: net.short,
          currency: net.currency,
          chainId: net.chainId,
          error: err?.message || 'RPC unavailable',
        };
        updateSidebarRpc();
        scheduleRender();
      }),
  );

  // 2. Stream market oracles independently (never blocks chain cards or container table!)
  const marketJob = fetchMarketTelemetry((partialMarket) => {
    state.market = partialMarket;
    updateHeaderTelemetry();
    if (state.tab === 'perpetual' || state.tab === 'mirror') scheduleRender();
  }).then((finalMarket) => {
    state.market = finalMarket;
    updateHeaderTelemetry();
    scheduleRender();
  });

  // 3. Fire 1-roundtrip container batch scanner AT THE EXACT SAME TIME (t = 0ms!)
  const radarJob = scanSeedContainers(
    (done, total, partial) => {
      state.radarProgress = { done, total };
      mergeContainers(partial);
      updateSidebarRpc();
      scheduleRender();
    },
    (enriched) => {
      mergeContainers(enriched);
      saveFastSessionCache();
      scheduleRender();
    },
  ).then((scanned) => {
    mergeContainers(scanned);
    state.loadingRadar = false;
    saveFastSessionCache();
    scheduleRender();
  });

  await Promise.allSettled([...chainJobs, marketJob, radarJob]);
  state.loadingRadar = false;
  btn?.classList.remove('spinning');
  updateSidebarRpc();
  scheduleRender();
}

function initStaticChrome() {
  // Restore theme (Black Diamond default)
  const savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || 'diamond';
  document.documentElement.setAttribute('data-theme', savedTheme);

  document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'light' ? 'diamond' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_STORAGE_KEY, next);
  });

  // Navigation buttons
  document.querySelectorAll('.mode-tab, .dock-item').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });

  // Sidebar quick inspect chips
  document.querySelectorAll('#sidebarQuickChips [data-inspect]').forEach((btn) => {
    btn.addEventListener('click', () => openRenewInspector(btn.dataset.inspect));
  });

  // Global omnibox search
  document.getElementById('globalSearchForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('globalSearchInput');
    if (inp && inp.value.trim()) {
      openRenewInspector(inp.value.trim());
    }
  });

  // "/" keyboard shortcut
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
      e.preventDefault();
      document.getElementById('globalSearchInput')?.focus();
    }
    if (e.key === 'Escape') {
      document.getElementById('fileModal')?.classList.add('hidden');
      document.getElementById('proofModal')?.classList.add('hidden');
    }
  });

  // File & Proof Modals
  document.getElementById('closeFileModalBtn')?.addEventListener('click', () => {
    document.getElementById('fileModal')?.classList.add('hidden');
  });
  document.getElementById('fileModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'fileModal') e.currentTarget.classList.add('hidden');
  });
  document.querySelectorAll('#fileModalTabs [data-fmodal-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setFileModalTab(btn.dataset.fmodalTab));
  });

  document.getElementById('closeProofModalBtn')?.addEventListener('click', () => {
    document.getElementById('proofModal')?.classList.add('hidden');
  });
  document.getElementById('proofModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'proofModal') e.currentTarget.classList.add('hidden');
  });
  document.getElementById('downloadProofPngBtn')?.addEventListener('click', () => {
    if (!state.proofPngUrl) return;
    const a = document.createElement('a');
    a.href = state.proofPngUrl;
    a.download = state.proofFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast(`Downloaded ${state.proofFilename}`);
  });

  // Refresh & Wallet
  document.getElementById('globalRefreshBtn')?.addEventListener('click', refreshAllLiveTelemetry);
  document.getElementById('connectWalletBtn')?.addEventListener('click', async () => {
    try {
      await connectWallet();
      toast('Wallet connected');
    } catch (err) {
      toast(err.message, 'warn');
    }
  });
  onWalletChange(() => {
    updateWalletUi();
    if (state.tab === 'renew') renderCurrentTab();
  });

  // Live countdown ticker every 30s (smooth, zero layout thrash)
  setInterval(() => {
    document.querySelectorAll('[data-countdown]').forEach((el) => {
      const ts = Number(el.dataset.countdown || 0);
      if (ts > 0) el.textContent = formatCountdown(ts);
    });
  }, 30_000);
}

async function boot() {
  state.watchlist = loadWatchlist();
  // Instant 0ms initial rows (restored from warm session cache or deterministic seed skeletons)
  if (!restoreFastSessionCache()) {
    state.containers = buildInitialSeedSkeletons();
  } else {
    updateHeaderTelemetry();
  }
  updateNavBadges();
  initStaticChrome();
  updateWalletUi();

  // Route from initial URL hash if present
  const h = window.location.hash.replace(/^#\/?/, '');
  if (h.startsWith('renew/')) {
    const target = decodeURIComponent(h.slice('renew/'.length));
    setTab('renew', false);
    openRenewInspector(target);
  } else if (['radar', 'renew', 'mirror', 'perpetual', 'alerts'].includes(h)) {
    setTab(h, false);
  } else {
    renderCurrentTab();
  }

  // Kick off non-blocking 1-roundtrip parallel sync across all 3 chains
  refreshAllLiveTelemetry();
}

boot();
