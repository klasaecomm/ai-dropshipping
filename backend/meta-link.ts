import {baza} from './db';
import {metaBff} from './commerce-meta';
import {UUID} from './commerce-stripe';
// Sklep do sprzedaży od razu podpięty do konta reklamowego Meta: zakupy idą do piksela konta (CAPI
// z webhooka Stripe), a sprzedaż łączy się z kampaniami tego konta. Konto: META_ACCOUNT_ID, a bez niego jedyne aktywne
// konto z pikselem i stroną.
type Row=Record<string,any>;
export type MetaAccountInfo={id:string;name:string;pixelId:string|null;pageId:string|null;currency:string|null;status:string};
const pick=(row:Row|null|undefined,keys:string[])=>{for(const k of keys){const v=row?.[k];if(v!=null&&String(v).trim())return String(v).trim();}return '';};
const info=(a:Row):MetaAccountInfo=>({id:String(a.id),name:pick(a,['name'])||String(a.id),pixelId:pick(a,['pixelId'])||null,pageId:pick(a,['pageId'])||null,
 currency:pick(a,['currency']).toUpperCase()||null,status:pick(a,['status']).toUpperCase()});
/** Konto z BFF po identyfikatorze (np. konto, z którego poszła kampania — piksel nowego zestawu). */
export async function metaAccountInfo(id:string):Promise<MetaAccountInfo>{
 if(!UUID.test(id))throw Error('Nieprawidłowe konto Meta.');
 const a=await metaBff(`/bff/meta/accounts/${id}`);if(String(a?.id??'')!==id)throw Error('Serwer Meta nie zwrócił konta kampanii.');
 return info(a);
}
let cached:{account:MetaAccountInfo;until:number}|null=null;
export const clearMetaAccountCache=()=>{cached=null;};
export async function defaultMetaAccount(now=Date.now()):Promise<MetaAccountInfo>{
 if(cached&&cached.until>now)return cached.account;
 const configured=process.env.META_ACCOUNT_ID?.trim();let account:MetaAccountInfo;
 if(configured){
  if(!UUID.test(configured))throw Error('META_ACCOUNT_ID nie jest identyfikatorem konta Meta.');
  account=info(await metaBff(`/bff/meta/accounts/${configured}`));
 }else{
  const list=await metaBff('/bff/meta/accounts');
  const usable=(Array.isArray(list)?list:[]).map(info).filter(a=>a.status==='ACTIVE'&&a.pixelId&&a.pageId);
  if(usable.length!==1)throw Error(usable.length?'Kilka kont Meta ma piksel i stronę — ustaw META_ACCOUNT_ID.':'Brak aktywnego konta Meta z pikselem i stroną.');
  account=usable[0];
 }
 cached={account,until:now+5*60_000};
 return account;
}
/** Konto i piksel na sklepach; `force` przepina sklep, który był już podpięty do innego konta. */
export async function linkStores(storeIds:string[],account:MetaAccountInfo,force=false){
 if(!account.pixelId)throw Error(`Konto Meta „${account.name}” nie ma piksela.`);
 const ids=storeIds.filter(id=>UUID.test(id));if(!ids.length)return 0;
 const r=await baza().query(`UPDATE stores SET meta_konto_id=$2,meta_piksel_id=$3,updated_at=now() WHERE id=ANY($1::uuid[])
  AND (${force?'meta_konto_id IS DISTINCT FROM $2 OR meta_piksel_id IS DISTINCT FROM $3':'meta_konto_id IS NULL'})`,[ids,account.id,account.pixelId]);
 return r.rowCount??0;
}
/** Przy tworzeniu sklepów budowy (prepare): test i live dostają konto domyślne, o ile nie mają już swojego. */
export async function linkBuildToMeta(buildId:string){
 const b=(await baza().query('SELECT test_store_id,live_store_id FROM autonomous_store_builds WHERE build_id=$1',[buildId])).rows[0];
 if(!b)return 0;
 return linkStores([b.test_store_id,b.live_store_id],await defaultMetaAccount());
}
