import {z} from 'zod';
import {baza} from '../db';
import {KnownToolError} from '../types';
import {ask,isErr,type OwnDeps} from './chain';
import {ownStore} from './store';

/**
 * Grupowanie kreacji według angle'a: autor pisze każdej kreacji własny powód zakupu, więc kreacje o tym samym bólu dostawały
 * osobne chipy, a zwierzę, mebel czy pora dnia nie powinny tworzyć nowego angle'a. Jedno pytanie do modelu przypisuje każdą kreację bez wybranego angle'a do angle'a
 * produktu albo do krótkiej nazwy grupy; wynik zostaje w own_concepts.editorial.angle_grupa i panel liczy po nim polubione.
 */
export type AngleGrupa={nazwa:string;angle_id:string|null};
const MAX=150;
const Wynik=z.object({grupy:z.array(z.object({id:z.string(),nazwa:z.string().trim().min(2).max(80),angle_id:z.string().nullable().optional()})).max(MAX)});
export const SCHEMAT_GRUP={type:'object',additionalProperties:false,required:['grupy'],properties:{grupy:{type:'array',items:{type:'object',additionalProperties:false,
  required:['id','nazwa','angle_id'],properties:{id:{type:'string'},nazwa:{type:'string'},angle_id:{type:['string','null']}}}}}};

export function promptGrup(o:{angles:{id:string;nazwa:string;bol:string}[];istniejace:string[];kreacje:{id:string;naglowek:string;powod:string}[]}){
  return ['Pogrupuj kreacje reklamowe według ANGLE\'A — jednego bólu albo pragnienia klienta, w który kreacja uderza. To grupy do testu w kampanii: kreacje o tym samym bólu mają być w jednej grupie, nawet gdy nagłówek jest inny (np. „Rano znowu woda na parapecie?” i „Ścierasz parapet co rano, a szyba i tak paruje?” to ten sam angle; „Ciemne kropki w rogu za szafą?” i „Za szafą znowu pojawił się szary nalot?” też).',
    'Angle to GŁÓWNY ból albo argument zakupu, nie sytuacja. Zwierzę, miejsce, pora dnia, osoba czy mebel nie tworzą nowego angle\'a: przy mierniku wilgotności „znowu mokry parapet” to jeden angle, czy chodzi o sypialnię, kuchnię, łazienkę, pokój dziecka czy biuro. Łącz szeroko — celuj w 3–6 grup na produkt; osobna grupa tylko wtedy, gdy kreacja sprzedaje innym bólem albo inną korzyścią.',
    'Najpierw dopasuj do ANGLE\'I PRODUKTU (podaj angle_id i jego nazwę). Gdy żaden nie pasuje, użyj nazwy z ISTNIEJĄCYCH GRUP albo nadaj nową, krótką nazwę grupy (2–5 słów po polsku, sam ból albo pragnienie, np. „Mokry parapet rano”) i angle_id=null. Nie twórz grup jednoelementowych, jeśli kreacja pasuje do istniejącej.',
    `ANGLE'E PRODUKTU: ${JSON.stringify(o.angles)}`,`ISTNIEJĄCE GRUPY: ${JSON.stringify(o.istniejace)}`,`KREACJE: ${JSON.stringify(o.kreacje)}`,
    'Zwróć JSON {"grupy":[{"id":"<id kreacji>","nazwa":"…","angle_id":"…"|null}]} — po jednym wpisie na każdą kreację.'].join('\n\n');
}

/** Zlecenie „Pogrupuj angle'e”: kreacje bez wybranego angle'a i bez zapisanej grupy. */
export async function runAngleGroups(s:any,d:OwnDeps){
  const db=baza();
  const rows=(await db.query(`SELECT c.id,c.slogan,c.angle,c.editorial FROM own_concepts c WHERE c.product_id=$1
    AND EXISTS(SELECT 1 FROM own_creatives k WHERE k.concept_id=c.id AND k.asset_id IS NOT NULL) ORDER BY c.numer DESC`,[s.product_id])).rows;
  const istniejace=[...new Set(rows.map((r:any)=>r.editorial?.angle_grupa?.nazwa).filter(Boolean).map(String))];
  const doGrupowania=rows.filter((r:any)=>!r.editorial?.angle_grupa).slice(0,MAX);
  if(!doGrupowania.length)return {summary:'Wszystkie kreacje są już pogrupowane według angle\'a.',grouped:0};
  // Aktualne angle'e produktu (te z wyboru „Kierunek reklamy”); wycofane po zmianie researchu albo SKU nie są celem grupowania.
  const angles=(await ownStore.angles(s.product_id)).map(a=>({id:String(a.id),nazwa:String(a.nazwa),bol:String(a.bol)}));
  await d.progress(s,0,`Grupuję ${doGrupowania.length} kreacji według angle'a…`);
  const r=await ask(s,d,'angle-groups',{label:'Grupowanie kreacji według angle\'a',schema:SCHEMAT_GRUP,
    prompt:promptGrup({angles,istniejace,kreacje:doGrupowania.map((c:any)=>({id:String(c.id),naglowek:String(c.slogan??''),powod:String(c.angle??'').slice(0,400)}))}),
    parse:v=>Wynik.parse(v).grupy});
  if(isErr(r))throw new KnownToolError(`Nie udało się pogrupować kreacji: ${r.error}`);
  const znane=new Set(angles.map(a=>a.id));const ids=new Set(doGrupowania.map((c:any)=>String(c.id)));const nazwyAngle=new Map(angles.map(a=>[a.id,a.nazwa]));
  let zapisane=0;
  for(const g of r){
    if(!ids.has(g.id))continue;
    const angleId=g.angle_id&&znane.has(g.angle_id)?g.angle_id:null;
    const grupa:AngleGrupa={nazwa:angleId?nazwyAngle.get(angleId)!:g.nazwa,angle_id:angleId};
    await db.query("UPDATE own_concepts SET editorial=COALESCE(editorial,'{}'::jsonb)||jsonb_build_object('angle_grupa',$3::jsonb) WHERE id=$1 AND product_id=$2",[g.id,s.product_id,JSON.stringify(grupa)]);
    zapisane++;
  }
  const grup=new Set(r.filter(g=>ids.has(g.id)).map(g=>g.angle_id&&znane.has(g.angle_id)?g.angle_id:g.nazwa)).size;
  return {summary:`Pogrupowano ${zapisane} kreacji w ${grup} angle'i.`,grouped:zapisane};
}
