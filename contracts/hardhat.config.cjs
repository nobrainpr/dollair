require('@nomicfoundation/hardhat-ethers');

/** Paris keeps the bytecode free of PUSH0/MCOPY, so the same build deploys on
 * Ethereum, Ink, Arbitrum, Robinhood Chain, Mantle and X Layer. */
module.exports = {
  solidity: { version: '0.8.28', settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris' } },
  paths: { sources: './src', tests: './test', artifacts: './artifacts', cache: './cache' },
  networks: { hardhat: { chainId: 31337 } },
};
