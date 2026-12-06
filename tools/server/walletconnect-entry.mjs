import { EthereumProvider } from '../../server/node_modules/@walletconnect/ethereum-provider/dist/index.js';
import { createWalletConnectBridge } from './walletconnect-bridge.mjs';

window.DollairWalletConnect = createWalletConnectBridge(EthereumProvider, window);
