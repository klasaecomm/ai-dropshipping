import {z} from 'zod';
import {baza} from './db';
import {CommerceError,UUID} from './commerce-stripe';
// Anonimowa ścieżka klienta w sklepie bez cookies: kroki w koszyku liczą się także u tych, którzy wybrali „Tylko niezbędne”
// (bez tego nie widzi ich ani panel, ani Meta).
// Skrypt na każdej stronie HTML opublikowanego sklepu, niezależnie od zgody: bez cookies, bez localStorage (poza odczytem samego
// wyboru zgody), bez IP i bez pełnej przeglądarki w bazie. Identyfikator wizyty to losowy numer jednego wczytania strony, trzymany
// tylko w pamięci karty — nie łączy wizyt, urządzeń ani osób. Serwer zapisuje krok, czas od wejścia i klasę urządzenia (iPhone /
// Android / komputer, aplikacja Facebook / Instagram / przeglądarka, główna wersja systemu). Nic z tego nie idzie do Meta.
type Row=Record<string,any>;
export const FUNNEL_STEPS=['view','ready','scroll','consent','add','cart_open','checkout_click','checkout_error','checkout_start','checkout_ok','checkout_fail','leave','error'] as const;
type Step=typeof FUNNEL_STEPS[number];
const Detail=z.record(z.string().max(20),z.union([z.string().max(160),z.number().finite(),z.boolean(),z.null()])).refine(d=>Object.keys(d).length<=8);
const Body=z.object({v:z.string().regex(/^[a-z0-9]{8,24}$/),ev:z.array(z.tuple([z.enum(FUNNEL_STEPS),z.number().int().min(0).max(86_400_000),Detail.nullable()])).min(1).max(40)}).strict();
const MAX_PER_VISIT=250,KEEP_DAYS=120;

/** Klasa urządzenia z nagłówka przeglądarki — w bazie tylko ona, nigdy pełny napis. */
export function deviceClass(ua:string){
 const device=/iPad/.test(ua)?'ipad':/iPhone|iPod/.test(ua)?'iphone':/Android/.test(ua)?'android':/Windows|Macintosh|X11|CrOS|Linux/.test(ua)?'desktop':'other';
 const app=/Instagram/.test(ua)?'instagram':/FBAN|FBAV|FB_IAB|FBIOS|FB4A/.test(ua)?'facebook':/Messenger/.test(ua)?'messenger':'browser';
 const ios=/OS (\d+)_\d+/.exec(ua),android=/Android (\d+)/.exec(ua),os=device==='iphone'||device==='ipad'?(ios?`iOS ${ios[1]}`:'iOS'):device==='android'?(android?`Android ${android[1]}`:'Android'):
  /Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'macOS':/CrOS/.test(ua)?'ChromeOS':/Linux|X11/.test(ua)?'Linux':'inne';
 return {device,app,os};
}
// Prosty limit na proces: jedna strona to kilkanaście żądań, więc 120 na minutę z jednego adresu wystarcza ludziom, a nie botom.
const seen=new Map<string,{n:number;until:number}>();
function allow(key:string,now=Date.now()){
 const s=seen.get(key);if(!s||s.until<now){seen.set(key,{n:1,until:now+60_000});if(seen.size>20_000)for(const [k,v] of seen)if(v.until<now)seen.delete(k);return true;}
 return ++s.n<=120;
}
async function boundedText(req:Request,max=16_000){
 const r=req.body?.getReader();if(!r)return '';let size=0;const parts:Uint8Array[]=[];
 for(;;){const {done,value}=await r.read();if(done)break;size+=value.length;if(size>max){await r.cancel();throw Error('too large');}parts.push(value);}
 return Buffer.concat(parts).toString('utf8');
}
/** POST <sklep>/__stats — opublikowany sklep na swojej domenie; odpowiedź zawsze bez treści (sendBeacon nie czyta odpowiedzi). */
export async function storeStatsRoute(req:Request,o:{buildId:string;marketId:string|null}):Promise<Response>{
 const respond=(status:number)=>new Response(null,{status,headers:{'cache-control':'no-store'}});
 if(req.method!=='POST')return respond(405);
 const ip=(req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')||'?').split(',')[0].trim().slice(0,100);
 if(!allow(ip))return respond(429);
 let body:z.infer<typeof Body>;
 try{const parsed=Body.safeParse(JSON.parse(await boundedText(req)));if(!parsed.success)return respond(400);body=parsed.data;}catch{return respond(400);}
 const ua=(req.headers.get('user-agent')??'').slice(0,500);
 // Roboty (podgląd linków, sprawdzanie reklam) nie są klientami.
 if(!ua||/bot|crawl|spider|facebookexternalhit|HeadlessChrome|Lighthouse|store-test/i.test(ua))return respond(204);
 const {device,app,os}=deviceClass(ua);
 const known=(await baza().query('SELECT count(*)::int AS n FROM store_funnel_events WHERE build_id=$1 AND visit=$2',[o.buildId,body.v])).rows[0].n;
 const events=body.ev.slice(0,Math.max(0,MAX_PER_VISIT-known));
 if(!events.length)return respond(204);
 await baza().query(`INSERT INTO store_funnel_events(build_id,market_id,visit,step,ms,detail,device,app,os)
  SELECT $1,$2,$3,e->>0,(e->>1)::int,CASE WHEN jsonb_typeof(e->2)='object' THEN e->2 END,$5,$6,$7 FROM jsonb_array_elements($4::jsonb) e`,
  [o.buildId,o.marketId,body.v,JSON.stringify(events),device,app,os]);
 if(Math.random()<0.002)void baza().query(`DELETE FROM store_funnel_events WHERE at<now()-interval '${KEEP_DAYS} days'`).catch(()=>{});
 return respond(202);
}

// Skrypt w przeglądarce (ES5, bez ukośników wstecznych i ${} — żyje w szablonie). Kroki: wejście (z reklamy, powrót z kasy,
// szerokość ekranu, wcześniejszy wybór zgody), wczytanie strony, przewinięcie 25/50/75/100%, wybór zgody, dodanie do koszyka,
// otwarcie okna koszyka, kliknięcie „Przejdź do kasy” (czy regulamin zaznaczony), widoczny błąd pod przyciskiem, start / wynik
// przejścia do Stripe (POST ./checkout — także sklepy bez koszyka z bezpośrednim „Kup teraz” [data-buy]), wyjście, błędy JavaScript (do 5).
// Oznaczenia w dwóch stylach paczek: [data-checkout]/[data-checkout-error]/[data-consent] i [data-cart-checkout]/[data-cart-error].
const CLIENT=`(function(C){
var w=window,d=document;if(w.__storeStats)return;w.__storeStats=true;
var V='',q=[],t0=Date.now(),sent=0,timer=0,depth=0,marks={},errs=0,open=false,clicked=0,left=0;
try{var b=new Uint8Array(8);w.crypto.getRandomValues(b);for(var i=0;i<8;i++)V+=('0'+b[i].toString(16)).slice(-2)}catch(e){V=(Math.random().toString(36)+'00000000').slice(2,14)}
function ev(s,x){if(sent+q.length>=240)return;q.push([s,Date.now()-t0,x||null]);if(!timer)timer=setTimeout(flush,1500)}
function flush(){clearTimeout(timer);timer=0;while(q.length){var part=q.splice(0,40),body=JSON.stringify({v:V,ev:part});sent+=part.length;var ok=false;
 try{ok=!!(navigator.sendBeacon&&navigator.sendBeacon(C.e,new Blob([body],{type:'text/plain'})))}catch(e){}
 if(!ok){try{var r=fetch(C.e,{method:'POST',body:body,keepalive:true,credentials:'omit',headers:{'content-type':'text/plain'}});if(r&&r.catch)r.catch(function(){})}catch(e){}}}}
function txt(v,n){return String(v==null?'':v).slice(0,n||150)}
function bucket(x){return x<360?'<360':x<400?'360-399':x<480?'400-479':x<768?'480-767':x<1024?'768-1023':'1024+'}
var p=new URLSearchParams(location.search),prior=null;try{prior=w.localStorage.getItem('store-consent-v1')}catch(e){}
ev('view',{page:C.p,ad:!!(p.get('fbclid')||p.get('utm_source')==='meta'),back:p.get('checkout')?txt(p.get('checkout'),20):null,w:bucket(w.innerWidth||0),consent:prior==='granted'||prior==='denied'?prior:null});
w.addEventListener('load',function(){var t=Date.now()-t0;try{var n=performance.getEntriesByType&&performance.getEntriesByType('navigation')[0];if(n&&n.loadEventStart)t=Math.round(n.loadEventStart)}catch(e){}ev('ready',{ms:t})});
function scrolled(){var h=Math.max(d.documentElement.scrollHeight,d.body?d.body.scrollHeight:0)-(w.innerHeight||0),y=w.scrollY||w.pageYOffset||0,pct=h>0?Math.min(100,Math.round(y/h*100)):100;
 if(pct>depth)depth=pct;[25,50,75,100].forEach(function(m){if(depth>=m&&!marks[m]){marks[m]=1;ev('scroll',{pct:m})}})}
w.addEventListener('scroll',function(){if(!scrolled.t)scrolled.t=setTimeout(function(){scrolled.t=0;scrolled()},400)},{passive:true});
w.addEventListener('store:consent',function(e){ev('consent',{choice:txt(e&&e.detail,10)})});
w.addEventListener('storecart:add',function(e){var x=e&&e.detail||{};ev('add',{qty:typeof x.quantity==='number'?x.quantity:1})});
var BTN='[data-checkout],[data-cart-checkout]',ERR='[data-checkout-error],[data-cart-error]',AGREE='[data-consent],[data-cart-consent]';
var f0=w.fetch;if(typeof f0==='function')w.fetch=function(input,init){var go=false;
 try{var req=typeof Request==='function'&&input instanceof Request,m=String((init&&init.method)||(req?input.method:'GET')).toUpperCase(),u=new URL(req?input.url:String(input),location.href);
  go=m==='POST'&&u.origin===location.origin&&u.pathname.slice(-9)==='/checkout'}catch(e){}
 if(go)ev('checkout_start',{items:w.storeCart&&w.storeCart.count?w.storeCart.count():null});
 var r=f0.apply(this,arguments);
 if(go&&r&&r.then)r.then(function(res){res.clone().json().then(function(j){if(res.ok&&j&&typeof j.checkoutUrl==='string')ev('checkout_ok');else ev('checkout_fail',{code:txt(j&&j.code||res.status,40),msg:txt(j&&j.error,120)})},function(){ev(res.ok?'checkout_ok':'checkout_fail',res.ok?null:{code:txt(res.status,40),msg:null})})},function(){ev('checkout_fail',{code:'NETWORK',msg:null})});
 return r};
function dialog(){var m=d.querySelectorAll('[aria-modal="true"],dialog[open]');for(var i=0;i<m.length;i++){var e=m[i];if(e.closest('[hidden]'))continue;var cs=getComputedStyle(e);if(cs.display!=='none'&&cs.visibility!=='hidden'&&e.querySelector(BTN))return e}return null}
function watch(){var now=!!dialog();if(now&&!open)ev('cart_open');open=now}
var mo=w.MutationObserver?new MutationObserver(function(){if(!watch.t)watch.t=setTimeout(function(){watch.t=0;watch()},150)}):null;
function errorShown(){var e=d.querySelectorAll(ERR);for(var i=0;i<e.length;i++){var el=e[i],cs=getComputedStyle(el);if(!el.hidden&&cs.display!=='none'&&cs.visibility!=='hidden'&&(el.textContent||'').trim())return txt((el.textContent||'').trim(),120)}return null}
d.addEventListener('click',function(e){var c0=e.target&&e.target.closest?e.target:null,t=c0?c0.closest(BTN)||(!w.storeCart&&c0.closest('[data-buy]')):null;setTimeout(watch,200);if(!t)return;
 var box=t.closest('[aria-modal="true"],dialog')||d,c=box.querySelector(AGREE),checked=c?(c.type==='checkbox'?!!c.checked:!!(c.querySelector&&c.querySelector('input:checked'))):null;
 clicked++;ev('checkout_click',{terms:checked,n:clicked});setTimeout(function(){var m=errorShown();if(m)ev('checkout_error',{msg:m})},700)},true);
w.addEventListener('error',function(e){if(errs>=5||!e||!e.message)return;errs++;var f=txt(e.filename,300).split('?')[0].split('/').pop();ev('error',{msg:txt(e.message,140),file:txt(f,60),line:e.lineno||null})});
w.addEventListener('unhandledrejection',function(e){if(errs>=5)return;errs++;var r=e&&e.reason;ev('error',{msg:txt(r&&r.message||r,140),file:'promise',line:null})});
function bye(){var s=Math.round((Date.now()-t0)/1000);if(s===left)return;left=s;ev('leave',{s:s,scroll:depth,cart:open});flush()}
d.addEventListener('visibilitychange',function(){if(d.visibilityState==='hidden')bye()});w.addEventListener('pagehide',bye);
function boot(){scrolled();watch();if(mo)mo.observe(d.body||d.documentElement,{subtree:true,attributes:true,attributeFilter:['hidden','open','aria-modal','class','style'],childList:true})}
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',boot);else boot();
})`;
export function storeStatsTag(endpoint:string,page:string){
 const json=JSON.stringify({e:endpoint,p:page}).replace(/</g,'\\u003c');
 return `<script data-store-stats>${CLIENT}(${json});</script>`;
}
/** Skrypt na początku <head> (po meta charset): łapie także błędy skryptów sklepu, które ładują się później. */
export function withStoreStats(html:Buffer,endpoint:string,page:string){
 const text=html.toString('utf8');if(text.includes('data-store-stats'))return html;
 const charset=/<meta\b[^>]*charset[^>]*>/i.exec(text),open=charset??/<head\b[^>]*>/i.exec(text)??/<html\b[^>]*>/i.exec(text),at=open?open.index+open[0].length:0;
 return Buffer.from(text.slice(0,at)+storeStatsTag(endpoint,page)+text.slice(at),'utf8');
}

const STEP_ORDER:Step[]=['view','ready','scroll','consent','add','cart_open','checkout_click','checkout_error','checkout_start','checkout_ok','checkout_fail','leave','error'];
export type FunnelCounts={visits:number;from_ads:number;ready:number;load_ms_median:number|null;scroll50:number;scroll100:number;consent_granted:number;consent_denied:number;consent_none:number;
 add:number;cart_open:number;checkout_click:number;checkout_click_terms_unchecked:number;checkout_error:number;checkout_start:number;checkout_ok:number;checkout_fail:number;back_cancel:number;back_success:number;
 seconds_median:number|null;js_errors:number;paid:number};
/**
 * Ścieżka w sklepie dla produktu: na kraj (rynek wersji) i razem — liczba wizyt (wczytań strony), które doszły do każdego kroku;
 * urządzenia (iPhone / Android / komputer × aplikacja), najczęstsze błędy pod przyciskiem kasy i błędy JavaScript. Okres jak w panelu
 * (dni w strefie Europe/Warsaw, „7 dni” z dziś). paid — opłacone zamówienia live sklepów produktu w okresie (z bazy zamówień).
 */
export async function productFunnel(productId:string,days:{from:string;to:string}){
 if(!UUID.test(productId))throw new CommerceError('Wybierz produkt.',400);
 const builds=(await baza().query(`SELECT r.id,COALESCE(r.market_id,d.market_id,'pl-PL') AS market_id,b.live_store_id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id
  LEFT JOIN autonomous_store_builds b ON b.build_id=r.id WHERE d.product_id=$1 AND r.deleted_at IS NULL`,[productId])).rows;
 const ids=builds.map((b:Row)=>b.id);
 if(!ids.length)return {markets:[] as (FunnelCounts&{market_id:string})[],total:null as FunnelCounts|null,devices:[] as Row[],errors:[] as Row[],messages:[] as Row[],period:days};
 const range=[ids,days.from,days.to];
 const per=`WITH e AS (SELECT * FROM store_funnel_events WHERE build_id=ANY($1::uuid[]) AND at>=($2::date::timestamp AT TIME ZONE 'Europe/Warsaw') AND at<(($3::date+1)::timestamp AT TIME ZONE 'Europe/Warsaw')),
  v AS (SELECT visit,build_id,min(market_id) AS market_id,min(device) AS device,min(app) AS app,
   coalesce(bool_or(step='view' AND (detail->>'ad')::boolean),false) AS ad,coalesce(bool_or(step='ready'),false) AS ready,min(CASE WHEN step='ready' THEN (detail->>'ms')::numeric END) AS load_ms,
   coalesce(bool_or(step='scroll' AND (detail->>'pct')::int>=50),false) AS s50,coalesce(bool_or(step='scroll' AND (detail->>'pct')::int>=100),false) AS s100,
   coalesce(bool_or(step='consent' AND detail->>'choice'='granted' OR step='view' AND detail->>'consent'='granted'),false) AS granted,
   coalesce(bool_or(step='consent' AND detail->>'choice'='denied' OR step='view' AND detail->>'consent'='denied'),false) AS denied,
   coalesce(bool_or(step='add'),false) AS added,coalesce(bool_or(step='cart_open'),false) AS cart_open,coalesce(bool_or(step='checkout_click'),false) AS click,coalesce(bool_or(step='checkout_click' AND detail->>'terms'='false'),false) AS click_unchecked,
   coalesce(bool_or(step='checkout_error'),false) AS cerr,coalesce(bool_or(step='checkout_start'),false) AS cstart,coalesce(bool_or(step='checkout_ok'),false) AS cok,coalesce(bool_or(step='checkout_fail'),false) AS cfail,
   coalesce(bool_or(step='view' AND detail->>'back' LIKE 'cancel%'),false) AS back_cancel,coalesce(bool_or(step='view' AND detail->>'back'='success'),false) AS back_success,
   max(CASE WHEN step='leave' THEN (detail->>'s')::numeric END) AS secs,coalesce(bool_or(step='error'),false) AS jserr
   FROM e GROUP BY visit,build_id HAVING bool_or(step='view'))`;
 const counts=`count(*)::int AS visits,count(*) FILTER(WHERE ad)::int AS from_ads,count(*) FILTER(WHERE ready)::int AS ready,percentile_cont(0.5) WITHIN GROUP (ORDER BY load_ms) AS load_ms_median,
  count(*) FILTER(WHERE s50)::int AS scroll50,count(*) FILTER(WHERE s100)::int AS scroll100,count(*) FILTER(WHERE granted)::int AS consent_granted,count(*) FILTER(WHERE denied AND NOT granted)::int AS consent_denied,
  count(*) FILTER(WHERE NOT granted AND NOT denied)::int AS consent_none,count(*) FILTER(WHERE added)::int AS add,count(*) FILTER(WHERE cart_open)::int AS cart_open,count(*) FILTER(WHERE click)::int AS checkout_click,
  count(*) FILTER(WHERE click_unchecked)::int AS checkout_click_terms_unchecked,count(*) FILTER(WHERE cerr)::int AS checkout_error,count(*) FILTER(WHERE cstart)::int AS checkout_start,
  count(*) FILTER(WHERE cok)::int AS checkout_ok,count(*) FILTER(WHERE cfail)::int AS checkout_fail,count(*) FILTER(WHERE back_cancel)::int AS back_cancel,count(*) FILTER(WHERE back_success)::int AS back_success,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY secs) AS seconds_median,count(*) FILTER(WHERE jserr)::int AS js_errors`;
 const [markets,total,devices,messages,errors,paid]=await Promise.all([
  baza().query(`${per} SELECT market_id,${counts} FROM v GROUP BY market_id ORDER BY count(*) DESC`,range),
  baza().query(`${per} SELECT ${counts} FROM v`,range),
  baza().query(`${per} SELECT device,app,count(*)::int AS visits,count(*) FILTER(WHERE added)::int AS add,count(*) FILTER(WHERE click)::int AS checkout_click,count(*) FILTER(WHERE cok)::int AS checkout_ok,
   count(*) FILTER(WHERE jserr)::int AS js_errors FROM v GROUP BY device,app ORDER BY count(*) DESC`,range),
  baza().query(`SELECT detail->>'msg' AS msg,count(*)::int AS n FROM store_funnel_events WHERE build_id=ANY($1::uuid[]) AND step='checkout_error' AND at>=($2::date::timestamp AT TIME ZONE 'Europe/Warsaw') AND at<(($3::date+1)::timestamp AT TIME ZONE 'Europe/Warsaw') GROUP BY 1 ORDER BY 2 DESC LIMIT 5`,range),
  baza().query(`SELECT detail->>'msg' AS msg,detail->>'file' AS file,os,count(*)::int AS n FROM store_funnel_events WHERE build_id=ANY($1::uuid[]) AND step='error' AND at>=($2::date::timestamp AT TIME ZONE 'Europe/Warsaw') AND at<(($3::date+1)::timestamp AT TIME ZONE 'Europe/Warsaw') GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 8`,range),
  baza().query(`SELECT b.market_id,count(*)::int AS n FROM store_orders o JOIN (SELECT unnest($4::uuid[]) AS store_id,unnest($5::text[]) AS market_id) b ON b.store_id=o.store_id
   WHERE o.paid_at>=($2::date::timestamp AT TIME ZONE 'Europe/Warsaw') AND o.paid_at<(($3::date+1)::timestamp AT TIME ZONE 'Europe/Warsaw') AND $1::uuid[] IS NOT NULL GROUP BY 1`,
   [...range,builds.filter((b:Row)=>b.live_store_id).map((b:Row)=>b.live_store_id),builds.filter((b:Row)=>b.live_store_id).map((b:Row)=>b.market_id)]),
 ]);
 const paidBy=new Map(paid.rows.map((r:Row)=>[r.market_id,r.n]));
 const shape=(r:Row,market?:string)=>({...r,load_ms_median:r.load_ms_median==null?null:Math.round(Number(r.load_ms_median)),seconds_median:r.seconds_median==null?null:Math.round(Number(r.seconds_median)),
  paid:market?Number(paidBy.get(market)??0):[...paidBy.values()].reduce((n:number,v)=>n+Number(v),0)}) as FunnelCounts;
 return {markets:markets.rows.map((r:Row)=>({...shape(r,r.market_id),market_id:String(r.market_id)})),total:total.rows[0]?.visits?shape(total.rows[0]):null,devices:devices.rows,messages:messages.rows,errors:errors.rows,period:days};
}
export const STEPS_FOR_TESTS=STEP_ORDER;
