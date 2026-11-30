import { createHash } from 'node:crypto';
import { z } from 'zod';
// Notatka agenta o zmianach w paczce (summary) nie trafia do sklepu ani do bazy i nic jej nie czyta — nie ma limitu ani formatu,
// którego złamanie zatrzymałoby sklep.
export const bundleSchema = z.object({version:z.literal(1),files:z.array(z.object({path:z.string().max(200),base64:z.string().max(70_000_000)}).strict()).min(1).max(1000),summary:z.unknown().optional().transform(v=>typeof v==='string'?v:''),commerce:z.record(z.unknown()).optional(),
 // Uwagi operatora wprowadzone w tej paczce: id z context.operator_notes, resztę serwer odsyła przed odbiorem.
 operator_notes_applied:z.array(z.string().max(100)).max(500).optional()}).strict();
/** Wynik agenta (paczka, raport odbioru) niezgodny z kontraktem: agent może go poprawić, więc budowa nie staje od razu. */
export class AgentOutputRejected extends Error {}
/** Błąd wyniku agenta jako krótki tekst dla agenta i panelu (ZodError ma w message cały JSON z listą błędów). */
export function agentOutputError(error:unknown){
 if(error instanceof z.ZodError)return error.issues.slice(0,8).map(i=>`${i.path.join('.')||'(cały obiekt)'}: ${i.message}`).join('; ');
 return error instanceof Error?error.message:String(error);
}
const rejected=(message:string)=>new AgentOutputRejected(message);
export function validateBundle(input:unknown) {
 const parsed=bundleSchema.safeParse(input);if(!parsed.success)throw rejected(agentOutputError(parsed.error));
 const bundle=parsed.data,seen=new Set<string>();let total=0;
 const files=bundle.files.map(file=>{
  if(!/^[a-zA-Z0-9_./ -]+$/.test(file.path)||file.path.startsWith('/')||file.path.split('/').some(x=>!x||x==='.'||x==='..')||seen.has(file.path)||file.path.toLowerCase().endsWith('.map'))throw rejected('Nieprawidłowa ścieżka paczki');
  // Kanoniczny base64 sprawdzamy w obie strony: wyrażenie z powtarzaną grupą wywracało się na plikach >~5 MB
  // („Maximum call stack size exceeded”), a to sprawdzenie jest liniowe i tak samo ścisłe.
  const bytes=Buffer.from(file.base64,'base64');if(bytes.toString('base64')!==file.base64)throw rejected('Nieprawidłowy base64');total+=bytes.length;
  if(bytes.length>50_000_000||total>120_000_000)throw rejected('Paczka przekracza limit');
  seen.add(file.path);return {path:file.path,bytes,sha256:createHash('sha256').update(bytes).digest('hex')};
 });
 if(!seen.has('index.html'))throw rejected('Brak index.html');
 const hash=createHash('sha256').update(JSON.stringify(files.map(f=>({path:f.path,sha256:f.sha256})).sort((a,b)=>a.path.localeCompare(b.path)))).digest('hex');
 return {files,hash,summary:bundle.summary,commerce:bundle.commerce,operator_notes_applied:bundle.operator_notes_applied??[]};
}
export const reviewChecks=['visual_desktop','visual_mobile','interactions','product_brand','assets','accessibility','performance','sandbox_payment','order_webhook','email_delivery'] as const;
export const visualReviewChecks=reviewChecks.slice(0,7);
export const launchReviewChecks=[...reviewChecks,'legal_pages','consent_privacy','custom_domain','store_mail_identity'] as const;
// Odbiorca czasem zapisuje kroki czy oczekiwania jako listę; łączymy ją w tekst, zamiast odrzucać cały raport.
const text=z.union([z.string(),z.array(z.string()).transform(lines=>lines.join('\n'))]);
// environment_blocked / environment_problem: narzędzia odbiorcy (przeglądarka, Computer Use, okno Stripe, środowisko) nie pozwoliły wykonać sprawdzeń. To nie usterka
// sklepu — serwer nie zleca poprawki Opusa, nie liczy odbioru do limitu i sam powtarza świeży odbiór tej samej wersji.
export const reviewSchema=z.object({version:z.union([z.literal(1),z.literal(2),z.literal(3)]),build_id:z.string().uuid(),candidate_hash:z.string().regex(/^[a-f0-9]{64}$/),passed:z.boolean(),checks:z.array(z.object({name:z.enum(launchReviewChecks),passed:z.boolean(),evidence:z.array(z.string().min(1)),details:z.string().min(1)})).min(7).max(14),issues:z.array(z.object({severity:z.enum(['critical','major','minor']),description:text,steps:text,expected:text,actual:text})),
 environment_blocked:z.preprocess(v=>v===null?undefined:v==='true'?true:v==='false'?false:v,z.boolean().optional()),environment_problem:z.preprocess(v=>v===null?undefined:v,text.transform(s=>s.slice(0,2000)).optional())});
/** Ścieżka dowodu odbioru zapisywana na dysku (reviews/<rewizja>/<nazwa>): względna, segmenty bez „.”, „..” i pustych, bez „\\”
 *  i znaków sterujących. Inne znaki (np. „@”, „+”, nawiasy, litery spoza ASCII) są dozwolone — nazwa nie może zablokować sklepu. */
export function safeEvidenceName(name:string){
 return name.length>0&&name.length<=300&&!/[\u0000-\u001f\u007f\\]/.test(name)&&!name.startsWith('/')&&name.split('/').every(p=>p!==''&&p!=='.'&&p!=='..'&&p.length<=200);
}
export function acceptReview(input:unknown,buildId:string,hash:string,artifacts:string[],requireLaunch=false,visualPreview=false) {
 const parsed=reviewSchema.safeParse(input);if(!parsed.success)throw rejected(agentOutputError(parsed.error));
 const r=parsed.data;
 if(r.build_id!==buildId||r.candidate_hash!==hash)throw rejected('Odbiór dotyczy innej wersji sklepu');
 const required=visualPreview?visualReviewChecks:requireLaunch?launchReviewChecks:reviewChecks;
 if(visualPreview?(r.version!==3||r.checks.length!==7):r.version===3)throw rejected('Niezgodny tryb odbioru');
 if((requireLaunch&&r.version!==2)||new Set(r.checks.map(x=>x.name)).size!==r.checks.length||required.some(name=>!r.checks.some(c=>c.name===name)))throw rejected('Brak pełnego zestawu sprawdzeń');
 // Pomylona nazwa jednego zrzutu („scene-2050.png” przy oddanym „ds-2050.png”) nie unieważnia odbioru:
 // nieoddany plik wypada z dowodów (missing_evidence), a sprawdzenie stoi na pozostałych. Zaliczone bez żadnego oddanego dowodu odpada.
 const checks:((typeof r.checks)[number]&{missing_evidence?:string[]})[]=r.checks.map(x=>{const missing=x.evidence.filter(e=>!artifacts.includes(e));
  return missing.length?{...x,evidence:x.evidence.filter(e=>artifacts.includes(e)),missing_evidence:missing}:x;});
 const unproven=checks.filter(x=>x.passed&&!x.evidence.length);
 if(unproven.length)throw rejected(`Brak artefaktów dowodowych odbioru: ${unproven.map(x=>x.name+(x.missing_evidence?.length?` (nieoddane: ${x.missing_evidence.join(', ')})`:' (pusta lista evidence)')).join('; ')}`);
 // Odbiór, którego narzędzia nie pozwoliły dokończyć, nigdy nie jest zaliczony — sklep czeka na powtórkę, a nie na publikację.
 const environment=r.environment_blocked===true;
 return {...r,checks,environment_blocked:environment,...(environment?{environment_problem:r.environment_problem?.trim()||'Narzędzia odbiorcy nie pozwoliły wykonać sprawdzeń'}:{}),
  passed:!environment&&r.passed&&checks.every(x=>x.passed)&&r.issues.length===0};
}
