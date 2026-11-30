import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {baza,jednaKopia,type Blokada} from './db';
import {cloudflare,resend} from './store-provider';
import {preparedStoreProduct} from './store-product-preparation';
import {routeForBuild} from './store-market';
import {srodowiskoPodpiete} from './srodowisko';

const account=()=>{const id=process.env.STORE_CF_ACCOUNT_ID;if(!/^[a-f0-9]{32}$/.test(id||''))throw Error('Brak konta Cloudflare');return id!;};
export const domainName=z.string().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
// Dane sprzedawcy: komplet danych firmy do regulaminu, kontaktu, zwrotów i stopki. KRS, sąd rejestrowy
// i kapitał zakładowy dotyczą spółek (KSH art. 206) — wymagane razem, gdy podano KRS. Puste pole formularza = brak wartości.
const optional=<T extends z.ZodTypeAny>(schema:T)=>z.preprocess(v=>typeof v==='string'&&!v.trim()?undefined:v,schema.optional());
export const nipValid=(value:string)=>{const d=value.replace(/^PL/i,'').replace(/[\s-]/g,'');if(!/^\d{10}$/.test(d))return false;const sum=[6,5,7,2,3,4,5,6,7].reduce((s,w,i)=>s+w*Number(d[i]),0)%11;return sum!==10&&sum===Number(d[9]);};
export const merchantSchema=z.object({name:z.string().trim().min(2).max(200),address:z.string().trim().min(10).max(1000),country:z.string().regex(/^[A-Z]{2}$/),tax_id:z.string().trim().min(3).max(50),
 regon:optional(z.string().trim().regex(/^(\d{9}|\d{14})$/,'REGON ma 9 albo 14 cyfr')),krs:optional(z.string().trim().regex(/^\d{10}$/,'KRS ma 10 cyfr')),
 court:optional(z.string().trim().min(5).max(300)),share_capital:optional(z.string().trim().min(1).max(100)),
 returns_address:z.string().trim().min(10).max(1000),phone:z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/,'Nieprawidłowy telefon'),email:optional(z.string().trim().email().max(254))}).strict()
 .superRefine((m,ctx)=>{
  if(m.country==='PL'&&!nipValid(m.tax_id))ctx.addIssue({code:'custom',path:['tax_id'],message:'Nieprawidłowy NIP'});
  if(m.krs&&(!m.court||!m.share_capital))ctx.addIssue({code:'custom',path:[!m.court?'court':'share_capital'],message:'Spółka z KRS podaje też sąd rejestrowy i kapitał zakładowy'});
 });
export type Merchant=z.infer<typeof merchantSchema>;
export const MERCHANT_LABELS:Record<string,string>={name:'firma',address:'adres',country:'kraj',tax_id:'NIP',regon:'REGON',krs:'KRS',court:'sąd rejestrowy',share_capital:'kapitał zakładowy',returns_address:'adres zwrotów',phone:'telefon',email:'e-mail'};
/** Brakujące albo błędne pola profilu (pusta lista = komplet). */
export function merchantMissing(profile:unknown){
 if(!profile)return ['dane sprzedawcy'];const r=merchantSchema.safeParse(profile);
 return r.success?[]:[...new Set(r.error.issues.map(i=>MERCHANT_LABELS[String(i.path[0])]??String(i.path[0]??'dane sprzedawcy')))];
}
export async function saveMerchant(profile:unknown){const value=merchantSchema.parse(profile);await baza().query("INSERT INTO store_merchant_profile(id,profile) VALUES('default',$1) ON CONFLICT(id) DO UPDATE SET profile=EXCLUDED.profile,updated_at=now()",[value]);return {merchant:value,missing:[]};}
export async function merchantProfile(){const profile=(await baza().query("SELECT profile FROM store_merchant_profile WHERE id='default'")).rows[0]?.profile??null;return {merchant:profile,missing:merchantMissing(profile)};}
// Domeny z NASZEJ marki (product_preparation.product.brand.name), nigdy z marki konkurencji. Polskie litery transliterujemy
// (ł→l, ą→a…): NFKD nie rozkłada „ł”, więc samo usuwanie znaków diakrytycznych dawało „Kołomir” → „komir”.
const TRANSLIT:Record<string,string>={ł:'l',Ł:'L',đ:'d',Đ:'D',ø:'o',Ø:'O',æ:'ae',Æ:'AE',œ:'oe',Œ:'OE',ß:'ss',þ:'th',ð:'d'};
export const domainLabel=(brand:string)=>brand.replace(/[łŁđĐøØæÆœŒßþð]/g,c=>TRANSLIT[c]).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,40);
// Tylko .com (jedna angielska marka na wszystkie rynki): jeden adres obsługuje potem
// kolejne rynki pod /<locale>/, więc bez .shop/.store/.eu/.co i bez polskich dopisków „polska”/„sklep”.
export function domainCandidates(brand:string){
 const name=domainLabel(brand);
 if(name.length<2)throw Error('Uzupełnij nazwę naszej marki (etap Marka), aby wyszukać domeny');
 return [...new Set([`${name}.com`,`get${name}.com`,`try${name}.com`,`shop${name}.com`,`my${name}.com`,`hello${name}.com`,
  `${name}shop.com`,`${name}store.com`,`${name}online.com`,`${name}official.com`,`${name}hq.com`,`the${name}.com`])];
}
// Propozycje domen sklepu (bez nowych marek, za to dużo opcji: przedrostek albo myślnik jak getbrand): krótkie marki potrafią mieć
// zajęte wszystkie warianty z domainCandidates i sklep stałby bez żadnej propozycji. Sklep sprawdza szerszą listę wokół tej samej marki; etap Marka zostaje przy krótkiej liście.
const DOMAIN_PREFIXES=['get','try','shop','my','hello','the','go','use','buy','join','meet','love','hey','we','our','its','discover','choose','simply','pure'];
const DOMAIN_SUFFIXES=['shop','store','online','official','hq','home','co','life','lab','hub','world','direct','club','goods','supply','daily','care','plus','studio','now'];
export function storeDomainCandidates(brand:string){
 const name=domainLabel(brand);
 return [...new Set([...domainCandidates(brand),...DOMAIN_PREFIXES.map(p=>`${p}${name}.com`),...DOMAIN_SUFFIXES.map(s=>`${name}${s}.com`),
  ...DOMAIN_SUFFIXES.slice(0,8).map(s=>`${name}-${s}.com`),...DOMAIN_PREFIXES.slice(0,6).map(p=>`${p}-${name}.com`)])];
}
export function eligibleQuote(item:any){
 const price=item?.pricing;
 if(item?.registrable!==true||item.tier!=='standard'||!domainName.safeParse(item.name).success||!price||!/^[A-Z]{3}$/.test(price.currency)||!/^\d+\.\d{2}$/.test(String(price.registration_cost))||!/^\d+\.\d{2}$/.test(String(price.renewal_cost)))return null;
 const amount=Math.round(Number(price.registration_cost)*100),renewal=Math.round(Number(price.renewal_cost)*100);
 if(amount<=0||!Number.isSafeInteger(amount)||!Number.isSafeInteger(renewal))return null;
 return {domain:item.name,amount,renewal_amount:renewal,currency:price.currency,years:1};
}
// Wersja językowa na wspólnej domenie (store_market_routes) nie ma własnego zakupu domeny ani poczty: korzysta z budowy, która je ma.
export async function ensureLaunch(buildId:string){await baza().query("INSERT INTO store_launches(build_id) SELECT id FROM store_build_runs WHERE id=$1 AND build_mode='full' AND sale_stage<>'design' AND NOT EXISTS(SELECT 1 FROM store_market_routes WHERE build_id=$1) ON CONFLICT DO NOTHING",[buildId]);}
export async function launchState(buildId:string):Promise<{launch:any;quotes:any[];merchant:any;merchant_missing:string[];route?:{domain:string;path:string;owner_build_id:string}|null}>{
 const route=await routeForBuild(buildId);
 if(route){
  const owner=await launchState(route.owner_build_id);
  return {...owner,launch:owner.launch?{...owner.launch,build_id:buildId,shared_from:route.owner_build_id,path:route.path}:null,quotes:[],route};
 }
 const launch=(await baza().query(`SELECT l.build_id,l.state,l.domain,l.contact_email,l.mail_ready,l.tls_ready,l.error,l.approved_at,l.updated_at,
  (SELECT CASE WHEN a.state IN ('starting','running') THEN 'running' ELSE a.state END FROM store_domain_idea_runs a WHERE a.build_id=l.build_id ORDER BY a.created_at DESC LIMIT 1) AS domain_agent
  FROM store_launches l WHERE l.build_id=$1`,[buildId])).rows[0]??null;
 // Najpierw adresy agenta domen (rank w jego kolejności), potem warianty marki: najkrótsze i bez myślnika.
 const quotes=(await baza().query("SELECT id,domain,amount,renewal_amount,currency,years,expires_at FROM store_domain_quotes WHERE build_id=$1 AND expires_at>now() ORDER BY rank,amount,position('-' in domain)>0,length(domain),domain LIMIT 12",[buildId])).rows;
 // Budowa trzyma kopię danych z chwili startu (spójny regulamin); kopia sprzed rozszerzenia profilu ustępuje kompletnemu profilowi.
 const saved=(await baza().query("SELECT l.merchant AS snapshot,p.profile FROM store_launches l LEFT JOIN store_merchant_profile p ON p.id='default' WHERE l.build_id=$1",[buildId])).rows[0];
 const merchant=saved?(!merchantMissing(saved.snapshot).length?saved.snapshot:saved.profile??saved.snapshot??null):null;
 return {launch,quotes,merchant,merchant_missing:launch?merchantMissing(merchant):[]};
}
export async function approveDomain(buildId:string,quoteId:string,actor:string){
 if(await routeForBuild(buildId))throw Error('Ta wersja językowa korzysta ze wspólnej domeny sklepu — nie kupuje osobnej.');
 const c=await baza().connect();try{await c.query('BEGIN');
 const launch=(await c.query('SELECT * FROM store_launches WHERE build_id=$1 FOR UPDATE',[buildId])).rows[0];
 if(!launch)throw Error('Nieznana budowa');
 if((await c.query('SELECT sale_stage FROM store_build_runs WHERE id=$1',[buildId])).rows[0]?.sale_stage==='design')throw Error('Najpierw przygotuj i sprawdź wygląd sklepu');
 if(launch.quote_id===quoteId&&launch.approved_at){await c.query('COMMIT');return launchState(buildId);}
 if(!['proposed','searching','quote_changed'].includes(launch.state)||launch.purchase_started_at)throw Error('Zakup domeny jest już w toku');
 const quote=(await c.query('SELECT * FROM store_domain_quotes WHERE id=$1 AND build_id=$2 AND expires_at>now()',[quoteId,buildId])).rows[0];
 if(!quote)throw Error('Propozycja wygasła. Odśwież dostępność domen.');
 await c.query("UPDATE store_launches SET state='approved',quote_id=$2,domain=$3,contact_email=$4,approved_at=now(),approved_by=$5,error=NULL,updated_at=now() WHERE build_id=$1",[buildId,quoteId,quote.domain,`kontakt@${quote.domain}`,actor]);
 await c.query('COMMIT');return launchState(buildId);
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Wolne .com dla nazw marki (jedna angielska marka, tylko .com): etap Marka sprawdza nazwy, zanim
// powstanie logo, tym samym odczytem rejestratora co propozycje domen sklepu. Nic nie kupuje; wynik to stan z chwili sprawdzenia.
export type ComCheck={name:string;exact:string|null;exact_available:boolean;available:string[]};
export async function comAvailability(names:string[]):Promise<ComCheck[]>{
 const wanted=names.map(name=>{try{return {name,domains:domainCandidates(name)};}catch{return {name,domains:[] as string[]};}});
 const all=[...new Set(wanted.flatMap(w=>w.domains))],free=new Set<string>();
 for(let i=0;i<all.length;i+=20)for(const r of await checkDomains(all.slice(i,i+20)))if(eligibleQuote(r))free.add(String(r.name));
 return wanted.map(w=>({name:w.name,exact:w.domains[0]??null,exact_available:!!w.domains[0]&&free.has(w.domains[0]),available:w.domains.filter(d=>free.has(d))}));
}
export async function checkDomains(domains:string[]){return (await cloudflare({method:'POST',path:`/accounts/${account()}/registrar/domain-check`,body:{domains}})).result?.domains||[];}
/** Nasza marka sklepu: dla ai zatwierdzona marka z przygotowania produktu, dla panelu głównego marka ze snapshotu. product.brand_name
 * to marka konkurencji (Brandova, Clearloop zamiast Kołomir, Merila) — nigdy jej nie używamy. */
export async function storeBrand(buildId:string){
 const saved=(await baza().query('SELECT d.spec FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1',[buildId])).rows[0]?.spec;
 const prepared=saved?.source==='ai'?(await preparedStoreProduct(saved.product_id)).product:null;
 return {name:String((prepared?prepared.brand?.name:saved?.product_snapshot?.brand?.name)||''),spec:saved,prepared};
}
// Agent domen: krótka marka potrafi mieć zajęte wszystkie warianty samej marki, a wolne są adresy z marką i słowem
// o produkcie (korapillow.com, sleepkora.com). Serwer nie zna angielskiego
// słowa o produkcie, więc raz na sklep sesja agenta (store-domain-agent.ts) dobiera adresy z marką i produktem. Jego wolne adresy
// trafiają na górę propozycji i zostają przy każdym odświeżeniu. Nieudana próba może wrócić po godzinie.
export const domainAgentEnabled=()=>process.env.STORE_DOMAIN_AGENT!=='off'&&srodowiskoPodpiete();
export async function domainIdeas(buildId:string):Promise<string[]>{
 const row=(await baza().query("SELECT ideas FROM store_domain_idea_runs WHERE build_id=$1 AND jsonb_array_length(ideas)>0 ORDER BY created_at DESC LIMIT 1",[buildId])).rows[0];
 return Array.isArray(row?.ideas)?row.ideas.map(String):[];
}
async function startDomainAgent(c:any,buildId:string){
 if(!domainAgentEnabled())return false;
 const active=(await c.query("SELECT state FROM store_domain_idea_runs WHERE build_id=$1 AND (state IN ('starting','running','done') OR created_at>now()-interval '1 hour') ORDER BY created_at DESC LIMIT 1",[buildId])).rows[0];
 if(active)return ['starting','running'].includes(active.state);
 await c.query('INSERT INTO store_domain_idea_runs(id,build_id) VALUES($1,$2)',[randomUUID(),buildId]);return true;
}
export const DOMAIN_AGENT_WAIT='Adresy z samą nazwą marki są zajęte — agent dobiera adresy pod produkt i markę (kilka minut).';
/** Zapis wolnych adresów jako propozycji (15 minut, cena z chwili sprawdzenia); rank ustala kolejność w panelu (agent 1…n, warianty marki 100). */
export async function insertQuotes(c:any,buildId:string,quotes:{quote:NonNullable<ReturnType<typeof eligibleQuote>>;rank:number}[]){
 for(const {quote:q,rank} of quotes)await c.query("INSERT INTO store_domain_quotes(id,build_id,domain,amount,renewal_amount,currency,years,expires_at,rank) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '15 minutes',$8)",[randomUUID(),buildId,q.domain,q.amount,q.renewal_amount,q.currency,q.years,rank]);
}
async function propose(row:any){
 const {name}=await storeBrand(row.build_id),ideas=await domainIdeas(row.build_id);
 const candidates=[...new Set([...ideas,...storeDomainCandidates(name)])],results:any[]=[];
 for(let i=0;i<candidates.length;i+=20)results.push(...await checkDomains(candidates.slice(i,i+20)));
 const c=await baza().connect();try{await c.query('BEGIN');await c.query('SELECT 1 FROM store_launches WHERE build_id=$1 FOR UPDATE',[row.build_id]);
 // A concurrent approval owns its quote. A refresh must not change that intent.
 if(!(await c.query("SELECT 1 FROM store_launches WHERE build_id=$1 AND state IN ('searching','proposed','quote_changed')",[row.build_id])).rowCount){await c.query('COMMIT');return;}
 await c.query('UPDATE store_domain_quotes SET expires_at=LEAST(expires_at,now()) WHERE build_id=$1',[row.build_id]);
 const quotes=results.map(r=>eligibleQuote(r)).filter(q=>!!q).map(q=>({quote:q!,rank:ideas.includes(q!.domain)?ideas.indexOf(q!.domain)+1:100}));
 await insertQuotes(c,row.build_id,quotes);
 const agent=await startDomainAgent(c,row.build_id);
 await c.query("UPDATE store_launches SET state='proposed',error=$2,updated_at=now() WHERE build_id=$1",[row.build_id,quotes.length?null:agent?DOMAIN_AGENT_WAIT:'Sprawdzone adresy dla tej marki są zajęte albo nieobsługiwane. Odśwież propozycje, aby ponownie sprawdzić dostępność.']);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
async function startPurchase(row:any){
 const quote=(await baza().query('SELECT * FROM store_domain_quotes WHERE id=$1',[row.quote_id])).rows[0];
 const fresh=eligibleQuote((await checkDomains([row.domain]))[0]);
 if(!fresh||fresh.domain!==quote.domain||fresh.amount!==quote.amount||fresh.currency!==quote.currency||fresh.renewal_amount!==quote.renewal_amount){
  await baza().query("UPDATE store_launches SET state='quote_changed',error='Dostępność lub cena zmieniła się. Wybierz i zatwierdź aktualną propozycję.',approved_at=NULL,quote_id=NULL,domain=NULL,contact_email=NULL WHERE build_id=$1",[row.build_id]);return;
 }
 // Durable intent precedes the only billable call. Any timeout/crash switches to GET reconciliation.
 const claimed=await baza().query("UPDATE store_launches SET state='purchasing',purchase_started_at=now(),updated_at=now() WHERE build_id=$1 AND state='approved' AND approved_at IS NOT NULL AND purchase_started_at IS NULL RETURNING build_id",[row.build_id]);
 if(!claimed.rowCount)return;
 await cloudflare({method:'POST',path:`/accounts/${account()}/registrar/registrations`,body:{domain_name:row.domain,years:1,auto_renew:false,privacy_mode:'redaction',acknowledgements:{fees:{currency:quote.currency,registration_fee:quote.amount/100,renewal_fee:quote.renewal_amount/100}}}});
}
async function reconcilePurchase(row:any){
 const response=await cloudflare({method:'GET',path:`/accounts/${account()}/registrar/registrations/${row.domain}/registration-status`});
 const status=response.result;
 if(status?.state==='succeeded')await baza().query("UPDATE store_launches SET state='configuring',purchased_at=now(),error=NULL,updated_at=now() WHERE build_id=$1",[row.build_id]);
 else if(status?.state==='failed'||status?.state==='action_required')await baza().query("UPDATE store_launches SET state='attention',error=$2,updated_at=now() WHERE build_id=$1",[row.build_id,status.state==='failed'?'Cloudflare odrzucił rejestrację. Zakup nie będzie ponawiany automatycznie.':'Cloudflare wymaga działania właściciela konta: '+String(status.context?.action||'sprawdź rejestrację domeny').slice(0,100)]);
}
async function dns(zone:string,record:any){
 const found=(await cloudflare({method:'GET',path:`/zones/${zone}/dns_records`,query:{type:record.type,name:record.name}})).result||[];
 if(found.some((r:any)=>r.content===record.content&&(record.type!=='MX'||r.priority===record.priority)&&!!r.proxied===!!record.proxied))return false;
 if(found.length)throw Error(`Konflikt istniejącego DNS ${record.type} ${record.name}`);
 await cloudflare({method:'POST',path:`/zones/${zone}/dns_records`,body:{ttl:1,...record}});return true;
}
// Nazwa rekordu poczty z Resend względem domeny (Receiving MX przychodzi z name:"" — bez tego powstaje
// „.sklep.example”, który Cloudflare odrzuca, a wtedy DMARC, weryfikacja poczty i HTTPS nie ruszają).
export function mailRecordName(name:unknown,domain:string){
 const n=String(name??'').trim().replace(/\.$/,'');
 return !n||n==='@'||n===domain?domain:n.endsWith('.'+domain)?n:`${n}.${domain}`;
}
// Kraj odwiedzającego z Cloudflare (r.cf.country) idzie do serwera sklepu jako x-visitor-country — wersja językowa kraju.
export function edgeWorker(domain:string,origin:string){
 domainName.parse(domain);const target=new URL(origin);if(target.protocol!=='https:')throw Error('Wymagany HTTPS origin');
 return `addEventListener('fetch',event=>event.respondWith((async()=>{const r=event.request,u=new URL(r.url);if(u.hostname!==${JSON.stringify(domain)})return new Response('Not found',{status:404});if(u.protocol!=='https:')return Response.redirect('https://'+u.host+u.pathname+u.search,308);const headers=new Headers(r.headers);headers.delete('host');headers.delete('cookie');headers.delete('authorization');if(r.cf&&r.cf.country)headers.set('x-visitor-country',String(r.cf.country));const upstream=${JSON.stringify(target.origin+'/d/'+domain)}+u.pathname+u.search;const response=await fetch(upstream,{method:r.method,headers,body:['GET','HEAD'].includes(r.method)?undefined:r.body,redirect:'manual'});const out=new Response(response.body,response);out.headers.delete('set-cookie');return out;})()));`;
}
async function configure(row:any){
 let zone=row.zone_id;
 if(!zone){const zones=(await cloudflare({method:'GET',path:'/zones',query:{name:row.domain,'account.id':account()}})).result||[];
  if(zones.length!==1||zones[0].account?.id!==account())throw Error('Oczekiwanie na strefę zarejestrowanej domeny');zone=zones[0].id;await baza().query('UPDATE store_launches SET zone_id=$2 WHERE build_id=$1',[row.build_id,zone]);}
 const script=`store-${row.build_id}`;
 if(!row.edge_ready){
  await cloudflare({method:'PUT',path:`/accounts/${account()}/workers/scripts/${script}`,contentType:'application/javascript',rawBody:true,body:edgeWorker(row.domain,process.env.STORE_SHOP_ORIGIN||'http://shops.localhost:8080')});
  await dns(zone,{type:'A',name:row.domain,content:'192.0.2.1',proxied:true});
  const routes=(await cloudflare({method:'GET',path:`/zones/${zone}/workers/routes`})).result||[];
  const existing=routes.find((r:any)=>r.pattern===`${row.domain}/*`);
  if(existing&&existing.script!==script)throw Error('Domena ma już inną stronę');
  if(!existing)await cloudflare({method:'POST',path:`/zones/${zone}/workers/routes`,body:{pattern:`${row.domain}/*`,script}});
  await baza().query('UPDATE store_launches SET edge_ready=true WHERE build_id=$1',[row.build_id]);
 }
 let id=row.resend_domain_id;
 if(!id){const domains=await resend('/domains');const existing=domains.data?.find((d:any)=>d.name===row.domain);
  const domain=existing||await resend('/domains','POST',{name:row.domain,region:'eu-west-1',open_tracking:false,click_tracking:false,capabilities:{sending:'enabled',receiving:'enabled'}});id=domain.id;
  if(!id)throw Error('Brak identyfikatora domeny pocztowej');await baza().query('UPDATE store_launches SET resend_domain_id=$2 WHERE build_id=$1',[row.build_id,id]);}
 const mail=await resend(`/domains/${id}`);
 if(mail.capabilities?.receiving!=='enabled')await resend(`/domains/${id}`,'PATCH',{capabilities:{sending:'enabled',receiving:'enabled'}});
 // Wszystkie rekordy z zakładki Records (nowsze domeny dostają SPF także jako CNAME „rsend”; bez niego
 // domena nie przechodziła weryfikacji). Każdy POST /verify zaczyna weryfikację od nowa i ustawia „pending”, więc wołamy go
 // tylko na starcie, po dodaniu rekordu albo po porażce — w trakcie sprawdzania Resend sam ponawia odczyt DNS.
 let added=false;
 for(const r of mail.records||[]){if(!['TXT','MX','CNAME'].includes(r.type))continue;added=await dns(zone,{type:r.type,name:mailRecordName(r.name,row.domain),content:r.value,...(r.type==='MX'?{priority:r.priority}:{}),proxied:false})||added;}
 added=await dns(zone,{type:'TXT',name:`_dmarc.${row.domain}`,content:'v=DMARC1; p=none',proxied:false})||added;
 if(mail.status!=='verified'){if(added||!['pending','partially_verified','temporary_failure'].includes(mail.status))await resend(`/domains/${id}/verify`,'POST');throw Error('Oczekiwanie na weryfikację DNS poczty');}
 const health=await fetch(`https://${row.domain}/__store_health`,{signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!health.ok||(await health.json()).build_id!==row.build_id)throw Error('Oczekiwanie na HTTPS domeny');
 await baza().query("UPDATE store_launches SET state='ready',mail_ready=true,tls_ready=true,error=NULL,updated_at=now() WHERE build_id=$1",[row.build_id]);
}
// Odnowienie domeny: rejestracja przez API ma auto_renew=false, więc opublikowany sklep zgasłby po roku.
// Cenę odnowienia zatwierdzono razem z zakupem (renewal_amount propozycji); włączamy je, gdy sklep jest opublikowany.
// GET potwierdza stan (PATCH bywa asynchroniczny), więc kolejna tura domyka zapis albo ponawia zmianę.
async function autoRenew(){
 const c=baza();
 const row=(await c.query("SELECT l.build_id,l.domain FROM store_launches l JOIN store_build_runs r ON r.id=l.build_id WHERE l.purchased_at IS NOT NULL AND l.domain IS NOT NULL AND l.auto_renew_at IS NULL AND r.published_hash IS NOT NULL AND (l.auto_renew_attempt_at IS NULL OR l.auto_renew_attempt_at<now()-interval '10 minutes') ORDER BY l.purchased_at LIMIT 1")).rows[0];if(!row)return;
 await c.query('UPDATE store_launches SET auto_renew_attempt_at=now() WHERE build_id=$1',[row.build_id]);
 const path=`/accounts/${account()}/registrar/registrations/${row.domain}`;
 if((await cloudflare({method:'GET',path})).result?.auto_renew===true){await c.query('UPDATE store_launches SET auto_renew_at=now() WHERE build_id=$1',[row.build_id]);return;}
 await cloudflare({method:'PATCH',path,body:{auto_renew:true}});
}
/** Jedna kopia startu sklepów na całą bazę (db.ts jednaKopia). Klucz 42 jest tylko startu sklepów: wspólny klucz z innym workerem
 *  blokowałby jeden drugim, a nieudane wzięcie i tak zwalniało blokadę. */
export const LAUNCH_LOCK:Blokada={klucz:[982771,42]};
export async function launchTick(){
 await jednaKopia(LAUNCH_LOCK,async sygnal=>{
 const c=baza();let row:any;
 try{
  await autoRenew().catch(e=>{if(sygnal.aborted)throw e;console.error('[store-launch] auto-renew',e instanceof Error?e.message:e);});
  sygnal.throwIfAborted();
  row=(await c.query("SELECT l.* FROM store_launches l JOIN store_build_runs r ON r.id=l.build_id WHERE r.sale_stage<>'design' AND l.state IN ('searching','approved','purchasing','configuring','quote_changed') AND l.next_attempt_at<=now() ORDER BY l.updated_at LIMIT 1")).rows[0];if(!row)return;
  await c.query("UPDATE store_launches SET next_attempt_at=now()+interval '1 minute',updated_at=now() WHERE build_id=$1",[row.build_id]);
  if(['searching','quote_changed'].includes(row.state))await propose(row);
  else if(row.state==='approved')await startPurchase(row);
  else if(row.state==='purchasing')await reconcilePurchase(row);
  else if(row.state==='configuring')await configure(row);
 }catch(e){if(sygnal.aborted)throw e;if(row)await c.query('UPDATE store_launches SET error=$2,updated_at=now() WHERE build_id=$1',[row.build_id,e instanceof Error?e.message:'Błąd konfiguracji']);}
 });
}
