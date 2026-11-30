import {describe,it,expect} from 'vitest';
import {canResumeDeliverySetup,deliveryBlock,storeDeliveryCheck} from './store-delivery-confirmation';
import {storePricing,clearRatesCache} from './store-pricing';

const product={product_id:'1005000000500100',sku_id:'12000000000500090'};
const confirmation={...product,country:'PL',confirmed_by:'operator',max_days:14};
describe('termin dostawy konkretnej oferty',()=>{
 it('rozbieżność API zostaje ostrzeżeniem dla potwierdzonej oferty, SKU i kraju',()=>{
  expect(storeDeliveryCheck({max_days:18},product,'PL',confirmation)).toEqual({problem:null,warning:expect.stringContaining('18 dni'),confirmation});
  expect(storeDeliveryCheck(null,product,'PL',confirmation)).toEqual({problem:null,warning:expect.stringContaining('nie podał terminu'),confirmation});
  expect(storeDeliveryCheck({max_days:14},product,'PL',null)).toEqual({problem:null,warning:null,confirmation:null});
 });
 it('termin wybranej oferty przyjmuje się sam, przypięty do jej SKU',()=>{
  // Brak potwierdzenia albo potwierdzenie innej oferty, SKU czy kraju: sklep nie staje — nowe potwierdzenie dla bieżącego SKU.
  for(const [p,proof] of [[{...product,product_id:'1005000000000001'},confirmation],[{...product,sku_id:'12000000000000001'},confirmation],[product,null],[product,{...confirmation,max_days:18}],[product,{...confirmation,country:'DE'}]] as const){
   const r=storeDeliveryCheck({max_days:18},p,'PL',proof);
   expect(r).toMatchObject({problem:null,warning:expect.stringContaining('18 dni'),confirmation:{confirmed_by:'selected_offer',product_id:p.product_id,sku_id:p.sku_id,country:'PL',max_days:14,estimate_max_days:18}});
   expect(r.warning).toContain('klienci widzą „Wysyłka w 1 dzień roboczy, dostawa do 18 dni”');
   // Zapisane przyjęcie obowiązuje przy kolejnej wycenie tej samej oferty.
   expect(storeDeliveryCheck({max_days:18},p,'PL',r.confirmation).confirmation).toBe(r.confirmation);
  }
  // Inny szacunek tej samej oferty: nowe przyjęcie z aktualnym terminem (klient widzi aktualny termin, nie zapisany wcześniej).
  const first=storeDeliveryCheck({max_days:18},product,'PL',null).confirmation;
  expect(storeDeliveryCheck({max_days:21},product,'PL',first).confirmation).toMatchObject({confirmed_by:'selected_offer',estimate_max_days:21});
  // Brak terminu w dniach: bez potwierdzenia operatorki konkretna blokada, także przy dawnym przyjęciu bez terminu.
  for(const proof of [null,{confirmed_by:'selected_offer',...product,country:'PL',max_days:14,estimate_max_days:null}]){
   const r=storeDeliveryCheck(null,product,'PL',proof);
   expect(r.problem).toMatch(/^AliExpress nie podał terminu dostawy do kraju PL w dniach dla wybranej oferty 1005000000500100 \/ SKU 12000000000500090 — sklep nie poda klientom terminu, którego nie zna\./);
   expect(deliveryBlock(r.problem)).toBe(true);
  }
  // Znany termin do 90 dni przechodzi sam, także bez wybranego SKU — bez przypięcia, z ostrzeżeniem.
  expect(storeDeliveryCheck({max_days:18},{product_id:product.product_id},'PL',null)).toEqual({problem:null,warning:expect.stringContaining('trwa do 18 dni'),confirmation:null});
  // Ponad 90 dni: konkretna blokada terminu (deliveryBlock), bez SKU też; potwierdzenie operatorki zostaje jej decyzją.
  for(const p of [product,{product_id:product.product_id}]){
   const r=storeDeliveryCheck({max_days:95},p,'PL',null);
   expect(r.problem).toBe('Dostawa AliExpress do kraju PL trwa do 95 dni, a sklep przyjmuje dostawę najdłużej do 90 dni. Wybierz ofertę z dostawą do 90 dni.');
   expect(deliveryBlock(r.problem)).toBe(true);
  }
  expect(storeDeliveryCheck({max_days:95},product,'PL',confirmation)).toMatchObject({problem:null,confirmation});
  // Termin do 90 dni włącznie: przyjęty z wybraną ofertą.
  expect(storeDeliveryCheck({max_days:90},product,'PL',null)).toMatchObject({problem:null,confirmation:{confirmed_by:'selected_offer',estimate_max_days:90}});
 });
 it('potwierdzenie terminu nie pozwala wymyślić nieznanego kosztu przesyłki',async()=>{
  clearRatesCache();
  await expect(storePricing({...product,price:18.17,currency:'USD'})).rejects.toThrow('Nieznany łączny koszt');
 });
 it('wznawia tylko zatrzymane przygotowanie sprzedaży z gotowym wyglądem i bez bieżącego kroku',()=>{
  const row={build_mode:'full',status:'blocked',sale_stage:'setup',design_completed_at:'2026-10-21',candidate_hash:'abc',error:'Dostawa AliExpress do kraju PL trwa do 18 dni, a zasada sklepu to do 14 dni'};
  expect(canResumeDeliverySetup(row)).toBe(true);
  for(const change of [{status:'repairing'},{sale_stage:'sale'},{execution_state:'running'},{execution_state:'uncertain'},{execution_state:'processed'},{published_hash:'live'},{edit_mode:'visual'},{translation_of:'id'},{error:'Przerwano na prośbę operatorki'},{design_completed_at:null}])expect(canResumeDeliverySetup({...row,...change})).toBe(false);
 });
});
