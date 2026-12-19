// Zero-dependency Ethereum Keccak-256, WebCrypto SHA-256, and strict ABI Encoder/Decoder
// Keeps Keeper.tape 100% Zero-Web2-Pure (no external ethers/viem CDN scripts required)

const MASK64 = (1n << 64n) - 1n;
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const rotl = (v, n) => (n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & MASK64);

function keccakF(A) {
  const C = new Array(5);
  const B = new Array(25);
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) C[x] = A[x] ^ A[x + 5] ^ A[x + 10] ^ A[x + 15] ^ A[x + 20];
    for (let x = 0; x < 5; x++) {
      const d = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) A[x + y] ^= d;
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(A[x + 5 * y], ROT[x + 5 * y]);
      }
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        A[x + 5 * y] = B[x + 5 * y] ^ (~B[((x + 1) % 5) + 5 * y] & MASK64 & B[((x + 2) % 5) + 5 * y]);
      }
    }
    A[0] ^= RC[round];
  }
}

export function keccak256(input) {
  const data = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const rate = 136;
  const padded = new Uint8Array(Math.floor(data.length / rate + 1) * rate);
  padded.set(data);
  padded[data.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const A = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let b = 7; b >= 0; b--) lane = (lane << 8n) | BigInt(padded[off + i * 8 + b]);
      A[i] ^= lane;
    }
    keccakF(A);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    for (let b = 0; b < 8; b++) out[i * 8 + b] = Number((A[i] >> BigInt(8 * b)) & 0xffn);
  }
  return out;
}

export const bytesToHex = (b) => '0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function hexToBytes(hex) {
  const h = String(hex || '').startsWith('0x') ? String(hex).slice(2) : String(hex || '');
  if (h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) throw new Error('Invalid hex string');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export const keccakHex = (input) => bytesToHex(keccak256(input));
export const selectorOf = (sig) => keccakHex(sig).slice(0, 10);

export async function sha256Hex(bytes) {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  const buf = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(buf));
}

export function toChecksumAddress(addr) {
  const lower = String(addr || '').toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(lower)) return addr;
  const h = keccakHex(lower).slice(2);
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(h[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

// Strict ABI Encoder & Decoder
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: false });
const MAX_DYNAMIC = 16 * 1024 * 1024;
const MAX_ARRAY = 50_000;

function padWord(n) {
  const v = BigInt(n);
  if (v < 0n || v >= 1n << 256n) throw new Error('uint256 out of range');
  return v.toString(16).padStart(64, '0');
}

function encodeStatic(type, value) {
  switch (type) {
    case 'address': {
      const clean = String(value).replace(/^0x/i, '').toLowerCase();
      if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error(`Bad address: ${value}`);
      return clean.padStart(64, '0');
    }
    case 'uint256':
    case 'uint':
      return padWord(value);
    case 'bool':
      return padWord(value ? 1n : 0n);
    case 'bytes32': {
      const b = hexToBytes(value);
      if (b.length !== 32) throw new Error('bytes32 must be 32 bytes');
      return bytesToHex(b).slice(2);
    }
    default:
      throw new Error(`Unsupported ABI type: ${type}`);
  }
}

export function encodeCall(selector, types = [], values = []) {
  if (!/^0x[0-9a-f]{8}$/i.test(selector)) throw new Error(`Bad selector: ${selector}`);
  if (types.length !== values.length) throw new Error('ABI arity mismatch');
  let head = '';
  let tail = '';
  const headBytes = types.length * 32;
  types.forEach((t, i) => {
    if (t === 'string' || t === 'bytes') {
      const b = t === 'string'
        ? enc.encode(String(values[i]))
        : (values[i] instanceof Uint8Array ? values[i] : hexToBytes(values[i]));
      head += padWord(headBytes + tail.length / 2);
      const hex = bytesToHex(b).slice(2);
      const paddedLen = Math.ceil(b.length / 32) * 64;
      tail += padWord(b.length) + hex.padEnd(paddedLen, '0');
    } else {
      head += encodeStatic(t, values[i]);
    }
  });
  return selector.toLowerCase() + head + tail;
}

function readU256(b, off) {
  if (off < 0 || off + 32 > b.length) throw new Error('ABI out of bounds');
  let n = 0n;
  for (let i = 0; i < 32; i++) n = (n << 8n) | BigInt(b[off + i]);
  return n;
}

function toSafeOffset(n) {
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ABI offset overflow');
  return Number(n);
}

function readDynamicBytes(b, pos) {
  const len = toSafeOffset(readU256(b, pos));
  if (len > MAX_DYNAMIC || pos + 32 + len > b.length) throw new Error('ABI dynamic length error');
  return b.slice(pos + 32, pos + 32 + len);
}

function readType(b, type, off) {
  switch (type) {
    case 'uint':
    case 'uint256':
      return readU256(b, off);
    case 'bool': {
      const n = readU256(b, off);
      return n !== 0n;
    }
    case 'address': {
      const n = readU256(b, off);
      return '0x' + (n & ((1n << 160n) - 1n)).toString(16).padStart(40, '0');
    }
    case 'bytes32':
      if (off + 32 > b.length) throw new Error('ABI bytes32 out of bounds');
      return bytesToHex(b.subarray(off, off + 32));
    case 'bytes':
      return readDynamicBytes(b, toSafeOffset(readU256(b, off)));
    case 'string':
      return dec.decode(readDynamicBytes(b, toSafeOffset(readU256(b, off))));
    case 'string[]': {
      const p = toSafeOffset(readU256(b, off));
      const n = toSafeOffset(readU256(b, p));
      if (n > MAX_ARRAY) throw new Error('ABI array too large');
      const base = p + 32;
      const out = [];
      for (let i = 0; i < n; i++) {
        out.push(dec.decode(readDynamicBytes(b, base + toSafeOffset(readU256(b, base + i * 32)))));
      }
      return out;
    }
    default:
      throw new Error(`Unsupported output type: ${type}`);
  }
}

export function decodeResult(types, hex) {
  const b = hexToBytes(hex);
  if (b.length < types.length * 32) throw new Error('Short ABI return data');
  return types.map((t, i) => readType(b, t, i * 32));
}

/**
 * Encodes Multicall3.aggregate3((address target, bool allowFailure, bytes callData)[])
 * Packs 100+ eth_call / getEthBalance reads into ONE single HTTP eth_call!
 */
export function encodeMulticall3(calls) {
  const n = calls.length;
  const tuples = calls.map((c) => {
    const targetWord = encodeStatic('address', c.target);
    const allowWord = padWord(1n); // allowFailure = true
    const dataOffsetWord = padWord(96n); // 3 * 32 bytes
    const rawBytes = hexToBytes(c.callData);
    const lenWord = padWord(rawBytes.length);
    const hexBody = bytesToHex(rawBytes).slice(2).padEnd(Math.ceil(rawBytes.length / 32) * 64, '0');
    return targetWord + allowWord + dataOffsetWord + lenWord + hexBody;
  });

  let offsetBytes = n * 32;
  let offsetsHead = '';
  let tuplesTail = '';
  for (const tup of tuples) {
    offsetsHead += padWord(offsetBytes);
    tuplesTail += tup;
    offsetBytes += tup.length / 2;
  }

  return '0x82ad56cb' + padWord(32n) + padWord(n) + offsetsHead + tuplesTail;
}

/**
 * Decodes Multicall3.aggregate3 return value: (bool success, bytes returnData)[]
 */
export function decodeMulticall3(hex) {
  const b = hexToBytes(hex);
  const arrOff = toSafeOffset(readU256(b, 0));
  const len = toSafeOffset(readU256(b, arrOff));
  if (len > MAX_ARRAY) throw new Error('Multicall3 array overflow');
  const base = arrOff + 32;
  const out = new Array(len);
  for (let i = 0; i < len; i++) {
    const tPos = base + toSafeOffset(readU256(b, base + i * 32));
    const success = readU256(b, tPos) !== 0n;
    const dPos = tPos + toSafeOffset(readU256(b, tPos + 32));
    const dLen = toSafeOffset(readU256(b, dPos));
    const slice = b.subarray(dPos + 32, dPos + 32 + dLen);
    out[i] = { success, returnHex: bytesToHex(slice) };
  }
  return out;
}

// Verified Function Selectors (Read + Write, computed & verified against SPEC.md Appendix B)
export const SEL = Object.freeze({
  // Factory & Opener & ERC-721 / ERC-6551
  cpuCount: '0xa94da8a7',
  cpuAt: '0x4bc7cbbd',
  isCPU: '0x5f5a364f',
  accountOf: '0x0c1905e5',
  isOpened: '0x8b508494',
  token: '0xfc0c546a',
  ownerOf: '0x6352211e',
  name: '0x06fdde03',
  // SiteRegistry (Read)
  fileInfo: '0x6c609107',
  read: '0xccaa7afb',
  readRange: '0x15a4cae2',
  pathCount: '0xb554782b',
  pathsRange: '0xb056072c',
  fallbackPath: '0xa76c7713',
  operatorOf: '0x636f35d3',
  operatorUntil: '0xc85cf62b',
  operatorSetBy: '0x409f3eae',
  // DomainBinding (Read)
  isLive: '0xd6b062cd',
  paidUntil: '0x2110540f',
  monthlyFee: '0x8cfd3e40',
  containerPaidUntil: '0x9ebfd859',
  isContainerLive: '0xdcca979e',
  // ERC-20, PancakeSwap v3, Chainlink & Multicall3
  balanceOf: '0x70a08231',
  slot0: '0x3850c7bd',
  latestAnswer: '0x50d25bcd',
  getEthBalance: '0x4d2301cc',
  aggregate3: '0x82ad56cb',
  // DomainBinding (Write — computed cleanly via keccak256)
  bind: selectorOf('bind(string,address,uint256)'),
  syncContainer: selectorOf('syncContainer(string,address)'),
  unbind: selectorOf('unbind(string,address)'),
  // SiteRegistry (Write — verified against deployed bytecode 0x1d279d13...)
  putFile: selectorOf('putFile(address,string,string,bytes32,bytes)'),
  appendChunk: selectorOf('appendChunk(address,string,uint256,bytes)'),
  removeFile: selectorOf('removeFile(address,string)'),
  setFallback: selectorOf('setFallback(address,string)'),
  setOperator: selectorOf('setOperator(address,address,uint256)'),
});

// Self-check Keccak-256 against verified mainnet bytecode selectors at module boot
if (
  SEL.bind !== '0x69e292ce' ||
  SEL.syncContainer !== '0xe35e5ba6' ||
  SEL.putFile !== '0xfab2ed82' ||
  SEL.appendChunk !== '0xe2b51347' ||
  SEL.setFallback !== '0x4dc21ad0' ||
  SEL.setOperator !== '0xc88cb026' ||
  selectorOf('operatorOf(address)') !== SEL.operatorOf ||
  selectorOf('operatorUntil(address)') !== SEL.operatorUntil ||
  selectorOf('operatorSetBy(address)') !== SEL.operatorSetBy ||
  selectorOf('getEthBalance(address)') !== SEL.getEthBalance ||
  selectorOf('aggregate3((address,bool,bytes)[])') !== SEL.aggregate3
) {
  throw new Error('Keccak-256 selector self-check failed');
}
