/** FPV/operator smoke balance: same army places, three bots, three slot loadouts, ten layouts each.
 * Provisional numbers, not a claim that PvP balance or physical-device performance is accepted. */
import {catalogue as C} from '../../src/dollair-lab/catalog.js';
import {createBreach,breachAdvance,breachDeploy,breachEmp,breachFpv,deployable,botField,validBreach} from '../../src/dollair-lab/breach.js';
const me={lvl:4,prog:0},lab={dc:2,objs:[{k:'power',L:5},{k:'cool',L:5}]};
const variants=[['emp','emp'],['emp','fpv'],['fpv','fpv']],rows=[];
for(let bot=0;bot<3;bot++)for(const pilot of [false,true])for(const slots of variants){const results=[];
  for(let seed=1;seed<=10;seed++){
    const camp={loader:2,radio:4,scrap:pilot?10:18,...(pilot?{pilot:2}:{})};
    const m=createBreach({id:'sim',offer:'raid-sim',seed,now:0,field:botField(bot,lab,me,true,seed),me,op:{...me,name:'bot'},luck:1,
      raid:{plan:100,revenge:false},troops:{camp,lv:{},spells:slots,emp:1}});
    const cells=[];for(let j=0;j<m.D;j++)for(let i=0;i<m.W;i++)if(deployable(m,i,j))cells.push([i,j]);
    let landed=0;for(const [k,n] of Object.entries(camp))for(let i=0;i<n;i++)breachDeploy(m,k,...cells[(landed++*7)%cells.length]);
    let launches=new Set();
    for(let tick=1;tick<=1800&&!m.done;tick++){
      breachAdvance(m,tick*C.breach.tick*1000);if(m.done)break;
      for(const u of m.u)if(u.fpv)launches.add(u.id);
      if(tick===40||tick===160){const k=slots[tick===40?0:1],core=m.ms.find(o=>o.k==='holo'&&o.down===null),target=core??m.ms.find(o=>o.down===null&&!o.wall);
        if(target)k==='emp'?breachEmp(m,target.i,target.j):breachFpv(m,target.i,target.j);}
    }
    breachAdvance(m,1e9);if(!validBreach(m)||!Number.isFinite(m.res.share))throw Error('invalid simulation result');results.push({...m.res,launches:launches.size});
  }
  const mean=k=>Number((results.reduce((n,r)=>n+r[k],0)/results.length).toFixed(3));
  rows.push({bot:bot+1,army:pilot?'2 operators + mixed':'mixed',slots:slots.join('+'),stars:mean('stars'),lootShare:mean('share'),planesSeen:mean('launches')});
}
console.log(JSON.stringify({layoutsPerCase:10,armyPlaces:36,rows},null,2));
