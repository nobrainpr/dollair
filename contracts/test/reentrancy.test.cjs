const assert = require('node:assert/strict');
const { ethers } = require('hardhat');

describe('DollairStore hostile token callbacks', () => {
  for (const referred of [false, true]) {
    for (const duringPermit of [false, true]) {
      it(`${referred ? 'referred' : 'plain'} purchase: same-order callback during ${duringPermit ? 'permit rolls back both purchases' : 'transfer cannot claim the order again'}`, async () => {
        const [owner, treasury, buyer, signer, referrer] = await ethers.getSigners();
        const token = await (await ethers.getContractFactory('ReentrantUSDG')).deploy();
        const store = await (await ethers.getContractFactory('DollairStore')).deploy(
          await token.getAddress(), treasury.address, owner.address, signer.address, 1000
        );
        const address = await store.getAddress(), amount = 20_000_000n;
        const item = ethers.encodeBytes32String('upgrade:bot'), order = ethers.hexlify(ethers.randomBytes(32));
        await store.setPrices([item], [amount]);
        await token.mint(buyer.address, amount);
        const chainId = (await ethers.provider.getNetwork()).chainId;
        const referral = { referrer: referrer.address, signature: await signer.signTypedData(
          { name: 'DollairStore', version: '1', chainId, verifyingContract: address },
          { Referral: [{ name: 'order', type: 'bytes32' }, { name: 'referrer', type: 'address' }] },
          { order, referrer: referrer.address }
        ) };
        const payload = store.interface.encodeFunctionData(referred ? 'buyReferred' : 'buy',
          referred ? [item, order, amount, referral] : [item, order, amount]);
        await token.arm(address, payload, duringPermit, amount);
        const deadline = BigInt((await ethers.provider.getBlock('latest')).timestamp + 3600);
        const signature = ethers.Signature.from(await buyer.signTypedData(
          { name: await token.name(), version: '1', chainId, verifyingContract: await token.getAddress() },
          { Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
          { owner: buyer.address, spender: address, value: amount, nonce: 0, deadline }
        ));
        const args = [item, order, amount, ...(referred ? [referral] : []), deadline, signature.v, signature.r, signature.s];
        const purchase = () => store.connect(buyer)[referred ? 'buyReferredWithPermit' : 'buyWithPermit'](...args);
        if (duringPermit) {
          await assert.rejects(purchase(), error => store.interface.parseError(error.data)?.name === 'OrderUsed');
          assert.equal(await store.orderBuyer(order), ethers.ZeroAddress);
          assert.equal(await token.nonces(buyer.address), 0n);
          assert.equal(await token.balanceOf(buyer.address), amount);
          assert.equal(await token.balanceOf(treasury.address), 0n);
          assert.equal(await token.balanceOf(referrer.address), 0n);
          assert.equal((await store.queryFilter(store.filters.Purchased())).length, 0);
        } else {
          const receipt = await (await purchase()).wait();
          const events = receipt.logs.filter(log => log.address === address).map(log => store.interface.parseLog(log));
          assert.equal(events.filter(log => log.name === 'Purchased').length, 1);
          assert.equal(await token.callbackSucceeded(), false);
          assert.equal(await store.orderBuyer(order), buyer.address);
          assert.equal(await token.balanceOf(buyer.address), 0n);
          assert.equal(await token.balanceOf(treasury.address), referred ? amount * 9n / 10n : amount);
          assert.equal(await token.balanceOf(referrer.address), referred ? amount / 10n : 0n);
          assert.equal(await token.balanceOf(address), 0n);
        }
        assert.equal(await token.balanceOf(await token.getAddress()), amount, 'nested callback cannot spend the token contract balance');
      });
    }
  }
});
