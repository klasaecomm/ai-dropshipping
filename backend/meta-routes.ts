import {ZodError} from 'zod';
import {CommerceError,UUID} from './commerce-stripe';
import {PERIODS,type Period} from './commerce-finance';
import {META_ID,campaignAdResults,campaignOverview,metaAccounts,setBudget,setStatus,type Level} from './meta-ads';
import {appendAdSet,appendStatus,launchGroupStatus,launchOptions,launchProducts,launchStatus,resumeCompletion,startLaunch,startLaunchGroup} from './meta-launch';
import {campaignAppView,saveAutostopRules} from './meta-autostop';
import {marketProfile,marketSetting} from './markets';
import {adPage,businessId,facebookPageStatus,requestFacebookPage,requestFacebookSessionCheck} from './facebook-pages';
import {pagePromotion,ensurePageAccess,productCampaigns} from './campaign-panel';
import {defaultMetaAccount} from './meta-link';
import {baza} from './db';
import {accountState,refreshAfterChange,saveCampaignStates,withDelivery} from './campaign-state';
import {productFunnel} from './store-stats';
import {periodRange} from './commerce-finance';
// Trasy ekranu „Kampanie” — za logowaniem panelu (server.ts), jak /api/commerce/*.
const ok=(value:unknown,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store'}});
async function body(req:Request){try{const v=await req.json();if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v as Record<string,any>;}catch{throw new CommerceError('Nieprawidłowe żądanie',400);}}
const accountId=(v:unknown)=>{const id=String(v??'');if(!UUID.test(id))throw new CommerceError('Wybierz konto reklamowe.',400);return id;};
const metaId=(v:unknown)=>{const id=String(v??'');if(!META_ID.test(id))throw new CommerceError('Nieprawidłowy identyfikator Meta.',400);return id;};
const period=(v:string|null)=>{const p=v||'last_7d';if(!PERIODS.includes(p as Period))throw new CommerceError('Nieprawidłowy okres.',400);return p as Period;};
const oneOf=<T extends string>(v:unknown,values:readonly T[])=>{if(!values.includes(v as T))throw new CommerceError('Nieprawidłowe żądanie',400);return v as T;};
export async function metaApi(req:Request):Promise<Response|null>{
 const u=new URL(req.url),path=u.pathname,q=u.searchParams,get=req.method==='GET',post=req.method==='POST';
 if(!path.startsWith('/api/meta/'))return null;
 try{
  if(path==='/api/meta/accounts'&&get){
   const account=await defaultMetaAccount();
   return ok({accounts:await metaAccounts(),defaultAccountId:account.id});
  }
  if(path==='/api/meta/campaigns'&&get){
   const account=accountId(q.get('accountId'));
   const [overview,state]=await Promise.all([campaignOverview(account,period(q.get('preset'))),accountState(account)]);
   // Kampanie z panelu: zlecenie, automat wyłączania i dodane zestawy; awaria tej części nie zabiera tabeli kampanii.
   const app=await campaignAppView(overview.campaigns.map(c=>c.id)).catch(e=>({autostop:null,campaigns:{},error:e instanceof Error?e.message:String(e)}));
   // Faktyczny stan (shared/campaign-delivery.ts): kampania z wstrzymanymi przez automat zestawami nie jest „Aktywna”; kampanie z panelu
   // zapisują go od razu (krok „Kampania” produktu i „Wymaga uwagi” czytają bazę).
   const campaigns=withDelivery(overview.campaigns,app.campaigns as Record<string,any>,state);
   await saveCampaignStates(account,campaigns.filter(c=>(app.campaigns as Record<string,unknown>)[c.id]).map(c=>({id:c.id,delivery:c.delivery})),state).catch(e=>console.error('[campaign-state]',e instanceof Error?e.message:String(e)));
   // Nazwy produktów kampanii z panelu: filtr „Produkt” i link do produktu przy kampanii.
   const ids=[...new Set(Object.values(app.campaigns as Record<string,{productId?:string}>).map(c=>c.productId).filter((id):id is string=>!!id&&UUID.test(id)))];
   const products=ids.length?(await baza().query('SELECT id,name FROM ai_product_search_results WHERE id=ANY($1::uuid[])',[ids])).rows:[];
   return ok({...overview,campaigns,account:{status:state.status,error:state.error},app,products});
  }
  if(path==='/api/meta/ad-results'&&get)return ok(await campaignAdResults(accountId(q.get('accountId')),metaId(q.get('campaignId')),period(q.get('preset'))));
  if(path==='/api/meta/status'&&post){
   const b=await body(req),level=oneOf<Level>(b.level,['campaign','adset','ad']),id=metaId(b.id),campaign=b.campaignId==null?null:metaId(b.campaignId);
   const result=await setStatus(accountId(b.accountId),level,id,oneOf(b.action,['pause','activate'] as const),campaign);
   // Stan kampanii z panelu od razu po zmianie (exchange zapisuje zmieniony obiekt synchronicznie).
   await refreshAfterChange(accountId(b.accountId),level==='campaign'?id:campaign);
   return ok(result);
  }
  if(path==='/api/meta/budget'&&post){
   const b=await body(req);
   return ok(await setBudget(accountId(b.accountId),oneOf(b.level,['campaign','adset'] as const),metaId(b.id),Number(b.dailyBudget)));
  }
  if(path==='/api/meta/launch/products'&&get)return ok({products:await launchProducts()});
  if(path==='/api/meta/launch/options'&&get){const id=q.get('productId')??'';if(!UUID.test(id))throw new CommerceError('Wybierz produkt.',400);
   // Rynek ekranu kampanii: ?market= z panelu albo bieżący globalny default.
   const market=q.get('market');return ok(await launchOptions(id,market&&marketProfile(market)?market:(await marketSetting()).market_id));}
  if(path==='/api/meta/launch'&&post)return ok({launch:await startLaunch(await body(req))},202);
  // Pakiet kampanii na kraje: osobna kampania na każdy zaznaczony kraj produktu, wynik i postęp per kraj.
  if(path==='/api/meta/launch-group'&&post)return ok({group:await startLaunchGroup(await body(req))},202);
  if(path==='/api/meta/launch-group'&&get){const id=q.get('id')??'';if(!UUID.test(id))throw new CommerceError('Nieprawidłowe uruchomienie.',400);return ok({group:await launchGroupStatus(id)});}
  if(path==='/api/meta/adsets'&&post)return ok({append:await appendAdSet(await body(req))},201);
  if(path==='/api/meta/adsets/status'&&get){const id=q.get('id')??'';if(!UUID.test(id))throw new CommerceError('Nieprawidłowe zlecenie zestawu.',400);return ok({append:await appendStatus(id)});}
  // Strona marki na Facebooku (facebook-pages.ts): stan i zlecenie agentowi z ekranu kampanii.
  if(path==='/api/meta/facebook-page'&&get){const id=q.get('productId')??'';if(!UUID.test(id))throw new CommerceError('Wybierz produkt.',400);return ok(await facebookPageStatus(id));}
  if(path==='/api/meta/facebook-page'&&post){const b=await body(req),id=String(b.productId??'');if(!UUID.test(id))throw new CommerceError('Wybierz produkt.',400);
   return ok(await requestFacebookPage(id,typeof b.notes==='string'?b.notes:null),202);}
  // Panel kampanii produktu: czy reklamy mogą iść ze Strony marki (fresh=1 — „Sprawdź ponownie”) i monitoring kampanii produktu.
  if(path==='/api/meta/page-promotion'&&get){const id=q.get('productId')??'';if(!UUID.test(id))throw new CommerceError('Wybierz produkt.',400);
   // businessId: portfolio, w którym admin przypisuje Stronę użytkownikowi systemowemu konta (instrukcja w kroku Strony).
   const page=await adPage(id);if(!page)return ok({page:null,account:null,promotion:null,businessId:businessId()});
   const account=await defaultMetaAccount();
   return ok({page,account:{id:account.id,name:account.name},promotion:await pagePromotion(account.id,page.id,q.get('fresh')==='1'),businessId:businessId()});}
  if(path==='/api/meta/page-access'&&post){const b=await body(req),id=String(b.productId??'');if(!UUID.test(id))throw new CommerceError('Wybierz produkt.',400);
   const page=await adPage(id);if(!page)throw new CommerceError('Produkt nie ma Strony marki.',409);
   const account=await defaultMetaAccount();
   return ok({page,account:{id:account.id,name:account.name},promotion:await ensurePageAccess(account.id,page.id),businessId:businessId()});}
  if(path==='/api/meta/product-campaigns'&&get)return ok(await productCampaigns(q.get('productId')??'',period(q.get('preset'))));
  // Ścieżka klienta w sklepie bez cookies (store-stats.ts): ten sam okres co wyniki kampanii, dni w strefie Warszawy.
  if(path==='/api/meta/product-funnel'&&get){const r=periodRange(period(q.get('preset')),'Europe/Warsaw');return ok(await productFunnel(q.get('productId')??'',{from:r.from,to:r.to}));}
  // „Sprawdź logowanie”: przebieg sprawdzający od razu (ten sam rusza po udanym logowaniu przez agenta, service-login.ts).
  if(path==='/api/meta/facebook-session'&&post)return ok(await requestFacebookSessionCheck(),202);
  if(path==='/api/meta/autostop/rules'&&post)return ok(await saveAutostopRules(await body(req)));
  // „Wznów” niepełnej kampanii z nieudanego startu: nowa pula prób dokończenia — robi to worker w najbliższym takcie.
  if(path==='/api/meta/launch/complete'&&post){const b=await body(req),id=String(b.launchId??'');if(!UUID.test(id))throw new CommerceError('Nieprawidłowe uruchomienie.',400);return ok({launch:await resumeCompletion(id)});}
  if(path==='/api/meta/launch/status'&&get){const id=q.get('id')??'';if(!UUID.test(id))throw new CommerceError('Nieprawidłowe uruchomienie.',400);return ok({launch:await launchStatus(id)});}
  return ok({error:'Nie znaleziono.'},404);
 }catch(e){
  const message=e instanceof Error?e.message:'Nie udało się połączyć z Meta.';
  // Brak adresu serwera Meta to konfiguracja (503), odmowa lub błąd Meta to błąd bramy (502).
  const status=e instanceof CommerceError?e.status:e instanceof ZodError?400:/META_BFF_URL/.test(message)?503:502;
  if(status>=500)console.error('[meta-api]',path,message);
  return ok({error:message},status);
 }
}
