import { FetchRequest, Interface, JsonRpcProvider, ZeroAddress, getAddress } from 'ethers';

const CHAIN_ID = 4663;
const nft = new Interface([
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
  'function balanceOf(address owner) view returns (uint256)',
]);

export function createPioneerPass({ env = process.env, chain, provider } = {}) {
  if (!env.DL_PIONEER_COLLECTION) return null;
  const collection = getAddress(env.DL_PIONEER_COLLECTION);
  if (collection === ZeroAddress || chain?.chainId !== CHAIN_ID || !chain.rpcUrl) {
    throw new TypeError('Pioneer Pass requires a collection and Robinhood Chain wallet RPC');
  }
  const dates = [env.DL_PIONEER_LIGHTS_EARLY_AT, env.DL_PIONEER_LIGHTS_PUBLIC_AT, env.DL_PIONEER_LIGHTS_END_AT];
  const [early, open, end] = dates.map(date => date?.endsWith('Z') ? Date.parse(date) : NaN);
  if (dates.some(Boolean) && !(early < open && open < end)) {
    throw new TypeError('Pioneer lights require three ordered UTC timestamps');
  }
  if (!provider) {
    const request = new FetchRequest(chain.rpcUrl);
    request.timeout = 4000;
    provider = new JsonRpcProvider(request, CHAIN_ID, { staticNetwork: true, cacheTimeout: -1 });
  }
  const read = async (method, arg) => nft.decodeFunctionResult(method, await provider.call({
    to: collection, data: nft.encodeFunctionData(method, [arg]),
  }))[0];

  return {
    async status(wallet, at) {
      let holder = false;
      if (wallet) {
        if (BigInt(await provider.send('eth_chainId', [])) !== BigInt(CHAIN_ID)) throw new Error('Pioneer RPC chain mismatch');
        if (!await read('supportsInterface', '0x80ac58cd')) throw new Error('Pioneer collection must support ERC-721');
        holder = await read('balanceOf', wallet) > 0n;
      }
      return { holder, lights: at < end && (at >= open || at >= early && holder) };
    },
  };
}
