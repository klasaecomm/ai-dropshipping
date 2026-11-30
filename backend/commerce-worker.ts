import {baza,jednaKopia,type Blokada} from './db';
import {env} from './commerce-stripe';
import {recoverStripeEvents} from './commerce-webhook';
import {processFulfillmentOutbox} from './commerce-fulfillment';
import {syncSupplierOrders} from './commerce-supplier-sync';
import {supplierPayTick} from './commerce-supplier-pay';
import {serviceLoginTick} from './service-login';
import {facebookPageTick,facebookSessionTick} from './facebook-pages';
import {monitorEmailDeliveries,sendOrderEmails} from './commerce-emails';
import {parcelTick} from './parcel-tracking';
import {mailSpamTick} from './mail-spam';
import {cancelMailTick,cancellationTick} from './order-cancel';
import {supplierReorderTick} from './supplier-reorder';
import {metaEventsTick} from './store-meta-events';
import {checkoutImagesTick} from './checkout-images';
import {promoTick} from './commerce-builder';
import {manualOfferTick,versionPriceTick} from './store-runtime';
import {deliverMetaPurchases} from './commerce-meta';
import {autostopTick} from './meta-autostop';
import {campaignStateTick} from './campaign-state';
import {metaInsightsTick} from './meta-insights';
import {launchTick} from './meta-launch';
import {supplierRefreshTick} from './supplier-refresh';
import {operatorAlertTick} from './operator-attention';
import {pageAccessTick} from './campaign-panel';
import {storeTranslationTick} from './store-versions';
import {storeProductNameTick} from './store-product-name-tick';
import {marketFillTick} from './product-market-fill';
import {campaignStartTick,finaleTick} from './product-finale';
import {campaignAdditionsTick} from './campaign-additions';
import {marketFavoritesTick} from './market-favorites';
// Worker sprzedaży w procesie zamiast osobnego zadania cyklicznego: odzysk zdarzeń Stripe, outbox realizacji, synchronizacja
// z dostawcą, płatność u dostawcy przez agenta, Strony marek na Facebooku przez agenta, maile, przełączenie promocji, wersje językowe sklepów na kraje produktów, uzupełnianie reklam dodanych krajów produktu, serduszka kopii odziedziczone między krajami, publikacja produktów ze zgodą i wstrzymane kampanie krajów, dokończenie startów kampanii z panelu, automat wyłączania zestawów reklam (sam pilnuje odstępu 30 min) i alerty „Wymaga uwagi”. Blokada doradcza w Postgresie: jeden przebieg naraz na całą bazę (wiele podów).
// Blokada na wspólnym połączeniu poda (db.ts jednaKopia), a kroki na zwykłych połączeniach z puli: przebieg (Stripe,
// Meta, dostawca, AI) nie trzyma już przez cały czas osobnego połączenia zaplecza.
export const COMMERCE_LOCK:[number,number]=[982771,30];
const COMMERCE:Blokada={klucz:COMMERCE_LOCK};
export async function commerceTick(){
 const r=await jednaKopia(COMMERCE,async sygnal=>{
  const out:Record<string,unknown>={},ok:string[]=[],failed:Record<string,string>={};
  // Każdy krok osobno: awaria jednego (np. BFF) nie zatrzymuje pozostałych, tak jak osobne wywołania w zadaniu cyklicznym.
  for(const [name,step] of [
   ['recover',()=>recoverStripeEvents({limit:10,leaseSeconds:600})],
   ['outbox',()=>processFulfillmentOutbox({limit:10,leaseSeconds:600,retrySeconds:900})],
   ['supplier',()=>syncSupplierOrders({limit:25,source:'worker'})],
   // Zamknięte u dostawcy, bo nie zapłaciliśmy (supplier-reorder.ts): nowa runda zamówienia przed krokiem zwrotów.
   ['supplier_reorder',()=>supplierReorderTick()],
   // Anulowania i zwroty (order-cancel.ts): po odczycie u dostawcy, przed agentem płatności (on anuluje opłacone w AliExpress).
   ['cancellations',()=>cancellationTick()],
   // Logowanie kont z panelu: wynik agenta i sprawdzenie logowania także wtedy, gdy nikt nie patrzy — przed płatnością i Stronami.
   ['service_logins',()=>serviceLoginTick()],
   ['supplier_pay',()=>supplierPayTick()],
   ['facebook_pages',()=>facebookPageTick()],
   ['facebook_session',()=>facebookSessionTick()],
   // Paczka po wysyłce: maile przewoźników z adresu przekazania i nieznane zwroty śledzenia → etap paczki, przed mailami.
   ['parcels',()=>parcelTick()],
   ['emails',()=>sendOrderEmails({limit:20})],
   // Doręczenia maili: stan nadanych wiadomości z Resend i kopie w Poczcie — odbicie trafia do „Wymaga uwagi”.
   ['email_delivery',()=>monitorEmailDeliveries({limit:25})],
   ['meta',()=>deliverMetaPurchases({limit:20})],
   // Ścieżka zakupu do Conversions API: ponowienia zdarzeń strony i porządek kolejki.
   ['meta_events',()=>metaEventsTick()],
   // Zdjęcia pozycji w kasie Stripe: packshot każdego koloru rysuje się w tle, krok tylko go zleca.
   ['checkout_images',()=>checkoutImagesTick()],
   // Ceny krajów za ceną sklepu głównego: zmiana ceny w PL przechodzi na wersje, zanim promocja policzy przekreślenie.
   // Cena ręczna sprzed zasady ceny na start: przekreślenie po prawdziwej obniżce albo faza startowa — przed wersjami krajów.
   ['manual_prices',()=>manualOfferTick()],
   ['market_prices',()=>versionPriceTick()],
   ['promo',()=>promoTick()],
   // Nazwa produktu w kasie i mailach ze sklepu rynku: wersje sklepów bez ustalonej nazwy i jednorazowe wznowienie budów
   // zablokowanych na roboczej nazwie z panelu.
   ['store_product_names',()=>storeProductNameTick()],
   // Wersje językowe na kraje produktu: sklep główny po zaliczonym odbiorze → wersja na każdy obsługiwany kraj, raz.
   ['store_translations',()=>storeTranslationTick()],
   // Kraje produktu z uzupełnianiem: brakujące reklamy dodanych krajów po kolei, z prac rynku głównego.
   ['market_fill',()=>marketFillTick()],
   // Ulubione między krajami: kopia kraju po powstaniu dziedziczy serduszko odpowiednika — przed kampaniami krajów.
   ['market_favorites',()=>marketFavoritesTick()],
   // Finał produktu: publikacja po zgodzie „Opublikuj sklep” i wstrzymane kampanie krajów — przed startami kampanii.
   ['product_finale',()=>finaleTick()],
   // Starty kampanii kończy serwer, nie otwarty ekran — przed automatem, żeby zakończony od razu był pod ochroną.
   ['meta_launches',()=>launchTick()],
   // „Uruchom kampanię” jako zlecenie: kraje po kolei, po przerwie Meta od miejsca, w którym stanęły — przed automatem.
   ['campaign_starts',()=>campaignStartTick()],
   // Kreacje dokładane serduszkiem do kampanii, która już powstała — po startach, przed automatem.
   ['campaign_additions',()=>campaignAdditionsTick()],
   // Wyniki Meta do bazy: ekrany kampanii i automat czytają bazę; po startach kampanii (zapisy mają pierwszeństwo), przed automatem.
   ['meta_insights',()=>metaInsightsTick()],
   ['autostop',()=>autostopTick()],
   // Faktyczny stan kampanii z panelu (campaign-state.ts) co 3 min — po automacie, przed „Wymaga uwagi”.
   ['campaign_state',()=>campaignStateTick()],
   ['meta_page_access',()=>pageAccessTick()],
   // Dane wybranych ofert AliExpress (cena SKU, wysyłka do PL) odświeżane raz na dobę.
   ['supplier_refresh',()=>supplierRefreshTick()],
   // Filtr spamu Poczty: nowe wiadomości z zewnątrz ocenia gpt-6.1-terra (low) — spam do folderu „Spam”, nie do skrzynki.
   // Na końcu: niepilne, a przerwa w AI nie opóźnia startów kampanii ani maili zamówień.
   ['mail_spam',()=>mailSpamTick()],
   // Prośba o anulowanie w mailu klienta (order-cancel.ts): po filtrze spamu, ta sama ścieżka co link z potwierdzenia.
   ['cancel_mail',()=>cancelMailTick()],
   // „Wymaga uwagi” po wszystkich krokach: pozycje z bieżącego stanu, pilne mailem od razu, reszta rano.
   ['alerts',()=>operatorAlertTick()],
  ] as [string,()=>Promise<unknown>][]){
   // Utrata blokady (db.ts jednaKopia): koniec przebiegu przed kolejnym krokiem, bez zapisu „porażki” kroku do serii błędów.
   sygnal.throwIfAborted();
   try{out[name]=await step();ok.push(name);}
   catch(e){if(sygnal.aborted)throw e;const error=e instanceof Error?e.message:String(e);out[name]={error};failed[name]=error;console.error('[commerce-worker]',name,error);}
  }
  await recordSteps(ok,failed).catch(e=>console.error('[commerce-worker] steps',e instanceof Error?e.message:String(e)));
  return out;
 });
 return r.ran?r.value:null;
}
// Błąd kroku zostaje w bazie (wcześniej tylko console.error): seria błędów z rzędu trafia do „Wymaga uwagi”, udany przebieg ją zeruje.
export async function recordSteps(ok:string[],failed:Record<string,string>){
 if(ok.length)await baza().query('UPDATE commerce_worker_steps SET error_count=0,last_error=NULL,error_since=NULL,last_ok_at=now() WHERE name=ANY($1) AND error_count>0',[ok]);
 for(const [name,error] of Object.entries(failed))await baza().query(`INSERT INTO commerce_worker_steps(name,error_count,last_error,error_since,last_error_at) VALUES($1,1,$2,now(),now())
  ON CONFLICT(name) DO UPDATE SET error_count=commerce_worker_steps.error_count+1,last_error=$2,error_since=COALESCE(commerce_worker_steps.error_since,now()),last_error_at=now()`,[name,error.slice(0,2000)]);
}
// COMMERCE_WORKERS=on uruchamia worker; domyślnie wyłączony, bo nie może pracować równolegle z zewnętrznym zadaniem cyklicznym robiącym to samo.
export function startCommerceWorker(intervalMs=Number(env('COMMERCE_WORKER_INTERVAL_MS')??60_000)){
 if(env('COMMERCE_WORKERS')!=='on')return null;
 let work:Promise<unknown>|undefined;
 const run=()=>{if(!work)work=commerceTick().catch(e=>console.error('[commerce-worker]',e instanceof Error?e.message:String(e))).finally(()=>{work=undefined;});};
 const timer=setInterval(run,Number.isFinite(intervalMs)&&intervalMs>=5000?intervalMs:60_000);timer.unref();run();
 return async()=>{clearInterval(timer);await work;};
}
