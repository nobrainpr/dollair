/* Conservative persistent budget; documented daily dedup is a forecast, never a spend allowance. */
import {createHash} from 'node:crypto';
import {X_PRICES,xError} from './x-client.mjs';
export function createCostLedger({db,dailyMicroUsd,now=Date.now,log=()=>{}}){
  if(!Number.isSafeInteger(dailyMicroUsd)||dailyMicroUsd<0)throw Error('Invalid Early Access daily budget.');
  db.exec('CREATE TABLE IF NOT EXISTS ea_x_budget(day TEXT PRIMARY KEY,used INTEGER NOT NULL,held INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ea_x_calls(id INTEGER PRIMARY KEY,day TEXT NOT NULL,endpoint TEXT NOT NULL,reserved INTEGER NOT NULL,objects INTEGER,estimated INTEGER,forecast INTEGER,status INTEGER,created INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ea_x_seen(day TEXT NOT NULL,kind TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(day,kind,digest));');
  const transaction=fn=>{db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}};
  return {
    start({endpoint,maxMicroUsd}){
      const day=new Date(now()).toISOString().slice(0,10);
      return transaction(()=>{
        db.prepare('INSERT OR IGNORE INTO ea_x_budget VALUES(?,0,0)').run(day);
        const budget=db.prepare('SELECT used,held FROM ea_x_budget WHERE day=?').get(day);
        if(dailyMicroUsd===0||budget.used+budget.held>=dailyMicroUsd||budget.used+budget.held+maxMicroUsd>dailyMicroUsd)throw xError('CHECKS_PAUSED','Checks are temporarily unavailable. Please try again later.');
        db.prepare('UPDATE ea_x_budget SET held=held+? WHERE day=?').run(maxMicroUsd,day);
        return Number(db.prepare('INSERT INTO ea_x_calls(day,endpoint,reserved,created) VALUES(?,?,?,?)').run(day,endpoint,maxMicroUsd,now()).lastInsertRowid);
      });
    },
    finish(receipt,{endpoint,resources,httpStatus,uncertain}){
      let entry;
      transaction(()=>{
        const call=db.prepare('SELECT * FROM ea_x_calls WHERE id=? AND estimated IS NULL').get(receipt);
        if(!call)return;
        let gross=0,forecast=0;
        for(const resource of resources){
          const price=X_PRICES[resource.kind]||10000;gross+=price;
          const digest=createHash('sha256').update(resource.id).digest('hex');
          if(db.prepare('INSERT OR IGNORE INTO ea_x_seen VALUES(?,?,?)').run(call.day,resource.kind,digest).changes)forecast+=price;
        }
        if(uncertain){gross=Math.max(gross,call.reserved);forecast=gross;}
        db.prepare('UPDATE ea_x_budget SET used=used+?,held=held-? WHERE day=?').run(gross,call.reserved,call.day);
        db.prepare('UPDATE ea_x_calls SET objects=?,estimated=?,forecast=?,status=? WHERE id=?').run(resources.length,gross,forecast,httpStatus,receipt);
        entry={event:'early.x.request',endpoint,objects:resources.length,estimatedMicroUsd:gross,deduplicatedForecastMicroUsd:forecast,httpStatus,uncertain};
      });
      if(entry)try{log(entry);}catch{}
    }
  };
}
