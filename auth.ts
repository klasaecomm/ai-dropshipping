import {createHmac,randomBytes,timingSafeEqual,createHash} from 'node:crypto';
const COOKIE='dropshipping_ai_session';
const equal=(a:string,b:string)=>timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
const signature=(v:string)=>createHmac('sha256',process.env.APP_SESSION_SECRET||'missing').update(v).digest('base64url');
export function configured(){return !!process.env.APP_PASSWORD&&!!process.env.APP_SESSION_SECRET;}
export function authenticated(req:Request){
 const raw=(req.headers.get('cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||'';
 const [expiry,nonce,sig,...extra]=raw.split('.');
 return configured()&&extra.length===0&&!!sig&&!!nonce&&Number(expiry)>Date.now()&&Number(expiry)<Date.now()+31*86400_000&&equal(signature(`${expiry}.${nonce}`),sig);
}
/** Znacznik sesji panelu (skrót ciasteczka, nie ono samo): kto otworzył logowanie przez link — panel ma jedno hasło, więc „kto” to ta
 * przeglądarka (sesja), a link działa tylko w niej. Bez zalogowania — null. */
export function sessionTag(req:Request){
 if(!authenticated(req))return null;
 const raw=(req.headers.get('cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||'';
 return createHash('sha256').update(raw).digest('hex').slice(0,16);
}
const attempts=new Map<string,{n:number;until:number}>();
const json=(value:unknown,status=200,headers:Record<string,string>={})=>Response.json(value,{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...headers}});
export async function authRoute(req:Request,ip:string):Promise<Response|null>{
 const url=new URL(req.url);
 if(url.pathname==='/api/me')return authenticated(req)?json({authenticated:true,user:{name:'Zespół'}}):json({authenticated:false},401);
 if(url.pathname==='/api/logout'&&req.method==='POST')return json({ok:true},200,{'set-cookie':`${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`});
 if(url.pathname!=='/api/login'||req.method!=='POST')return null;
 if(!configured())return json({error:'Logowanie nie jest jeszcze skonfigurowane.'},503);
 const now=Date.now();for(const [k,v]of attempts)if(v.until<now)attempts.delete(k);
 const attempt=attempts.get(ip)||{n:0,until:now+15*60_000};attempt.n++;attempts.set(ip,attempt);
 if(attempt.n>12)return json({error:'Zbyt wiele prób logowania. Spróbuj za 15 minut.'},429,{'retry-after':'900'});
 const body=await req.json().catch(()=>({}));
 if(typeof body.password!=='string'||body.password.length>1000||!equal(body.password,process.env.APP_PASSWORD!))return json({error:'Nieprawidłowe hasło.'},401);
 attempts.delete(ip);
 const v=`${now+14*86400_000}.${randomBytes(16).toString('base64url')}`;
 return json({authenticated:true},200,{'set-cookie':`${COOKIE}=${v}.${signature(v)}; Path=/; HttpOnly; ${process.env.NODE_ENV==='production'?'Secure; ':''}SameSite=Lax; Max-Age=1209600`});
}
export function allowedOrigin(req:Request){
 if(['GET','HEAD','OPTIONS'].includes(req.method))return true;
 const origin=req.headers.get('origin');
 // Same-origin fetch from the browser includes Origin. Trusted CLI diagnostics without
 // an Origin still need the unguessable HttpOnly signed session token.
 return !origin||origin===(process.env.APP_ORIGIN||new URL(req.url).origin);
}
