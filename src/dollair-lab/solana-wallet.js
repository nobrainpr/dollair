/** Browser registration and signing interfaces from Wallet Standard. The server builds and submits the transaction. */
export function discoverSolanaWallets(window, changed) {
  const known = new Set();
  const api = Object.freeze({ register(...wallets) {
    const added = wallets.filter(wallet => !known.has(wallet));
    for (const wallet of added) known.add(wallet);
    if (added.length) changed();
    return () => { for (const wallet of added) known.delete(wallet); if (added.length) changed(); };
  } });
  const register = event => { if (typeof event.detail === 'function') event.detail(api); };
  window.addEventListener('wallet-standard:register-wallet', register);
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }));
  return {
    list: chain => [...known].filter(wallet => wallet.chains?.includes(chain) && wallet.features?.['standard:connect'] &&
      wallet.features?.['standard:events'] && wallet.features?.['solana:signMessage']),
    close: () => { window.removeEventListener('wallet-standard:register-wallet', register); known.clear(); },
  };
}

export const solanaAccounts = (accounts, chain) => accounts.filter(account => account.chains.includes(chain) && account.features.includes('solana:signMessage'));
export const canPaySolana = (wallet, account) => account.features.includes('solana:signTransaction') &&
  wallet.features['solana:signTransaction']?.supportedTransactionVersions.includes('legacy');

export function solAmount(lamports) {
  const amount = String(lamports).padStart(10, '0');
  const fraction = amount.slice(-9).replace(/0+$/, '');
  return amount.slice(0, -9) + (fraction ? '.' + fraction : '') + ' SOL';
}

export const encodeSolanaBytes = data => btoa(String.fromCharCode(...data));
export const decodeSolanaBytes = data => Uint8Array.from(atob(data), char => char.charCodeAt(0));
