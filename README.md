# ◆ Keeper.tape — Black Diamond Edition

**TapeOut Protocol Multichain `DomainBinding` Runway Matrix, 10-Year Lock Vault & MultiTape Cross-Chain `SiteRegistry` Mirror**  
A 100% **Zero-Web2-Pure** operations, security, and permanence terminal for **DeWEB (`tape://`)** across **BNB Smart Chain (`#56`)**, **X Layer (`#196`)**, and **Base (`#8453`)** — built natively around **TapeKit (`SPEC.md`)**, **`$BEM`**, **`TAP-10` (`TapeSend`)**, and **`TAP-11` (`TapeAPI`)**.

**Live App:** [https://0xweb3ti.github.io/keeper-tape/](https://0xweb3ti.github.io/keeper-tape/) · **Single-File `tape://` Bundle:** [`./dist/index.html`](./dist/index.html) · **Author:** [x.com/0xweb3_ti](https://x.com/0xweb3_ti)

The control room ships in **English** and **简体中文**. Use the **English / 中文** switch in the top bar, open `?lang=zh` or `?lang=en`, or rely on the browser language on first visit. The choice is stored in `localStorage`.

![Keeper.tape — Black Diamond Edition Live UI](./preview.png)

---

## Why Keeper.tape Exists

In the **TapeOut** ecosystem, every `tape://` website lives inside an **ERC-6551 Circuit NFT container** (`SiteRegistry`), while its active domain resolution depends on a prepaid **`DomainBinding` lease**. Because DeWEB has zero centralized servers or email registrars, site owners receive **no warning before their `.tape` domain lease expires**, no active operator audit when Circuit NFTs change hands, and zero built-in cross-chain backup across BNB, X Layer, and Base.

**Keeper.tape** closes all of those gaps in a single zero-dependency client:

1. **`01 ◆ Runway Matrix` & Wallet Auto-Finder** — Live multichain `DomainBinding` expiry & sniper board across BNB Smart Chain, X Layer, and Base with real-time `cpuCount`, `monthlyFee()` zero-fee lock detection, ERC-1967 UUPS pinned-implementation verification, **3-Chain Wallet / Holder Container Auto-Finder (`◆ MY WALLET VAULTS`)**, deep CPU scanning, active operator warning badges, and legacy `syncContainer()` rescue detection.
2. **`02 ◆ 10Y Lock Vault`** — Inspect any `SPEC.md §2` `.tape` domain (`4246.0.tape`, `1.2.501.tape`, `1.3.1.tape`, `#4246@0`, `0x<processor>#<id>`, or `0x` ERC-6551 container), auto-calculate maximum allowed renewal months under `DomainBinding.MAX_AHEAD()` (10-year cap), run **0-gas `eth_call` simulations**, sign `DomainBinding.bind()`, audit live `SiteRegistry` operators (`operatorOf`, `operatorUntil`, `operatorSetBy`) up to `OPERATOR_TTL_MAX` (30d) with **1-click Emergency Revoke**, export **1200×675 Black Diamond Proof Card PNGs**, download **SHA-256-verified `.zip` cold backups**, export **RFC 5545 `.ics` calendar reminders**, and inspect files with **Sandboxed Preview** + **`SPEC.md §8` Zero-Web2 Purity Audit**.
3. **`03 ◆ MultiTape Mirror`** — Real-time 3-chain gas & 24,000-byte chunk storage arbitrage matrix, cross-chain WebCrypto SHA-256 manifest drift comparator, and guided `putFile` / `appendChunk` / `setFallback` cloner.
4. **`04 ◆ Perpetual Engine`** — Self-paying DeWEB sustainability calculator powered by live PancakeSwap v3 `slot0()` `$BEM` pricing, `TAP-11` cryptographically signed `BNB/USD` (`api.tapeapi.fun`), on-chain Base Chainlink `ETH/USD`, and live `OKB/USD`.
5. **`05 ◆ Guardian Sentinel`** — Persistent runway watchlist with configurable warning thresholds, `.ics` calendar alerts, and a `TapeSend` (`TAP-10`) channel-key reachability verifier (`api.tapeapi.fun/tapeapi/v1/tapeName`) + `relay.tapeapi.fun` advisory payload composer.

---

## Verified Mainnet Contracts Used (`TapeOutProtocol/TapeKit`)

| Network | Chain ID | Area Code | `factory` | `opener` | `SiteRegistry` | `DomainBinding` |
|---|---:|---|---|---|---|---|
| **BNB Smart Chain** | `56` | Home *(none)* | `0x68224f668083c29e9800be2a646d42d18cedf7e2` | `0x021745de2f42a7839d96f2d3634d0294487d81f1` | `0xd006ffdd5ae313b17729621a00999cd3c71ce5e6` | `0x861ee183de2bbe4a6ecf9d15812c123b566a3db7` |
| **X Layer** | `196` | `.2.` | `0x1f09daefa827f02cbb40967cc91b259763760761` | `0x536add8f30f03b69f6fbf29d425a816a0dc50106` | `0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6` | `0x68809fd2fb343aa57d0aeb7f33defe477c9666f9` |
| **Base** | `8453` | `.3.` | `0x1f09daefa827f02cbb40967cc91b259763760761` | `0x536add8f30f03b69f6fbf29d425a816a0dc50106` | `0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6` | `0x68809fd2fb343aa57d0aeb7f33defe477c9666f9` |

- **`$BEM` Token (BNB Chain):** `0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a` (PancakeSwap v3 Pool `0x3098D7A051045000d68eC0360753A40C8cABEa31`)
- **Base Chainlink `ETH / USD`:** `0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70`

---

## Run Locally or Host on GitHub Pages / `tape://`

Because **Keeper.tape** uses **zero external npm packages, zero build frameworks, and zero external CDN scripts**, it runs directly on **GitHub Pages** from the repository root (`index.html`), locally, or inside an on-chain `tape://` `SiteRegistry` container:

### Local Static Server (Windows PowerShell)
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\serve.ps1 -Port 4173
```
Open `http://127.0.0.1:4173/`.

### Single-File DeWEB Bundle (`dist/index.html`) for `tape://` Deployment
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\bundle-deweb.ps1
```
Packs the entire HTML + CSS + ES Module stack into a standalone `dist/index.html` (~212 KB / 10 chunks of 24,000 B) scoring **A+ (100/100) `SPEC.md §8` Zero-Web2 Purity**.

---

## License
MIT License · [x.com/0xweb3_ti](https://x.com/0xweb3_ti)
