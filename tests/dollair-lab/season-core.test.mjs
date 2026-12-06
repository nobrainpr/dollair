import test from'node:test';import assert from'node:assert/strict';
import{SEASON,freshSeason,validateSeason,rotateSeason,recordSeasonGoal,seasonLevel}from'../../src/dollair-lab/season.js';
const DAY=86400000;
test('M8: 21 shared real days and 15 levels; a future start awards no XP',()=>{
 const s=freshSeason(DAY,0),events=[];assert.equal(validateSeason(s),true);recordSeasonGoal(s,'work',1e8,0,events);assert.equal(s.xp,0);assert.equal(s.endAt-s.startAt,21*DAY);assert.equal(SEASON.levels,15);
});
test('M8: the three daily goals award XP once and day rollover preserves the pass and claimed rewards',()=>{
 const state={season:freshSeason(0,0)},s=state.season,events=[];
 recordSeasonGoal(s,'work',299,0,events);assert.equal(s.xp,0);recordSeasonGoal(s,'work',1,1,events);assert.equal(s.xp,60);
 for(let n=0;n<3;n++){recordSeasonGoal(s,'daily',1,1,events);recordSeasonGoal(s,'care',1,1,events);}assert.equal(s.xp,140);assert.equal(events.length,3);
 s.premium=true;s.free=[1];s.paid=[1];rotateSeason(state,DAY);assert.equal(s.xp,140);assert.equal(s.premium,true);assert.deepEqual(s.free,[1]);assert.deepEqual(s.daily.done,[]);assert.equal(validateSeason(s),true);
});
test('M8: season rollover settles the previous ledger once and never moves premium or XP into the next season',()=>{
 const state={season:freshSeason(0,0)},events=[];state.season.premium=true;recordSeasonGoal(state.season,'work',300,0,events);let ended=0;
 rotateSeason(state,21*DAY,old=>{ended++;assert.equal(old.premium,true);assert.equal(old.xp,60);});rotateSeason(state,21*DAY,()=>ended++);
 assert.equal(ended,1);assert.equal(state.season.id,'s2');assert.equal(state.season.xp,0);assert.equal(state.season.premium,false);assert.equal(validateSeason(state.season),true);
});
test('M8: a full season is reachable without purchases and claims cannot exceed earned levels',()=>{
 const state={season:freshSeason(0,0)};
 for(let day=0;day<21;day++){rotateSeason(state,day*DAY);for(const q of SEASON.quests)recordSeasonGoal(state.season,q.id,q.target,day*DAY,[]);}
 assert.equal(seasonLevel(state.season),15);assert.equal(state.season.xp,2940);assert.equal(validateSeason(state.season),true);
 state.season.free=[16];assert.equal(validateSeason(state.season),false);
});
