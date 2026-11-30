// Powód wstrzymania sklepu i jego krótka notka w panelu. Klasyfikuje backend (backend/store-blocker.ts);
// tu nazwy sprawdzeń odbioru i tekst notki: konkretny problem i następny krok na wierzchu, raport agenta w „Szczegóły”.
export type StoreBlocker={kind:'delivery'|'review'|'other';checks?:string[];/** Raport odbioru zgłosił blokadę środowiska odbioru. */environment?:boolean};
export const REVIEW_CHECK_LABELS:Record<string,string>={visual_desktop:'wygląd desktop',visual_mobile:'wygląd mobile',interactions:'interakcje',product_brand:'produkt i treści',
 assets:'pliki',accessibility:'dostępność',performance:'wydajność',sandbox_payment:'płatność testowa',order_webhook:'webhook zamówienia',email_delivery:'mail zamówienia',
 legal_pages:'strony prawne',consent_privacy:'prywatność',custom_domain:'domena',store_mail_identity:'nadawca maila'};
const checkNames=(checks:string[])=>checks.map(c=>REVIEW_CHECK_LABELS[c]??c).join(', ');
/** Pierwsze zdanie powodu (najwyżej 160 znaków) — pełny tekst zostaje w szczegółach. */
export function firstSentence(text:string){
 const t=text.trim().replace(/\s+/g,' ');const end=t.search(/[.!?](\s|$)/);const s=end>=0?t.slice(0,end+1):t;
 return s.length>160?s.slice(0,159).trimEnd()+'…':s;
}
export function blockerNote(b:{status?:string;blocker?:StoreBlocker|null;error?:string|null;can_resume_review?:boolean;can_repeat_review?:boolean}){
 const error=String(b.error??'').trim(),kind=b.blocker?.kind;
 if(kind==='delivery')return {title:'Sklep czeka na potwierdzenie terminu dostawy',text:'Sprawdź termin na stronie oferty AliExpress i potwierdź go po lewej.'};
 // Odbiór bez winy strony: awaria narzędzi środowiska albo limit odbiorów — sam nowy odbiór, bez Opusa.
 if(kind==='review'&&b.can_repeat_review)return {title:b.blocker!.environment?'Odbiór przerwała awaria środowiska odbioru':'Sklep stanął na limicie odbiorów',
  text:'„Wznów odbiór” po lewej zleci nowy odbiór tej samej wersji, bez poprawek Opusa; raport w szczegółach.'};
 if(kind==='review'&&b.blocker!.checks?.length)return {title:`Odbiór nie przeszedł: ${checkNames(b.blocker!.checks)}`,
  text:b.can_resume_review?'Opus nie poprawi tego na stronie. Gdy przyczyna jest usunięta, wznów odbiór po lewej; raport w szczegółach.':'Opisz poprawkę w „Edytuj”; raport odbioru w szczegółach.'};
 return {title:b.status==='failed'?'Budowa nie powiodła się':'Budowa wymaga uzupełnienia',text:error?firstSentence(error):'Sklep zatrzymany bez opisu przyczyny.'};
}
