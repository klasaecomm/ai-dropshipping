// Faktyczny stan kampanii, zestawu i reklamy (zatrzymana przez automat nie może wyglądać na aktywną). Przełącznik kampanii w Meta (status) nie mówi, czy reklamy się wyświetlają: automat
// wstrzymuje zestawy, a kampania dalej jest „ACTIVE”; reklamy bywają odrzucone, w sprawdzaniu albo wszystkie wstrzymane; konto bez
// płatności nie wyświetla niczego. Jedna reguła dla listy Kampanie, panelu produktu, kroku „Kampania” i „Wymaga uwagi”: działa tylko
// to, co ma włączoną kampanię, włączony zestaw i choć jedną reklamę, którą Meta może wyświetlać.

export type MetaNodeLike={id:string;status:string;effectiveStatus:string;dailyBudget?:number|null};
export type AdLike=MetaNodeLike&{adSetId:string|null};
export type DeliveryState='active'|'review'|'rejected'|'issues'|'billing'|'no_ads'|'autostop'|'paused'|'waiting'|'account'|'archived';
export type DeliveryTone='good'|'info'|'warn'|'bad'|'neutral';
export type Delivery={state:DeliveryState;label:string;tone:DeliveryTone;
 /** Reklamy mogą się teraz wyświetlać (działa albo Meta je sprawdza). */ running:boolean;
 /** Włączona, a nic się nie wyświetla z powodu, który trzeba usunąć (odrzucone, problem, płatność, brak reklam, konto). */ attention:boolean;
 /** Uzupełnienie etykiety: np. „automat zatrzymał 1 z 2 zestawów”, powód pauzy automatu. */ note:string|null};
export type CampaignDelivery=Delivery&{
 /** Budżet dzienny tego, co faktycznie działa (kampanii albo działających zestawów); 0 — nic nie działa; null — nieznany. */ runningBudget:number|null;
 adSets:Record<string,Delivery>};
/** Zestaw wstrzymany przez automat wyłączania (meta-autostop.ts) i powód z jego ostatniej decyzji. */
export type AutostopMark={paused:boolean;reason?:string|null};

const HIDDEN=new Set(['ARCHIVED','DELETED']);
const LABEL:Record<DeliveryState,[string,string]>={active:['Aktywna','Aktywny'],review:['W sprawdzaniu','W sprawdzaniu'],rejected:['Reklamy odrzucone','Reklamy odrzucone'],
 issues:['Problem w Meta','Problem w Meta'],billing:['Brak płatności w Meta','Brak płatności w Meta'],no_ads:['Bez działających reklam','Bez działających reklam'],
 autostop:['Zatrzymana przez automat','Zatrzymany przez automat'],paused:['Wstrzymana','Wstrzymany'],waiting:['Czeka na start','Czeka na start'],
 account:['Konto Meta nie działa','Konto Meta nie działa'],archived:['Archiwum','Archiwum']};
const TONE:Record<DeliveryState,DeliveryTone>={active:'good',review:'info',rejected:'bad',issues:'bad',billing:'bad',no_ads:'bad',autostop:'warn',paused:'neutral',waiting:'info',account:'bad',archived:'neutral'};
const RUNNING=new Set<DeliveryState>(['active','review']),ATTENTION=new Set<DeliveryState>(['rejected','issues','billing','no_ads','account']);
export function delivery(state:DeliveryState,o:{masc?:boolean;note?:string|null}={}):Delivery{
 return {state,label:LABEL[state][o.masc?1:0],tone:TONE[state],running:RUNNING.has(state),attention:ATTENTION.has(state),note:o.note??null};
}
type AdState='ok'|'review'|'rejected'|'issues'|'billing'|'off';
/** Reklama pod włączonym zestawem włączonej kampanii. Odziedziczona pauza (CAMPAIGN_PAUSED/ADSET_PAUSED) to opóźniony odczyt po
 *  wznowieniu wyżej — reklama włączona przełącznikiem działa. */
function adState(a:AdLike):AdState{
 if(a.status!=='ACTIVE')return 'off';
 switch(a.effectiveStatus){
  case 'DISAPPROVED':return 'rejected';
  case 'PENDING_REVIEW':case 'IN_PROCESS':return 'review';
  case 'WITH_ISSUES':return 'issues';
  case 'PENDING_BILLING_INFO':return 'billing';
  default:return 'ok';
 }
}
const plural=(n:number,forms:[string,string,string])=>`${n} ${n===1?forms[0]:n%10>=2&&n%10<=4&&(n%100<10||n%100>=20)?forms[1]:forms[2]}`;
/** Zestaw: wstrzymany (przez automat albo ręcznie), pod wstrzymaną kampanią, albo włączony — wtedy stan jego reklam. */
export function adSetDelivery(set:MetaNodeLike,ads:AdLike[],o:{campaignOn:boolean;autostop?:AutostopMark|null}):Delivery{
 if(HIDDEN.has(set.status))return delivery('archived',{masc:true});
 if(set.status!=='ACTIVE')return o.autostop?.paused?delivery('autostop',{masc:true,note:o.autostop.reason??null}):delivery('paused',{masc:true});
 if(!o.campaignOn)return delivery('paused',{masc:true,note:'kampania wstrzymana'});
 if(set.effectiveStatus==='WITH_ISSUES')return delivery('issues',{masc:true});
 if(set.effectiveStatus==='PENDING_BILLING_INFO')return delivery('billing',{masc:true});
 const states=ads.filter(a=>!HIDDEN.has(a.status)).map(adState);
 const n=(s:AdState)=>states.filter(x=>x===s).length;
 if(n('ok')){const bad=n('rejected');return delivery('active',{masc:true,note:bad?`${plural(bad,['reklama odrzucona','reklamy odrzucone','reklam odrzuconych'])}`:null});}
 if(n('review'))return delivery('review',{masc:true});
 if(n('billing'))return delivery('billing',{masc:true});
 if(n('issues'))return delivery('issues',{masc:true});
 if(n('rejected'))return delivery('rejected',{masc:true});
 return delivery('no_ads',{masc:true,note:states.length?'wszystkie reklamy wstrzymane':'zestaw bez reklam'});
}
/**
 * Kampania z zestawami i reklamami (z odczytu Meta) i tym, co wie panel: stan konta reklamowego, czy kampania z panelu czeka na
 * pierwsze „Wznów” i które zestawy wstrzymał automat. Kolejność: archiwum → konto → wstrzymana (czeka na start) → problem kampanii
 * → co najmniej jeden działający zestaw → w sprawdzaniu → problem zestawów → wszystkie zestawy wstrzymane (automat albo ręcznie).
 */
export function campaignDelivery(c:MetaNodeLike,adSets:MetaNodeLike[],ads:AdLike[],o:{accountStatus?:string|null;awaitingStart?:boolean;autostop?:Record<string,AutostopMark>}={}):CampaignDelivery{
 const live=adSets.filter(s=>!HIDDEN.has(s.status)),on=c.status==='ACTIVE';
 const sets:Record<string,Delivery>={};
 for(const s of adSets)sets[s.id]=adSetDelivery(s,ads.filter(a=>a.adSetId===s.id),{campaignOn:on,autostop:o.autostop?.[s.id]});
 const done=(d:Delivery,runningBudget:number|null=0):CampaignDelivery=>({...d,runningBudget,adSets:sets});
 if(HIDDEN.has(c.status))return done(delivery('archived'));
 if(!on)return done(o.awaitingStart?delivery('waiting',{note:'utworzona wstrzymana — ruszy po „Wznów”'}):delivery('paused'));
 if(o.accountStatus&&o.accountStatus!=='ACTIVE')return done(delivery('account',{note:`stan konta: ${o.accountStatus}`}));
 if(c.effectiveStatus==='WITH_ISSUES')return done(delivery('issues'));
 if(c.effectiveStatus==='PENDING_BILLING_INFO')return done(delivery('billing'));
 if(!live.length)return done(delivery('no_ads',{note:'kampania bez zestawów reklam'}));
 const of=(st:DeliveryState)=>live.filter(s=>sets[s.id].state===st);
 const running=live.filter(s=>sets[s.id].running);
 // Budżet tego, co działa: kampania (CBO) albo suma działających zestawów; nieznany budżet zestawu — nieznana suma.
 const own=c.dailyBudget??null;
 const budget=(list:MetaNodeLike[])=>own!=null?(list.length?own:0):list.every(s=>s.dailyBudget!=null)?list.reduce((n,s)=>n+(s.dailyBudget??0),0):null;
 const stopped=of('autostop');
 if(of('active').length){
  const problems=live.filter(s=>sets[s.id].attention).length,rejectedAds=live.map(s=>sets[s.id]).filter(d=>d.state==='active'&&d.note).map(d=>d.note);
  const note=[stopped.length&&`automat zatrzymał ${stopped.length} z ${live.length} zestawów`,problems&&`${plural(problems,['zestaw nie działa','zestawy nie działają','zestawów nie działa'])}`,...rejectedAds].filter(Boolean).join(' · ')||null;
  return done(delivery('active',{note}),budget(running));
 }
 if(of('review').length)return done(delivery('review'),budget(running));
 for(const st of ['billing','issues','rejected','no_ads'] as const)if(of(st).length)return done(delivery(st,{note:sets[of(st)[0].id].note}));
 // Wszystkie zestawy wstrzymane: automat (z powodem jego ostatniej pauzy) albo ręcznie.
 if(stopped.length)return done(delivery('autostop',{note:stopped.length<live.length?`automat zatrzymał ${stopped.length} z ${live.length} zestawów, reszta wstrzymana`:sets[stopped[0].id].note}));
 return done(delivery('paused',{note:'wszystkie zestawy wstrzymane'}));
}
