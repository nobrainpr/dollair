import {BOT_CARE} from './bot-service.js';
import {CONSUMABLES,SHIELD_BUNDLES,SHIELD_BUNDLE_MAX} from './consumables.js';
/** PC source: partner play.js/shared.js (audited 2026-10-13). Premium prices are
 * in USDG (Global Dollar) cents: p 2000 = 20 USDG. With a configured store
 * contract they are paid on-chain from the player's wallet. A virtual demo
 * balance is available only on the explicit TEST island. The arena plays for no money: raids take CC. */
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
// Paid progression (decided by the user 21.10.2026: levels 10/20/30/40/50
// open per type for USDG, every room has a free building limit with paid slots on top (each pack adds
// slots too), and power and cooling get permanent +10% steps. Racks stop at 25, so they have two steps.
const progress = {gpuMax:50,steps:[10,20,30,40,50],stepP:[99,199,299,399,499],kinds:{gpu:5,rack:2,power:5,cool:5},
  free:{rack:[2,3,4,5,6,8],power:[4,6,8,10,12,14],cool:[4,6,8,10,12,14]},slot:{rack:1,power:2,cool:2},slotP:99,slotMax:10,
  boost:.1,boostP:[199,299,399]};
const unitName = {gpu:'GPU',rack:'Racks',power:'Power',cool:'Cooling'};
// M7.2 (decided by the user 22.10.2026): the factory builds the raid army in real time (place seconds per army place),
// the camp holds it. Robot levels are bought for CC up to 3 + the AI level; every lvStep makes a robot tougher and hit
// harder; levels come in colours of three (rusty, silver, gold, black) and each next colour opens per type for USDG.
const army = {place:40,lvMax:12,lvStep:.07,tierEvery:3,tiers:['rust','silver','gold','black'],tierP:[99,299,499],
  cost:{scrap:250,radio:350,loader:550,drone:450,solder:500,hacker:400,sapper:300,printer:600,pilot:600},costX:1.75,empCost:400,empX:2,empMax:5,start:{loader:1},nextCc:10,
  // the robot ladder (decided by the user 24.10.2026: two kinds an AI level from the raids on;
  // a kind a player already had before the ladder stays open for them (army.keep)
  ai:{scrap:2,loader:2,radio:3,sapper:3,drone:4,hacker:4,solder:5,printer:5,pilot:4},
  // the default army (asked by the user 25.10.2026, assistant's shares): camp places by kind among the open ones; the
  // factory keeps the camp filled with it on its own unless the player turns that off or saves an army of their own
  mix:{scrap:.25,radio:.2,loader:.2,drone:.15,sapper:.05,hacker:.05,solder:.05,printer:.05,pilot:0}};
// Lab defence (decided by the user 24.10.2026 numbers by tools/server/breach-sim-defence.mjs):
// containment panels (walls), the honeypot (a hidden trap), the uplink mast (air defence that shortens hacks) and the SOC
// beam. Each opens at an AI level, a room holds count[kind][room] of it, a build costs build[0] × build[1]^n CC (n already
// standing); a level is bought per kind like a robot's (cost × costX^(L−1), up to 3 + the AI level, +lvStep each).
// Each also works for the farm: perk.bill off the electricity bill a panel, perk.off of off-shift output a mast,
// perk.tp faster training a SOC, and a honeypot that goes off gives back perk.refund of what that raid took.
const defence = {kinds:['wall','honey','mast','soc'],ai:{wall:2,honey:2,mast:4,soc:5},
  count:{wall:[10,16,22,30,38,48],honey:[1,1,2,2,3,3],mast:[1,1,1,2,2,3],soc:[1,1,1,1,1,2]},
  build:{wall:[150,1.1],honey:[600,3],mast:[20000,2.5],soc:[150000,3]},cost:{wall:300,honey:400,mast:500,soc:700},costX:1.75,lvMax:12,lvStep:.07,
  perk:{bill:.003,off:.02,tp:.05,refund:.2},
  wall:{hp:240},honey:{dmg:80,r:1.6,trig:.8,stun:2.5},mast:{hp:170,dmg:22,every:1,range:4.75,aura:3,hackCut:.5},soc:{hp:320,dps:7,ramp:4,rampS:3.5,range:3.75},
  // the bot farms (in raidBots order), kept easy (25.10.2026): the rusty one has none, the garage panels, the tower also honeypots
  bots:[[],['wall'],['wall','honey']]};
const defenceName = {wall:'Containment panel',honey:'Honeypot',mast:'Uplink mast',soc:'SOC'};
const robotName = {scrap:'Mini-bot',radio:'Radio operator',loader:'Bulldozer',drone:'Drone',solder:'Solderer',hacker:'Hacker',sapper:'Sapper',printer:'Printer',pilot:'Drone operator'};
const unlocks = [
  ...Object.entries(progress.kinds).flatMap(([kind,n]) => progress.steps.slice(0,n).map((L,step) => ({id:kind+'-'+L,n:unitName[kind]+': level '+L,p:progress.stepP[step],kind,step}))),
  ...Object.keys(progress.slot).map(slot => ({id:'slot-'+slot,n:unitName[slot]+': +'+progress.slot[slot]+(progress.slot[slot]>1?' slots':' slot'),p:progress.slotP,slot})),
  ...['power','cool'].flatMap(boost => progress.boostP.map((p,step) => ({id:'boost-'+boost+'-'+(step+1),n:unitName[boost]+' +'+(step+1)*10+'%',p,boost,step}))),
  ...Object.entries(robotName).flatMap(([robot,name]) => ['silver','gold','black'].map((t,step) => ({id:'robot-'+robot+'-'+army.tiers[step+1],n:name+': '+t,p:army.tierP[step],robot,step})))];
const superUnits = {
  power: { id: 'super-power', n: 'Super Power Rack', p: 5900, kw: 60_000_000, superUnit: 'power' },
  cool: { id: 'super-cool', n: 'Super Cooling Rack', p: 5900, kw: 60_000_000, superUnit: 'cool' }
};
export const PACK_PROGRESSION_THRESHOLD_CENTS = 5000;
export const packUnlocksProgression = (id, cents) => id === 'hyper' || id === 'genesis' || cents > PACK_PROGRESSION_THRESHOLD_CENTS;
export const catalogue = freeze({
  superUnits,
  progress, unlocks, army, robotName, defence, defenceName, consumables:CONSUMABLES, shieldBundleMax:SHIELD_BUNDLE_MAX,
  gpu: [
    {name:'Gaming GPU',c0:3,cp:5,eff:8}, {name:'Pro GPU',c0:75,cp:50,eff:9.5},
    {name:'Server GPU',c0:2000,cp:500,eff:11}, {name:'AI accelerator',c0:50000,cp:5000,eff:12.5},
    {name:'8× supernode',c0:1.2e6,cp:50000,eff:14}, {name:'Wafer chip',c0:5e7,cp:500000,eff:16}
  ],
  dc: [{name:'Garage',cost:0,cap:15},{name:'Basement',cost:300,cap:25},{name:'Warehouse',cost:20000,cap:35},
    {name:'Micro DC',cost:800000,cap:45},{name:'Data Centre',cost:2.5e7,cap:50},{name:'Hyperscale',cost:3e8,cap:50}],
  ai: [{n:'Script',tp:0,m:1},{n:'Classifier',tp:280,m:1.5},{n:'Chatbot',tp:940,m:2.2},
    {n:'Language model',tp:18940,m:3.2},{n:'Multimodal model',tp:270520,m:4.6},
    {n:'AI agent',tp:3208200,m:6.5},{n:'Autonomous researcher',tp:22417990,m:9},
    {n:'AGI',tp:183842780,m:12},{n:'Superintelligence prototype',tp:318557000,m:17,ic:true},{n:'ASI',tp:551985000,m:24,ic:true}],
  // $DOLLAIR the lab's AI mines per real second on a shift, by AI level (decided 16.10.2026); hardware adds
  // up to hwMax on top, growing with the AI level squared and with log CP up to hwCp. Off shift: RULES.off.
  mining: {rates:[.01,.03,.06,.12,.2,.32,.5,.75,1.1,1.6],hwMax:.5,hwCp:1e7},
  cool: [{name:'Air',minDC:0,cost:0,pue:1.6,wear:1},{name:'Aisles',minDC:1,cost:2500,pue:1.45,wear:.95},
    {name:'Liquid',minDC:2,cost:120000,pue:1.3,wear:.85},{name:'Direct-to-chip',minDC:3,cost:4e6,pue:1.2,wear:.8},
    {name:'Immersion',minDC:4,cost:1.5e8,pue:1.1,wear:.7}],
  tariff: [{name:'Grid',minDC:0,cost:0,mult:1},{name:'Solar',minDC:1,cost:5000,mult:.95},
    {name:'PPA',minDC:2,cost:250000,mult:.9},{name:'Substation',minDC:4,cost:3e8,mult:.8}],
  packs: [{id:'garage',n:'Garage startup',p:499,gpu:[1,5,2],dc:1,cc:2000},
    {id:'lab',n:'Laboratory',p:1999,gpu:[2,5,2],dc:2,cc:20000,ct:2},
    {id:'dc',n:'Data centre',p:4999,gpu:[3,5,2],dc:3,cc:150000,ct:3,ic:true},
    // M12 (decided by the user 23.10.2026): the Founder Pack replaces the Hyperscaler under its SKU, limited to 250 accounts
    // counting earlier buyers; Genesis Lab adds its own outfit and the future permafrost base (M13), 30 accounts. The server
    // counts granted payments and holds a slot for an open order; a payment that lands after the sell-out is still granted.
    {id:'hyper',n:'Founder Pack',p:9999,gpu:[4,3,1],dc:4,tar:2,cc:1e6,limit:250,skins:['founder']},
    {id:'genesis',n:'Genesis Lab',p:19999,gpu:[4,3,1],dc:4,tar:2,cc:1e6,limit:30,skins:['founder','genesis'],frost:true}],
  // M5 (decided by the user 21.10.2026): a one-time starter offer — the accelerator, +1 rack and +2 power slots for 0.99,
  // sold once per account after the tutorial overheat (quest index 4); since 30.10.2026 it also holds one Repair all racks.
  upgrades: [{id:'ic',n:'Interconnect fabric',p:999},{id:'auto',n:'Shift automation',p:499},
    {id:'accel',n:'Training accelerator',p:99,h:24,x:1.5},{id:'kit',n:'CC kit',p:999},{id:'bot',n:'Beep helper robot',p:2000},
    {id:'starter',n:'Starter offer',p:99,once:true,after:5,accel:true,slot:['rack','power'],repair:1},
    // repair all racks at once, kept in the warehouse until used (asked by the user 30.10.2026; one also comes in the starter offer)
    {id:'repair-all',n:'Repair all racks',p:25,effect:'repair'},
    {id:'season',n:'Season pass',p:999},{id:'frost',n:'Permafrost base',p:9999,frost:true},{id:'gpu-s1',n:'Limited GPU · series S1',p:999,series:'s1'},
    // fortune wheel credits (decided by the user 29.10.2026, src/dollair-lab/wheel.js): the first spin once an account for 0.10
    {id:'wheel-1',n:'Wheel spin',p:100,spins:1},{id:'wheel-10',n:'Wheel spins ×10',p:900,spins:10},{id:'wheel-first',n:'First wheel spin',p:10,spins:1,first:true},
    ...CONSUMABLES,...SHIELD_BUNDLES,...BOT_CARE],
  // M13 (decided by the user 23.10.2026): a second site on the campus for 99.99 with no stock limit, free with Genesis Lab.
  // Racks only: wind turbines give the base unlimited free power (decided by the user 23.10.2026), and there is no cooling,
  // heat limit, overheat or wear. Grid and rack limit are the assistant's draft.
  // Its look is one of three free skins, changed at will; the polar station by default (decided by the user 23.10.2026).
  // M14 (decided by the user 23.10.2026): a limited GPU series for 9.99, 500 numbered units, up to 3 an account, sold until
  // it runs out. Each one is a GPU of the best tier the buyer's room allows with +20% compute at the same power; it arrives
  // at the level of the buyer's best GPU (at least minL) and keeps its number for good. minL is the assistant's draft.
  series: [{id:'s1',n:'Series S1',limit:500,max:3,cp:1.2,minL:5}],
  frost: {grid:[8,5],limit:{rack:8},skins:['station','island','bunker']},
  skins: [{id:'case',n:'Graphite',p:199,tech:'graphite'},{id:'light',n:'Amber',p:149,tech:'amber'},
    {id:'polar',n:'Aurora',p:299,tech:'aurora'},{id:'legend',n:'Legend',p:-2,tech:'legend'},
    {id:'founder',n:'Founder',p:-1,tech:'founder'},{id:'genesis',n:'Genesis',p:-3,tech:'genesis'}],
  quests: [{n:'Start a shift at the terminal',rw:60},{n:'Upgrade a GPU to level 5',rw:100},
    {n:'Build a second rack',rw:120},{n:'Install a GPU in the second rack',rw:150},
    {n:'Fix the training overheat',rw:200},{n:'Upgrade power to level 3',rw:150},
    {n:'Expand the lab to Basement',rw:400},{n:'Train the model to Classifier',rw:500},{n:'Reach Chatbot',rw:800}],
  grid:[[9,7],[11,8],[13,10],[15,11],[18,13],[21,15]],
  stages:['Stock','Airflow','Tuning','Backplate','Heat pipes','Trim','Shroud','RGB bus','Gold frame','Legend'],
  // Bot farms for raids (21.10.2026): always there, at the raider's own AI level; ratio is the guard's strength, h the loot
  // in game hours of the raider's own shift income. Their CC is new, not taken from anyone; a bot raid uses one of the day's raids.
  raidBots:[{id:'rust',ratio:.8,h:.5},{id:'garage',ratio:.9,h:1},{id:'tower',ratio:1,h:2}],
  // M7.1 "Data Centre Breach" (decided by the user 21.10.2026: the raid is played on the defender's lab.
  // Clock, robots, EMP, army and loot are the user's approved numbers; machine hp, defence damage, Pip and the bot
  // layouts are the assistant's, fitted by tools/server/breach-sim.mjs to 1–2★ on an equal farm, 2–3★/0–1★ on the bots.
  breach:{tick:.05,scout:30,battle:90,army:20,armyLevel:4,grow:.35,aiMax:2,reach:.75,wall:12,stream:.15,streamMax:5,
    // M7.2 (decided by the user 22.10.2026): a mini-bot swarm, a radio operator shooting over a cell, the pot-bellied
    // bulldozer tank (id loader, kept for saved raids) and the drone; reach in cells, the factory builds b seconds a place.
    units:{scrap:{n:1,hp:60,dps:8,speed:1.6,goal:'rack'},radio:{n:2,hp:55,dps:13,speed:1.2,goal:'any',reach:2},
      loader:{n:5,hp:340,dps:12,speed:.8,goal:'any'},drone:{n:3,hp:90,dps:18,speed:2,fly:true,goal:'defence'},
      // wave 1 [assistant's numbers, tools/server/breach-sim-wave1.mjs]: the solderer flies and mends the most worn robot
      // in its beam (heal a second); the hacker switches its defence off for hackS s every hackEvery s; the sapper blows
      // up at a defence (blast on it, splash of it on machines within blastR); the printer stands off and prints a
      // mini-bot of printF of its strength every print s, at most printMax of its own standing
      solder:{n:4,hp:130,dps:0,speed:1.5,fly:true,goal:'ally',heal:24,reach:2},
      hacker:{n:2,hp:50,dps:6,speed:1.3,goal:'defence',reach:2,hackS:2.5,hackEvery:12},
      sapper:{n:2,hp:70,dps:0,speed:2,goal:'defence',blast:240,blastR:1.5,splash:.5},
      printer:{n:5,hp:240,dps:0,speed:.7,goal:'any',reach:2.5,print:4,printMax:3,printF:.8},
      // 02.11.2026: stationary edge launcher; first small, interceptable plane after 15 s. Numbers are provisional.
      pilot:{n:4,hp:160,dps:0,speed:0,goal:'any',launch:15,droneHp:30,droneDmg:90,droneSpeed:4}},
    spells:{slots:2,default:['emp','fpv']},fpv:{dmg:160,speed:5},
    emp:{n:2,r:2.5,s:4,sLevel:.5},hp:{rack:200,power:140,cool:140,holo:700,term:250},rackGrow:.15,
    // The core hits the farthest ground/air target anywhere, excluding even splash inside minRange.
    holo:{range:99,minRange:2,splash:1.25,dmg:9,every:4},
    // 02.11.2026: +.25 cell to defensive guns (also mast/SOC), so a diagonal radio operator cannot outrange a tesla.
    cool:{range:3.25,dmg:6,every:1,slow:.3,slowS:2},power:{range:2.75,dmg:7,every:1.5,chain:3,hop:1.6},pip:{dmg:14,every:.8,reach:.9,speed:2,leash:4},
    loot:{racks:.8,core:.2},botLevel:3,
    // bot labs, in the order of raidBots (25.10.2026: random simple layouts, see botField): room tier, machine level × lv of
    // the raider's own power/cooling, how many racks/power/cooling
    bots:[{dc:1,lv:.5,n:[4,2,2]},{dc:1,lv:.7,n:[4,3,3]},{dc:2,lv:.9,n:[5,3,3]}]},
  // M7.2 cups and leagues (assistant's numbers, 22.10.2026): win cups for 3★ against an equal farm, more against a stronger
  // one (± 1 per winDiv cups of difference), lose cups at 0★; bots give a cup a star while below botMax. Leagues share the robot colours.
  cups:{win:30,winMin:10,winMax:50,winDiv:25,lose:20,loseMin:5,loseMax:30,loseDiv:30,bot:1,botMax:400,
    // 23.10.2026 [assistant's numbers]: a won raid also pays a league bonus of new CC (as in Clash of Clans): bonus.h[league]
    // game hours of shift income for 3★, a third a star, +streak a win of the streak (at most streakMax)
    bonus:{h:[.25,.5,1,1.5,2.5],streak:.1,streakMax:5,min:5},
    leagues:[{id:'rust',n:'Rusty',min:0},{id:'silver',n:'Silver',min:400},{id:'gold',n:'Gold',min:1000},{id:'black',n:'Black',min:2000},{id:'legend',n:'Legend',min:3200}]},
  // M7.2 "Magic Chess" (assistant's numbers, 22.10.2026;: no stakes, CC for won rounds in the
  // first reward.runs runs of a UTC day (reward.h game hours of shift income for the first win, each next one step more,
  // victory more for the run's wins goal) and a chess rating. 23.10.2026: the run ends at `wins` won rounds or 0 health
  // (rounds is only a cap); planning has a clock of plan[0] s in round 1, plan[1] s later, after the fight's replay.
  chess:{cols:7,rows:8,half:4,bench:6,hp:25,wins:10,rounds:30,plan:[40,30],grace:3,replay:4,
    // 26.10.2026: seconds past the planning clock a player who dropped out has to come back; later the run is lost
    reconnect:60,
    // E06 (26.10.2026): the browser replays a fight at replayStep s a battle tick and holds the result replayHold s; the
    // server waits that long (less replaySlack s for the network) before the run's next command
    replayStep:.07,replayHold:1.8,replaySlack:1,shop:5,start:{coins:4},income:5,interest:10,interestMax:3,streakBonus:[[2,1],[4,2]],winBonus:1,
    reroll:2,xpCost:4,xpBuy:4,xpRound:2,xp:[0,0,4,10,18,30,46,66],
    odds:[[100,0,0,0],[100,0,0,0],[75,25,0,0],[55,35,10,0],[40,40,18,2],[30,40,25,5],[20,35,35,10],[15,30,35,20]],pool:[18,14,10,7],
    colour:[1,1.45,2,2.7],star:[1,1.8,3.2],
    units:{scrap:{hp:420,atk:38,every:.7,range:1,speed:2.2},radio:{hp:300,atk:46,every:1,range:3,speed:1.6},loader:{hp:650,atk:40,every:1.2,range:1,speed:1.2,armor:.15},drone:{hp:380,atk:56,every:.9,range:1,speed:3,jump:true},
      // wave 1 [assistant's numbers, tools/server/chess-sim-wave1.mjs]: the solderer mends instead of a blow, the hacker
      // stuns its target every stunEvery s, the sapper blows up when broken, the printer stands and prints mini-bots
      solder:{hp:340,atk:15,every:1,range:3,speed:1.6,heal:35},hacker:{hp:300,atk:32,every:1,range:3,speed:1.6,stun:1.5,stunEvery:4},
      sapper:{hp:320,atk:36,every:.8,range:1,speed:2.6,blast:280},printer:{hp:480,atk:0,every:4,range:0,speed:0,print:.38,printMax:2},
      pilot:{hp:420,atk:0,every:15,range:0,speed:0,launch:true,droneHp:100,droneDmg:360,droneSpeed:4}},
    synergy:{scrap:[[2,.15],[4,.35]],radio:[[2,.2],[4,.45]],loader:[[2,.25],[4,.6]],drone:[[2,.1],[4,.25]],
      solder:[[2,.2],[4,.45]],hacker:[[2,.5],[4,1.2]],sapper:[[2,.25],[4,.6]],printer:[[2,1],[4,2]],pilot:[[2,.2],[4,.45]]},
    // the season set (decided by the user 24.10.2026): a run's shop has the first `fixed` kinds and `extra` of the others
    season:{fixed:4,extra:2},
    tick:.1,fight:30,dmg:{base:1,star:1,stage:5},botBudget:[2,3.2],rating:{start:1000,win:5,loss:4,finish:15,min:-40,max:60},
    // M7.3 live lobby (decided by the user 29.10.2026, assistant's numbers): size players, bots fill the seats left after
    // search s of looking; the last one standing takes the run, rating by place, CC for the first prize.length places
    // (as a run with that many won rounds)
    lobby:{size:6,search:30,place:[30,20,10,-5,-15,-25],prize:[10,6,3]},
    // chess leagues by rating (asked by the user 25.10.2026, assistant's bounds), the robot colours as for the cups; a new
    // player starts at the bottom of Rusty, a rating below it stays there
    leagues:[{id:'rust',n:'Rusty',min:1000},{id:'silver',n:'Silver',min:1100},{id:'gold',n:'Gold',min:1300},{id:'black',n:'Black',min:1600},{id:'legend',n:'Legend',min:2000}],reward:{h:.25,runs:5,step:.2,victory:2}},
  opponents:['neo_rack','gpu_baba','coolant_cat','rack_whisperer','hbm_hunter','farm_c0de','wafer_wolf','tensor_tanya','volt_vasya','demo_10'],
});
export const RULES = freeze({ccPerCP:2.6,tpK:4,off:.2,
  // Away from the game the farm keeps its 48 game hours but spreads them over 12 real hours at ×60
  // (game time runs 15× slower than in play): players come back morning and evening.
  offlineCapH:48,offlineRealH:12,
  // ×60 is the only speed for players and the only one that mines $DOLLAIR; ×1 and ×600 are test speeds.
  poolSpeed:60,
  startCc:300,dailyCc:50,dailyCooldownMs:86400000,
  // TEST-only USDG (test speeds, demo payments): 10000 at the start and per "+USDG" press (1000 on 23.10.2026, 10000 asked 24.10.2026)
  gas:0,startUsdg:0,testStartUsdg:10000,demoUsdg:10000,botFixSeconds:6,botServiceAt:60,arenaSeconds:60,arenaUnlock:2,
  // Fair arena: mirror-strength opponent with ±4% luck, human-like AI reaction, a 0.3 s reaction floor for
  // every repair order (instant bots gain nothing over a quick human), and review of
  // accounts whose reactions sit at the floor or are machine-steady (humans vary by 0.15 s and more).
  arenaLuck:1.04,arenaMinReact:.4,arenaRevealAhead:1,arenaBotSamples:30,arenaBotShare:.5,arenaBotSd:.08,
  arenaTick:.05,
  // Raids (M7, decided by the user 21.10.2026): no money, only CC. A won raid takes raidLoot of the CC the defender's
  // farm mined and still holds; a defender loses at most raidDayLoss of it a UTC day and is shielded raidShieldH after
  // each loss. raidDaily raids a day plus revenge within raidRevengeH; one target once per raidAgainH; targets within
  // ±raidPower of the raider's farm power; newcomers are safe below arenaUnlock and for raidNewDays unless they raid.
  // 25.10.2026 (asked by the user): rivals are matched by cups first, the closest cups first; power only keeps a farm
  // within raidPowerX times of the raider's either way, so a newcomer is not met by a giant.
  raidDaily:5,raidLoot:.05,raidDayLoss:.15,raidShieldH:4,raidAgainH:24,raidRevengeH:24,raidPower:.3,raidPowerX:3,raidTargets:3,raidNewDays:3,raidBotMin:10,raidBotStart:3,
  repairSeconds:3,incidentMin:70,incidentMax:140,incidentCoolMin:240,incidentCoolMax:480,incidentReserve:1.25,cell:6,technicianRadius:1.6,reach:4.6});
export const stageOf = L => Math.max(1,Math.min(10,Math.ceil(L/5)));
export const sleds = L => L<6?3:L<12?5:L<18?6:L<25?7:8;
export const usdgOf = cents => Math.round(cents)/100;
export const tierKw = (t,L) => catalogue.gpu[t].cp/catalogue.gpu[t].eff*(L+.008*L*(L-1)/2);
// Cooling unit heat removal grows ×1.2 per level like power units (×1.2 decided 15.10.2026,
// cooling matched on 16.10.2026): one cooler level now removes what one power level supplies.
export const capacity = L => 8*Math.pow(1.2,L-1);
export const powerCapacity = L => 8*Math.pow(1.2,L-1);
