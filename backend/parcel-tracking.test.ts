import {afterEach,describe,expect,it,vi} from 'vitest';
import {carrierName,eventDate,mailFacts,parcelHistory,parcelState,phraseKey,relayAddress,relayOrder,ruleMilestone,supplierEvents,trackingOrder,trackingToken,trackingUrl,verbatim} from './parcel-tracking';
// Historia paczki, która przeszła całą drogę (doręczona przez Pocztę Polską) — odpowiedź śledzenia z BFF
// w kształcie z aliexpress_raw_tracking.
const BUBLO={trackingNumber:'AP00000000000001',statusDescription:'Package delivered',rawResponse:JSON.stringify({official_website:'https://www.poczta-polska.pl/',result_success:true,details:[
 {event_desc:'Package delivered',address:'',event_date:'2026-10-06 18:18:24'},{event_desc:'Out for delivery',address:'',event_date:'2026-10-06 12:25:09'},
 {event_desc:'Arrived at local delivery center',address:'',event_date:'2026-10-06 12:13:53'},{event_desc:'Received by local  delivery company',address:'',event_date:'2026-10-03 17:00:37'},
 {event_desc:'Leaving customs',address:'',event_date:'2026-10-02 03:49:06'},{event_desc:'Import customs clearance complete',address:'',event_date:'2026-10-01 04:36:14'},
 {event_desc:'Import clearance start',address:'',event_date:'2026-10-01 04:20:18'},{event_desc:'Arrived at customs',address:'',event_date:'2026-10-01 04:20:03'},
 {event_desc:'Arrived at linehual office',address:'',event_date:'2026-09-30 21:07:00'},{event_desc:'Left from departure country/region',address:'',event_date:'2026-09-30 05:52:00'},
 {event_desc:'Leaving from departure country/region',address:'',event_date:'2026-09-29 23:45:00'},{event_desc:'Export clearance success',address:'',event_date:'2026-09-29 14:39:00'},
 {event_desc:'Export customs clearance started',address:'',event_date:'2026-09-29 14:35:00'},{event_desc:'Arrived at departure transport hub',address:'东莞市 ',event_date:'2026-09-29 08:47:40'},
 {event_desc:'Outbound in sorting center',address:'Mayong Town ',event_date:'2026-09-29 03:42:08'},{event_desc:'Inbound in sorting center',address:'Mayong Town ',event_date:'2026-09-29 02:16:26'},
 {event_desc:'Leave the warehouse',address:'',event_date:'2026-09-29 02:11:15'},{event_desc:'Package finished',address:'',event_date:'2026-09-29 02:11:13'},
 {event_desc:'Order received successfully',address:'',event_date:'2026-09-28 23:49:40'}]})};
afterEach(()=>vi.unstubAllEnvs());

describe('wpisy śledzenia dostawcy',()=>{
 it('czyta całą historię AliExpress z przewoźnikiem ostatniej mili z białej listy',()=>{
  const {events,carrier}=supplierEvents(BUBLO);
  expect(events).toHaveLength(19);expect(carrier).toBe('Poczta Polska');
  expect(events.find(e=>e.text==='Arrived at departure transport hub')).toMatchObject({location:'东莞市'});
  expect(events.find(e=>e.text.startsWith('Received by local'))!.text).toBe('Received by local delivery company');
 });
 it('każdy wpis tej paczki ma etap z reguł — bez pytania AI — i etapy idą we właściwej kolejności',()=>{
  const want:Record<string,string>={'Order received successfully':'info','Package finished':'shipped','Leave the warehouse':'shipped','Inbound in sorting center':'shipped','Outbound in sorting center':'shipped',
   'Arrived at departure transport hub':'shipped','Export customs clearance started':'in_transit','Export clearance success':'in_transit','Leaving from departure country/region':'in_transit',
   'Left from departure country/region':'in_transit','Arrived at linehual office':'in_transit','Arrived at customs':'in_transit','Import clearance start':'in_transit',
   'Import customs clearance complete':'in_country','Leaving customs':'in_country','Received by local delivery company':'in_country','Arrived at local delivery center':'in_country',
   'Out for delivery':'out_for_delivery','Package delivered':'delivered'};
  for(const e of supplierEvents(BUBLO).events)expect(ruleMilestone(e.text),e.text).toBe(want[e.text]);
 });
 it('problemy i odbiór w punkcie wygrywają z „delivered” w tym samym zdaniu; nieznany zwrot zostaje dla AI',()=>{
  expect(ruleMilestone('Delivered to pick-up point')).toBe('pickup_ready');
  expect(ruleMilestone('Failed delivery attempt - recipient not at home')).toBe('delivery_failed');
  expect(ruleMilestone('Returned to sender')).toBe('returning');
  expect(ruleMilestone('Export customs clearance complete')).toBe('in_transit');
  expect(ruleMilestone('Przesyłka awizowana w placówce pocztowej')).toBeNull();
  expect(phraseKey('Arrived at  Sorting Center 12')).toBe(phraseKey('arrived at sorting center 7'));
 });
 it('daty bez strefy to czas chiński; liczby i ISO bez zmian',()=>{
  expect(eventDate('2026-10-06 18:18:24')!.toISOString()).toBe('2026-10-06T10:18:24.000Z');
  expect(eventDate(1791712704)!.toISOString()).toBe(new Date(1791712704000).toISOString());
  expect(eventDate('2026-10-06T18:18:24Z')!.toISOString()).toBe('2026-10-06T18:18:24.000Z');
  expect(eventDate('jutro')).toBeNull();
 });
 it('pośrednik z Chin nie ma nazwy dla klienta, przewoźnik lokalny ma',()=>{
  for(const hidden of ['Cainiao','https://global.cainiao.com','AliExpress Standard Shipping','4PX','YunExpress'])expect(carrierName(hidden),hidden).toBeNull();
  expect(carrierName('https://inpost.pl')).toBe('InPost');expect(carrierName('DPD Polska')).toBe('DPD');expect(carrierName('nieznana firma')).toBeNull();
 });
});

describe('stan i historia paczki',()=>{
 const rows=supplierEvents(BUBLO).events.map(e=>({milestone:ruleMilestone(e.text),event_at:e.at}));
 it('postęp to najwyższy etap; historia dla klienta to każdy etap raz, najnowszy na górze',()=>{
  expect(parcelState(rows)).toMatchObject({milestone:'delivered',problem:null});
  const history=parcelHistory(rows);
  expect(history.map(h=>h.milestone)).toEqual(['delivered','out_for_delivery','in_country','in_transit','shipped']);
  expect(history[2].at.toISOString()).toBe(eventDate('2026-10-01 04:36:14')!.toISOString());
 });
 it('spóźniony wpis „w drodze” nie cofa paczki; problem liczy się tylko jako ostatni wpis przed doręczeniem',()=>{
  const at=(d:string)=>new Date(d);
  expect(parcelState([{milestone:'in_country',event_at:at('2026-10-02')},{milestone:'in_transit',event_at:at('2026-10-03')}]).milestone).toBe('in_country');
  expect(parcelState([{milestone:'out_for_delivery',event_at:at('2026-10-05')},{milestone:'delivery_failed',event_at:at('2026-10-05T15:00Z')}])).toMatchObject({milestone:'out_for_delivery',problem:'delivery_failed'});
  const later=[{milestone:'delivery_failed' as const,event_at:at('2026-10-05')},{milestone:'pickup_ready' as const,event_at:at('2026-10-06'),detail:{pickup:{code:'123456'}}}];
  expect(parcelState(later)).toMatchObject({milestone:'pickup_ready',problem:null,pickup:{code:'123456'}});
 });
});

describe('maile przewoźnika — model tylko przepisuje',()=>{
 const mail='InPost: Twoja paczka czeka w Paczkomacie GDA12M, ul. Długa 1, Gdańsk. Kod odbioru: 482913. Odbierz do 12.11.2026.';
 it('kod i punkt muszą dosłownie występować w treści; zmyślony kod wypada',()=>{
  expect(mailFacts({about_parcel:true,milestone:'pickup_ready',carrier:'InPost',pickup_code:'482913',pickup_point:'Paczkomacie GDA12M, ul. Długa 1, Gdańsk',pickup_until:'12.11.2026'},mail))
   .toEqual({about_parcel:true,milestone:'pickup_ready',carrier:'InPost',pickup:{point:'Paczkomat GDA12M, ul. Długa 1, Gdańsk',code:'482913',until:'12.11.2026'}});
  expect(mailFacts({about_parcel:true,milestone:'pickup_ready',carrier:'InPost',pickup_point:'w Paczkomacie GDA12M',pickup_code:null,pickup_until:null},mail).pickup).toEqual({point:'Paczkomat GDA12M'});
  expect(mailFacts({about_parcel:true,milestone:'pickup_ready',carrier:'DPD',pickup_point:'Punkcie Pickup Żabka, ul. Długa 1',pickup_code:null,pickup_until:null},'Paczka czeka w Punkcie Pickup Żabka, ul. Długa 1').pickup).toEqual({point:'Punkt Pickup Żabka, ul. Długa 1'});
  expect(mailFacts({about_parcel:true,milestone:'pickup_ready',carrier:'Cainiao',pickup_code:'999999',pickup_point:null,pickup_until:null},mail)).toEqual({about_parcel:true,milestone:'pickup_ready',carrier:null,pickup:null});
  expect(mailFacts({about_parcel:true,milestone:'teleport',carrier:null},mail).milestone).toBeNull();
  expect(verbatim('kod  odbioru: 482913',mail,40)).toBe('kod odbioru: 482913');
 });
});

describe('adres przekazania i strona śledzenia',()=>{
 const order='d1000006-0000-4000-b000-000000000006';
 it('adres przekazania prowadzi z powrotem do zamówienia i domeny sklepu',()=>{
  const address=relayAddress(order,'GetWandrell.example');
  expect(address).toBe('paczka-d100000600004000b000000000000006@getwandrell.example');
  expect(relayOrder(address)).toEqual({orderId:order,domain:'getwandrell.example'});
  expect(relayOrder('kontakt@getwandrell.example')).toBeNull();expect(relayOrder('paczka-zly@getwandrell.example')).toBeNull();
 });
 it('token strony śledzenia wskazuje tylko swoje zamówienie; przerobiony albo bez klucza — nic',()=>{
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY','builder-service-key-at-least-32-characters-long');
  const token=trackingToken(order);expect(token).toMatch(/^[A-Za-z0-9_-]{44}$/);expect(trackingOrder(token)).toBe(order);
  const other=trackingToken('d1000007-0000-4000-8000-000000000007');
  expect(trackingOrder(other.slice(0,22)+token.slice(22))).toBeNull();expect(trackingOrder(token.slice(0,-1)+(token.endsWith('A')?'B':'A'))).toBeNull();
  expect(trackingUrl('https://getwandrell.example/de-de/',order)).toBe(`https://getwandrell.example/de-de/track/${token}`);
  expect(trackingUrl('https://getwandrell.example',order)).toBe(`https://getwandrell.example/track/${token}`);
  expect(trackingUrl(null,order)).toBeNull();
  vi.stubEnv('STORE_BUILDER_SERVICE_KEY','');expect(trackingOrder(token)).toBeNull();expect(trackingUrl('https://getwandrell.example',order)).toBeNull();
 });
});
