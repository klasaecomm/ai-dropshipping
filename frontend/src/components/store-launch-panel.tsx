import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ChevronDown} from 'lucide-react';
import {Button} from './ui/button';
import {StatusNote} from './common';
import {marketById,marketLabel} from '../lib/market';
import { askConfirm } from "../lib/confirm";
import { usePolling } from "../lib/poll";
import { confirmGeneration } from "../lib/generation";
import {REVIEW_CHECK_LABELS} from '../../../shared/store-blocker';
import {api,errorText} from '../lib/api';
import {ShippingChoice} from './supplier-shipping';
type Call=(body:Record<string,unknown>)=>Promise<any>;
// Panel pełnego sklepu: domena, dane sprzedawcy, cena serwera, zakup testowy, potwierdzenie
// w Poczcie, odbiór i jawne „Opublikuj”. Same fakty z backendu — bez promptów i wewnętrznych notatek kreatora.
const states:Record<string,string>={searching:'Sprawdzanie dostępnych domen…',proposed:'Wybierz domenę marki',approved:'Zakup zatwierdzony — sprawdzamy aktualną cenę',purchasing:'Rejestracja domeny',configuring:'Konfiguracja strony i poczty',ready:'Domena i poczta gotowe',quote_changed:'Propozycja wymaga ponownego zatwierdzenia',attention:'Rejestracja wymaga działania'};
const money=(q:any,key='amount')=>new Intl.NumberFormat('pl-PL',{style:'currency',currency:q.currency}).format(q[key]/100);
const zl=(grosze:number)=>new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(grosze/100);
type StepState='done'|'wait'|'todo'|'bad';
/**
 * Krok sklepu do sprzedaży:
 * bieżąca decyzja (todo/bad) rozwinięta w karcie, gotowy krok to jeden wiersz z krótkim podsumowaniem i szczegółami na żądanie
 * (także zmiana ceny i obniżki), przyszły — sama nazwa.
 */
function Step({title,state,summary,children}:{title:string;state:StepState;summary?:ReactNode;children?:ReactNode}){
 const head=<><strong>{title}</strong>{summary!=null&&summary!==''&&<span className="sts-step-summary">{summary}</span>}</>;
 if(state==='done'&&children)return <li className="sts-step" data-state={state}><details><summary className="sts-step-head">{head}<ChevronDown size={14} aria-hidden/></summary><div className="sts-step-body">{children}</div></details></li>;
 return <li className="sts-step" data-state={state} data-current={state==='todo'||state==='bad'||undefined}><div className="sts-step-head">{head}</div>{children&&<div className="sts-step-body">{children}</div>}</li>;
}
// Jedno „Opublikuj”: onPublish to zgoda na cały produkt — ten sklep i gotowe wersje
// krajów teraz, kolejne same po odbiorze (store-versions.tsx publishStore); publishing i notice — jej stan i skutek; onCanPublish —
// ten sklep czeka na „Opublikuj” w tym kroku (kreator nie pokazuje wtedy drugiego pod listą wersji).
export function StoreSalePanel({call,buildId,productId,onPublish,publishing,notice,onCanPublish}:{call:Call;buildId:string;productId:string;onPublish:(sale:boolean)=>Promise<boolean>;publishing?:boolean;notice?:{tone:'ok'|'bad';text:string}|null;onCanPublish?:(buildId:string)=>void}){
 const [data,setData]=useState<any>(null),[selected,setSelected]=useState(''),[confirmed,setConfirmed]=useState(false),[publishOk,setPublishOk]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{setData(null);setSelected('');setConfirmed(false);setPublishOk(false);},[call,buildId,productId]);
 // Stan wydania co 10 s, tylko na widocznej karcie (lib/poll.ts); odpowiedź dla poprzedniej budowy nie trafia do nowej.
 const launchKey=`${buildId}:${productId}`,currentLaunch=useRef(launchKey);currentLaunch.current=launchKey;
 usePolling(()=>call({action:'launch_status',build_id:buildId,product_id:productId}).then(d=>{if(currentLaunch.current===launchKey){setData(d);setError('');}}).catch(e=>{if(currentLaunch.current===launchKey)setError(e.message);}),10000,launchKey);
 const canPublish=!!data?.can_publish;
 useEffect(()=>{onCanPublish?.(canPublish?buildId:'');},[canPublish,buildId,onCanPublish]);
 const q=data?.quotes?.find((x:any)=>x.id===selected),canChoose=['proposed','quote_changed'].includes(data?.launch?.state);
 const act=async(action:string)=>{
  // Zatwierdzenie wyglądu od razu zleca przygotowanie sprzedaży (domena, płatności, poczta, testy) — z potwierdzeniem.
  if(action==='approve_design'&&!(await confirmGeneration({title:'Zatwierdzić wygląd i przejść do sprzedaży?',creates:'Zatrzymamy trwające poprawki wyglądu i ruszy przygotowanie sprzedaży: propozycje domeny, płatności Stripe, poczta, potem zakup testowy i odbiór.',
   keeps:'Ten wygląd zostaje. Domenę, cenę i publikację zatwierdzasz sama.',time:'kilka godzin — po drodze czeka na Twoje decyzje',ok:'Zatwierdź wygląd'})))return;
  setBusy(true);setError('');try{const d=await call({action,build_id:buildId,product_id:productId,...(action==='domain_approve'?{quote_id:selected}:action==='approve_design'?{base_hash:data?.design?.hash}:{})});setData(action==='approve_design'?await call({action:'launch_status',build_id:buildId,product_id:productId}):d);setSelected('');setConfirmed(false);setPublishOk(false);}catch(e){setError(e instanceof Error?e.message:'Nie udało się zapisać');}finally{setBusy(false);}};
 // „Opublikuj” po zaznaczeniu „Włączam sprzedaż…”: okno zgody bez powtórzenia tego zdania, potem stan kroku od razu.
 const publish=async()=>{if(!(await onPublish(true)))return;setPublishOk(false);try{const d=await call({action:'launch_status',build_id:buildId,product_id:productId});if(currentLaunch.current===launchKey)setData(d);}catch{}};
 const drift=data?.supplier_drift;
 const launch=data?.launch,offer=data?.offer,purchase=data?.purchase,receipt=data?.receipt,review=data?.review,missing:string[]=data?.merchant_missing??[];
 const failed=(review?.checks??[]).filter((c:any)=>!c.passed);
 // Kroki w kolejności pracy: gotowe w jednej linii, bieżący z decyzją, przyszłe bez opisu.
 return <section className="sts-sale" aria-label="Sklep do sprzedaży"><h3>Sklep do sprzedaży</h3>{!data&&!error&&<p className="sts-hint" role="status">Wczytywanie…</p>}{error&&<StatusNote tone="error" title={error}/>}
 {data?.operator_wait==='shipping'&&<ShippingWait productId={productId} text={data.wait_text}/>}
 {data?.operator_wait==='product'&&data.wait_text&&<StatusNote tone="warning" title="Sklep czeka na dane produktu">{data.wait_text}</StatusNote>}
 {/* Czeka na system: tekst oczekiwania z godziną (odbiór na sprawną przeglądarkę albo
     wznowienie tej samej sesji) pokazuje raz notka postępu panelu sklepu (store-template-picker.tsx) — tu bez drugiej kopii tego samego
     tekstu; krok „Odbiór” mówi tylko, co się stanie. */}
 {drift&&<StatusNote tone={drift.sync_problem?'warning':'info'} title={drift.sync_problem?'Aktualizacja oferty wymaga uwagi':drift.adapting?'Aktualizuję sklep do obecnej oferty AliExpress':'Automatyczna aktualizacja oferty AliExpress'}
  details={<ul>{(drift.items??[]).map((i:any,n:number)=><li key={n}>{i.text}</li>)}</ul>}>
  {drift.sync_problem|| (drift.adapting?'Agent aktualizuje stronę i realizację zamówień. Po odbiorze wcześniej opublikowany sklep wróci automatycznie do sprzedaży.'
   :'System sam dostosuje sklep do zatwierdzonej oferty. Jeśli trwa inna praca, aktualizacja ruszy po jej zakończeniu. Nie musisz niczego potwierdzać.')}
  {drift.critical&&' Do czasu dostosowania kasa sklepu nie przyjmuje zamówień, a kampania nie wystartuje.'}
 </StatusNote>}
 {data?.delivery_warning&&<StatusNote tone="warning" title={data.delivery_confirmed_by==='operator'?'Termin potwierdzony przez Ciebie':'Termin przyjęty z wybraną ofertą'} details={<p>Rozbieżność danych AliExpress pozostaje ostrzeżeniem i nie zatrzymuje tego sklepu. {data.delivery_warning}</p>}/>}
 {data&&(()=>{
  const domainState:StepState=launch?.state==='ready'?'done':launch?.state==='attention'?'bad':canChoose?'todo':'wait';
  const priceState:StepState=offer?(offer.price_approved?'done':'todo'):'wait';
  const steps:[string,StepState][]=[['Domena',domainState],['Dane sprzedawcy',missing.length?'todo':'done'],['Cena',priceState],['Płatności i integracje',offer?'done':'wait'],
   ['Zakup testowy',purchase?.paid?'done':purchase?.error?'bad':'wait'],['Potwierdzenie w Poczcie',receipt?'done':'wait'],['Odbiór',review?.passed?'done':data.system_wait||review?.environment_blocked?'wait':review?'bad':'wait'],['Publikacja',data.status==='ready'?'done':data.can_publish?'todo':'wait']];
  const done=data.sale_stage==='design'?null:steps.filter(([,s])=>s==='done').length;
  const domain=launch?.domain?`${launch.domain}${launch.path?`/${launch.path}/`:''}`:null;
  return <>{done!=null&&<p className="sts-progress-line">{done} z {steps.length} gotowe</p>}<ol className="sts-steps">
  {data.translation&&<Step title="Wersja językowa" state="done" summary={(()=>{const to=marketById(data.translation.market);return to?marketLabel(to):data.translation.market;})()}>
   <p>{(()=>{const from=marketById(data.translation.source_market),to=marketById(data.translation.market);return `Tłumaczenie sklepu${from?` (${from.pl.kraj})`:''} na ${to?marketLabel(to):data.translation.market}; wygląd i zdjęcia ze źródła.`;})()}</p></Step>}
  {!data.translation&&(data.sale_stage==='design'||data.design?.ready)&&<Step title="Wygląd sklepu" state={data.design?.ready?'done':data.status==='blocked'?'bad':'wait'} summary={data.design?.ready?(data.design?.operator_approval?'zaakceptowany przez Ciebie':'sprawdzony'):undefined}>
   {!data.design?.ready&&<p className="sts-hint">Budujemy i sprawdzamy wygląd — podgląd po prawej.</p>}
   {data.sale_stage==='design'&&data.design?.hash&&<div>
    <Button size="sm" disabled={busy||data.design?.approval_pending} onClick={()=>void act('approve_design')}>{data.design?.approval_pending?'Zatwierdzono — przygotowujemy kolejny etap':'Zatwierdź wygląd i przejdź dalej'}</Button>
   </div>}
  </Step>}
  {data.sale_stage!=='design'&&<>
  <Step title="Domena" state={domainState} summary={domainState==='done'?domain:domain&&!canChoose?states[launch?.state]||undefined:undefined}>
   {domain&&<dl className="sts-kv"><div><dt>Adres</dt><dd>{domain}{launch?.shared_from?' · wspólna domena sklepu':''}</dd></div><div><dt>Kontakt</dt><dd>{launch.contact_email}</dd></div></dl>}
   {!domain&&<p role="status">{states[launch?.state]||'Wczytywanie…'}</p>}
   {domain&&launch?.state!=='ready'&&!canChoose&&<p role="status" className="sts-hint">{states[launch?.state]||''}</p>}
   {launch?.error&&<p className="sts-hint">{launch.error}</p>}{launch?.domain_agent==='running'&&canChoose&&!launch?.error&&<p className="sts-hint">Agent dobiera jeszcze adresy pod markę.</p>}
   {canChoose&&<><fieldset disabled={busy} className="sts-quotes"><legend>Dostępne w Cloudflare</legend>{data.quotes.map((item:any)=><label key={item.id}><input type="radio" name={`domain-${buildId}`} checked={selected===item.id} onChange={()=>{setSelected(item.id);setConfirmed(false);}}/><span><b>{item.domain}</b> · {money(item)} za rok · odnowienie {money(item,'renewal_amount')}</span></label>)}</fieldset>
   <p className="sts-hint">Cena sprawdzana ponownie przed zakupem. Rok, bez automatycznego odnawiania; domeny nie można zwrócić.</p>
   {q&&<label className="sts-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Zatwierdzam zakup {q.domain} za {money(q)} na rok.</label>}
   <div className="sts-actions"><Button size="sm" disabled={busy||!q||!confirmed||new Date(q.expires_at).getTime()<=Date.now()} onClick={()=>void act('domain_approve')}>{busy?'Zapisywanie…':'Zatwierdź i kup domenę'}</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>void act('domain_refresh')}>Odśwież propozycje</Button></div></>}
  </Step>
  <Step title="Dane sprzedawcy" state={missing.length?'todo':'done'} summary={missing.length?undefined:data.merchant?.name}>{missing.length?<p>Uzupełnij w „Dane sprzedawcy” poniżej: {missing.join(', ')}.</p>
   :<dl className="sts-kv"><div><dt>Firma</dt><dd>{data.merchant?.name}</dd></div><div><dt>NIP</dt><dd>{data.merchant?.tax_id}</dd></div></dl>}</Step>
  <Step title="Cena" state={priceState} summary={offer?.price_approved?<b>{zl(offer.price)}</b>:undefined}>{offer?<>
   {!offer.price_approved&&<p role="alert"><b>Cena czeka na Twoje zatwierdzenie.</b> Propozycja: {zl(offer.proposal)}.</p>}
   {offer.price_approved&&<PricePlan offer={offer}/>}
   <p className="sts-hint" title={offer.price_approved?'Cena z panelu (ręczna albo × 3) to cena po przecenie. Na start sklep sprzedaje ją × 4/3, potem sam przekreśla do docelowej — przekreślona to zawsze najniższa cena z ostatnich 30 dni.':'Przelicznik: cena AliExpress × 3 + przesyłka.'}>Koszt AliExpress {zl(offer.cogs)} ({offer.source.price} {offer.source.currency} + dostawa {offer.source.shipping} {offer.source.shipping_currency}, kurs NBP z {offer.fx_date})</p>
   {offer.import_fee&&<p className="sts-hint">{offer.import_fee.applies?<>Cło i opłaty UE {zl(offer.import_fee.amount)} od paczki — AliExpress dolicza je przy płatności ({offer.import_fee.note})</>:<>Bez cła: {offer.import_fee.note}</>}</p>}
   {offer.min_price?<p className="sts-hint">Najniższa cena z zarobkiem: {zl(offer.min_price)} — po VAT, prowizji, towarze z dostawą i cle zostaje {Math.round((offer.margin_share??.25)*100)}% ceny. Niższą system podnosi sam.</p>:null}
   {offer.price_approved&&offer.min_price&&offer.price<offer.min_price&&<p role="alert"><b>{offer.break_even&&offer.price<offer.break_even?'Ta cena daje stratę.':'Ta cena zarabia za mało.'}</b> System podniesie ją do {zl(offer.min_price)}.</p>}
   <ManualPrice call={call} buildId={buildId} productId={productId} offer={offer} onDone={d=>setData(d)}/></>:null}</Step>
  <Step title="Płatności i integracje" state={offer?'done':'wait'} summary={offer?'Stripe, poczta, realizacja zamówień':undefined}/>
  <Step title="Zakup testowy" state={purchase?.paid?'done':purchase?.error?'bad':'wait'} summary={purchase?.paid?(purchase.email_delivered?'opłacony · mail dostarczony':'opłacony · czeka na mail'):undefined}>{purchase?.error?<p>{purchase.error}</p>:null}</Step>
  <Step title="Potwierdzenie w Poczcie" state={receipt?'done':'wait'} summary={receipt?`„${receipt.subject}”`:undefined}>{receipt&&<dl className="sts-kv"><div><dt>Od</dt><dd>{receipt.from}</dd></div>{receipt.reply_to&&<div><dt>Odpowiedź do</dt><dd>{receipt.reply_to}</dd></div>}</dl>}</Step>
  {/* Odbiór przerwany przez narzędzia środowiska to oczekiwanie, nie lista rzeczy „do poprawy”. */}
  {(()=>{const environment=!review?.passed&&(/^Odbiór czeka/.test(data.system_wait||'')||!!review?.environment_blocked);
   return <Step title="Odbiór" state={review?.passed?'done':environment?'wait':review?'bad':'wait'} summary={review?.passed?`zaliczony · ${review.checks.length} sprawdzeń`:environment?'czeka na sprawne środowisko':undefined}>{environment?<p>{/^Odbiór czeka/.test(data.system_wait||'')?'Odbiór tej samej wersji ruszy sam, gdy przeglądarka środowiska będzie sprawna. Opus niczego nie poprawia, a próba nie liczy się do limitu odbiorów.':'Poprzedni odbiór przerwała awaria narzędzi środowiska — to nie usterka sklepu.'}</p>:review&&!review.passed&&<p>Do poprawy: {failed.map((c:any)=>REVIEW_CHECK_LABELS[c.name]??c.name).join(', ')||'uwagi odbiorcy'}</p>}</Step>;})()}
  <Step title="Publikacja" state={data.status==='ready'?'done':data.can_publish?'todo':'wait'} summary={data.status==='ready'&&data.live_url?<a href={data.live_url} target="_blank" rel="noreferrer">{data.live_url.replace(/^https:\/\//,'').replace(/\/$/,'')}</a>:undefined}>
   {data.status==='ready'&&data.live_url?null
   :data.can_publish&&offer&&!offer.price_approved?<p className="sts-hint">Najpierw zatwierdź cenę w kroku „Cena”.</p>:data.can_publish?<><label className="sts-confirm"><input type="checkbox" checked={publishOk} onChange={e=>setPublishOk(e.target.checked)}/>Włączam sprzedaż: prawdziwe płatności Stripe i automatyczną realizację zamówień.</label><div className="sts-actions"><Button size="sm" disabled={busy||publishing||!publishOk} onClick={()=>void publish()}>{busy||publishing?'Publikowanie…':'Opublikuj'}</Button></div>
    {notice&&<p className="sts-hint" role={notice.tone==='bad'?'alert':'status'}>{notice.text}</p>}</>
   :data.status==='publishing'?<p className="sts-hint">Publikowanie…</p>:null}
  </Step></>}
 </ol></>;})()}</section>;
}
// Sklep czeka na wybór wysyłki: ta sama
// decyzja co w zakładce AliExpress, od razu tutaj. Zatwierdzenie zdejmuje oczekiwanie na serwerze, a zapis odświeża panel (DATA_CHANGED).
function ShippingWait({productId,text}:{productId:string;text?:string|null}){
 const [product,setProduct]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false);
 const load=async()=>{try{const d=await api<{product:any;error?:string|null}>(`/api/products/${encodeURIComponent(productId)}/supplier/view`);setProduct(d.product);setError(d.product?'':d.error||'Nie udało się wczytać opcji dostawy.');}catch(e){setError(errorText(e));}};
 useEffect(()=>{setProduct(null);setDone(false);void load();},[productId]); // eslint-disable-line react-hooks/exhaustive-deps
 const choose=async(service:string)=>{setBusy(true);setError('');try{await api(`/api/products/${encodeURIComponent(productId)}/supplier/shipping`,{service});setDone(true);await load();}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 return <div className="sts-shipping-wait">
  {done?<StatusNote tone="info" title="Wysyłka zatwierdzona">Sklep rusza dalej — cena i koszt dostawy przeliczą się z wybranej opcji.</StatusNote>
  :product?.shipping_choice_needed?<ShippingChoice product={product} busy={busy} onChoose={service=>void choose(service)}/>
  :<StatusNote tone="warning" title="Sklep czeka na wybór wysyłki">{text||'Wybierz opcję przesyłki w zakładce AliExpress i kliknij „Zatwierdź wysyłkę”.'}</StatusNote>}
  {error&&<p className="sts-hint" role="alert">{error}</p>}
 </div>;
}
// Plan ceny (przez pierwszy tydzień sklep pokazuje wyższą cenę, ×4 ceny AliExpress, potem sam ją przekreśla do ×3 albo ceny
// ustawionej ręcznie): cena docelowa, cena na start, co sklep pokazuje teraz
// i kiedy sam przekreśli (później niż po tygodniu, gdy sklep niedawno sprzedawał po docelowej — najniższa cena z 30 dni).
const day=(iso:string)=>new Date(iso).toLocaleString('pl-PL',{day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit'});
function PricePlan({offer}:{offer:any}){
 const manual=offer.manual_price,later=manual&&manual.step<manual.steps.length-1?manual.steps.slice(manual.step+1):[],live=offer.live;
 const atTarget=live&&live.price===offer.price,atStart=live&&offer.regular_price!=null&&live.price===offer.regular_price;
 return <>
  <p>Cena po przecenie <b>{zl(offer.price)}</b>{offer.regular_price!=null&&<> · na start {zl(offer.regular_price)}, potem sklep sam ją przekreśla</>} · darmowa dostawa</p>
  {later.length>0&&<p className="sts-hint">Kolejne obniżki z planu: {later.map(zl).join(' → ')}</p>}
  {live&&<p className="sts-hint">Teraz w sklepie: {live.regular_price?<><s>{zl(live.regular_price)}</s> <b>{zl(live.price)}</b></>:<b>{zl(live.price)}</b>}
   {atStart&&offer.promo_at?` · przecena do ${zl(offer.price)} ok. ${day(offer.promo_at)}`:''}
   {atTarget&&!live.regular_price&&offer.regular_price!=null?' · bez przekreślenia (przestawi się w ciągu minuty)':''}</p>}
 </>;
}
// Cena ręczna i obniżki klikane przez operatorkę.
const toGrosze=(text:string)=>text.split(/[;\n→]+|\s+-\s+/).map(x=>x.replace(/zł/gi,'').replace(/\s/g,'').replace(',','.')).filter(Boolean).map(x=>Math.round(Number(x)*100));
function ManualPrice({call,buildId,productId,offer,onDone}:{call:Call;buildId:string;productId:string;offer:any;onDone:(d:any)=>void}){
 const manual=offer.manual_price,[open,setOpen]=useState(!offer.price_approved),[text,setText]=useState(offer.price_approved?'':zl(offer.proposal).replace(/\s?zł/,'')),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const nextPrice=manual&&manual.step<manual.steps.length-1?manual.steps[manual.step+1]:null;
 const send=async(body:Record<string,unknown>)=>{setBusy(true);setError('');try{await call({action:'manual_price',build_id:buildId,product_id:productId,...body});onDone(await call({action:'launch_status',build_id:buildId,product_id:productId}));setOpen(false);setText('');}catch(e){setError(e instanceof Error?e.message:'Błąd zapisu');}finally{setBusy(false);}};
 const save=async()=>{const steps=toGrosze(text);if(!steps.length||steps.some(v=>!Number.isFinite(v)||v<=0)){setError('Wpisz ceny w złotych, np. 799,99; 599,99; 399,99');return;}
  if(await askConfirm(`Zatwierdzić cenę ${zl(steps[0])}${steps.length>1?`, potem obniżki do ${steps.slice(1).map(zl).join(', ')}`:''}? Gotowy sklep zmieni cenę od razu.`))void send({steps});};
 return <div className="sts-actions">
  {nextPrice!=null&&<Button size="sm" disabled={busy} onClick={async()=>{if(await askConfirm(`Obniżyć cenę do ${zl(nextPrice)}? Klient zobaczy przekreśloną najniższą cenę z ostatnich 30 dni.`))void send({next:true});}}>{busy?'Zapisywanie…':`Obniż cenę do ${zl(nextPrice)}`}</Button>}
  {!open&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>setOpen(true)}>{manual?'Zmień ceny':'Ustaw cenę'}</Button>}
  {open&&<><label className="sts-price-field"><span className="sts-hint">{manual?.start===false?'Sklep już sprzedaje: niższa cena od obecnej to obniżka od razu z przekreśleniem (przekreślona: najniższa z 30 dni); kilka cen po kolei = kolejne obniżki':'Cena po przecenie w złotych — na start sklep pokaże ją × 4/3 i po tygodniu sam przekreśli; kilka cen po kolei = kolejne obniżki (np. 599,99; 399,99)'}</span><span className="sts-price-input"><input value={text} onChange={e=>setText(e.target.value)} placeholder="799,99" aria-label="Cena sklepu w złotych"/><b>zł</b></span></label>
   <Button size="sm" disabled={busy||!text.trim()} onClick={()=>void save()}>Zatwierdź cenę</Button><Button size="sm" variant="outline" disabled={busy} onClick={()=>{setOpen(false);setError('');}}>Anuluj</Button></>}
  {error&&<p className="sts-hint" role="alert">{error}</p>}
 </div>;
}
// Dane sprzedawcy — raz, przed pierwszym sklepem do sprzedaży; z nich powstają regulamin, kontakt, zwroty i stopka.
// Grupy: firma i rejestr, adresy, kontakt; pola szerokie tam, gdzie tekst jest długi.
const MERCHANT_GROUPS:[string,[string,string,string?][]][]=[
 ['Firma',[['name','Pełna nazwa'],['tax_id','NIP'],['regon','REGON','opcjonalnie'],['krs','KRS','tylko spółki'],['court','Sąd rejestrowy','przy KRS'],['share_capital','Kapitał zakładowy','przy KRS']]],
 ['Adresy',[['address','Adres siedziby'],['returns_address','Adres zwrotów'],['country','Kraj (kod, np. PL)']]],
 ['Kontakt',[['phone','Telefon'],['email','E-mail firmy','nie trafia na stronę']]]];
const WIDE=['name','address','returns_address','court'];
export function MerchantForm({call}:{call:Call}){
 const [value,setValue]=useState<Record<string,string>>({country:'PL'}),[missing,setMissing]=useState<string[]|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState(''),[open,setOpen]=useState(false);
 useEffect(()=>{let alive=true;call({action:'merchant_get'}).then(d=>{if(!alive)return;if(d.merchant)setValue({country:'PL',...d.merchant});setMissing(d.missing??[]);setOpen(!!d.missing?.length);}).catch(()=>{if(alive)setMissing(null);});return()=>{alive=false;};},[call]);
 const save=async()=>{setBusy(true);setStatus('');try{const d=await call({action:'merchant_save',merchant:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,String(v??'').trim()]))});setMissing(d.missing??[]);setStatus('Zapisano. Dane trafią do kolejnych sklepów do sprzedaży.');}catch(e){setStatus(e instanceof Error?e.message:'Błąd zapisu');}finally{setBusy(false);}};
 return <details className="sts-merchant" open={open} onToggle={e=>setOpen((e.currentTarget as HTMLDetailsElement).open)}><summary>Dane sprzedawcy <small>{missing===null?'':missing.length?'· uzupełnij przed sklepem do sprzedaży':'· zapisane'}</small></summary>
  <p className="sts-hint">Dane podmiotu, który faktycznie sprzedaje — trafiają do regulaminu, zwrotów i stopki. Klient pisze na kontakt@domena sklepu.</p>
  {MERCHANT_GROUPS.map(([group,fields])=><fieldset key={group} className="sts-merchant-group"><legend>{group}</legend><div className="sts-merchant-grid">{fields.map(([key,label,note])=><label key={key} className={WIDE.includes(key)?'wide':undefined}><span>{label}{note&&<small> · {note}</small>}</span><input name={key} value={value[key]??''} maxLength={key==='country'?2:1000} onChange={e=>setValue({...value,[key]:key==='country'?e.target.value.toUpperCase():e.target.value})}/></label>)}</div></fieldset>)}
  <div className="sts-actions"><Button size="sm" disabled={busy} onClick={()=>void save()}>{busy?'Zapisywanie…':'Zapisz dane sprzedawcy'}</Button></div>{status&&<p className="sts-hint" role="status">{status}</p>}
 </details>;
}
// Poczta (StoreInbox) jest w components/mail.tsx.
