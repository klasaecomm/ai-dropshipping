import {z} from 'zod';
import {PHONE_AUDIO_POLICY,assertPhoneSpeech} from './copy-audio';

export const REELS_SPEECH_POLICY='conversational-reels-v1';

export const scriptReviewSchema=z.object({
 text:z.string().min(1),
 conversational:z.literal(true),
 scene_grounded:z.literal(true),
 unforced_cta:z.literal(true),
 speaker_consistent:z.literal(true),
 reason:z.string().min(30),
});

// These checks record the producer's text review; only the independent listener can assess delivery.
export function assertSpeechScript(arguments_:any,audioRenderPolicy?:unknown){
 const review=scriptReviewSchema.parse(arguments_.script_review);
 if(audioRenderPolicy===PHONE_AUDIO_POLICY){assertPhoneSpeech(arguments_);return;}
 if(review.text!==arguments_.params?.prompt)throw Error('Ocena tekstu musi dotyczyć dokładnej wypowiedzi wysyłanej do ElevenLabs.');
}

export const speechStyleReviewSchema=z.object({
 script_conversational:z.boolean(),
 delivery_conversational:z.boolean(),
 scene_grounded:z.boolean(),
 unforced_cta:z.boolean(),
 speaker_consistent:z.boolean(),
 evidence:z.array(z.object({start:z.number().nonnegative(),quote:z.string().min(1),observation:z.string().min(15)})).min(1).max(20),
 /** Płynność mowy (SPEECH_FLOW_REVIEW): zmierzone przerwy między słowami pełnego miksu i powód każdej w obrazie. */
 flow_natural:z.boolean().optional(),
 pauses:z.array(z.object({start:z.number().nonnegative(),end:z.number().nonnegative(),justified:z.boolean(),reason:z.string().min(10)})).max(20).optional(),
});
export type SpeechStyleReview=z.infer<typeof speechStyleReviewSchema>;
type SpokenScene={start:number;end:number;speech:string};
export function speechStyleNeedsCorrection(review:SpeechStyleReview|undefined,audioChecked:unknown){
 if(!review)return false;
 return ['script_conversational','scene_grounded','unforced_cta','speaker_consistent'].some(key=>review[key as keyof SpeechStyleReview]===false)
  ||review.delivery_conversational===false&&audioChecked===true
  // Martwa cisza to pomiar z transkrypcji, nie odsłuch — poprawka montażu mowy rusza bez czekania na operatora.
  ||deadAir(review).length>0;
}
/** Przerwy uznane w ocenie za martwą ciszę (bez powodu w obrazie); flow_natural=false bez listy — cała mowa. */
const deadAir=(review:SpeechStyleReview)=>review.pauses?.some(p=>!p.justified)?review.pauses.filter(p=>!p.justified):review.flow_natural===false?[{start:0,end:0,justified:false,reason:''}]:[];
/** deliveryByOperator: an own film nobody listened to yet — the operator judges the delivery in the gallery.
 *  flow: kopia konkurencji ocenia płynność mowy (SPEECH_FLOW_REVIEW); własne filmy mają osobną politykę pauz (film-narrative.ts). */
export function speechStyleIssues(policy:unknown,scenes:SpokenScene[],review?:SpeechStyleReview,o:{deliveryByOperator?:boolean;flow?:boolean}={}){
 if(policy!==REELS_SPEECH_POLICY||!scenes.some(s=>s.speech.trim()))return [];
 if(!review)return ['Brak niezależnej oceny języka i sposobu mówienia w reelsie.'];
 const issues:string[]=[];
 if(!review.script_conversational)issues.push('Tekst brzmi jak reklama lub instrukcja, zamiast swobodnej wypowiedzi.');
 if(!review.delivery_conversational&&!o.deliveryByOperator)issues.push('Sposób mówienia nie brzmi jak naturalny komentarz do reelsa.');
 if(!review.scene_grounded)issues.push('Wypowiedź nie wynika z tego, co rzeczywiście widać w scenie.');
 if(!review.unforced_cta)issues.push('Wypowiedź zawiera wymuszony slogan lub wezwanie do zakupu.');
 if(!review.speaker_consistent)issues.push('Narrator zmienia perspektywę lub dopowiada niepotwierdzone doświadczenia.');
 if(!review.evidence?.length||review.evidence.some(e=>!scenes.some(s=>e.start>=s.start&&e.start<s.end&&s.speech.includes(e.quote))))issues.push('Ocena języka nie wskazuje rzeczywistych wypowiedzi i ich timestampów.');
 if(o.flow){
  const dead=deadAir(review).filter(p=>p.end>p.start),sec=(v:number)=>v.toFixed(1).replace('.',',');
  if(review.flow_natural===undefined)issues.push('Brak oceny płynności mowy: zmierzonych przerw między słowami pełnego miksu i tego, co wtedy widać.');
  else if(review.flow_natural===false||dead.length)issues.push(`Martwa cisza między wypowiedziami${dead.length?` (${dead.map(p=>`${sec(p.start)}–${sec(p.end)} s`).join(', ')})`:''} — mowa ma płynąć jak jedna rozmowa; popraw montaż fraz, nową syntezę rób tylko przy złym tekście lub wykonaniu.`);
 }
 return issues;
}

/**
 * Płynność mowy. Kopia z jednym nagraniem pociętym na zdania i rozłożonym po początkach
 * scen niemego klipu — 6,4 s ciszy w 15 s, a samoocena o przerwy nie pytała. Zasada zamiast liczb, głosów czy tekstów: cisza w środku
 * wypowiedzi musi mieć powód w obrazie, a dowodem w samoocenie są zmierzone przerwy z transkrypcji pełnego miksu.
 */
export const SPEECH_FLOW=`PŁYNNOŚĆ MOWY: mowa płynie jak jedna osoba mówiąca do telefonu — zdania jedno po drugim, z oddechem po skończonej myśli. Dłuższa cisza tylko z powodem w obrazie, nigdy z rozłożenia zdań po początkach scen; niemy klip nie ma pauz mowy do zachowania. Długość dopasuj tekstem, nie ciszą ani rozciąganiem głosu. Po montażu zmierz przerwy między słowami w transkrypcji pełnego miksu: martwą ciszę popraw przesunięciem fraz (bez nowej syntezy, gdy tekst i głos są dobre), a pomiar wpisz w samoocenie (speech_style_review.pauses, flow_natural).`;
export const SPEECH_FLOW_REVIEW=`Płynność mowy (flow_natural, pauses): z transkrypcji pełnego finalnego miksu ze znacznikami czasu słów wypisz w pauses przerwy między słowami od pierwszego do ostatniego słowa mowy, które są wyraźnie dłuższe niż oddech: {start, end, justified, reason}; reason mówi, co wtedy dzieje się w obrazie i czy widz tej ciszy potrzebuje. justified=true tylko z takim powodem; cisza z rozłożenia zdań po scenach to justified=false. flow_natural=false przy martwej ciszy albo poszatkowanej mowie — wtedy issue z timestampem i publication_ready=false. Bez pomiaru nie oznaczaj flow_natural=true.`;

export const REELS_SPEECH_PRODUCTION=`JĘZYK MÓWIONY — conversational-reels-v1:
Cel: człowiek nagrywa telefonem luźny reels, komentując to, co właśnie robi lub widzi.
Kontekst marki i research służą doborowi produktu, faktów i charakteru osoby; nie recytuj
pozycjonowania, sloganów, list korzyści ani tekstu reklamy Meta. speech i copy_pl to różne teksty.
Pracuj w tej samej sesji agenta, przed płatną syntezą mowy, w następującej kolejności:
1. Z całego źródła ustal sytuację, osobę mówiącą (aktor lub komentator poza kadrem), odbiorcę,
emocję, żart, rytm i intencję każdej wypowiedzi. Zapisz je przy timestampach. Kopiujemy przebieg
i funkcję wypowiedzi, nie dosłowne angielskie konstrukcje ani język karty produktu.
2. Napisz całą polską rozmowę jako jeden ciąg, dopiero potem podziel ją na segmenty TTS.
Jedna perspektywa narratora przez cały film. Krótkie zdania, konkretne obserwacje, zwykłe słowa,
naturalne niedopowiedzenia i miejsce na reakcję lub ciszę. Nie opisuj mechanicznie każdego ruchu.
Nie dodawaj obowiązkowego „Słuchajcie”, „Jak? Zobaczcie”, „Ale widok” ani innych zapychaczy.
Nie udawaj luzu slangiem, przekleństwami, powtarzanym „wow” i sztucznym jąkaniem.
3. Usuń język broszury: „poznaj szczegóły”, „sprawdź ofertę”, „odkryj”, „idealne rozwiązanie”,
„efekt zależy od”, seryjne rozkazy i pełną nazwę produktu w każdej scenie. To przykłady tonu,
nie lista słów zakazanych niezależnie od kontekstu. Zakończenie ma wynikać z sytuacji: jeśli
źródło ma CTA, zachowaj jego funkcję krótkim zdaniem w głosie narratora. Nie dokładaj sprzedaży,
gdy jej nie było. Nazwa marki najwyżej raz, jeśli potrzebna. Bez obowiązkowego sloganu.
4. Nie przenoś niepotwierdzonych obietnic źródła. Zastąp je zwykłą obserwacją z demonstracji,
bez czytania na głos uwag metodologicznych („tu pokazujemy samo zbieranie”), asekuracyjnych
formułek i instrukcji operatora. Wymagane ostrzeżenia bezpieczeństwa zachowaj w czytelnej,
odpowiedniej formie; braki danych i zastrzeżenia produkcyjne zapisuj w analizie, nie w dialogu.
Nie wymyślaj zakupów, efektów po tygodniu, relacji rodzinnych, opinii ani wspomnień aktora.
5. Sprawdź cały tekst jak wypowiedź do jednej osoby: czy da się go powiedzieć bez recytacji,
czy każde zdanie pasuje do widocznej czynności, czy kolejne segmenty łączą się naturalnie,
czy finał nie zamienia rozmowy w reklamę. Przepisz słabe fragmenty TERAZ, przed generacją.
Zapisz porównanie: timestamp, intencja źródła, polska wypowiedź, powód zachowania lub zmiany.
Przykłady redakcji (nie gotowy skrypt do kopiowania): „Przesuwa rękawicę tam i z powrotem.
Sierść zbiera się w pasmo.” → „O, zobacz, ile się tu zebrało.”;
„Sprawdź efekt na podobnej tkaninie.” → obserwacja tego, co widać, bez zwrotu z instrukcji.
6. Dobierz tekst do zwykłego tempa rozmowy: nie upychaj słów w każdej sekundzie i nie zostawiaj
martwej ciszy między zdaniami (PŁYNNOŚĆ MOWY niżej). Jeśli tekst nie mieści się, skróć go przed TTS;
nie przyspieszaj głosu do reklamowego tempa.
Generuj dopiero zaakceptowany tekst. W reserve_operation kind=speech arguments zapisz
params: DOKŁADNY request creative_generate_speech (prompt, model_id, voice_id, flow_id itd.)
oraz script_review: {text: dokładnie params.prompt, conversational:true, scene_grounded:true,
unforced_cta:true, speaker_consistent:true, reason: konkretna ocena wypowiedzi, min30 znaków}.
To samoocena języka przed TTS, nie potwierdzenie odsłuchu. Nie oznaczaj true automatycznie.
7. ElevenLabs v4: głos pasujący do roli i osoby, zwykła rozmowa z ciekawością i reakcją na obraz,
bez uśmiechniętego lektora sprzedażowego i nacisku na każde słowo. Używaj tylko parametrów
i tagów ekspresji potwierdzonych w live schema. Instrukcje realizacyjne zostają poza promptem
mowy. Ambient nie naprawia sztucznego języka. Odsłuchaj pełny miks i oceniaj osobno tekst
oraz wykonanie; poprawna transkrypcja i obecny szum nie dowodzą ludzkiego brzmienia.
${SPEECH_FLOW}`;

export const REELS_SPEECH_REVIEW=`Jeżeli context.speech_policy=conversational-reels-v1 i film ma mowę,
wymagana jest osobna speech_style_review. Porównaj intencję źródła, tekst manifestu i to,
co faktycznie słychać w CAŁYM finalnym miksie. Nie uznawaj języka za naturalny tylko dlatego,
że jest poprawny gramatycznie, ma ambient, głos v4 lub nie zawiera kilku słów z listy.
Oceń script_conversational: zwykłe polskie zdania, reakcje i rytm rozmowy, bez broszury,
seryjnych poleceń i metakomentarzy o produkcji; delivery_conversational: rzeczywisty odsłuch,
pauzy, akcent i emocje bez reklamowej deklamacji; scene_grounded: słowa wynikają z obrazu;
unforced_cta: zakończenie pasuje do narratora i intencji źródła, bez doklejonego sloganu;
speaker_consistent: jedna rola i perspektywa, bez zmyślonych osobistych doświadczeń.
Zapisz evidence:[{start:timestamp,quote:dokładny fragment speech z tej sceny,
observation:konkretna obserwacja języka lub wykonania, min15 znaków}]. Sprawdź też zakończenie.
${SPEECH_FLOW_REVIEW}
Ujemna ocena któregokolwiek kryterium blokuje publication_ready. Brak odsłuchu oznacza
delivery_conversational=false i issue o braku oceny, nie domyślne zaliczenie. Sam tekst
możesz ocenić bez audio, ale nie utożsamiaj tej oceny z naturalnym wykonaniem.`;
