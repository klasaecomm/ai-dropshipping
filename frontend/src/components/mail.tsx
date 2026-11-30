import {useRef,useState} from 'react';
import {Inbox,Paperclip,ShieldAlert} from 'lucide-react';
import {Button} from './ui/button';
import {Panes,StatusNote} from './common';
import {usePolling} from '../lib/poll';
import {ProductFilter,useProductFilter,type ProductOption} from './product-filter';
type Call=(body:Record<string,unknown>)=>Promise<any>;
// Poczta: lista wiadomości po lewej, wybrana wiadomość i odpowiedź po prawej — każdy panel z własnym przewijaniem.
// Filtrowanie po produktach: osobny plik (strona Poczta nie pobiera panelu sklepu), filtr „Produkt”
// i ta sama skrzynka w zakładce Poczta produktu (productId — tylko sklepy tego produktu, bez filtra i opisu).
// Kopie maili do klientów mają stan doręczenia z Resend. Maile dostawcy i przewoźnika na adres przekazania zamówienia
// są oznaczone i bez odpowiedzi — odpowiedź z sklepu poszłaby do przewoźnika, nie do klienta.
// Folder „Spam”: filtr chowa tam spam; wiadomość ze spamu bez odpowiedzi, domyślnie jako sam tekst
// (bez obrazków nadawcy), z „To nie spam”. Zwykła wiadomość z zewnątrz ma „To spam” — decyzja obowiązuje też kolejne od tego nadawcy.
const MAIL_STATES:Record<string,string>={received:'Odebrano',queued:'W kolejce',sending:'Wysyłanie',sent:'Nadano',uncertain:'Do sprawdzenia',delivered:'Doręczono',opened:'Otwarto',clicked:'Kliknięto',
 delivery_delayed:'Opóźniona',bounced:'Odbita',complained:'Zgłoszona jako spam',failed:'Nie wysłano',suppressed:'Wstrzymana',canceled:'Anulowana',cancelled:'Anulowana',scheduled:'Zaplanowana'};
// HTML maila w iframe bez skryptów i bez dostępu do panelu (sandbox bez allow-same-origin); linki otwierają się w nowej karcie.
const mailDocument=(html:string)=>/<head[^>]*>/i.test(html)?html.replace(/<head([^>]*)>/i,'<head$1><base target="_blank">'):`<base target="_blank">${html}`;
const mailDate=(value:string)=>new Date(value).toLocaleString('pl-PL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
type Folder='inbox'|'spam';
/** Wiadomość, którą filtr spamu ocenia i którą można przenieść: z zewnątrz, nie o zamówieniu i nie o paczce. */
const filtered=(m:any)=>m?.direction==='in'&&!m.parcel_order_id&&!m.verified_order_id;
export function StoreInbox({call,productId}:{call:Call;productId?:string}){
 const [messages,setMessages]=useState<any[]>([]),[message,setMessage]=useState<any>(null),[text,setText]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[loaded,setLoaded]=useState(false),[plain,setPlain]=useState(false);const intent=useRef<{key:string;id:string}|null>(null);
 const [chosen,choose]=useProductFilter('poczta-produkt'),[products,setProducts]=useState<ProductOption[]|null>(null);
 const [folder,setFolder]=useState<Folder>('inbox'),[counts,setCounts]=useState<{inbox:number;spam:number}>({inbox:0,spam:0}),[moving,setMoving]=useState(false);
 const product=productId??chosen,scope=useRef(`${product}|${folder}`);scope.current=`${product}|${folder}`;
 // Skrzynka co 15 s, tylko na widocznej karcie (lib/poll.ts); odpowiedź dla poprzedniego wyboru produktu albo folderu nie trafia do nowego.
 usePolling(()=>{const asked=`${product}|${folder}`;return call({action:'inbox_list',...(product?{product_id:product}:{}),...(folder==='spam'?{folder}:{})}).then(d=>{if(scope.current!==asked)return;setMessages(d.messages||[]);setError('');
  if(d.counts)setCounts(d.counts);
  if(!productId){const list:ProductOption[]=(d.products||[]).map((p:any)=>({id:p.id,name:p.name||'Produkt',count:p.total}));setProducts(list);if(chosen&&!list.some(p=>p.id===chosen))choose('');}
 }).catch(e=>setError(e.message)).finally(()=>setLoaded(true));},15000,`${product}|${folder}`);
 const filter=(id:string)=>{choose(id);setMessage(null);setLoaded(false);};
 const show=(next:Folder)=>{if(next===folder)return;setFolder(next);setMessage(null);setMessages([]);setLoaded(false);setNotice('');};
 const open=async(id:string)=>{setError('');setNotice('');try{const d=await call({action:'inbox_read',message_id:id});setMessage(d.message);setPlain(d.message?.spam_state==='spam');setText('');intent.current=null;}catch(e){setError(e instanceof Error?e.message:'Błąd poczty');}};
 // Przeniesienie znika z bieżącego folderu od razu; liczby i lista dociągną się same po zapisie (DATA_CHANGED w lib/api.ts).
 const move=async(spam:boolean)=>{if(!message)return;setMoving(true);setError('');setNotice('');
  try{await call({action:'inbox_spam',message_id:message.id,spam});setMessages(list=>list.filter(m=>m.id!==message.id));
   setCounts(c=>spam?{inbox:Math.max(0,c.inbox-1),spam:c.spam+1}:{inbox:c.inbox+1,spam:Math.max(0,c.spam-1)});setMessage(null);
   setNotice(spam?'Przeniesiono do spamu. Kolejne wiadomości od tego nadawcy też trafią do spamu.':'Przywrócono do skrzynki. Kolejne wiadomości od tego nadawcy zostaną w skrzynce.');}
  catch(e){setError(e instanceof Error?e.message:'Nie udało się przenieść wiadomości');}finally{setMoving(false);}};
 const spamView=message?.spam_state==='spam';
 const reply=async()=>{if(!message||!text.trim())return;setBusy(true);setError('');const key=message.id+text.trim();if(intent.current?.key!==key)intent.current={key,id:crypto.randomUUID()};try{await call({action:'inbox_reply',message_id:message.id,reply_text:text.trim(),request_id:intent.current.id});setText('');setNotice('Odpowiedź zapisana do wysłania. Stan dostarczenia zobaczysz na liście.');}catch(e){setError(e instanceof Error?e.message:'Nie udało się wysłać');}finally{setBusy(false);}};
 const attachment=async(id:string)=>{try{const d=await call({action:'inbox_attachment',message_id:message.id,attachment_id:id});window.open(d.url,'_blank','noopener,noreferrer');}catch(e){setError(e instanceof Error?e.message:'Błąd załącznika');}};
 return <div className="workspace mail-page"><Panes sideLabel="Wiadomości" mainLabel="Wiadomość" side={<>
  <div className="stage-head"><h2>Poczta</h2>{messages.length>0&&<span className="side-text">{messages.length}</span>}</div>
  {!productId&&<p className="side-text">Wspólna skrzynka sklepów. Klient widzi tylko adres swojej marki.</p>}
  {!productId&&!!products?.length&&<div className="catalogue-filters" role="group" aria-label="Filtry"><ProductFilter products={products} value={chosen} total={products.reduce((n,p)=>n+(p.count??0),0)} onChange={filter}/></div>}
  {(counts.spam>0||folder==='spam')&&<div className="segmented mail-folders" role="group" aria-label="Folder poczty">
   <button type="button" aria-pressed={folder==='inbox'} onClick={()=>show('inbox')}>Skrzynka<small>{counts.inbox}</small></button>
   <button type="button" aria-pressed={folder==='spam'} onClick={()=>show('spam')}>Spam<small>{counts.spam}</small></button>
  </div>}
  {folder==='spam'&&<p className="side-text">Filtr AI odłożył tu oferty, podszywanie się i śmieci. Nic nie jest kasowane.</p>}
  {error&&<StatusNote tone="error" title={error}/>}
  {notice&&<StatusNote tone="success" title={notice}/>}
  {loaded&&!messages.length&&!error&&<p className="side-text">{folder==='spam'?'Spam jest pusty.':'Nie ma jeszcze wiadomości.'}</p>}
  {messages.length>0&&<ul className="mail-list" aria-label="Wiadomości">{messages.map(m=><li key={m.id}><button type="button" aria-current={message?.id===m.id?'true':undefined} onClick={()=>void open(m.id)}>
   <span className="mail-list-top"><strong>{m.subject}</strong><small>{mailDate(m.created_at)}</small></span>
   <span className="mail-list-from">{m.direction==='out'?'Do: '+m.recipient:m.sender}</span>
   <span className="mail-list-meta">{m.domain} · {m.spam_state==='spam'?m.spam_reason||'Spam':m.parcel_order_id?'Przewoźnik / dostawca':MAIL_STATES[m.state]||m.state}</span>
  </button></li>)}</ul>}
 </>}>
  {message?<article className="readable mail-message">
   <header className="mail-message-head"><div className="mail-message-title"><h3 className="readable-title">{message.subject}</h3>
    {filtered(message)&&!spamView&&<button type="button" className="inline-action" disabled={moving} onClick={()=>void move(true)}><ShieldAlert size={14}/>{moving?'Przenoszenie…':'To spam'}</button>}</div>
    <dl className="side-facts"><div><dt>Od</dt><dd>{message.sender}</dd></div><div><dt>Do</dt><dd>{message.recipient}</dd></div>{message.order&&<div><dt>Zamówienie</dt><dd><a href={`#/sales/${message.order.id}`}>{message.order.number}</a>{message.direction==='out'&&` · ${MAIL_STATES[message.state]||message.state}`}</dd></div>}</dl></header>
   {spamView&&<StatusNote tone="warning" title={message.spam_by==='operator'?'Oznaczone jako spam':`Filtr uznał to za spam: ${message.spam_reason||'spam'}`}
    actions={<Button size="sm" variant="outline" disabled={moving} onClick={()=>void move(false)}>{moving?'Przywracanie…':'To nie spam'}</Button>}>Nie odpowiadaj i nie otwieraj linków. Jeśli to klient — przywróć wiadomość do skrzynki.</StatusNote>}
   {message.html&&!plain?<><iframe className="mail-html" title={`Treść: ${message.subject}`} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={mailDocument(message.html)}/><button type="button" className="inline-action justify-self-start" onClick={()=>setPlain(true)}>Pokaż sam tekst</button></>
    :<><pre className="mail-body">{message.body}</pre>{message.html&&<button type="button" className="inline-action justify-self-start" onClick={()=>setPlain(false)}>Pokaż jak u klienta</button>}</>}
   {message.attachments?.length>0&&<div className="mail-attachments">{message.attachments.map((a:any)=><button key={a.id} type="button" className="inline-action" onClick={()=>void attachment(a.id)}><Paperclip size={14}/>{a.filename}</button>)}</div>}
   {message.parcel_order_id&&<p className="side-text">Wiadomość od dostawcy albo przewoźnika na adres przekazania zamówienia. Klient jej nie widzi — etap paczki z tej wiadomości trafia do maili sklepu automatycznie.</p>}
   {message.direction==='in'&&!message.parcel_order_id&&!spamView&&<div className="mail-reply"><label className="field-label" htmlFor="mail-reply">Odpowiedź jako {message.contact_email}</label><textarea id="mail-reply" className="text-input" rows={7} maxLength={20000} value={text} disabled={busy} onChange={e=>setText(e.target.value)}/><Button size="sm" className="justify-self-start" disabled={busy||!text.trim()} onClick={()=>void reply()}>{busy?'Zapisywanie…':'Wyślij odpowiedź'}</Button></div>}
  </article>:<div className="pane-empty"><span><Inbox size={22} className="mx-auto mb-2"/>Wybierz wiadomość z listy.</span></div>}
 </Panes></div>;
}
