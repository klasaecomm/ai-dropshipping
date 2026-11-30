import {baza} from './db';
// Nazwy w Meta = DNA kreacji: po nazwie widać, jaka to kreacja, a dane da się ciąć wg dowolnej zmiennej (kąt, grupa,
// format, poziom świadomości, model) i patrzeć na konwersje. Konwencja (docs/kampanie-nazewnictwo.md)
// dopasowana do dropshippingu: produktów i krajów jest wiele, więc MARKA i KRAJ są pierwszymi polami. Nazwy składa kod z danych,
// które już mamy (own_concepts, own_creatives, kopie konkurencji) — bez ręcznego wpisywania i bez dodatkowego AI.
//   kampania  MARKA_KRAJ_SPRZEDAZ_DATA                         MARKA_PL_SPRZEDAZ_2026-10-26
//   zestaw    MARKA_KRAJ_ZDJECIA | _WIDEO (Nowy zestaw: +_DATA-GGMM)  MARKA_PL_ZDJECIA
//   reklama   MARKA_KRAJ_KREACJA_TEST_FORMAT_KAT_STYL_SWIADOMOSC_MODEL_DATA
//             MARKA_PL_W11_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26
// Pola rozdziela „_”, w polu tylko wielkie litery ASCII, cyfry i „-” (bez polskich znaków — filtry Meta i eksport do arkusza);
// nieznane pole = BRAK, więc pozycje pól są zawsze te same (podział po „_” daje kolumny arkusza).
export type Media='image'|'video';
export const SEP='_',UNKNOWN='BRAK';
/** Limit długości nazwy w Meta jest wyższy; pola mają własne limity, więc nazwa reklamy mieści się z zapasem. */
export const NAME_MAX=200;
const PL:Record<string,string>={ą:'a',ć:'c',ę:'e',ł:'l',ń:'n',ó:'o',ś:'s',ź:'z',ż:'z'};
/** Kod pola: wielkie litery ASCII, cyfry i „-” (słowa łączy „-”), najwyżej `max` znaków ucięte na granicy słowa. */
export function nameCode(value:unknown,fallback=UNKNOWN,max=24){
 const words=String(value??'').toLowerCase().replace(/[ąćęłńóśźż]/g,c=>PL[c]).normalize('NFKD').replace(/[̀-ͯ]/g,'').toUpperCase()
  .split(/[^A-Z0-9]+/).filter(Boolean);
 let out='';
 for(const w of words){const next=out?`${out}-${w}`:w;if(next.length>max)break;out=next;}
 return out||(words[0]?.slice(0,max)??'')||fallback;
}
const STOP=new Set(['I','Z','ZE','W','WE','NA','DO','OD','PO','BEZ','SIE','A','O','U','DLA','PRZY','PRZEZ','ORAZ','LUB','ALBO','TO','JEST','NIE','JAK','ZA','POD','NAD','THE','AND','OF']);
/** Kąt z nazwy grupy angle'a („Sucha i swędząca skóra” → SUCHA-SWEDZACA-SKORA): bez spójników, do 20 znaków. */
export function angleCode(name:unknown){
 const words=nameCode(name,'',200).split('-').filter(w=>w&&!STOP.has(w));
 return nameCode(words.join(' '),UNKNOWN,20);
}
const MEDIA_CODE:Record<Media,string>={video:'WIDEO',image:'ZDJECIA'};
const brandCode=(brand:string)=>nameCode(brand,'SKLEP',20);
const tagCode=(tag:string)=>nameCode(tag,'PL',8);
export const campaignName=(o:{brand:string;tag:string;day:string})=>[brandCode(o.brand),tagCode(o.tag),'SPRZEDAZ',nameCode(o.day,'0000-00-00',10)].join(SEP);
/** Zestaw startu (wideo albo zdjęcia); „Nowy zestaw” ma znacznik czasu, żeby nazwa była niepowtarzalna w kampanii. */
export const adSetName=(o:{brand:string;tag:string;media:Media|'mixed';stamp?:string})=>
 [brandCode(o.brand),tagCode(o.tag),o.media==='mixed'?'MIESZANY':MEDIA_CODE[o.media],...(o.stamp?[nameCode(o.stamp,'',16)]:[])].join(SEP);
/** Typ zestawu z jego nazwy — nowej („…_WIDEO”) i dawnej („Marka — PL — wideo”); „Uruchom kampanię” zmienia budżet po typie. */
export function adSetMedia(name:string):Media|null{
 if(/(?:^|_)WIDEO$|—\s*wideo$/i.test(name.trim()))return 'video';
 if(/(?:^|_)ZDJECIA$|—\s*zdj[eę]cia$/i.test(name.trim()))return 'image';
 return null;
}

/** DNA kreacji: pola nazwy reklamy po marce i kraju. */
export type CreativeDna={kreacja:string;test:'NOWA'|'WARIANT'|'KOPIA';format:string;kat:string;styl:string;swiadomosc:string;model:string;data:string};
export const adName=(o:{brand:string;tag:string;dna:CreativeDna})=>[brandCode(o.brand),tagCode(o.tag),o.dna.kreacja,o.dna.test,o.dna.format,o.dna.kat,o.dna.styl,
 o.dna.swiadomosc,o.dna.model,o.dna.data].join(SEP).slice(0,NAME_MAX);
/** Kreacja bez zapisu w bazie (np. kopia usunięta później): numer pozycji w zleceniu, reszta BRAK. */
export const fallbackDna=(media:Media,n:number):CreativeDna=>({kreacja:`R${n}`,test:'NOWA',format:media==='video'?'WIDEO':'ZDJ',kat:UNKNOWN,styl:UNKNOWN,swiadomosc:UNKNOWN,model:UNKNOWN,data:'0000-00-00'});
/**
 * Nazwy niepowtarzalne w kampanii (ta sama kreacja w drugim zestawie, dwie kopie jednej reklamy): powtórka dostaje -2, -3…
 * w polu KREACJA, więc pozostałe pola zostają na swoich miejscach.
 */
export function uniqueNames(names:string[],taken:Iterable<string>=[]){
 const used=new Set(taken),out:string[]=[];
 for(const name of names){
  let next=name;
  for(let n=2;used.has(next);n++){const p=name.split(SEP);p[2]=`${p[2]}-${n}`;next=p.join(SEP);}
  used.add(next);out.push(next);
 }
 return out;
}
const day=(v:unknown)=>{const d=new Date(String(v??''));return Number.isNaN(d.getTime())?'0000-00-00':d.toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});};
const aspect=(v:unknown)=>{const m=/^(\d{1,2})\s*[:x]\s*(\d{1,2})$/i.exec(String(v??'').trim());return m?`-${m[1]}X${m[2]}`:'';};
const GENDER:Record<string,string>={female:'KOBIETA',male:'MEZCZYZNA'};
type Row=Record<string,any>;
/** Pola DNA własnej kreacji (own_creatives z own_concepts). Kąt — grupa angle'a (editorial.angle_grupa, „Grupuj według angle'a”);
 *  styl — oprawa autora (editorial.opus.art: poster, native, split…) albo format z biblioteki; model — osoba filmu UGC (płeć). */
export function ownDna(r:Row,media:Media):CreativeDna{
 const e=r.editorial??{},film=String(e.generation_method??'').startsWith('own-ugc-film')||r.medium==='wideo';
 const kind=media==='video'?(film?'UGC':'WIDEO'):r.medium==='karuzela'?'KARUZ':'ZDJ';
 const style=e.opus?.art||String(r.format_id??'').replace(/-ads?$/i,'')||'';
 return {kreacja:`W${Number(r.numer)||0}${r.wariant!=null?`-${Number(r.wariant)}`:''}`,test:r.source==='variation'||r.wariant!=null?'WARIANT':'NOWA',
  format:`${kind}${aspect(r.aspect)}`,kat:e.angle_grupa?.nazwa?angleCode(e.angle_grupa.nazwa):UNKNOWN,styl:style?nameCode(style,UNKNOWN,16):UNKNOWN,swiadomosc:UNKNOWN,
  model:GENDER[String(e.film?.plan?.presenter?.voice?.gender??'').toLowerCase()]??UNKNOWN,data:day(r.created_at)};
}
/** Pola DNA kopii reklamy konkurencji: KOPIA, numer z identyfikatora reklamy źródłowej, format i proporcje kopii. */
export function copyDna(item:Row,asset:Row,media:Media):CreativeDna{
 const id=String(item?.source_ad_id??'').replace(/[^A-Za-z0-9]/g,'').toUpperCase().slice(-6)||String(asset?.id??'').replace(/-/g,'').toUpperCase().slice(0,6);
 return {kreacja:`K${id}`,test:'KOPIA',format:`${media==='video'?'WIDEO':'ZDJ'}${aspect(item?.format)}`,kat:UNKNOWN,styl:UNKNOWN,swiadomosc:UNKNOWN,model:UNKNOWN,data:day(asset?.created_at)};
}
/** DNA wskazanych plików produktu (także już niegotowych — przepisanie nazw starych kampanii); plik bez zapisu nie ma wpisu. */
export async function creativeDna(productId:string,assetIds:string[]):Promise<Map<string,CreativeDna>>{
 const ids=[...new Set(assetIds)],out=new Map<string,CreativeDna>();
 if(!ids.length)return out;
 const mediaOf=(mime:unknown):Media=>String(mime??'').toLowerCase().startsWith('video/')?'video':'image';
 // Data = dzień pliku (wersja po poprawce ma własny). Kampania mogła pójść ze starszą wersją kreacji (own_creatives.versions —
 // np. część reklam kampanii), więc wersje też mają DNA: numer kreacji i koncept tej wersji.
 const own=(await baza().query(`SELECT oc.asset_id,oc.numer,oc.wariant,a.created_at,c.source,c.medium,c.aspect,c.format_id,c.editorial,a.mime_type FROM own_creatives oc
  JOIN own_concepts c ON c.id=oc.concept_id JOIN app_assets a ON a.id=oc.asset_id WHERE oc.product_id=$1 AND oc.asset_id=ANY($2::uuid[])`,[productId,ids])).rows;
 for(const r of own)out.set(String(r.asset_id),ownDna(r,mediaOf(r.mime_type)));
 const older=ids.filter(id=>!out.has(id));
 if(older.length)for(const r of (await baza().query(`SELECT v->>'asset_id' AS asset_id,oc.numer,oc.wariant,a.created_at,c.source,c.medium,c.aspect,c.format_id,c.editorial,a.mime_type
  FROM own_creatives oc CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(oc.versions)='array' THEN oc.versions ELSE '[]'::jsonb END) v
  JOIN app_assets a ON a.product_id=oc.product_id AND a.id::text=v->>'asset_id'
  JOIN own_concepts c ON c.id=CASE WHEN v->>'concept_id' ~ '^[0-9a-f-]{36}$' THEN (v->>'concept_id')::uuid ELSE oc.concept_id END
  WHERE oc.product_id=$1 AND v->>'asset_id'=ANY($2::text[]) ORDER BY oc.numer`,[productId,older])).rows)if(!out.has(String(r.asset_id)))out.set(String(r.asset_id),ownDna(r,mediaOf(r.mime_type)));
 const rest=ids.filter(id=>!out.has(id));
 if(!rest.length)return out;
 const assets=new Map((await baza().query('SELECT id,mime_type,created_at FROM app_assets WHERE product_id=$1 AND id=ANY($2::uuid[])',[productId,rest])).rows.map((a:Row)=>[String(a.id),a]));
 const sessions=(await baza().query(`SELECT result FROM app_sessions WHERE product_id=$1 AND stage='creatives' AND result IS NOT NULL ORDER BY created_at DESC`,[productId])).rows;
 for(const s of sessions)for(const item of Array.isArray(s.result?.creatives)?s.result.creatives:[]){
  const id=typeof item?.asset_id==='string'?item.asset_id:'',a=assets.get(id);
  if(a&&!out.has(id))out.set(id,copyDna(item,a,mediaOf(a.mime_type)));
 }
 return out;
}
