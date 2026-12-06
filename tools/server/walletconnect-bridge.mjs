/** Shared browser bridge. WalletConnect transports requests; the game server still verifies identity/payments. */
export function createWalletConnectBridge(EthereumProvider, scope = globalThis) {
  let pending = null, provider = null, key = null, connecting = null;
  function checked(config) {
    const chain = config?.chain;
    if (!config?.enabled || !/^[a-fA-F0-9]{32}$/.test(config.projectId ?? '') || !Number.isSafeInteger(chain?.chainId) || chain.chainId < 1)
      throw Object.assign(new Error('WALLETCONNECT_UNCONFIGURED'), { code: 'WALLETCONNECT_UNCONFIGURED' });
    return { chain, nextKey: config.projectId + ':' + chain.chainId };
  }
  async function init(config) {
    const { chain, nextKey } = checked(config);
    if (key && key !== nextKey) await disconnect();
    if (provider) return provider;
    if (!pending) {
      key = nextKey;
      pending = EthereumProvider.init({
        projectId: config.projectId, optionalChains: [chain.chainId],
        optionalMethods: ['eth_accounts', 'eth_requestAccounts', 'eth_sendTransaction', 'personal_sign', 'eth_signTypedData_v4', 'wallet_switchEthereumChain', 'wallet_addEthereumChain'],
        optionalEvents: ['accountsChanged', 'chainChanged', 'disconnect'],
        ...(chain.publicRpcUrl ? { rpcMap: { [chain.chainId]: chain.publicRpcUrl } } : {}),
        metadata: { name: 'DOLLAIR', description: 'DOLLAIR game wallet', url: scope.location.origin, icons: [scope.location.origin + '/assets/dollair-emblem.svg'] },
        showQrModal: true, telemetryEnabled: false, customStoragePrefix: 'dollair-wallet',
        qrModalOptions: { themeMode: 'light', enableMobileFullScreen: true, themeVariables: { '--wcm-z-index': '10000' } },
      }).then(value => { provider = value; return value; }).catch(error => { key = null; throw error; }).finally(() => { pending = null; });
    }
    return pending;
  }
  async function connect(config) {
    const value = await init(config);
    if (!connecting) connecting = value.enable().then(() => value).finally(() => { connecting = null; });
    return connecting;
  }
  // Restore an approved session without opening a pairing dialog on page load.
  async function reconnect(config) {
    const value = await init(config);
    return value.session ? value : null;
  }
  async function disconnect() {
    const value = provider ?? (pending ? await pending.catch(() => null) : null);
    provider = null; pending = null; key = null; connecting = null;
    if (value?.session) await value.disconnect();
  }
  return Object.freeze({ connect, reconnect, disconnect });
}
