'use strict';
// Extracted unchanged from existing account grouping, not an eligibility determination.
function bankTypeOrder163(s){
 const priority=['Cash','Margin','TFSA','RRSP','Spousal RRSP','FHSA','RESP','RDSP','RRIF','LIRA','LIF','Chequing','Savings','Business','Credit Card','Loan','Line of Credit','Mortgage','Fiat wallet','Spot','Futures','Forex','CFD','Corporate','Joint','Custody','Тарифы','Тип'];
 let p=priority.findIndex(x=>s.startsWith(x+' ·')||s===x||s.startsWith(x+' '));if(p<0)p=priority.length;return p;
}
function bankNavigationType164(type){return String(type).replace(/^(?:Cash|Chequing|Checking|Fiat wallet) · /i,'Chequing (Cash) · ')}
function accountTradeClass178(entry){
 const t=String(entry.type||'').split(' · ')[0].trim().toLowerCase();
 if(entry.reference)return 'reference';
 if(entry.group==='Банки')return 'bank';
 if(/^(options|опционы)$/.test(t))return 'options';
 if(/^(cash|tfsa|rrsp|spousal rrsp|fhsa|resp|rdsp|rrif|lira|lif|lrif|prif|rlif|rlsp|rpp|dpsp|prpp|fixed income)$/.test(t))return 'long_securities';
 if(/^(spot|fiat wallet)$/.test(t))return t==='spot'?'spot':'nontrade';
 if(/^(custody \/ wallet|staking|das pro|das web|business payment|chequing|savings)$/.test(t))return 'nontrade';
 if(/^(margin|portfolio margin)$/.test(t))return entry.group==='Биржи'?'crypto_margin':'securities_margin';
 if(/^(crypto margin)$/.test(t))return 'crypto_margin';
 if(/^(futures|crypto futures|perpetual|perpetuals)$/.test(t))return 'futures';
 if(/^(forex|cfd|forex \/ cfd)$/.test(t))return 'fx';
 return 'unknown';
}
function accountMarkets178(entry,side){
 const c=accountTradeClass178(entry),stocks=['ca_stk','us_stk','eu_stk'];
 if(c==='long_securities')return side==='long'?stocks:[];
 if(c==='spot')return side==='long'?['crypto_spot']:[];
 if(c==='securities_margin')return stocks;
 if(c==='crypto_margin')return ['crypto_spot'];
 if(c==='futures')return ['crypto_fut']; // only futures market currently in tariff schema
 if(c==='fx')return ['fx'];
 return [];
}
function accountDirection177(entry,side){
 const c=accountTradeClass178(entry),markets=accountMarkets178(entry,side);
 if(!markets.length)return 'excluded';
 // Canadian catalogue: Kraken explicitly denies margin to Canadian residents; residence remains a distinct gate.
 if(entry.pid==='p036'&&c==='crypto_margin')return 'restricted';
 if(entry.verifiedDirections177?.includes(side)&&entry.verifiedMarkets178?.[side]?.some(m=>markets.includes(m)))return 'verified';
 return 'candidate';
}

// Canonical public candidate projection; never carry local selections, balances or identities.
function projectAccountGroups(entries, mode='account'){
 if(!Array.isArray(entries)||!['account','direction'].includes(mode))throw Error('invalid grouping input');
 const seen=new Set();
 const safe=entries.map(r=>{
  if(!r||typeof r.id!=='string'||!r.id||seen.has(r.id)||typeof r.type!=='string'||!r.type||typeof r.pid!=='string'||!r.pid||!['Брокеры','Биржи','Банки'].includes(r.group))throw Error('invalid or duplicate public product id');
  seen.add(r.id);
  return {id:r.id,pid:r.pid,group:r.group,type:r.type,reference:r.reference===true,verifiedDirections177:Array.isArray(r.verifiedDirections177)?r.verifiedDirections177.filter(x=>x==='long'||x==='short'):[],verifiedMarkets178:{long:Array.isArray(r.verifiedMarkets178?.long)?r.verifiedMarkets178.long:[],short:Array.isArray(r.verifiedMarkets178?.short)?r.verifiedMarkets178.short:[]}};
 });
 const make=(rows)=>{
  const groups=new Map();
  for(const r of rows){
   const type=bankNavigationType164(r.type);
   if(!groups.has(type))groups.set(type,new Map());
   const byCategory=groups.get(type);
   if(!byCategory.has(r.group))byCategory.set(r.group,new Map());
   const orgs=byCategory.get(r.group);
   if(!orgs.has(r.pid))orgs.set(r.pid,[]);
   orgs.get(r.pid).push(r.id);
  }
  const order=t=>bankTypeOrder163(t.replace(/^Chequing \(Cash\) · /,'Cash · '));
  const currency=t=>t.endsWith(' · CAD')?0:t.endsWith(' · USD')?1:t.endsWith('вал. ?')?3:2;
  return [...groups].sort(([a],[b])=>order(a)-order(b)||currency(a)-currency(b)||a.localeCompare(b)).map(([type,cats])=>({type,categories:['Брокеры','Биржи','Банки'].filter(k=>cats.has(k)).map(category=>({category,organizations:[...cats.get(category)].map(([providerId,productIds])=>({providerId,productIds}))}))}));
 };
 if(mode==='account')return {mode,groups:make(safe)};
 const branches=[];
 for(const side of ['long','short']){
  const rows=safe.filter(r=>['verified','candidate'].includes(accountDirection177(r,side)));
  if(rows.length)branches.push({direction:side,groups:make(rows),capability:rows.map(r=>({productId:r.id,status:accountDirection177(r,side),markets:accountMarkets178(r,side)}))});
 }
 for(const [key,filter] of [['options',r=>accountTradeClass178(r)==='options'],['bank',r=>accountTradeClass178(r)==='bank'],['nontrade',r=>accountTradeClass178(r)==='nontrade'],['unknown',r=>accountTradeClass178(r)==='unknown'],['restricted',r=>['long','short'].some(s=>accountDirection177(r,s)==='restricted')],['reference',r=>accountTradeClass178(r)==='reference']]){
  const rows=safe.filter(filter);if(rows.length)branches.push({direction:key,groups:make(rows)});
 }
 return {mode,branches};
}
module.exports={projectAccountGroups,accountTradeClass178,accountMarkets178,accountDirection177,bankNavigationType164,bankTypeOrder163};
