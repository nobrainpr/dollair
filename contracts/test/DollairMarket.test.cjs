const assert = require('node:assert/strict');
const { ethers } = require('hardhat');

const units = value => ethers.parseUnits(value, 6);
const randomId = () => ethers.hexlify(ethers.randomBytes(32));
const TYPES = { Quote: [
  { name: 'listingId', type: 'bytes32' }, { name: 'assetHash', type: 'bytes32' },
  { name: 'seller', type: 'address' }, { name: 'buyer', type: 'address' }, { name: 'amount', type: 'uint256' },
  { name: 'issuedAt', type: 'uint64' }, { name: 'expiresAt', type: 'uint64' }, { name: 'signerVersion', type: 'uint64' },
] };

async function reverts(pending, contract, name) {
  await assert.rejects(pending, error => {
    const data = typeof error.data === 'string' ? error.data : error.data?.data ?? error.error?.data;
    assert.ok(data, error.message);
    assert.equal(contract.interface.parseError(data)?.name, name, error.message);
    return true;
  });
}

describe('DollairMarket', () => {
  let owner, issuer, seller, buyer, other, token, market, address, domain, network;
  const amount = units('7.14'), initial = units('100');
  const make = async overrides => {
    const { timestamp } = await ethers.provider.getBlock('latest');
    return { listingId: randomId(), assetHash: randomId(), seller: seller.address,
      buyer: buyer.address, amount, issuedAt: timestamp, expiresAt: timestamp + 120, signerVersion: await market.signerVersion(), ...overrides };
  };
  const sign = (quote, by = issuer, inDomain = domain) => by.signTypedData(inDomain, TYPES, quote);

  beforeEach(async () => {
    [owner, issuer, seller, buyer, other] = await ethers.getSigners();
    token = await (await ethers.getContractFactory('MockUSDG')).deploy();
    market = await (await ethers.getContractFactory('DollairMarket')).deploy(await token.getAddress(), owner.address, issuer.address);
    address = await market.getAddress();
    network = await ethers.provider.getNetwork();
    domain = { name: 'DollairMarket', version: '1', chainId: network.chainId, verifyingContract: address };
    for (const account of [buyer, other]) {
      await token.mint(account, initial);
      await token.connect(account).approve(address, amount * 2n);
    }
  });

  it('moves exact USDG directly to the seller and emits a one-time fill', async () => {
    const quote = await make(), signature = await sign(quote);
    const secondBuyer = { ...quote, buyer: other.address };
    const tx = await market.connect(buyer).buy(quote, signature);
    const receipt = await tx.wait();
    const events = receipt.logs.filter(log => log.address === address).map(log => market.interface.parseLog(log));
    assert.deepEqual(events.map(log => [log.name, ...log.args]), [['Filled', quote.listingId, seller.address, buyer.address, quote.assetHash, amount]]);
    assert.deepEqual(await Promise.all([seller.address, buyer.address, address].map(account => token.balanceOf(account))), [amount, initial - amount, 0n]);
    assert.equal(await market.status(seller, quote.listingId), 1n);
    await reverts(market.connect(other).buy(secondBuyer, await sign(secondBuyer)), market, 'ListingClosed');
  });

  it('binds the payer, seller, price and item to the issuer and this chain and contract', async () => {
    const quote = await make(), signature = await sign(quote);
    await reverts(market.connect(other).buy(quote, signature), market, 'InvalidQuote');
    const self = { ...quote, seller: buyer.address };
    await reverts(market.connect(buyer).buy(self, await sign(self)), market, 'InvalidQuote');
    for (const changed of [{ amount: amount - 1n }, { seller: other.address }, { assetHash: randomId() }, { listingId: randomId() }]) {
      await reverts(market.connect(buyer).buy({ ...quote, ...changed }, signature), market, 'InvalidSignature');
    }
    await reverts(market.connect(buyer).buy(quote, '0x'), market, 'InvalidSignature');
    await reverts(market.connect(buyer).buy(quote, await sign(quote, other)), market, 'InvalidSignature');
    for (const alteredDomain of [{ chainId: network.chainId + 1n }, { verifyingContract: other.address }]) {
      await reverts(market.connect(buyer).buy(quote, await sign(quote, issuer, { ...domain, ...alteredDomain })), market, 'InvalidSignature');
    }
    assert.equal(await market.status(seller, quote.listingId), 0n);
    assert.equal(await token.balanceOf(seller), 0n);
  });

  it('keeps cancellations seller-scoped, irreversible and available during a pause', async () => {
    const quote = await make(), signature = await sign(quote);
    await market.connect(other).cancel(quote.listingId);
    assert.equal(await market.status(seller, quote.listingId), 0n);
    assert.equal(await market.status(other, quote.listingId), 2n);
    await reverts(market.connect(other).pause(), market, 'OwnableUnauthorizedAccount');
    await market.pause();
    await reverts(market.connect(buyer).buy(quote, signature), market, 'EnforcedPause');
    await market.connect(seller).cancel(quote.listingId);
    await market.unpause();
    await reverts(market.connect(buyer).buy(quote, signature), market, 'ListingClosed');
    await reverts(market.connect(seller).cancel(quote.listingId), market, 'ListingClosed');

    const sold = await make();
    await market.connect(buyer).buy(sold, await sign(sold));
    await reverts(market.connect(seller).cancel(sold.listingId), market, 'ListingClosed');
  });

  it('bounds validity and invalidates earlier quotes even when restoring a previous signer', async () => {
    const quote = await make(), signature = await sign(quote);
    for (const changed of [{ expiresAt: quote.issuedAt + 301 }, { issuedAt: quote.issuedAt + 50 }]) {
      const invalid = { ...quote, ...changed };
      await reverts(market.connect(buyer).buy(invalid, await sign(invalid)), market, 'InvalidQuote');
    }
    await reverts(market.setQuoteSigner(ethers.ZeroAddress), market, 'InvalidSigner');
    await reverts(market.connect(other).setQuoteSigner(other), market, 'OwnableUnauthorizedAccount');
    await market.setQuoteSigner(other);
    await market.setQuoteSigner(issuer);
    assert.equal(await market.signerVersion(), 3n);
    await reverts(market.connect(buyer).buy(quote, signature), market, 'InvalidQuote');
    const current = await make();
    const updatedSignature = await sign(current);
    await ethers.provider.send('evm_setNextBlockTimestamp', [current.expiresAt]);
    await reverts(market.connect(buyer).buy(current, updatedSignature, { gasLimit: 500_000 }), market, 'InvalidQuote');
    assert.equal(await market.status(seller, current.listingId), 0n);
  });

  it('rolls back the fill on allowance failure or a token that delivers less than quoted', async () => {
    const quote = await make();
    await token.connect(buyer).approve(address, 0);
    await reverts(market.connect(buyer).buy(quote, await sign(quote)), token, 'ERC20InsufficientAllowance');
    assert.equal(await market.status(seller, quote.listingId), 0n);
    await token.connect(buyer).approve(address, amount);
    await market.connect(buyer).buy(quote, await sign(quote));

    const feeToken = await (await ethers.getContractFactory('MarketFeeUSDG')).deploy();
    const feeMarket = await (await ethers.getContractFactory('DollairMarket')).deploy(await feeToken.getAddress(), owner, issuer);
    const feeAddress = await feeMarket.getAddress();
    await feeToken.mint(buyer, initial);
    await feeToken.connect(buyer).approve(feeAddress, amount);
    const feeQuote = await make();
    const feeSignature = await sign(feeQuote, issuer, { ...domain, verifyingContract: feeAddress });
    await reverts(feeMarket.connect(buyer).buy(feeQuote, feeSignature), feeMarket, 'InvalidTransfer');
    assert.equal(await feeMarket.status(seller, feeQuote.listingId), 0n);
    assert.equal(await feeToken.balanceOf(seller), 0n);
    assert.equal(await feeToken.balanceOf(buyer), initial);
    assert.equal(await feeToken.allowance(buyer, feeMarket), amount);
  });
});
