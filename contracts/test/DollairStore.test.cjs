const assert = require('node:assert/strict');
const { ethers } = require('hardhat');

const id = ethers.encodeBytes32String;
const usdg = n => ethers.parseUnits(String(n), 6);
const order = () => ethers.hexlify(ethers.randomBytes(32));

async function reverts(promise, contract, name) {
  try { await promise; } catch (error) {
    const data = error.data ?? error.error?.data;
    assert.equal(contract.interface.parseError(data)?.name, name, error.message);
    return;
  }
  assert.fail('expected revert ' + name);
}

async function permit(token, owner, spender, value, deadline) {
  const [nonce, name, { chainId }] = await Promise.all([token.nonces(owner.address), token.name(), ethers.provider.getNetwork()]);
  const domain = { name, version: '1', chainId, verifyingContract: await token.getAddress() };
  const types = { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] };
  return ethers.Signature.from(await owner.signTypedData(domain, types, { owner: owner.address, spender, value, nonce, deadline }));
}

describe('DollairStore', () => {
  let owner, treasury, player, other, server, friend, token, store, storeAddress;
  const BOT = id('upgrade:bot'), PACK = id('pack:garage');
  const REFERRAL = { Referral: [{ name: 'order', type: 'bytes32' }, { name: 'referrer', type: 'address' }] };
  // what the game server hands the client with an order whose buyer was invited
  const referral = async (o, referrer, by = server) => ({ referrer, signature: await by.signTypedData(
    { name: 'DollairStore', version: '1', chainId: (await ethers.provider.getNetwork()).chainId, verifyingContract: storeAddress }, REFERRAL, { order: o, referrer }) });

  beforeEach(async () => {
    [owner, treasury, player, other, server, friend] = await ethers.getSigners();
    token = await (await ethers.getContractFactory('MockUSDG')).deploy();
    store = await (await ethers.getContractFactory('DollairStore')).deploy(await token.getAddress(), treasury.address, owner.address, server.address, 1000);
    storeAddress = await store.getAddress();
    await store.setPrices([BOT, PACK], [usdg(20), usdg('4.99')]);
    await token.mint(player.address, usdg(100));
  });

  it('refuses zero token or treasury and records owner, token and treasury', async () => {
    const Store = await ethers.getContractFactory('DollairStore');
    await reverts(Store.deploy(ethers.ZeroAddress, treasury.address, owner.address, server.address, 1000), Store, 'ZeroAddress');
    await reverts(Store.deploy(await token.getAddress(), ethers.ZeroAddress, owner.address, server.address, 1000), Store, 'ZeroAddress');
    await reverts(Store.deploy(await token.getAddress(), treasury.address, owner.address, server.address, 2001), Store, 'BpsAboveLimit');
    assert.equal(await store.owner(), owner.address);
    assert.equal(await store.treasury(), treasury.address);
    assert.equal(await store.token(), await token.getAddress());
    assert.equal(await store.price(BOT), usdg(20));
    assert.deepEqual([await store.referralSigner(), await store.referralBps(), await store.MAX_REFERRAL_BPS()], [server.address, 1000n, 2000n]);
  });

  it('splits a referred purchase: the signed referrer gets its share, the treasury the rest', async () => {
    const o = order();
    await token.connect(player).approve(storeAddress, usdg(20));
    const tx = await store.connect(player).buyReferred(BOT, o, usdg(20), await referral(o, friend.address));
    const logs = (await tx.wait()).logs.filter(l => l.address === storeAddress).map(l => store.interface.parseLog(l));
    assert.deepEqual(logs.map(l => [l.name, ...l.args]), [['Purchased', o, player.address, BOT, usdg(20)], ['ReferralPaid', o, friend.address, usdg(2)]]);
    assert.deepEqual(await Promise.all([friend, treasury, player].map(w => token.balanceOf(w.address))), [usdg(2), usdg(18), usdg(80)]);
    assert.equal(await token.balanceOf(storeAddress), 0n);
    assert.equal(await store.orderBuyer(o), player.address);
    // with a permit in one transaction, and a 0.99 item still splits exactly: 0.099 and 0.891
    await store.setPrices([PACK], [usdg('0.99')]);
    const p = order(), deadline = BigInt((await ethers.provider.getBlock('latest')).timestamp + 3600);
    const sig = await permit(token, player, storeAddress, usdg('0.99'), deadline);
    await store.connect(player).buyReferredWithPermit(PACK, p, usdg('0.99'), await referral(p, friend.address), deadline, sig.v, sig.r, sig.s);
    assert.deepEqual(await Promise.all([friend, treasury].map(w => token.balanceOf(w.address))), [usdg('2.099'), usdg('18.891')]);
    assert.equal(await token.allowance(player.address, storeAddress), 0n);
  });

  it('refuses referrals that are off, unsigned, re-pointed or self-paid, and reused orders', async () => {
    await token.connect(player).approve(storeAddress, usdg(100));
    const o = order();
    await reverts(store.connect(player).buyReferred(BOT, o, usdg(20), await referral(o, friend.address, other)), store, 'BadReferral');
    await reverts(store.connect(player).buyReferred(BOT, o, usdg(20), { ...(await referral(o, friend.address)), referrer: other.address }), store, 'BadReferral');
    await reverts(store.connect(player).buyReferred(BOT, o, usdg(20), await referral(order(), friend.address)), store, 'BadReferral');
    await reverts(store.connect(player).buyReferred(BOT, o, usdg(20), await referral(o, player.address)), store, 'BadReferral');
    await reverts(store.connect(player).buyReferred(BOT, o, usdg(20), await referral(o, ethers.ZeroAddress)), store, 'BadReferral');
    await reverts(store.connect(player).buyReferred(BOT, o, usdg(20), { referrer: friend.address, signature: '0x1234' }), store, 'BadReferral');
    await store.connect(player).buyReferred(BOT, o, usdg(20), await referral(o, friend.address));
    await reverts(store.connect(player).buyReferred(BOT, o, usdg(20), await referral(o, friend.address)), store, 'OrderUsed');
    await reverts(store.connect(player).buyReferred(BOT, order(), usdg(19), await referral(o, friend.address)), store, 'BadReferral');
    const q = order();
    await reverts(store.connect(player).buyReferred(BOT, q, usdg(19), await referral(q, friend.address)), store, 'PriceAboveLimit');
    await store.pause();
    await reverts(store.connect(player).buyReferred(BOT, q, usdg(20), await referral(q, friend.address)), store, 'EnforcedPause');
    await store.unpause();
    await store.setReferral(server.address, 0);
    await reverts(store.connect(player).buyReferred(BOT, q, usdg(20), await referral(q, friend.address)), store, 'ReferralsOff');
    await store.setReferral(ethers.ZeroAddress, 1000);
    await reverts(store.connect(player).buyReferred(BOT, q, usdg(20), await referral(q, friend.address)), store, 'ReferralsOff');
    // a plain purchase works whatever the referral settings
    await store.connect(player).buy(BOT, q, usdg(20));
    assert.deepEqual(await Promise.all([friend, treasury].map(w => token.balanceOf(w.address))), [usdg(2), usdg(38)]);
  });

  it('moves the exact price from buyer to treasury and keeps nothing', async () => {
    const o = order();
    await token.connect(player).approve(storeAddress, usdg(20));
    const tx = await store.connect(player).buy(BOT, o, usdg(20));
    const log = store.interface.parseLog((await tx.wait()).logs.find(l => l.address === storeAddress));
    assert.deepEqual([log.name, log.args.order, log.args.buyer, log.args.item, log.args.amount], ['Purchased', o, player.address, BOT, usdg(20)]);
    assert.equal(await token.balanceOf(treasury.address), usdg(20));
    assert.equal(await token.balanceOf(player.address), usdg(80));
    assert.equal(await token.balanceOf(storeAddress), 0n);
    assert.equal(await store.orderBuyer(o), player.address);
  });

  it('buys in one transaction with an EIP-2612 permit, even if the permit was front-run', async () => {
    const deadline = BigInt((await ethers.provider.getBlock('latest')).timestamp + 3600);
    let sig = await permit(token, player, storeAddress, usdg('4.99'), deadline);
    await store.connect(player).buyWithPermit(PACK, order(), usdg('4.99'), deadline, sig.v, sig.r, sig.s);
    assert.equal(await token.balanceOf(treasury.address), usdg('4.99'));
    sig = await permit(token, player, storeAddress, usdg(20), deadline);
    await token.connect(other).permit(player.address, storeAddress, usdg(20), deadline, sig.v, sig.r, sig.s);
    await store.connect(player).buyWithPermit(BOT, order(), usdg(20), deadline, sig.v, sig.r, sig.s);
    assert.equal(await token.balanceOf(treasury.address), usdg('24.99'));
    assert.equal(await token.allowance(player.address, storeAddress), 0n);
  });

  it('rejects unknown items, price rises, reused or empty orders and a paused store', async () => {
    await token.connect(player).approve(storeAddress, usdg(100));
    await reverts(store.connect(player).buy(id('skin:none'), order(), usdg(1)), store, 'NotForSale');
    await reverts(store.connect(player).buy(BOT, order(), usdg(19)), store, 'PriceAboveLimit');
    await reverts(store.connect(player).buy(BOT, ethers.ZeroHash, usdg(20)), store, 'OrderUsed');
    const o = order();
    await store.connect(player).buy(BOT, o, usdg(20));
    await reverts(store.connect(other).buy(BOT, o, usdg(20)), store, 'OrderUsed');
    await store.pause();
    await reverts(store.connect(player).buy(BOT, order(), usdg(20)), store, 'EnforcedPause');
    await store.unpause();
    await store.connect(player).buy(BOT, order(), usdg(20));
    assert.equal(await token.balanceOf(treasury.address), usdg(40));
  });

  it('fails cleanly without allowance or balance', async () => {
    await reverts(store.connect(other).buy(BOT, order(), usdg(20)), token, 'ERC20InsufficientAllowance');
    await token.connect(other).approve(storeAddress, usdg(20));
    await reverts(store.connect(other).buy(BOT, order(), usdg(20)), token, 'ERC20InsufficientBalance');
  });

  it('only the owner manages prices, treasury, pause and rescue; ownership moves in two steps', async () => {
    await reverts(store.connect(other).setPrices([BOT], [1n]), store, 'OwnableUnauthorizedAccount');
    await reverts(store.connect(other).setTreasury(other.address), store, 'OwnableUnauthorizedAccount');
    await reverts(store.connect(other).pause(), store, 'OwnableUnauthorizedAccount');
    await reverts(store.connect(other).setReferral(other.address, 2000), store, 'OwnableUnauthorizedAccount');
    await reverts(store.setReferral(other.address, 2001), store, 'BpsAboveLimit');
    await store.setReferral(other.address, 2000);
    assert.deepEqual([await store.referralSigner(), await store.referralBps()], [other.address, 2000n]);
    await reverts(store.setPrices([BOT], []), store, 'LengthMismatch');
    await reverts(store.setTreasury(ethers.ZeroAddress), store, 'ZeroAddress');
    await store.setTreasury(other.address);
    assert.equal(await store.treasury(), other.address);
    await token.mint(storeAddress, usdg(3));
    await reverts(store.connect(other).rescue(await token.getAddress(), other.address, usdg(3)), store, 'OwnableUnauthorizedAccount');
    await store.rescue(await token.getAddress(), treasury.address, usdg(3));
    assert.equal(await token.balanceOf(storeAddress), 0n);
    await store.transferOwnership(other.address);
    assert.equal(await store.owner(), owner.address);
    await store.connect(other).acceptOwnership();
    assert.equal(await store.owner(), other.address);
    await store.connect(other).setPrices([BOT], [0n]);
    await token.connect(player).approve(storeAddress, usdg(20));
    await reverts(store.connect(player).buy(BOT, order(), usdg(20)), store, 'NotForSale');
  });
});
