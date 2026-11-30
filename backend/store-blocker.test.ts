import {expect,it} from 'vitest';
import {storeBlocker} from './store-blocker';
import {blockerNote,firstSentence} from '../shared/store-blocker';
import {orderWebhook,type WebhookEvent} from './commerce-webhook';
import {catalogFulfillment} from './store-runtime';
// Przykładowe teksty blokad, skrócone.
const JASNIAK='order_webhook / source_preference: backend zakłada zamówienia z source_preference=ALLOW_BACKUP i source_id=null zamiast FORCE_SOURCE, mimo poprawnego mapowania. Potrzebna zmiana po stronie backendu: zamówienia produktu z jednym źródłem PRIMARY mają dostawać source_preference=FORCE_SOURCE i source_id=34.';
const WAVIO='order_webhook (odbiór kandydata f07c6a21): commerce_status nie zwraca żadnego pola z wynikiem webhooka dla zweryfikowanego zamówienia (brak np. orders[].webhook / webhook_outcomes).';
const MERILA='Termin dostawy niepotwierdzony dla aktualnego SKU. catalog_product = AliExpress 1005000000500130; red_flags: dostawa do Polski według AliExpress ok. 90 dni.';

it('termin dostawy tylko z komunikatu serwera albo frazy o terminie — „mają dostawać FORCE_SOURCE” to nie termin',()=>{
 expect(storeBlocker({status:'blocked',error:JASNIAK,review_failed:['order_webhook']})).toEqual({kind:'review',checks:['order_webhook']});
 expect(storeBlocker({status:'blocked',error:WAVIO,review_failed:['visual_mobile','order_webhook']})).toEqual({kind:'review',checks:['visual_mobile','order_webhook']});
 expect(storeBlocker({status:'blocked',error:MERILA,review_failed:null})).toEqual({kind:'delivery'});
 expect(storeBlocker({status:'blocked',error:'Dostawa AliExpress do kraju PL trwa do 18 dni, a zasada sklepu to „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”.'})).toEqual({kind:'delivery'});
 expect(storeBlocker({status:'blocked',error:'AliExpress nie podał terminu dostawy do kraju PL — nie da się potwierdzić zasady sklepu.'})).toEqual({kind:'delivery'});
 // Słowa „dostawca”, „dostawać”, „terminal” bez terminu dostawy nie są blokadą terminu.
 for(const error of ['Dostawca AliExpress zwrócił błąd mapowania.','Zamówienia mają dostawać FORCE_SOURCE.','Agent zakończył zadanie: failed (auth)'])
  expect(storeBlocker({status:'blocked',error})).toEqual({kind:'other'});
 expect(storeBlocker({status:'ready',error:MERILA})).toBeNull();
 expect(storeBlocker({status:'failed',error:'Budowa padła'})).toEqual({kind:'other'});
});
it('notka wstrzymanego sklepu: konkretny problem i następny krok na wierzchu, raport agenta poza nią',()=>{
 const review=blockerNote({status:'blocked',error:JASNIAK,blocker:{kind:'review',checks:['order_webhook']},can_resume_review:true});
 expect(review).toEqual({title:'Odbiór nie przeszedł: webhook zamówienia',text:expect.stringContaining('wznów odbiór po lewej')});
 expect(review.text).not.toContain('source_preference');
 expect(blockerNote({status:'blocked',error:WAVIO,blocker:{kind:'review',checks:['visual_mobile','order_webhook']},can_resume_review:false}))
  .toEqual({title:'Odbiór nie przeszedł: wygląd mobile, webhook zamówienia',text:'Opisz poprawkę w „Edytuj”; raport odbioru w szczegółach.'});
 expect(blockerNote({status:'blocked',error:MERILA,blocker:{kind:'delivery'}}).title).toBe('Sklep czeka na potwierdzenie terminu dostawy');
 expect(blockerNote({status:'blocked',error:'Agent zakończył zadanie: failed (auth)',blocker:{kind:'other'}})).toEqual({title:'Budowa wymaga uzupełnienia',text:'Agent zakończył zadanie: failed (auth)'});
 expect(blockerNote({status:'failed',error:'',blocker:{kind:'other'}})).toEqual({title:'Budowa nie powiodła się',text:'Sklep zatrzymany bez opisu przyczyny.'});
 expect(firstSentence('a'.repeat(400))).toHaveLength(160);expect(firstSentence('Pierwsze zdanie. Drugie zdanie.')).toBe('Pierwsze zdanie.');
});
const event=(o:Partial<WebhookEvent>={}):WebhookEvent=>({event_id:'evt_1',type:'checkout.session.completed',livemode:false,processed:true,processed_at:'2026-10-30T10:00:00Z',attempts:1,error:null,
 dead_lettered_at:null,next_retry_at:null,deliveries:[{received_at:'2026-10-30T10:00:00Z',status:'processed',response_status:200}],...o});
it('wynik webhooka zamówienia z trwałych zapisów; brak zdarzenia to not_received, nie sukces ani zmyślony błąd',()=>{
 const paid={status:'paid',event_id:'evt_1',livemode:false,issue_codes:[]};
 expect(orderWebhook([event()],paid)).toMatchObject({outcome:'accepted',event_id:'evt_1',event_type:'checkout.session.completed',livemode:false,events:[{deliveries:1,last_delivery:{status:'processed',response_status:200}}]});
 // Płatność bez przetworzonego zdarzenia, którym ją przyjęto, nie jest dowodem webhooka.
 expect(orderWebhook([],paid).outcome).toBe('not_received');
 expect(orderWebhook([event({processed:false,error:'Stripe Checkout Session retrieval failed (500)',next_retry_at:'2026-10-30T10:05:00Z'})],null)).toMatchObject({outcome:'failed',error:expect.stringContaining('retrieval failed'),retry_at:'2026-10-30T10:05:00Z'});
 expect(orderWebhook([event({processed:false,error:'x',dead_lettered_at:'2026-10-30T12:00:00Z'})],null).outcome).toBe('dead_letter');
 expect(orderWebhook([event({processed:false,deliveries:[]})],null).outcome).toBe('pending');
 expect(orderWebhook([event()],{status:'validation_failed',event_id:'evt_1',livemode:false,issue_codes:['AMOUNT_MISMATCH']})).toMatchObject({outcome:'rejected',issue_codes:['AMOUNT_MISMATCH']});
 expect(orderWebhook([event({type:'checkout.session.expired'})],null).outcome).toBe('ignored');
 expect(orderWebhook([event({type:'charge.refunded'})],null).outcome).toBe('not_received');
});
it('przypięcie realizacji z catalog_product: SKU strony i SKU jej kolorów jako tekst',()=>{
 expect(catalogFulfillment({product_id:1005000000500120,sku_id:'12000000000500110'})).toEqual({mapping:{aliExpressProductId:'1005000000500120',aliExpressSkuId:'12000000000500110'},colours:[]});
 expect(catalogFulfillment({product_id:'100',sku_id:'200',color_options:[{sku_id:'200'},{sku_id:201}]}).colours).toEqual(['200','201']);
});
// Sklep zatrzymany po odbiorze bez winy strony — awaria narzędzi środowiska albo limit odbiorów — dostaje
// „Wznów odbiór” samym nowym odbiorem tej samej wersji, bez Opusa.
it('blokada po odbiorze bez winy strony: notka środowiska albo limitu i „Wznów odbiór” bez poprawek Opusa',()=>{
 expect(storeBlocker({status:'blocked',error:'Sklep wymaga dalszych poprawek po trzech odbiorach',review_failed:['sandbox_payment'],review_environment:true})).toEqual({kind:'review',checks:['sandbox_payment'],environment:true});
 expect(storeBlocker({status:'blocked',error:'Sklep wymaga dalszych poprawek po trzech odbiorach',review_failed:['sandbox_payment'],review_environment:false})).toEqual({kind:'review',checks:['sandbox_payment']});
 const environment=blockerNote({status:'blocked',blocker:{kind:'review',checks:['sandbox_payment'],environment:true},can_resume_review:true,can_repeat_review:true});
 expect(environment).toEqual({title:'Odbiór przerwała awaria środowiska odbioru',text:expect.stringContaining('bez poprawek Opusa')});
 expect(blockerNote({status:'blocked',error:'Sklep wymaga dalszych poprawek po trzech odbiorach',blocker:{kind:'review',checks:['sandbox_payment']},can_resume_review:true,can_repeat_review:true}).title).toBe('Sklep stanął na limicie odbiorów');
 // Zwykły niezaliczony odbiór bez wznowienia — jak dotąd.
 expect(blockerNote({status:'blocked',blocker:{kind:'review',checks:['visual_mobile']},can_resume_review:false}).title).toBe('Odbiór nie przeszedł: wygląd mobile');
});
