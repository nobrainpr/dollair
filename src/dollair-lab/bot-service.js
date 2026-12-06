/** M10: real-time, manually renewed Beep care. Saves without care are lifetime owners. */
export const BOT_SERVICE=Object.freeze({dayMs:86400000,includedDays:7});
export const BOT_CARE=Object.freeze([
 Object.freeze({id:'bot-care-7d',n:'Beep service · 7 days',p:299,careDays:7}),
 Object.freeze({id:'bot-care-21d',n:'Beep service · 21 days',p:999,careDays:21})
]);
export function validBotCare(bot){return bot?.care===undefined||!!(bot.care&&typeof bot.care==='object'&&Number.isSafeInteger(bot.care.until)&&bot.care.until>=0);}
export function botServiceStatus(s,now=s.lastAt){
 const owned=!!s.bot,lifetime=owned&&s.bot.care===undefined,until=owned&&!lifetime?s.bot.care.until:null;
 const active=owned&&(lifetime||now<until);
 return {owned,lifetime,until,active,expired:owned&&!active,remainingMs:active&&!lifetime?Math.max(0,until-now):0,running:active&&s.bot.on};
}
export function syncBotService(s,now,events){
 if(s.bot?.on&&botServiceStatus(s,now).expired){s.bot.on=false;events?.push({type:'bot.service.expired',until:s.bot.care.until});}
}
