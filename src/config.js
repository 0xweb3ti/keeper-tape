// Keeper.tape — Verified TapeOut Protocol Multichain Configuration
// Official mainnet addresses sourced from TapeOutProtocol/TapeKit (SPEC.md §3, §5, Appendix B)

export const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11'; // Deployed identically on BNB (56), X Layer (196), Base (8453)
export const CHUNK_MAX_BYTES = 24000;      // Verified on-chain: SiteRegistry.CHUNK_MAX() = 24000
export const MAX_FILE_CHUNKS = 350;        // Verified on-chain: SiteRegistry.CHUNKS_MAX() = 350
export const MAX_FILE_BYTES = CHUNK_MAX_BYTES * MAX_FILE_CHUNKS; // 8,400,000 bytes
export const DOMAIN_MONTH_SEC = 2592000;   // Verified on-chain: DomainBinding.MONTH() = 2,592,000s (30d)
export const DOMAIN_MAX_AHEAD_SEC = 311040000; // Verified on-chain: DomainBinding.MAX_AHEAD() = 311,040,000s (120m)
export const OPERATOR_TTL_MAX_SEC = 2592000;   // Verified on-chain: SiteRegistry.OPERATOR_TTL_MAX() = 2,592,000s (30d)
export const RANGE_READ_BYTES = 96 * 1024;

export const BEM_TOKEN = Object.freeze({
  chainId: 56,
  symbol: 'BEM',
  decimals: 8,
  address: '0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',
  pancakeV3Pool: '0x3098D7A051045000d68eC0360753A40C8cABEa31',
});

export const ORACLES = Object.freeze({
  // Official Chainlink ETH / USD Aggregator on Base Mainnet (8 decimals)
  baseEthUsdChainlink: '0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70',
  // Official OKB ERC-20 on Ethereum for live DEX price lookup
  okbMainnetToken: '0x75231F58b43240C9718Dd58B4967c5114342a86c',
});

export const TAPEAPI = Object.freeze({
  restBase: 'https://api.tapeapi.fun/tapeapi/v1',
  mcpUrl: 'https://api.tapeapi.fun/mcp',
  relayBase: 'https://relay.tapeapi.fun/tapeapi/v1',
  relayContainer: '0x9cD838625251576c199B2DeF7A17e50266843185',
  serviceName: '11.1013.tape',
  relayName: '12.1013.tape',
});

const L2_CONTRACTS = Object.freeze({
  factory: '0x1f09daefa827f02cbb40967cc91b259763760761',
  opener: '0x536add8f30f03b69f6fbf29d425a816a0dc50106',
  registry: '0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6',
  binding: '0x68809fd2fb343aa57d0aeb7f33defe477c9666f9',
  expectedImpl: Object.freeze({
    '0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6': Object.freeze(['0xa85c4143d1d4a77f54b8e4ecc9e6d1418afea45f']),
    '0x68809fd2fb343aa57d0aeb7f33defe477c9666f9': Object.freeze(['0x5ebf29b80789e548907c707530c3c7607c4347df']),
  }),
});

export const NETWORKS = Object.freeze({
  bnb: Object.freeze({
    chainId: 56,
    hexChainId: '0x38',
    key: 'bnb',
    name: 'BNB Smart Chain',
    short: 'BNB',
    currency: 'BNB',
    area: null,
    explorer: 'https://bscscan.com',
    specReferenceFeeEth: 0.08, // Documented in SPEC.md §3.4 ("0.08 BNB per 30 days")
    fallbackNativeUsd: 455,
    factory: '0x68224f668083c29e9800be2a646d42d18cedf7e2',
    opener: '0x021745de2f42a7839d96f2d3634d0294487d81f1',
    registry: '0xd006ffdd5ae313b17729621a00999cd3c71ce5e6',
    binding: '0x861ee183de2bbe4a6ecf9d15812c123b566a3db7',
    expectedImpl: Object.freeze({
      '0xd006ffdd5ae313b17729621a00999cd3c71ce5e6': Object.freeze(['0x1d279d138a4d803378a7d4557c056f1bed53c261']),
      '0x861ee183de2bbe4a6ecf9d15812c123b566a3db7': Object.freeze([
        '0xaa226181a6588d3f9ac0035e5f3dbaf311039bce',
        '0x4e8684eaea48b524245b2191dee451eaa1c1ca94',
      ]),
    }),
    rpcs: Object.freeze([
      { url: 'https://bsc-rpc.publicnode.com', maxBatch: 16, label: 'PublicNode (Cloudflare)' },
      { url: 'https://bsc-dataseed.bnbchain.org', maxBatch: 16, label: 'NodeReal (BSC)' },
      { url: 'https://1rpc.io/bnb', maxBatch: 12, label: '1RPC BNB' },
      { url: 'https://bsc.drpc.org', maxBatch: 3, label: 'dRPC' },
    ]),
  }),

  xlayer: Object.freeze({
    chainId: 196,
    hexChainId: '0xc4',
    key: 'xlayer',
    name: 'X Layer',
    short: 'X Layer',
    currency: 'OKB',
    area: 2,
    explorer: 'https://www.oklink.com/xlayer',
    specReferenceFeeEth: null, // No non-zero historical fee specified in SPEC.md for X Layer (currently 0 OKB on-chain)
    fallbackNativeUsd: 81.14,
    ...L2_CONTRACTS,
    rpcs: Object.freeze([
      { url: 'https://rpc.xlayer.tech', maxBatch: 10, label: 'OKX Primary' },
      { url: 'https://xlayer.drpc.org', maxBatch: 3, label: 'dRPC' },
      { url: 'https://196.rpc.thirdweb.com', maxBatch: 10, label: 'Thirdweb' },
    ]),
  }),

  base: Object.freeze({
    chainId: 8453,
    hexChainId: '0x2105',
    key: 'base',
    name: 'Base',
    short: 'Base',
    currency: 'ETH',
    area: 3,
    explorer: 'https://basescan.org',
    specReferenceFeeEth: 0.0012, // Live on-chain DomainBinding.monthlyFee() on Base Mainnet
    fallbackNativeUsd: 1560.22,
    ...L2_CONTRACTS,
    rpcs: Object.freeze([
      { url: 'https://1rpc.io/base', maxBatch: 10, label: '1RPC Base' },
      { url: 'https://base.meowrpc.com', maxBatch: 10, label: 'MeowRPC Base' },
      { url: 'https://8453.rpc.thirdweb.com', maxBatch: 10, label: 'Thirdweb Base' },
      { url: 'https://base.gateway.tenderly.co', maxBatch: 10, label: 'Tenderly Base' },
      { url: 'https://mainnet.base.org', maxBatch: 10, label: 'Coinbase Base' },
    ]),
  }),
});

export const NETWORK_LIST = Object.freeze([NETWORKS.bnb, NETWORKS.xlayer, NETWORKS.base]);

export function networkByKey(key) {
  return NETWORKS[String(key || '').toLowerCase()] || null;
}

export function networkByChainId(chainId) {
  return NETWORK_LIST.find((n) => n.chainId === Number(chainId)) || null;
}

export function networkByArea(area) {
  if (area === null || area === undefined) return NETWORKS.bnb;
  return NETWORK_LIST.find((n) => n.area === Number(area)) || null;
}

// Real verified mainnet TapeOut containers across BNB, X Layer & Base
// Includes immutable deterministic CREATE2 circuits & ERC-6551 container addresses for 1-roundtrip batch boot
export const SEED_CONTAINERS = Object.freeze([
  // BNB Smart Chain (Home Network — no area code)
  { chain: 'bnb', cpu: 0, tokenId: 4246, circuits: '0x50a994e71615474b55559ff4f500928fbc339dd9', container: '0x86ddaef00401e3f10418398d67d7189fc458ea95', label: 'Tapekit Browser Kernel', category: 'Core Infra' },
  { chain: 'bnb', cpu: 1013, tokenId: 11, circuits: '0xe02c26c7432a7121168aa9b610de24ecf9a1a414', container: '0x1b2a657bcba9d3229f57ac2f4fcbee2aa756aae8', label: 'TapeAPI Public Node (TAP-11)', category: 'TAP-11 API' },
  { chain: 'bnb', cpu: 1013, tokenId: 12, circuits: '0xe02c26c7432a7121168aa9b610de24ecf9a1a414', container: '0x9cd838625251576c199b2def7a17e50266843185', label: 'TapeRelay Public Node (TAP-10)', category: 'TAP-10 Relay' },
  { chain: 'bnb', cpu: 1504, tokenId: 1, circuits: '0x3d2969cdc1637bb5bf681fd66d894105ae10ca22', container: '0xa5e63b2a05791647051475fd8dd6f8ddf2b0f87c', label: 'Gate Royale', category: 'DeWEB App' },
  { chain: 'bnb', cpu: 1502, tokenId: 1, circuits: '0xc9fcf7229c92e877920586d0d9b72ebbb289a64b', container: '0x4f7879730995eb77d29ed278ddf6a400ab26edf9', label: 'TapeAuth (Verified Humans)', category: 'Identity' },
  { chain: 'bnb', cpu: 1500, tokenId: 1, circuits: '0xf0476c2c5d3041e0986c0a85321f1c9cd7b4a59f', container: '0x569e1e436e199160dec5e0dee4a1b9869e4581eb', label: 'On-Chain Ledger (记账本)', category: 'DeWEB App' },
  { chain: 'bnb', cpu: 1498, tokenId: 1, circuits: '0xbf611deb879894f4d076c57e314514266bbab678', container: '0x3354beda96458b6dbf0117c9f558cc29d476f9ba', label: 'ProofDrop Draw #0001', category: 'Protocol' },
  { chain: 'bnb', cpu: 1494, tokenId: 1, circuits: '0x86f13c45eaf6db92f4aa83241afc5aedbfd71d61', container: '0x129524f6625e7545a320571e0628c765b8251f74', label: 'Tape Farm Island', category: 'Game' },
  // X Layer (SPEC.md §2 Area Code 2 -> <tokenId>.2.<cpu>.tape)
  { chain: 'xlayer', cpu: 502, tokenId: 1, circuits: '0xf6706af34945a1e4f7eeed4a9675cc32bc5fbdb4', container: '0x6bb6a766a5908e7343baf72259dfabcd7317b3ab', label: 'TapeSmart NAS & Backup', category: 'Storage' },
  { chain: 'xlayer', cpu: 501, tokenId: 1, circuits: '0xa0dfb9fcc31637cc4e6867d549b59b9236eb36fc', container: '0xfa21c72057c2ad70c13483320a96edb954487141', label: 'Krisis Scam Detector', category: 'Security AI' },
  { chain: 'xlayer', cpu: 494, tokenId: 1, circuits: '0xeb8fd696db3659713fdfcd582d676ecfac688fc1', container: '0xc3a96cdac3dd79f8b7ac679a79fe5ba64e5d5a42', label: 'Afterlight L2 Recovery', category: 'Infra' },
  { chain: 'xlayer', cpu: 491, tokenId: 1, circuits: '0x4fef0bf92732fb3b8ecd87b6beb786a8e9bd3155', container: '0x7b4911d808e2beb2d480e1ddf586b5bdf2f9cd91', label: 'DECAP On-Chain App', category: 'DeWEB App' },
  { chain: 'xlayer', cpu: 489, tokenId: 1, circuits: '0xc29d42b1fc443491ab4f8c7006c8552ac767b2a8', container: '0xa3cded1bc0c225aace21842274ef0523d59e38da', label: 'LawChip (律芯)', category: 'DeWEB App' },
  { chain: 'xlayer', cpu: 483, tokenId: 1, circuits: '0x6abe25e14ff2065aca6de6b6cb8c6b3fa877b3da', container: '0xafe9820fb6a64fe699bc18c6f668fe214c574d79', label: 'QECCAK Roadmap', category: 'DeWEB App' },
  { chain: 'xlayer', cpu: 0, tokenId: 1, circuits: '0x839bdd6fa7a66416a609a735e11de5411b98574e', container: '0xe2e5ffd861c8a0b50ce21a7bcbdd6bb5aac250ab', label: 'OnlyTestXLayer', category: 'Genesis' },
  // Base (SPEC.md §2 Area Code 3 -> <tokenId>.3.<cpu>.tape — real minted circuits on Base factory)
  { chain: 'base', cpu: 1, tokenId: 1, circuits: '0x0565ea48ca41ae559d8d491dbb0a9ec945db551b', container: '0x4591b393399452ea24ecb10424cdba194f1c4e64', label: 'Base Circuit #1@3.1 (Deployer 0x571d…)', category: 'Minted Circuit' },
  { chain: 'base', cpu: 0, tokenId: 1, circuits: '0x839bdd6fa7a66416a609a735e11de5411b98574e', container: '0x5c1f84a79ae2bf03adb7d7761299b9979e08fd57', label: 'Base Circuit #1@3.0', category: 'Minted Circuit' },
]);
