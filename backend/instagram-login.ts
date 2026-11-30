import {baza} from './db';

// Stan logowania Instagrama w stałym Chrome maszyny Instagrama (wylogowanie nie może po cichu dawać linków bez plików).
// Jedna tabela search_instagram_checks dla „Sprawdź logowanie”, sesji
// „Szukaj z AI” i agenta konkurencji: wylogowanie zauważone przez którekolwiek z nich widzą pozostałe.
export const instagramAccount=()=>(process.env.INSTAGRAM_SEARCH_ACCOUNT||'ig.operator.01').replace(/^@/,'');
export const instagramWorker=()=>process.env.INSTAGRAM_SEARCH_WORKER_ID||'worker-1';
export const INSTAGRAM_BLOCKERS=['login_required','checkpoint','captcha','rate_limited','wrong_account','other'] as const;
export type InstagramBlocker=typeof INSTAGRAM_BLOCKERS[number];
export type InstagramLogin={logged_in:boolean;username:string|null;blocker:InstagramBlocker|null;note?:string|null};
const handle=(value:unknown)=>{const h=String(value??'').trim().replace(/^@/,'').toLowerCase();return /^[a-z0-9._]{1,30}$/.test(h)?h:null;};

/** Stan logowania z wyniku agenta ({logged_in, username, blocker}); brak pola albo śmieci — null (nie wiadomo, nie zgadujemy). */
export function instagramLoginOf(raw:any):InstagramLogin|null{
 if(!raw||typeof raw!=='object'||typeof raw.logged_in!=='boolean')return null;
 const username=handle(raw.username);
 const told=INSTAGRAM_BLOCKERS.includes(raw.blocker)?raw.blocker as InstagramBlocker:null;
 // Samo „zalogowany” bez odczytanego konta nie potwierdza właściwej sesji przeglądarki.
 if(raw.logged_in&&!username&&!told)return null;
 const blocker=told??(!raw.logged_in?'login_required':username&&username!==instagramAccount().toLowerCase()?'wrong_account':null);
 return {logged_in:raw.logged_in&&!blocker,username,blocker,note:typeof raw.note==='string'?raw.note.slice(0,400):null};
}
const BLOCKER_TEXT:Record<InstagramBlocker,string>={login_required:'wymaga zalogowania',checkpoint:'wymaga potwierdzenia konta (checkpoint)',captcha:'pokazał captchę',
 rate_limited:'chwilowo ograniczył konto',wrong_account:'ma zalogowane inne konto',other:'zablokował przeglądanie'};
/** Konkretna blokada dla operatorki: co jest nie tak i co zrobić — zamiast „pobrano same linki”. */
export function instagramBlockedMessage(blocker:InstagramBlocker,username?:string|null){
 return `Instagram w Chrome maszyny ${instagramWorker()} ${BLOCKER_TEXT[blocker]}${blocker==='wrong_account'&&username?` (@${username})`:''} — pliki rolek nie zostały pobrane. Zaloguj konto @${instagramAccount()} („Zaloguj” w „Wymaga uwagi”) i wybierz „Szukaj ponownie”.`;
}
export async function latestInstagramLogin(){
 const r=(await baza().query('SELECT state,logged_in,username,blocker,note,source,COALESCE(finished_at,created_at) AS checked_at FROM search_instagram_checks WHERE account=$1 AND state IN (\'ok\',\'blocked\') ORDER BY created_at DESC LIMIT 1',[instagramAccount()])).rows[0];
 return r?{state:r.state as 'ok'|'blocked',logged_in:!!r.logged_in,username:r.username as string|null,blocker:(r.blocker??null) as InstagramBlocker|null,note:r.note as string|null,source:r.source as string,checked_at:r.checked_at as Date}:null;
}
/** Stan zgłoszony przez agenta konkurencji zapisujemy tak jak sesja „Szukaj z AI” (source='session'). */
export async function recordInstagramLogin(login:InstagramLogin){
 await baza().query("INSERT INTO search_instagram_checks(account,source,state,logged_in,username,blocker,note,finished_at) VALUES($1,'session',$2,$3,$4,$5,$6,now())",
  [instagramAccount(),login.blocker?'blocked':'ok',login.logged_in,login.username,login.blocker,(login.note??'Agent konkurencji (Reklamy konkurencji)').slice(0,400)]);
}
