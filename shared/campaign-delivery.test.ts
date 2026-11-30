import {describe,expect,it} from 'vitest';
import {campaignDelivery,adSetDelivery} from './campaign-delivery';
// Faktyczny stan kampanii na kształtach odpowiedzi exchange.
const C=(status='ACTIVE',effectiveStatus=status,dailyBudget:number|null=null)=>({id:'52000000000002',status,effectiveStatus,dailyBudget});
const S=(id:string,status='ACTIVE',effectiveStatus=status,dailyBudget:number|null=5000)=>({id,status,effectiveStatus,dailyBudget});
const A=(adSetId:string,status='ACTIVE',effectiveStatus=status)=>({id:`9${adSetId}${Math.random().toString().slice(2,8)}`,adSetId,status,effectiveStatus});
const auto={'1':{paused:true,reason:'ROAS 0,50 poniżej progu 3,00 po wydaniu 60,00 zł (≥ 3× ceny).'}};

describe('faktyczny stan kampanii',()=>{
 it('kampania włączona, jedyny zestaw wstrzymał automat — „Zatrzymana przez automat” z powodem, nic nie działa, budżet 0',()=>{
  const d=campaignDelivery(C(),[S('1','PAUSED')],[A('1','ACTIVE','ADSET_PAUSED'),A('1','ACTIVE','ADSET_PAUSED')],{autostop:auto});
  expect(d).toMatchObject({state:'autostop',label:'Zatrzymana przez automat',tone:'warn',running:false,attention:false,runningBudget:0,note:auto['1'].reason});
  expect(d.adSets['1']).toMatchObject({state:'autostop',label:'Zatrzymany przez automat'});
 });
 it('jeden z dwóch zestawów zatrzymany przez automat — kampania działa, z uzupełnieniem i budżetem tylko działającego zestawu',()=>{
  const d=campaignDelivery(C(),[S('1','PAUSED'),S('2','ACTIVE','ACTIVE',3000)],[A('1','ACTIVE','ADSET_PAUSED'),A('2')],{autostop:auto});
  expect(d).toMatchObject({state:'active',label:'Aktywna',running:true,runningBudget:3000,note:'automat zatrzymał 1 z 2 zestawów'});
 });
 it('wszystkie zestawy wstrzymane ręcznie — „Wstrzymana”, nie „Aktywna”',()=>{
  expect(campaignDelivery(C(),[S('1','PAUSED')],[A('1','ACTIVE','ADSET_PAUSED')])).toMatchObject({state:'paused',label:'Wstrzymana',running:false,note:'wszystkie zestawy wstrzymane'});
 });
 it('kampania z panelu utworzona wstrzymana czeka na start; wstrzymana po starcie — „Wstrzymana”; zarchiwizowana — archiwum',()=>{
  expect(campaignDelivery(C('PAUSED'),[S('1','PAUSED')],[A('1','PAUSED')],{awaitingStart:true})).toMatchObject({state:'waiting',label:'Czeka na start',running:false});
  expect(campaignDelivery(C('PAUSED'),[S('1','ACTIVE','CAMPAIGN_PAUSED')],[A('1','ACTIVE','CAMPAIGN_PAUSED')])).toMatchObject({state:'paused',running:false});
  expect(campaignDelivery(C('ARCHIVED'),[],[])).toMatchObject({state:'archived',label:'Archiwum'});
 });
 it('reklamy: odrzucone, w sprawdzaniu, wszystkie wstrzymane, część odrzucona',()=>{
  expect(campaignDelivery(C(),[S('1')],[A('1','ACTIVE','DISAPPROVED')])).toMatchObject({state:'rejected',label:'Reklamy odrzucone',attention:true,running:false});
  expect(campaignDelivery(C(),[S('1')],[A('1','ACTIVE','PENDING_REVIEW'),A('1','ACTIVE','DISAPPROVED')])).toMatchObject({state:'review',running:true});
  expect(campaignDelivery(C(),[S('1')],[A('1','PAUSED')])).toMatchObject({state:'no_ads',label:'Bez działających reklam',attention:true,note:'wszystkie reklamy wstrzymane'});
  expect(campaignDelivery(C(),[S('1')],[A('1'),A('1','ACTIVE','DISAPPROVED')])).toMatchObject({state:'active',note:'1 reklama odrzucona'});
  expect(campaignDelivery(C(),[],[])).toMatchObject({state:'no_ads',note:'kampania bez zestawów reklam'});
 });
 it('problem kampanii, płatność i konto Meta wyłączają wyświetlanie — wymaga uwagi',()=>{
  expect(campaignDelivery(C('ACTIVE','WITH_ISSUES'),[S('1')],[A('1')])).toMatchObject({state:'issues',attention:true,running:false});
  expect(campaignDelivery(C(),[S('1')],[A('1','ACTIVE','PENDING_BILLING_INFO')])).toMatchObject({state:'billing',attention:true});
  expect(campaignDelivery(C(),[S('1')],[A('1')],{accountStatus:'ERROR'})).toMatchObject({state:'account',label:'Konto Meta nie działa',attention:true});
  // Konto bez odczytu (null) to brak wiedzy, nie problem.
  expect(campaignDelivery(C(),[S('1')],[A('1')],{accountStatus:null})).toMatchObject({state:'active'});
 });
 it('opóźniony odczyt po wznowieniu (reklama z odziedziczoną pauzą pod włączonym zestawem) liczy się jako działająca',()=>{
  expect(campaignDelivery(C(),[S('1')],[A('1','ACTIVE','ADSET_PAUSED')])).toMatchObject({state:'active',running:true});
 });
 it('budżet kampanii (CBO) liczy się tylko, gdy coś działa; zestaw pod wstrzymaną kampanią jest wstrzymany',()=>{
  expect(campaignDelivery(C('ACTIVE','ACTIVE',8000),[S('1')],[A('1')]).runningBudget).toBe(8000);
  expect(campaignDelivery(C('ACTIVE','ACTIVE',8000),[S('1','PAUSED')],[A('1','ACTIVE','ADSET_PAUSED')],{autostop:auto}).runningBudget).toBe(0);
  expect(adSetDelivery(S('1'),[A('1')],{campaignOn:false})).toMatchObject({state:'paused',label:'Wstrzymany',note:'kampania wstrzymana'});
 });
});
