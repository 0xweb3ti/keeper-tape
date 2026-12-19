// Zero-Dependency Client-Side Utilities for Keeper.tape
// 1. Pure JS PKZIP Cold-Backup Archiver (with IEEE CRC-32)
// 2. High-Res Swiss Chronometer Runway Proof Card PNG Generator (HTML5 Canvas)
// 3. RFC 5545 .ics Expiry Calendar Reminder Generator (30d & 7d alarms)
// 4. Zero-Web2 Purity Scanner (detects external CDN / font / script leaks)

import { NETWORKS } from './config.js?v=bd2';

// ---------------- 1. Pure JS ZIP Writer (Store method, zero dependencies) ----------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const dosTime = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  return { dosDate, dosTime };
}

/**
 * Packages an array of { name: string, bytes: Uint8Array } into a valid .zip Blob
 */
export function buildZipBlob(entries) {
  const enc = new TextEncoder();
  const { dosDate, dosTime } = dosDateTime();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = String(entry.name || 'file').replace(/^\/+/, '');
    const nameBytes = enc.encode(cleanName);
    const data = entry.bytes instanceof Uint8Array ? entry.bytes : enc.encode(String(entry.bytes || ''));
    const crc = crc32(data);

    // Local file header (30 bytes + name)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression: Store (0)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    // Central directory header (46 bytes + name)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    localParts.push(lh, data);
    centralParts.push(ch);
    offset += lh.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd], { type: 'application/zip' });
}

export function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 500);
}

// ---------------- 2. RFC 5545 .ics Expiry Calendar Reminder ----------------

function icsStamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function icsDateOnly(date) {
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

export function buildExpiryIcs(snap) {
  const net = NETWORKS[snap.chain];
  const now = new Date();
  const expTs = snap.paidUntil > Math.floor(Date.now() / 1000)
    ? snap.paidUntil
    : Math.floor(Date.now() / 1000) + 30 * 86400;
  const expDate = new Date(expTs * 1000);
  const endDate = new Date((expTs + 86400) * 1000);
  const uid = `keeper-${snap.chain}-${snap.container.slice(2, 12)}-${expTs}@keeper.tape`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Keeper.tape//TapeOut Runway Guardian//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsStamp(now)}`,
    `DTSTART;VALUE=DATE:${icsDateOnly(expDate)}`,
    `DTEND;VALUE=DATE:${icsDateOnly(endDate)}`,
    `SUMMARY:[TapeOut] Renew ${snap.uri} before DomainBinding expires`,
    `DESCRIPTION:Canonical URI: ${snap.uri}\\nChain: ${net.name} (ChainId ${net.chainId})\\nERC-6551 Container: ${snap.container}\\nDomainBinding Contract: ${net.binding}\\nCurrent Expiry (UTC): ${expDate.toISOString()}\\n\\nOpen Keeper.tape Renew Desk to lock up to 120 months ahead.`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-P30D',
    `DESCRIPTION:30 days left before ${snap.uri} DomainBinding lease expires!`,
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-P7D',
    `DESCRIPTION:URGENT: 7 days left before ${snap.uri} DomainBinding lease expires!`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
}

// ---------------- 3. Official SPEC.md §8 Zero-Web2 Purity Scanner ----------------
// Mirrors TapeOutProtocol/TapeKit/kernel/src/purity.js static rules (SPEC.md §8)

const ALLOWED_RPC_HOSTS = [
  'bsc-dataseed.bnbchain.org',
  'bsc-rpc.publicnode.com',
  'rpc.xlayer.tech',
  'mainnet.base.org',
  'api.tapeapi.fun',
  'relay.tapeapi.fun',
];

const SPEC8_ATTR = /\b(?:src|href|action|poster|data|formaction|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const SPEC8_SRCSET = /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const SPEC8_CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
const SPEC8_CSS_IMPORT = /@import\s+(?:url\()?\s*(?:"([^"]*)"|'([^']*)')/gi;
const SPEC8_META_REFRESH = /<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]*content\s*=\s*["'][^"']*url=([^"'>\s]+)/gi;
const RUNTIME_FETCH = /fetch\s*\(\s*["'`](https?:\/\/[^"'`]+)["'`]/gi;

function isExternalUrl(url) {
  const u = String(url || '').trim();
  return /^(?:https?|wss?|ftp):/i.test(u) || u.startsWith('//');
}

export function analyzeCodePurity(text, filename = '') {
  const src = String(text || '');
  const leaks = [];
  const seen = new Set();

  const pushLeak = (kind, rawUrl, penalty, severity) => {
    const url = String(rawUrl || '').trim();
    if (!isExternalUrl(url)) return;
    if (seen.has(`${kind}:${url}`)) return;
    seen.add(`${kind}:${url}`);
    let host = '';
    try { host = new URL(url.startsWith('//') ? 'https:' + url : url).hostname.toLowerCase(); } catch {}
    const isAllowedRpc = kind === 'Runtime RPC/API Fetch' && ALLOWED_RPC_HOSTS.some((h) => host === h || host.endsWith('.' + h));
    leaks.push({
      kind,
      url,
      host,
      severity: isAllowedRpc ? 'rpc' : severity,
      penalty: isAllowedRpc ? 0 : penalty,
      note: isAllowedRpc ? 'Allowed public TapeOut/EVM RPC endpoint' : 'SPEC.md §8 external reference — blocked by strict DeWEB CSP',
    });
  };

  const scanRe = (re, kind, penalty, severity, isSrcset = false) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      const val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
      if (!val) continue;
      if (isSrcset) {
        val.split(',').forEach((part) => pushLeak(kind, part.trim().split(/\s+/)[0], penalty, severity));
      } else {
        pushLeak(kind, val, penalty, severity);
      }
    }
  };

  scanRe(SPEC8_ATTR, 'HTML Attribute (SPEC §8)', 25, 'critical');
  scanRe(SPEC8_SRCSET, 'HTML srcset (SPEC §8)', 20, 'warn', true);
  scanRe(SPEC8_CSS_URL, 'CSS url() (SPEC §8)', 20, 'warn');
  scanRe(SPEC8_CSS_IMPORT, 'CSS @import (SPEC §8)', 25, 'critical');
  scanRe(SPEC8_META_REFRESH, 'Meta Refresh Redirect (SPEC §8)', 30, 'critical');
  scanRe(RUNTIME_FETCH, 'Runtime RPC/API Fetch', 15, 'warn');

  const totalPenalty = leaks.reduce((acc, l) => acc + l.penalty, 0);
  const score = Math.max(0, 100 - totalPenalty);
  const grade = score === 100 ? 'A+' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'F';
  const isHtml = /\.html?$/i.test(filename) || /<html|<!doctype|<body|<svg/i.test(src.slice(0, 500));

  return {
    score,
    grade,
    isHtml,
    leaks,
    externalCount: leaks.filter((l) => l.penalty > 0).length,
    rpcCount: leaks.filter((l) => l.penalty === 0).length,
  };
}

// ---------------- 4. High-Res Canvas Proof Card PNG Generator ----------------

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function renderProofCardDataUrl(snap, chainStatus, market) {
  const W = 1200;
  const H = 675;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Jet Carbon Black Diamond Void
  ctx.fillStyle = '#050609';
  ctx.fillRect(0, 0, W, H);

  // 45-degree micro-diamond lattice weave
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.032)';
  ctx.lineWidth = 1;
  for (let i = -H; i < W + H; i += 44) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + H, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(i, H); ctx.lineTo(i + H, 0); ctx.stroke();
  }

  // Champagne & Platinum specular refraction glow
  const grad = ctx.createRadialGradient(W - 190, 120, 10, W - 190, 120, 460);
  grad.addColorStop(0, 'rgba(229, 192, 123, 0.20)');
  grad.addColorStop(0.5, 'rgba(226, 232, 240, 0.06)');
  grad.addColorStop(1, 'rgba(5, 6, 9, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Outer Platinum-Champagne Double Bevel Frame
  drawRoundedRect(ctx, 26, 26, W - 52, H - 52, 6);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawRoundedRect(ctx, 34, 34, W - 68, H - 68, 4);
  ctx.strokeStyle = 'rgba(229, 192, 123, 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Faceted Diamond Crest
  ctx.save();
  ctx.translate(74, 78);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = '#e5c07b';
  ctx.lineWidth = 2;
  ctx.strokeRect(-10, -10, 20, 20);
  ctx.fillStyle = '#e5c07b';
  ctx.fillRect(-3, -3, 6, 6);
  ctx.restore();

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 21px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('KEEPER.TAPE', 102, 85);

  ctx.fillStyle = '#8b96aa';
  ctx.font = '600 12.5px ui-monospace, Consolas, monospace';
  ctx.fillText('BLACK DIAMOND EDITION  //  ON-CHAIN LEASE CERTIFICATE', 262, 84);

  // Right Verified Badge
  const verifiedText = chainStatus?.storesVerified ? '◆ UUPS PINNED  ·  A+ SPEC §8' : '◆ DIRECT MAINNET RPC VERIFIED';
  drawRoundedRect(ctx, W - 365, 58, 305, 36, 3);
  ctx.fillStyle = 'rgba(229, 192, 123, 0.11)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 192, 123, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#e5c07b';
  ctx.font = '700 12.5px ui-monospace, Consolas, monospace';
  ctx.fillText(verifiedText, W - 344, 81);

  // Specular Hairline Divider
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.beginPath(); ctx.moveTo(62, 116); ctx.lineTo(W - 62, 116); ctx.stroke();

  // Hero Container Title
  const expUtc = snap.paidUntil ? new Date(snap.paidUntil * 1000).toISOString().slice(0, 10) : 'UNPAID';
  const statusAccent = snap.status === 'critical' ? '#f87171' : snap.status === 'watch' ? '#e5c07b' : snap.isLive ? '#34d399' : '#94a3b8';
  const statusHeadline = !snap.isLive
    ? '◆ UNPAID / INACTIVE LEASE'
    : snap.runwayDays >= 1800
      ? `◆ IMMORTALIZED UNTIL ${expUtc.slice(0, 4)}`
      : snap.runwayDays <= 30
        ? '◆ CRITICAL RUNWAY WARNING'
        : `◆ ACTIVE ON-CHAIN LEASE  ·  EXP ${expUtc}`;

  ctx.fillStyle = statusAccent;
  ctx.font = '700 14.5px ui-monospace, Consolas, monospace';
  ctx.fillText(statusHeadline, 62, 160);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 52px ui-monospace, Consolas, monospace';
  ctx.fillText(snap.uri, 60, 224);

  ctx.fillStyle = '#9aa5b8';
  ctx.font = '500 19px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const subLabel = `${snap.label}  ·  ${snap.chainName} (#${snap.chainId})  ·  CPU #${snap.cpu} / Token #${snap.tokenId}`;
  ctx.fillText(subLabel.slice(0, 88), 62, 264);

  // Precision Chronometer Runway Bar
  const barX = 62;
  const barY = 296;
  const barW = W - 124;
  const barH = 16;
  drawRoundedRect(ctx, barX, barY, barW, barH, 2);
  ctx.fillStyle = '#0f1219';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.stroke();

  const pct = snap.isLive ? Math.max(0.04, Math.min(1, snap.runwayDays / 3650)) : 0;
  if (pct > 0) {
    const fillGrad = ctx.createLinearGradient(barX, 0, barX + barW * pct, 0);
    fillGrad.addColorStop(0, '#e5c07b');
    fillGrad.addColorStop(1, '#ffffff');
    drawRoundedRect(ctx, barX, barY, Math.max(24, barW * pct), barH, 2);
    ctx.fillStyle = snap.status === 'critical' ? '#f87171' : fillGrad;
    ctx.fill();
  }

  const runwayStr = snap.isLive
    ? (snap.runwayDays >= 365 ? `${(snap.runwayDays / 365.25).toFixed(1)} YEARS (${Math.floor(snap.runwayDays).toLocaleString()} DAYS)` : `${Math.floor(snap.runwayDays)} DAYS REMAINING`)
    : '0 DAYS REMAINING';
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '700 13.5px ui-monospace, Consolas, monospace';
  ctx.fillText(`RUNWAY: ${runwayStr}`, barX, barY + 40);
  ctx.fillStyle = '#8b96aa';
  ctx.textAlign = 'right';
  ctx.fillText(`10-YEAR MAX CAP  ·  EXPIRES ${expUtc} UTC`, barX + barW, barY + 40);
  ctx.textAlign = 'left';

  // 4 Faceted Metric Tiles
  const boxes = [
    {
      label: 'ERC-6551 CONTAINER',
      val: `${snap.container.slice(0, 10)}…${snap.container.slice(-6)}`,
      sub: `Holder: ${snap.holder ? `${snap.holder.slice(0, 8)}…${snap.holder.slice(-4)}` : '—'}`,
      color: '#ffffff',
    },
    {
      label: 'SITE REGISTRY BUNDLE',
      val: `${snap.pathCount} File${snap.pathCount === 1 ? '' : 's'}`,
      sub: `${(snap.totalBytes / 1024).toFixed(1)} KB · ${snap.totalChunks} chunks (SHA-256)`,
      color: '#e5c07b',
    },
    {
      label: 'OPERATOR SECURITY AUDIT',
      val: snap.operatorActive ? (snap.operatorStaleOwnerRisk ? 'STALE OP RISK' : 'DELEGATED OP') : 'CLEAN (NO OP)',
      sub: snap.operatorActive ? `${snap.operatorAddress.slice(0, 10)}… active` : 'Only Circuit NFT holder can edit',
      color: snap.operatorStaleOwnerRisk ? '#f87171' : snap.operatorActive ? '#e5c07b' : '#34d399',
    },
    {
      label: 'ERC-6551 TREASURY',
      val: `${snap.nativeBalanceEth.toFixed(4)} ${snap.currency}`,
      sub: snap.chain === 'bnb' && snap.bemBalance > 0 ? `+ ${snap.bemBalance.toFixed(2)} $BEM` : `Block #${chainStatus?.blockNumber ? chainStatus.blockNumber.toLocaleString() : '—'}`,
      color: '#ffffff',
    },
  ];

  const boxW = (W - 124 - 45) / 4;
  boxes.forEach((b, i) => {
    const bx = 62 + i * (boxW + 15);
    const by = 376;
    drawRoundedRect(ctx, bx, by, boxW, 134, 4);
    ctx.fillStyle = '#0c0e14';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#7c879b';
    ctx.font = '700 10.5px ui-monospace, Consolas, monospace';
    ctx.fillText(`◆ ${b.label}`, bx + 16, by + 30);

    ctx.fillStyle = b.color;
    ctx.font = '700 19.5px ui-monospace, Consolas, monospace';
    ctx.fillText(b.val, bx + 16, by + 74);

    ctx.fillStyle = '#8b96aa';
    ctx.font = '500 12px ui-monospace, Consolas, monospace';
    ctx.fillText(b.sub.slice(0, 28), bx + 16, by + 108);
  });

  // Footer Provenance Strip
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.beginPath(); ctx.moveTo(62, 556); ctx.lineTo(W - 62, 556); ctx.stroke();

  ctx.fillStyle = '#7c879b';
  ctx.font = '600 12.5px ui-monospace, Consolas, monospace';
  const issued = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  ctx.fillText(`ISSUED: ${issued}   ·   $BEM $${(market?.bemUsd || 0).toFixed(2)}   ·   BNB $${(market?.bnbUsd || 0).toFixed(2)}`, 62, 596);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#e5c07b';
  ctx.fillText('◆ VERIFIED BY KEEPER.TAPE  ·  TAPEOUT PROTOCOL', W - 62, 596);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}
