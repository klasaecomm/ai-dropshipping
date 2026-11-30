import { z } from 'zod';
import { getProduct } from '../workflow';
import { propagateFavorite, propagateOwnFavorite } from '../market-favorites';
import { katalog } from './format-library';
import { CHWYTY } from './ad-devices';
import { DEFAULT_HOOK_STRATEGY } from './hook-strategy';
import { marketProfile, marketSetting } from '../markets';
import { activeOwnJob, excludeAngle, removeResearchScreen, researchScreens, uploadResearchScreen } from './store';
import { acceptListenedCopy, acceptListenedFilm, addResult, addRule, cancelCreative, deleteConcept, deleteResult, deleteRule, knownNiches, ownStore, ownView, setInspirationExcluded, saveKpi, saveSetting, setAsideConcept, setForAds, setFavorite, copyFavorites, setCopyFavorite, setPhoto, setUsage, undoCreative, updateResult, updateRule, uploadCreative, uploadPhoto } from './store';

// Trasy trybu „Stwórz własne kreacje” bez kosztu: widok, zasady, „Do reklam”, „Cofnij”, „Przerwij”,
// odkładanie pomysłów, zdjęcie produktu, KPI i wyniki reklam, ustawienia kreacji i wgrywanie plików.
// Płatne zlecenia idą zwykłą trasą etapu: POST /api/products/:id/stages/own/start {request_id, own:{job,…}}.
const UUID=z.string().uuid();
type Helpers={json:(value:any,status?:number)=>Response;body:(req:Request)=>Promise<any>};
const Rule=z.object({tresc:z.string().trim().min(3,'Wpisz, co ma być prawdą na kreacji.').max(600),kiedy:z.string().trim().max(300).default('')});
const Money=z.number().finite().min(0).nullable();
const Day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Podaj datę w formacie RRRR-MM-DD.');
const Result=z.object({creative_id:UUID,nazwa:z.string().trim().max(200).default(''),okno_od:Day,okno_do:Day,waluta:z.string().regex(/^[A-Z]{3}$/,'Waluta to trzy wielkie litery, np. PLN.'),
  wydatek:Money,zakupy:Money,przychod:Money,dni:z.number().int().min(0).max(3650).nullable()}).refine(r=>r.okno_od<=r.okno_do,'Okres musi kończyć się nie wcześniej, niż się zaczyna.');
const fileOf=async(form:FormData,key:string)=>{const f=form.get(key);if(!f||typeof f==='string')throw new Error('Wybierz plik.');const file=f as File;return {bytes:Buffer.from(await file.arrayBuffer()),mimeType:file.type,name:file.name};};

export async function ownRoutes(req:Request,path:string,{json,body}:Helpers):Promise<Response|null>{
  if(path==='/api/own/catalog'&&req.method==='GET')return json({
    // Formaty biblioteki (bez F) z rodzajem materiału: grafika, scenariusz wideo, plan karuzeli.
    formats:katalog.filter(f=>f.tier!=='F').map(({instruction:_i,examples:_e,...f})=>f),
    devices:CHWYTY.map(({id,nazwa,kiedy})=>({id,nazwa,kiedy}))});
  if(path==='/api/own/settings'&&req.method==='GET')return json({hook_strategy:await ownStore.setting('hook_strategy'),hook_strategy_default:DEFAULT_HOOK_STRATEGY});
  if(path==='/api/own/settings'&&req.method==='PUT'){const {hook_strategy}=z.object({hook_strategy:z.string().max(30000)}).parse(await body(req));await saveSetting('hook_strategy',hook_strategy);return json({ok:true});}
  // Biblioteka inspiracji: lista nisz z ostatniego pobrania i usuwanie reklam z biblioteki niszy.
  if(path==='/api/own/niches'&&req.method==='GET')return json({niches:await knownNiches()});
  const ins=path.match(/^\/api\/own\/inspirations\/([^/]+)\/(exclude|restore)$/);
  if(ins&&req.method==='POST'){await setInspirationExcluded(UUID.parse(ins[1]),ins[2]==='exclude');return json({ok:true});}
  const m=path.match(/^\/api\/products\/([^/]+)\/own(?:\/(.*))?$/);if(!m)return null;
  const productId=UUID.parse(m[1]);const rest=m[2]??'';
  await getProduct(productId);
  // Rynek widoku: ?market= z panelu albo bieżący globalny default.
  const viewMarket=async()=>{const m=new URL(req.url).searchParams.get('market');return m&&marketProfile(m)?m:(await marketSetting()).market_id;};
  if(rest===''&&req.method==='GET')return json(await ownView(productId,await viewMarket()));
  if(rest==='rules'&&req.method==='POST'){const r=Rule.parse(await body(req));return json(await addRule(productId,r.tresc,r.kiedy),201);}
  let x=rest.match(/^rules\/([^/]+)$/);
  if(x&&req.method==='PATCH'){const patch=z.object({tresc:z.string().trim().min(3).max(600).optional(),kiedy:z.string().trim().max(300).optional(),aktywna:z.boolean().optional()}).parse(await body(req));return json(await updateRule(productId,UUID.parse(x[1]),patch));}
  if(x&&req.method==='DELETE'){await deleteRule(productId,UUID.parse(x[1]));return json({ok:true});}
  x=rest.match(/^creatives\/([^/]+)\/(for-ads|undo|cancel|favorite|listened)$/);
  if(x&&req.method==='POST'){
    const id=UUID.parse(x[1]);
    if(x[2]==='for-ads'){const {value}=z.object({value:z.boolean()}).parse(await body(req));await setForAds(productId,id,value);}
    // Serduszko „Własnej” idzie też na jej tłumaczenia (albo oryginał i pozostałe kraje) — market-favorites.ts.
    else if(x[2]==='favorite'){const {value}=z.object({value:z.boolean()}).parse(await body(req));await setFavorite(productId,id,value);await propagateOwnFavorite(productId,id,value);}
    else if(x[2]==='cancel')await cancelCreative(productId,id);
    else if(x[2]==='listened'){const {despite_issues}=z.object({despite_issues:z.boolean().optional()}).parse(await body(req));await acceptListenedFilm(productId,id,despite_issues===true);}
    else await undoCreative(productId,id);
    return json({ok:true});
  }
  // Usunięcie angle'a z powodem (np. zbyt podobny do reszty).
  x=rest.match(/^angles\/([^/]+)\/delete$/);
  if(x&&req.method==='POST'){const {reason}=z.object({reason:z.string().trim().min(3,'Podaj powód usunięcia.').max(500)}).parse(await body(req));await excludeAngle(productId,UUID.parse(x[1]),reason);return json({ok:true});}
  x=rest.match(/^concepts\/([^/]+)(?:\/(set-aside))?$/);
  if(x&&x[2]&&req.method==='POST'){const {value}=z.object({value:z.boolean()}).parse(await body(req));await setAsideConcept(productId,UUID.parse(x[1]),value);return json({ok:true});}
  if(x&&!x[2]&&req.method==='DELETE'){await deleteConcept(productId,UUID.parse(x[1]));return json({ok:true});}
  // Ulubione kopie konkurencji — po pliku kopii; serduszko idzie też na tę samą kopię w pozostałych krajach.
  if(rest==='copy-favorites'&&req.method==='GET')return json({asset_ids:await copyFavorites(productId)});
  if(rest==='copy-favorites'&&req.method==='POST'){const {asset_id,value}=z.object({asset_id:UUID,value:z.boolean()}).parse(await body(req));await setCopyFavorite(productId,asset_id,value);await propagateFavorite(productId,asset_id,value);return json({ok:true});}
  if(rest==='copy-listened'&&req.method==='POST'){const {asset_id,despite_issues}=z.object({asset_id:UUID,despite_issues:z.boolean().optional()}).parse(await body(req));await acceptListenedCopy(productId,asset_id,despite_issues===true);return json({ok:true});}
  if(rest==='usage'&&req.method==='PUT'){const {uzycie}=z.object({uzycie:z.string().trim().min(10,'Opisz w jednym, dwóch zdaniach, jak produkt działa.').max(800)}).parse(await body(req));await setUsage(productId,uzycie);return json({ok:true});}
  if(rest==='photo'&&req.method==='PUT'){const {asset_id}=z.object({asset_id:UUID}).parse(await body(req));await setPhoto(productId,asset_id);return json({ok:true});}
  if(rest==='photo/upload'&&req.method==='POST')return json(await uploadPhoto(productId,await fileOf(await req.formData(),'file')),201);
  // Screeny do researchu: lista, wgranie (z dopiskiem), usunięcie.
  if(rest==='research-screens'&&req.method==='GET')return json({screens:await researchScreens(productId),active:await activeOwnJob(productId)});
  if(rest==='research-screens'&&req.method==='POST'){const form=await req.formData();const note=form.get('note');return json(await uploadResearchScreen(productId,await fileOf(form,'file'),typeof note==='string'?note:''),201);}
  const screen=rest.match(/^research-screens\/([0-9a-f-]{36})\/delete$/);
  if(screen&&req.method==='POST'){await removeResearchScreen(productId,UUID.parse(screen[1]));return json({ok:true});}
  if(rest==='kpi'&&req.method==='PUT'){await saveKpi(productId,await body(req));return json({ok:true});}
  if(rest==='results'&&req.method==='POST')return json(await addResult(productId,Result.parse(await body(req))),201);
  x=rest.match(/^results\/([^/]+)$/);
  if(x&&req.method==='PATCH'){await updateResult(productId,UUID.parse(x[1]),Result.parse(await body(req)));return json({ok:true});}
  if(x&&req.method==='DELETE'){await deleteResult(productId,UUID.parse(x[1]));return json({ok:true});}
  if(rest==='upload'&&req.method==='POST'){
    const form=await req.formData();const text=(k:string)=>{const v=form.get(k);return typeof v==='string'?v:'';};
    const czas=Number(text('czas'));
    return json(await uploadCreative(productId,await fileOf(form,'file'),{aspect:text('aspect')||'4:5',opis:text('opis'),czas:Number.isFinite(czas)&&czas>0?czas:null,market_id:marketProfile(text('market'))?text('market'):await viewMarket()}),201);
  }
  return null;
}
