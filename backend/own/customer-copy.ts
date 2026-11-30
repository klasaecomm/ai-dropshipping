import {z} from 'zod';
import {KnownToolError} from '../types';
import type {CopyContract,ExecutionContract,PortfolioPlan} from './portfolio';

// Snapshot at session creation. Paid renders started under older policies keep
// their exact prompts, references and acceptance contract when resumed.
export const CUSTOMER_COPY_POLICY='customer-argument-v2';
export const customerCopyFlow=(s:any)=>s.input?.options?.own_marketing_policy===CUSTOMER_COPY_POLICY;
const explanation=z.string().trim().min(20).max(1600);
export const MarketingReview=z.object({
  argument_id:z.string().trim().min(1).max(60),
  source:z.object({source:z.enum(['report','avatar','offer','beliefs','key_facts','sku','screen']),quote:z.string().trim().min(8).max(1000),asset_id:z.string().uuid().optional()}),
  problem_span:z.string().trim().min(3).max(1200),
  benefit_span:z.string().trim().min(3).max(1200),
  purchase_reason:explanation,
  alternatives:z.array(z.object({hook:z.string().trim().min(3).max(600),why_weaker:explanation})).min(1).max(3),
  why_this_hook:explanation,
});
export const BrandReview=z.object({logo_asset_id:z.string().uuid().nullable(),logo_matches:z.boolean(),palette_respected:z.boolean(),observation:explanation});
const norm=(s:string)=>s.toLocaleLowerCase('pl-PL').replace(/\s+/g,' ').trim();
export function usesBrandLogo(slot:ExecutionContract,current=false){
  return current?slot.copy_form==='direct'&&slot.branding!=='none':slot.branding==='logo';
}
export function validateMarketingCopy(copy:CopyContract,slot:ExecutionContract,portfolio:PortfolioPlan){
  const review=MarketingReview.safeParse(copy.review.marketing);
  if(!review.success)throw new KnownToolError('lock_copy wymaga review.marketing: konkretny argument, cytat źródłowy, fragment problemu i korzyści z końcowego copy oraz porównanie wybranego haka z odrzuconą propozycją. Same natural/relevant/grounded nie są redakcją.');
  const m=review.data;const argument=portfolio.arguments.find(a=>a.id===slot.argument_id);
  if(!argument||m.argument_id!==argument.id)throw new KnownToolError('Ocena marketingowa dotyczy innego argumentu niż ta pozycja.');
  if(!argument.sources.some(s=>s.source===m.source.source&&norm(s.quote)===norm(m.source.quote)&&(s.asset_id??null)===(m.source.asset_id??null)))throw new KnownToolError('Ocena marketingowa musi wskazać dosłowny cytat z wybranego argumentu, nie z innego angle’a.');
  const values:string[]=slot.copy_form==='post'?[String(copy.copy_pl.primary_text??'')]:copy.visible_text;
  if(!values.some(v=>norm(v).includes(norm(copy.slogan))))throw new KnownToolError('Wybrany hak musi być w faktycznie widocznych napisach albo w tekście naturalnego posta.');
  for(const span of [m.problem_span,m.benefit_span])if(!values.some(v=>norm(v).includes(norm(span))))throw new KnownToolError('Problem i korzyść w review.marketing muszą być dosłownymi fragmentami końcowych tekstów widocznych dla klienta, nie dopowiedzeniem z uzasadnienia, niewidocznego pola copy_pl lub image_prompt.');
  const hooks=m.alternatives.map(a=>norm(a.hook));
  if(hooks.includes(norm(copy.slogan))||new Set(hooks).size!==hooks.length)throw new KnownToolError('Porównaj wybrany hak z rzeczywiście inną propozycją; nie odrzucaj jego kopii.');
}

export const CUSTOMER_COPY_INSTRUCTIONS=`=== ARGUMENT ZAKUPU I JĘZYK KLIENTA — PRZED OPRAWĄ ===
Research nie jest gotowym copy. Przeczytaj raport, awatar, ofertę, przekonania i materiały operatorki. Wybierz przede wszystkim sytuacje, w których człowiek rzeczywiście chce kupić TEN produkt: czego ma dość, co już robi bez skutku, czego chce uniknąć albo co chce osiągnąć. Oceń znaczenie problemu i jego oparcie w źródłach; łatwość narysowania nie rozstrzyga. Dane SKU potwierdzają rozwiązanie. Sam cytat o funkcji, kolorze czy parametrze nie wyjaśnia potrzeby zakupu. Argument musi mieć także źródło w researchu lub materiale klienta. Nie przedstawiaj hipotezy badacza jako potwierdzonej opinii klienta.
Najpierw wybierz argument i dopracuj tekst. Dopiero do niego dobierz wykonanie. Nie wymyślaj nowego, słabszego problemu po to, żeby wypełnić kolejny układ. Ten sam mocny powód zakupu może wystąpić w różnych oprawach, a jawny wariant copy_reuse_from zachowuje dokładnie dobry tekst. Nie usuwaj istoty bólu podczas skracania.
Przeczytaj na głos hak i dopowiedzenie jak człowiek przeglądający telefon. Czy od razu rozpoznaje własną sytuację i rozumie, po co mu produkt? Odrzuć zagadkę, personifikację rzeczy, aforyzm, symetryczne zdania pisane dla samego rytmu, opis sceny i instrukcję udającą korzyść. Krótkość, poprawna polszczyzna i zgodność z faktami SAME nie wystarczają. Nie wymuszaj pytań, wykrzykników ani jednego schematu wszystkich reklam; proste stwierdzenie, konkretne pytanie, porównanie i krótka opowieść mogą działać równie dobrze.
Kalibracja oceny, nie gotowa lista haseł do kopiowania: „Twoja roślina nie powie, że ma dość. Grano tak.” wymaga tłumaczenia metafory i omija skutek dla klienta. „Podlewasz co niedzielę, a liście i tak żółkną?” od razu nazywa zachowanie i irytujący rezultat. „Wilgotność w sypialni powinna mieć 40–60%” jest informacją; dopiero kontekst mokrego parapetu i ścierania go co rano daje powód zakupu. „Niech woda płynie swobodnie” opisuje ruch; woda stojąca w brodziku po każdym prysznicu jest problemem człowieka. Nie każdy tekst musi używać tych sytuacji: szukaj równie konkretnych w researchu tego produktu.
Przed lock_copy porównaj wybrany hak z co najmniej jedną rzeczywistą alternatywą. Odrzuć słabszą za konkretną wadę znaczenia lub języka, nie dlatego, że jest mniej „dynamiczna”. review.marketing zapisuje argument_id, source:{source,quote,asset_id?} z tego argumentu, problem_span i benefit_span będące DOSŁOWNYMI fragmentami końcowego copy, purchase_reason (czemu ta osoba kupuje produkt w tej sytuacji), alternatives:[{hook,why_weaker}] i why_this_hook. Uzasadnienie ma odnosić się do słów TEGO haka. Nie wklejaj identycznej formułki przy wszystkich pozycjach. To Twoja redakcja w tej samej sesji, bez osobnego modelu. Nie ma ocen punktowych, listy zakazanych słów ani automatycznej zamiany haseł.
Tekst posta i relacji brzmi jak wypowiedź osoby w konkretnej sytuacji. Dopuszczalne potoczne skróty, lowercase i historia; brak przymusu formuły „dlatego mam”. Nie zamieniaj wpisu w katalog funkcji. To scenariusz reklamowy, bez udawania prawdziwej, zweryfikowanej opinii.
MARKA: get_context zawiera zatwierdzony plik logo i paletę. W projektowanej reklamie subtle oznacza małe, dyskretne ORYGINALNE logo z tego pliku i akcent palety; logo oznacza wyraźniejszy znak. Nie zastępuj pliku nowo narysowaną nazwą marki. Oprawy mogą mieć różne tła, fotografie i typografię. none jest świadomym brakiem brandingu; naturalne posty/relacje pozostają bez logo i CTA. Nie narzucaj wszystkich reklam w kolorze marki.
record_review ma brand_review:{logo_asset_id,logo_matches,palette_respected,observation}. Dla subtle/logo porównaj znak z podanym oryginałem, podaj jego asset_id oraz konkretne obserwacje kształtu/liter i kolorów. Brak znaku, zmieniony znak lub wymyślona typografia nazwy = usterka, nawet jeśli copy i produkt są poprawne. Dla none podaj logo_asset_id=null i oceń brak dodanego brandingu.
Przed oceną różnorodności przeczytaj jeszcze raz teksty całej gotowej serii. Zapisz copy_effective oraz marketing_issues:[{key,what}] w record_portfolio_review. Słaby tekst lub zagubiony problem blokuje gotowość tak samo jak wadliwy obraz. Różnorodna grafika nie usprawiedliwia słabego copy.`;
