import {useEffect,useRef,useState,type RefObject} from 'react';
import {Loader2,MousePointer2,Send,X} from 'lucide-react';
import {storeTargetSchema,type StoreTarget} from '../../../shared/store-studio';
import {Button} from './ui/button';
import type {BuilderCall,StoreEditState,OperatorNote} from './store-template-picker';
import {confirmGeneration,TIME} from '../lib/generation';

// last_edit: stan ostatniej poprawki z serwera; powód nieudanej poprawki stoi w komunikacie nad podglądem.
// can_note/operator_notes: uwagi do trwającej budowy na pokazanym podglądzie, ze stanem każdej z nich.
export type EditableBuild={id:string;candidate_hash?:string;can_edit?:boolean;can_note?:boolean;work_in_progress?:boolean;status:string;edit_mode?:string|null;last_edit?:StoreEditState|null;operator_notes?:OperatorNote[]|null};
const NOTE_STATES:Record<OperatorNote['state'],string>={waiting:'Czeka',delivered:'Przekazana agentowi',applied:'Wprowadzona'};
/** Czy pokazany sklep przyjmuje poprawkę (gotowy kandydat) albo uwagę do trwającej budowy, i na jakiej bazie (hash pokazanej strony). */
export function editAvailability(build:EditableBuild,src:string){
 const live=!build.can_edit&&!!build.can_note;
 const base=live?(/\/([a-f0-9]{64})\//.exec(new URL(src,location.href).pathname)?.[1]??build.candidate_hash):build.candidate_hash;
 return {live,base,enabled:(!!build.can_edit&&!!build.candidate_hash)||(live&&!!base)};
}
const draftKey=(id:string)=>'store-edit-draft:'+id;
/**
 * Edycja sklepu na żądanie: panel nad dolną
 * krawędzią podglądu otwiera „Edytuj” w pasku podglądu. Zamknięcie nie przeładowuje strony (iframe i przewinięcie zostają), wyłącza
 * wskazywanie elementu, a szkic uwagi i wskazany element zostają do ponownego otwarcia (szkic także po zmianie zakładki).
 */
export function StoreEditControls({build,src,frame,frameVersion,channel,call,productId,onChanged,open,onClose}:{
 build:EditableBuild;src:string;frame:RefObject<HTMLIFrameElement|null>;frameVersion:string;channel:string;call:BuilderCall;productId:string;onChanged:()=>Promise<void>;
 open:boolean;onClose:()=>void;
}){
 const [notes,setNotesState]=useState(()=>{try{return sessionStorage.getItem(draftKey(build.id))??'';}catch{return '';}});
 const [target,setTarget]=useState<StoreTarget|null>(null),[picking,setPicking]=useState(false),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[sent,setSent]=useState('');
 const submitting=useRef(false),origin=new URL(src,location.href).origin;
 const setNotes=(value:string)=>{setNotesState(value);try{value?sessionStorage.setItem(draftKey(build.id),value):sessionStorage.removeItem(draftKey(build.id));}catch{}};
 // Uwaga do budowy: bazą jest pokazana strona (roboczy podgląd albo wersja w odbiorze), nie ostatni kandydat.
 const {live,base,enabled}=editAvailability(build,src);
 const mode=(value:boolean)=>frame.current?.contentWindow?.postMessage({type:'store-studio-mode',channel,enabled:value},origin);
 useEffect(()=>{
  setReady(false);setPicking(false);setTarget(null);
  const receive=(e:MessageEvent)=>{
   if(e.source!==frame.current?.contentWindow||e.origin!==origin||e.data?.channel!==channel)return;
   if(e.data.type==='store-studio-ready')setReady(true);
   if(e.data.type==='store-studio-cancel')setPicking(false);
   if(e.data.type==='store-studio-target'){
    const parsed=storeTargetSchema.safeParse(e.data.target);
    if(parsed.success){setTarget(parsed.data);setPicking(false);setError('');}
   }
  };
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[src,channel,origin,frame,frameVersion]);
 // Zamknięty panel nie wskazuje: podświetlanie elementów na stronie gaśnie razem z nim.
 useEffect(()=>{if(!open)setPicking(false);},[open]);
 useEffect(()=>{mode(picking&&enabled&&open);},[picking,enabled,src,open]);
 // „Poprawka zapisana” znika, gdy budowa przestaje pracować — dalej mówi stan poprawki z serwera.
 useEffect(()=>{if(!build.work_in_progress)setSent('');},[build.work_in_progress]);
 const edit=build.last_edit,editNote=edit?{pending:'Poprawka czeka na start.',in_progress:'Poprawka w toku. Podgląd zaktualizuje się automatycznie po sprawdzeniu.',failed:enabled?'Możesz zlecić poprawkę ponownie.':'',done:'Ostatnia poprawka jest wprowadzona.'}[edit.status]:'';
 const submit=async()=>{
  if(!enabled||submitting.current||notes.trim().length<3)return;
  submitting.current=true;
  // „Zleć poprawkę” to praca agenta — najpierw potwierdzenie; uwaga do trwającej budowy też zmienia jej wynik.
  const text=notes.trim(),quoted=`„${text.length>90?text.slice(0,88)+'…':text}”`;
  const ok=await confirmGeneration(live
   ?{title:'Dodać uwagę do trwającej budowy?',creates:`Agent wprowadzi uwagę ${quoted}${target?' (wskazany element)':''} jeszcze w tej budowie, a jeśli nie zdąży — przed sprawdzeniem sklepu.`,keeps:'Reszta budowy, domena i ceny bez zmian.',time:TIME.storeNote,ok:'Dodaj uwagę'}
   :{title:'Zlecić poprawkę sklepu?',creates:`Agent zmieni stronę według uwagi ${quoted}${target?' we wskazanym elemencie':''}, potem sprawdzenie strony.`,keeps:'Domena, ceny, płatności i reszta strony zostają; obecna wersja działa do końca sprawdzenia.',time:TIME.storeEdit,ok:'Zleć poprawkę'});
  if(!ok){submitting.current=false;return;}
  setBusy(true);setError('');setSent('');setPicking(false);
  // Zaginiona odpowiedź i odświeżenie karty zachowują ten sam zamiar; rynek tej budowy nie zależy od ustawienia nagłówka.
  const key=JSON.stringify({base_hash:base,notes:text,target}),storageKey='store-edit:'+build.id;
  let old:{key:string;id:string}|null=null;try{old=JSON.parse(sessionStorage.getItem(storageKey)||'null');}catch{}
  const operation=old?.key===key?old:{key,id:crypto.randomUUID()};sessionStorage.setItem(storageKey,JSON.stringify(operation));
  try{
   await call({action:'edit',build_id:build.id,product_id:productId,request_id:operation.id,base_hash:base,notes:text,target});
   setNotes('');setTarget(null);setSent(live?'Uwaga dodana. Agent dostanie ją jeszcze w tej budowie.':'Poprawka zapisana. Podgląd zaktualizuje się automatycznie po sprawdzeniu.');
   await onChanged();
  }catch(e){setError(e instanceof Error?e.message:live?'Nie udało się dodać uwagi':'Nie udało się zlecić poprawki');}
  finally{setBusy(false);submitting.current=false;}
 };
 if(!open)return null;
 const listed=build.operator_notes??[];
 return <div className="sts-editor sts-editor-drawer" role="dialog" aria-modal="false" aria-label={live?'Uwagi do trwającej budowy':'Edycja sklepu'}>
  <div className="sts-editor-heading" title={live?'Agent dostanie uwagę w trakcie pracy, a jeśli jej nie zdąży wprowadzić, zrobi to przed sprawdzeniem sklepu.':undefined}>
   <strong>{live?'Uwagi do trwającej budowy':'Edycja sklepu'}</strong>{!enabled&&<span>Poprawki po zakończeniu budowy i sprawdzeniu strony.</span>}
   <button type="button" className="sts-editor-close" aria-label="Zamknij edycję" title="Zamknij (szkic zostaje)" onClick={onClose}><X size={16}/></button>
  </div>
  {/* Układ pionowy: uwaga na całą szerokość,
     pod nią wskazany element z pełnym, zawijanym tekstem i „Usuń”, niżej nazwane akcje jedna pod drugą. */}
  <form className="sts-edit-form" onSubmit={e=>{e.preventDefault();void submit();}}>
   <label className="sr-only" htmlFor={'store-edit-'+build.id}>Co chcesz zmienić w sklepie?</label>
   <textarea id={'store-edit-'+build.id} value={notes} onChange={e=>setNotes(e.target.value)} disabled={!enabled||busy} maxLength={12000} rows={3} autoFocus placeholder={live?"Uwaga do budowy — opisz albo wskaż element…":"Co zmienić? Opisz albo wskaż element na stronie…"} />
   {target&&<div className="sts-edit-target" role="group" aria-label="Wskazany element">
    <div className="sts-edit-target-head"><MousePointer2 size={13} aria-hidden/><span>Wskazany element</span>
     <button type="button" className="sts-edit-target-remove" aria-label="Usuń wskazanie" onClick={()=>{setTarget(null);mode(false);}}>Usuń</button></div>
    <p title={target.text||undefined}>{target.text||`Element ${target.tag}`}</p>
    <small>{Math.round(target.scroll.y)} px od góry · widok {target.viewport.width} × {target.viewport.height}</small>
   </div>}
   <div className="sts-edit-actions">
    <Button type="button" size="sm" variant="outline-primary" disabled={!enabled||busy||!ready} aria-pressed={picking} onClick={()=>setPicking(!picking)}><MousePointer2 size={15}/>{picking?'Anuluj wskazywanie':target?'Wskaż inny element':'Wskaż element'}</Button>
    <Button type="submit" size="sm" disabled={!enabled||busy||notes.trim().length<3}>{busy?<Loader2 size={15} className="animate-spin"/>:<Send size={15}/>}{live?'Dodaj uwagę':'Zleć poprawkę'}</Button>
   </div>
  </form>
  {listed.length>0&&(live||listed.some(n=>n.state!=='applied'))&&<ul className="sts-notes" aria-label="Uwagi do budowy">{listed.map(n=><li key={n.id} data-note-state={n.state}><span>{n.notes}{n.target&&<small>{n.target.text||`Element ${n.target.tag}`}</small>}</span><em>{NOTE_STATES[n.state]}</em></li>)}</ul>}
  {picking&&<p role="status" className="sts-edit-hint">Kliknij element na stronie. Możesz przewijać podgląd; Esc anuluje wskazywanie.</p>}
  {error&&<p role="alert" className="sts-edit-error">{error}</p>}
  {sent?<p role="status" className="sts-edit-hint">{sent}</p>:editNote&&<p role="status" className="sts-edit-hint" data-edit-state={edit!.status}>{editNote}</p>}
 </div>;
}
