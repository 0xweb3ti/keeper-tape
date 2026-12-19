// Zero-dependency EIP-1193 Browser Wallet Bridge (MetaMask, OKX Wallet, Rabby, Coinbase)

import { NETWORKS, networkByChainId } from './config.js?v=bd3';
import { toChecksumAddress } from './crypto.js?v=bd3';

const walletState = {
  connected: false,
  address: null,
  chainId: null,
};

const listeners = new Set();

export function getWalletState() {
  return { ...walletState };
}

export function onWalletChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  for (const fn of listeners) fn(getWalletState());
}

export function hasInjectedWallet() {
  return typeof window !== 'undefined' && Boolean(window.ethereum);
}

export async function connectWallet() {
  if (!hasInjectedWallet()) {
    throw new Error('No Web3 wallet detected. Install MetaMask, OKX Wallet, or Rabby to sign renewals and mirror transactions.');
  }
  const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
  const chainHex = await window.ethereum.request({ method: 'eth_chainId' });
  walletState.connected = Boolean(accounts && accounts[0]);
  walletState.address = accounts && accounts[0] ? toChecksumAddress(accounts[0]) : null;
  walletState.chainId = chainHex ? Number(BigInt(chainHex)) : null;

  if (!window.__keeperWalletBound) {
    window.__keeperWalletBound = true;
    window.ethereum.on?.('accountsChanged', (accs) => {
      walletState.connected = Boolean(accs && accs[0]);
      walletState.address = accs && accs[0] ? toChecksumAddress(accs[0]) : null;
      notify();
    });
    window.ethereum.on?.('chainChanged', (cid) => {
      walletState.chainId = cid ? Number(BigInt(cid)) : null;
      notify();
    });
  }
  notify();
  return getWalletState();
}

export async function ensureChain(chainKey) {
  const net = NETWORKS[chainKey];
  if (!net) throw new Error(`Unknown chain ${chainKey}`);
  if (!hasInjectedWallet()) throw new Error('Connect a Web3 wallet first.');
  if (walletState.chainId === net.chainId) return;

  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: net.hexChainId }],
    });
  } catch (err) {
    if (err.code === 4902) {
      await window.ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: net.hexChainId,
          chainName: net.name,
          nativeCurrency: { name: net.currency, symbol: net.currency, decimals: 18 },
          rpcUrls: [net.rpcs[0].url],
          blockExplorerUrls: [net.explorer],
        }],
      });
    } else {
      throw err;
    }
  }
  walletState.chainId = net.chainId;
  notify();
}

export async function sendWalletTx(chainKey, { to, data, valueWei = 0n }) {
  if (!walletState.connected) await connectWallet();
  await ensureChain(chainKey);
  const txParams = {
    from: walletState.address,
    to,
    data,
    value: '0x' + BigInt(valueWei).toString(16),
  };
  const txHash = await window.ethereum.request({
    method: 'eth_sendTransaction',
    params: [txParams],
  });
  const net = networkByChainId(walletState.chainId) || NETWORKS[chainKey];
  return { txHash, explorerUrl: `${net.explorer}/tx/${txHash}` };
}
