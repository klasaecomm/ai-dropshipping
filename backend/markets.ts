// Rynek docelowy pracy. Globalne ustawienie wybiera rynki NOWYCH prac (kilka naraz, pierwszy
// = główny); każda praca zapisuje snapshot przy przyjęciu (input.market + kolumna market_id), a wznowienie, retry i callback
// czytają zapisany snapshot. Kolejność: kontekst zapisanego artefaktu → kontekst rodzica (kreacja, film, budowa) → bieżące
// zaznaczone rynki tylko dla nowego korzenia pracy (etapy rynkowe — sesja na każdy rynek, reszta — rynek główny).
import {baza} from './db';
import {CURRENCY_RULES,DEFAULT_MARKET_ID,LEGACY_MARKET_ID,MARKET_PROFILES,STORE_LABELS,marketLabel,marketProfile,snapshotMarket,type MarketProfile,type MarketSnapshot} from '../shared/markets';
import {emailLanguages} from './commerce-email-i18n';
export {DEFAULT_MARKET_ID,LEGACY_MARKET_ID,MARKET_PROFILES,marketProfile,snapshotMarket,type MarketProfile,type MarketSnapshot};

/** Etapy, których wynik zależy od rynku klienta (teksty reklam, głos, napisy). Research, marka, dostawca, reklamy i sklep
 *  konkurencji są wspólne dla produktu — nowy rynek nie wymusza ponownego płatnego researchu ani pobierania źródeł. */
export const MARKET_STAGES=['creatives','own'] as const;
export const isMarketStage=(stage:string)=>(MARKET_STAGES as readonly string[]).includes(stage);
/** SQL: rynek wiersza z kolumną market_id; NULL to prace sprzed rynków (jawna grupa legacy-PL). */
export const marketSql=(alias='')=>`COALESCE(${alias?alias+'.':''}market_id,'${LEGACY_MARKET_ID}')`;

export class MarketConflict extends Error {status=409;}
/** Możliwości profilu (bez zgadywania, GET /api/markets): teksty i mowa generatorów, napisy sklepu, maile zamówień, waluta z polityką ceny. */
export const marketCapabilities=(m:Pick<MarketProfile,'language'|'currency'>)=>({content:true,speech:true,store:!!STORE_LABELS[m.language],mail:m.language==='pl'||emailLanguages.includes(m.language),pricing:!!CURRENCY_RULES[m.currency]});
/** Powód, dla którego rynek nie dostanie sklepu (wersji językowej): brak napisów sklepu, maili zamówień albo polityki ceny waluty; null — obsługiwany. */
export function storeSupportProblem(m:MarketProfile){
  const c=marketCapabilities(m),missing=[!c.store&&`napisów sklepu w języku ${m.pl.jezyk}`,!c.mail&&`maili zamówień w języku ${m.pl.jezyk}`,!c.pricing&&`polityki ceny w ${m.currency}`].filter(Boolean);
  return missing.length?`Sklep na rynek ${m.pl.kraj} nie ma jeszcze ${missing.join(', ')}.`:null;
}
/** Nazwa rynku dla operatorki: kraj, a przy kraju z kilkoma językami (Belgia, Szwajcaria) także język. */
export function marketName(id:string){
  const profile=marketProfile(id);if(!profile)return id;
  return MARKET_PROFILES.filter(m=>m.country===profile.country).length>1?`${profile.pl.kraj} (${profile.pl.jezyk})`:profile.pl.kraj;
}

/** Ustawienie panelu (wiele krajów naraz): market_ids to zaznaczone rynki w kolejności, pierwszy jest rynkiem
 *  głównym; market_id/profile/label to zawsze rynek główny (zgodność wstecz z jednym rynkiem). */
export type MarketSetting={market_id:string;market_ids:string[];revision:number;updated_at:string|null;updated_by:string|null;profile:MarketProfile;label:string};
export async function marketSetting(db:{query:(sql:string,args?:any[])=>Promise<any>}=baza()):Promise<MarketSetting>{
  const row=(await db.query("SELECT market_id,market_ids,revision,updated_at,updated_by FROM app_market_setting WHERE id='global'")).rows[0];
  // Nieznane profile (np. wycofane z rejestru) pomijamy; pusta lista = rynek główny z kolumny, a bez niego domyślny.
  const saved:string[]=Array.isArray(row?.market_ids)&&row.market_ids.length?row.market_ids:[row?.market_id];
  const known=[...new Set(saved.filter(id=>!!marketProfile(id)))];
  const ids=known.length?known:[DEFAULT_MARKET_ID],profile=marketProfile(ids[0])!;
  return {market_id:ids[0],market_ids:ids,revision:Number(row?.revision??0),updated_at:row?.updated_at??null,updated_by:row?.updated_by??null,profile,label:marketLabel(profile)};
}
/** Zmiana zaznaczonych rynków (pierwszy = główny). expected_revision chroni przed nadpisaniem z nieaktualnej karty (409). Sama
 *  zmiana niczego nie publikuje, nie kupuje, nie przelicza cen live ani nie uruchamia kampanii — wpływa wyłącznie na kolejne nowe
 *  prace. Pojedynczy identyfikator (stary panel) to lista jednego rynku. */
export async function saveMarketSetting(marketIds:string|string[],expectedRevision:number,actor:string){
  const ids=typeof marketIds==='string'?[marketIds]:marketIds;
  if(!ids.length)throw new Error('Zaznacz co najmniej jeden kraj.');
  if(new Set(ids).size!==ids.length)throw new Error('Kraj jest zaznaczony dwa razy.');
  const unknown=ids.find(id=>!marketProfile(id));if(unknown)throw new Error(`Nieznany profil rynku: ${unknown}.`);
  const r=await baza().query(`INSERT INTO app_market_setting(id,market_id,market_ids,revision,updated_at,updated_by) VALUES('global',$1,$4::text[],1,now(),$3)
    ON CONFLICT(id) DO UPDATE SET market_id=EXCLUDED.market_id,market_ids=EXCLUDED.market_ids,revision=app_market_setting.revision+1,updated_at=now(),updated_by=EXCLUDED.updated_by
    WHERE app_market_setting.revision=$2 RETURNING revision`,[ids[0],expectedRevision,actor,ids]);
  if(!r.rowCount)throw new MarketConflict('Rynek zmieniono w międzyczasie (inna karta). Odśwież panel i wybierz ponownie.');
  return marketSetting();
}
/** Snapshot dla nowego korzenia pracy, który nie jest rozdzielany na kraje: bieżący rynek główny. expectedRevision z panelu
 *  (opcjonalnie) wykrywa nieaktualną kartę. */
export async function marketForNewWork(db:{query:(sql:string,args?:any[])=>Promise<any>},expectedRevision?:number|null){
  return (await marketsForNewWork(db,expectedRevision))[0];
}
/** Snapshoty wszystkich zaznaczonych rynków (pierwszy = główny) dla nowej pracy etapu rynkowego — po jednej sesji na rynek. */
export async function marketsForNewWork(db:{query:(sql:string,args?:any[])=>Promise<any>},expectedRevision?:number|null){
  const setting=await marketSetting(db);
  if(expectedRevision!=null&&expectedRevision!==setting.revision)throw new MarketConflict(`Rynek w panelu jest nieaktualny (teraz: ${setting.market_ids.map(id=>marketProfile(id)!.pl.kraj).join(', ')}). Odśwież panel, zanim zlecisz pracę.`);
  const at=new Date();
  return setting.market_ids.map(id=>snapshotMarket(id,'global-default',at,setting.revision));
}
/** Dopisanie rynku do krajów produktu (flagi na liście): przy przyjęciu pracy rynkowej, w tej samej transakcji. */
export const addProductMarket=(db:{query:(sql:string,args?:any[])=>Promise<any>},productId:string,marketId:string)=>
  db.query('INSERT INTO product_markets(product_id,market_id) VALUES($1,$2) ON CONFLICT(product_id,market_id) DO NOTHING',[productId,marketId]);
/** Zapis rynku nie da się odczytać (uszkodzony albo niezgodny z kolumną market_id): jawny błąd zamiast cichego powrotu do PL. */
export class MarketSnapshotError extends Error {status=409;}
/** Kompletny zapisany snapshot (dane klienta i nazwy do poleceń) zgodny z rynkiem w kolumnie, jeśli ją podano. */
export function validSnapshot(saved:any,marketId?:string|null):saved is MarketSnapshot{
  return !!saved&&typeof saved==='object'&&typeof saved.id==='string'&&typeof saved.language==='string'&&typeof saved.currency==='string'&&typeof saved.country==='string'
    &&!!saved.pl&&!!saved.en&&(!marketId||saved.id===marketId);
}
/** Rynek pracy na istniejących kreacjach/pomysłach (Podobne, Popraw, Narysuj ponownie, film_fix, tekst do Meta, seria): snapshot sesji,
 *  w której powstały albo którą ostatnio zmieniono (kreacja bez własnej sesji — sesja jej pomysłu) — ta sama wersja profilu (profile_version i dane), nie bieżący wpis rejestru.
 *  Wszystkie muszą mieć ten sam rynek i wersję. Brak rynku = jawna grupa legacy-PL; obiekt bez sesji (wgrany plik) nie ma zapisu
 *  wersji — wtedy bieżący profil jego rynku; uszkodzony albo niezgodny snapshot rynku zagranicznego = MarketSnapshotError. */
export async function inheritedMarketFor(db:{query:(sql:string,args?:any[])=>Promise<any>},productId:string,creativeIds:string[],conceptIds:string[]):Promise<MarketSnapshot|null>{
  if(!creativeIds.length&&!conceptIds.length)return null;
  const rows=(await db.query(`SELECT 'creative' AS kind,c.id,c.market_id,COALESCE(c.session_id,k.session_id) AS session_id,s.input->'market' AS snapshot FROM own_creatives c LEFT JOIN own_concepts k ON k.id=c.concept_id
    LEFT JOIN app_sessions s ON s.id=COALESCE(c.session_id,k.session_id) WHERE c.product_id=$1 AND c.id=ANY($2::uuid[])
    UNION ALL SELECT 'concept',k.id,k.market_id,k.session_id,s.input->'market' FROM own_concepts k LEFT JOIN app_sessions s ON s.id=k.session_id WHERE k.product_id=$1 AND k.id=ANY($3::uuid[])`,[productId,creativeIds,conceptIds])).rows;
  if(!rows.length)return null;
  const markets=[...new Set(rows.map((r:any)=>r.market_id??LEGACY_MARKET_ID))];
  if(markets.length>1)throw new Error('Wybrane kreacje należą do różnych rynków. Zleć pracę osobno dla każdego rynku.');
  const market=markets[0] as string,at=new Date();
  if(rows.every((r:any)=>r.market_id==null))return snapshotMarket(LEGACY_MARKET_ID,'legacy',at);
  const versioned:{row:any;snapshot:MarketSnapshot}[]=[];
  for(const row of rows){
    // Prace sprzed rynków (market_id NULL) to legacy-PL bez snapshotu; obiekt bez sesji nie ma zapisanej wersji.
    if(row.market_id==null||row.snapshot==null&&row.session_id==null)continue;
    if(!validSnapshot(row.snapshot,market))throw new MarketSnapshotError(`Zapisany rynek ${row.kind==='creative'?'kreacji':'pomysłu'} ${row.id} jest uszkodzony albo niezgodny z ${market} — nie zgaduję rynku ani wersji profilu. Zleć nową pracę zamiast poprawki.`);
    versioned.push({row,snapshot:row.snapshot});
  }
  if(!versioned.length)return snapshotMarket(market,'inherited',at);
  // Wersja = treść profilu bez pól momentu przypięcia (jsonb ma stałą kolejność kluczy).
  const profileOf=({bound_at:_b,origin:_o,setting_revision:_r,inherited_from:_i,...profile}:MarketSnapshot)=>JSON.stringify(profile);
  const versions=[...new Set(versioned.map(v=>profileOf(v.snapshot)))];
  if(versions.length>1)throw new MarketSnapshotError(`Wybrane kreacje mają różne wersje profilu rynku ${market}. Zleć pracę osobno dla każdej wersji.`);
  const {row,snapshot}=versioned[0];
  return {...structuredClone(snapshot),origin:'inherited',bound_at:at.toISOString(),inherited_from:{kind:row.kind,id:row.id,session_id:row.session_id}};
}
/** Rynek zapisanej sesji: snapshot z input.market. Sesje sprzed rynków (bez snapshotu i bez rynku zagranicznego w kolumnie) to jawna
 *  grupa legacy-PL (ich prompty i tak były polskie); uszkodzony snapshot rynku zagranicznego to błąd, nie polskie polecenia. */
export function sessionMarket(s:any):MarketSnapshot{
  const saved=s?.input?.market,column=s?.market_id??null;
  if(validSnapshot(saved,column))return saved;
  if(saved==null&&(!column||column===LEGACY_MARKET_ID))return snapshotMarket(LEGACY_MARKET_ID,'legacy',new Date(s?.created_at??0));
  throw new MarketSnapshotError(`Zapisany rynek pracy jest uszkodzony (kolumna: ${column??'brak'}, zapis: ${saved?.id??'brak'}) — praca nie zgaduje rynku i nie wraca po cichu do polskiego.`);
}
export const sessionMarketId=(s:any)=>String(s?.market_id??s?.input?.market?.id??LEGACY_MARKET_ID);
