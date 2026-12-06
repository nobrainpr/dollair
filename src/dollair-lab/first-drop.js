import {catalogue,packUnlocksProgression} from './catalog.js';

export const FIRST_DROP_TIERS = [
  { id: 'bronze', name: 'Bronze', price: 99 },
  { id: 'garage', name: 'Silver', previousPrice: 1299, price: 1999, hours: 6, hardware: [['garage', 70], ['lab', 25], ['dc', 5]], boosts: [[2, 60], [3, 30], [4, 10]], bonuses: [[0, 94], [10, 5], [50, 1]], beep: 25, pair: 2 },
  { id: 'lab', name: 'Gold', previousPrice: 5999, price: 8999, hours: 24, hardware: [['lab', 65], ['dc', 30], ['hyper', 5]], boosts: [[3, 75], [4, 20], [5, 5]], bonuses: [[0, 89], [25, 8], [100, 2], [250, 1]], beep: 55, pair: 10 },
  { id: 'frost', name: 'Platinum', previousPrice: 12999, price: 18999, hours: 24, hardware: [['frost', 75], ['genesis', 25]], boosts: [[3, 60], [4, 30], [6, 10]], bonuses: [[0, 87], [100, 10], [250, 2], [1000, 1]], beep: 100, pair: 30 },
  { id: 'top', name: 'Black', previousPrice: 26900, price: 47909, hours: 24, hardware: [['genesis', 80], [['hyper', 'frost'], 20]], boosts: [[5, 20], [7, 60], [9, 20]], premiumBoosts: [[11, 20], [13, 60], [15, 20]], bonuses: [[0, 10], [25, 60], [100, 20], [250, 5], [1000, 5]], beep: 100, pair: 100 }
];

export const FIRST_DROP_VERSION = 4;
export const firstDropUnlocksProgression = tier => tier.id !== 'bronze' && tier.id !== 'garage' && packUnlocksProgression(tier.id, tier.price);
export const firstDropRewardCount = (tier, version) => tier === 'bronze' ? 4 : version >= 3 ? 8 : version === 2 ? 6 : 5;
export const FIRST_DROP_UNLOCKS = catalogue.unlocks.filter(item => item.kind && item.step === 0);

export function firstDropHardware(id) {
  return catalogue.packs.find(item => item.id === id) ?? catalogue.upgrades.find(item => item.id === id && (item.frost || item.id === 'bot')) ??
    Object.values(catalogue.superUnits).find(item => item.id === id);
}

export function firstDropPools(tier, version = FIRST_DROP_VERSION) {
  const supply = id => [{ chance: 100, items: [[id, 1]], cents: catalogue.upgrades.find(item => item.id === id).p }];
  if (tier.id === 'bronze') return [
    supply('train-1h'), supply('shield-6h'), supply('repair-all'),
    FIRST_DROP_UNLOCKS.filter(item => item.kind === 'power' || item.kind === 'cool').map(item => ({
      chance: 50, items: [['drop-unlock-' + item.id, 1]], cents: item.p
    }))
  ];
  const boost = catalogue.consumables.find(item => item.id === 'train-' + tier.hours + 'h');
  const boosts = version >= 3 ? tier.premiumBoosts ?? tier.boosts : tier.boosts;
  const hardwareReward = (ids, chance) => {
    const hardware = [].concat(ids);
    return { chance, hardware, items: hardware.map(id => ['drop-' + id, 1]), cents: hardware.reduce((sum, id) => sum + firstDropHardware(id).p, 0) };
  };
  const pools = [
    tier.hardware.map(([ids, chance]) => hardwareReward(ids, chance)),
    boosts.map(([count, chance]) => ({ chance, items: [[boost.id, count]], cents: boost.p * count, unitCents: boost.p, hours: boost.h })),
    tier.bonuses.map(([amount, chance]) => ({ chance, items: amount ? [] : [['up-rack-1', 1]], cents: 0, tgeCents: amount * 100 })),
    ...['shield-6h', 'repair-all'].map(supply)
  ];
  if (version >= 4 && firstDropUnlocksProgression(tier)) {
    pools.push([{ chance: 100, items: [], cents: 0, progression: true }]);
  } else if (version >= 2) pools.push([{
    chance: 100,
    items: FIRST_DROP_UNLOCKS.map(item => ['drop-unlock-' + item.id, 1]),
    cents: FIRST_DROP_UNLOCKS.reduce((sum, item) => sum + item.p, 0),
    unitCents: FIRST_DROP_UNLOCKS[0].p
  }]);
  if (version >= 3) {
    for (const [ids, chance] of [[['bot'], tier.beep], [['super-power', 'super-cool'], tier.pair]]) {
      const rewards = [hardwareReward(ids, chance)];
      if (chance < 100) rewards.push(hardwareReward([], 100 - chance));
      pools.push(rewards);
    }
  }
  return pools;
}

export function rollFirstDrop(tier, random, version) {
  return firstDropPools(tier, version).map(options => {
    if (options.length === 1) return options[0];
    let roll = random() * 100;
    return options.find(option => (roll -= option.chance) < 0);
  });
}
