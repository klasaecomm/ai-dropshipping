import {z} from 'zod';
import {COPYWRITING_METHOD,writingSchema,WritingReply} from './copywriting';

// Separate from the gallery version: deploying better writing must not hide accepted images.
export const OWN_ARGUMENT_POLICY='research-arguments-v1';
export const RETIRED_ANGLE_REASON='method-retired: zastąpione nową metodą argumentów z aktualnego researchu';

export const ARGUMENT_METHOD=`Najpierw odróżnij trzy rzeczy w materiałach: tożsamość aktualnego SKU, sytuacje i język klientów oraz argument reklamowy. Zdjęcie wybranego SKU i aktualny research rozstrzygają, co faktycznie sprzedajemy, jakie ma części i co robi. Przy sprzeczności surowego opisu oferty z rozstrzygnięciem aktualnego researchu i definitywnym zdjęciem uwzględnij to rozstrzygnięcie. W polu product zapisz krótki opis rzeczy oraz components — wszystkie osobne elementy sprzedawanego zestawu. To zamknięta tożsamość produktu, wspólna dla tekstów i grafik, a nie hasło reklamowe. Nie dopisuj obietnic do tego opisu.

Wybrany angle jest kierunkiem marketingowym: problemem lub motywacją klienta. Nie jest źródłem prawdy o składzie, kształcie ani działaniu SKU. Tak samo stare reklamy, hooki, pomysły z raportu i materiały konkurencji. Możesz zachować wskazaną potrzebę, ale oprzeć odpowiedź na aktualnym produkcie. Nie redukuj zestawu do jednego elementu tylko dlatego, że argument dotyczy właśnie jego. Grafika może pokazywać użycie jednej części, lecz cały sprzedawany zestaw ma być rozpoznawalny.

Szukaj powodu zakupu, który potrafisz połączyć z konkretną funkcją lub cechą TEGO SKU. Samo nazwanie przykrego problemu i doklejenie, że produkt pomoże, nie tworzy argumentu. Dopowiedzenie ma wyjaśnić po ludzku, dlaczego ta rzecz odpowiada na tę sytuację. Nie zastępuj brakującego związku obietnicą poprawy samopoczucia lub wyglądu. Jeżeli materiał go nie uzasadnia, wybierz mocniejszy kierunek. Nie zamieniaj niepewnej obietnicy w pewną przez usunięcie słowa „może”.

Opinie o innych produktach pokazują potrzeby i język klientów. Nie przenoszą automatycznie ich efektów na nasz SKU. Najpierw sprawdź, czy faktycznie wspólna funkcja lub konstrukcja daje podstawę do tego związku; sama nazwa kategorii albo zdanie z opinii konkurencji nie wystarcza. Zgoda na efekty z opinii określa dopuszczalną podstawę argumentu, nie styl tekstu i nie obowiązek obietnicy.

W trybie Mix szukaj w aktualnym researchu różnych mocnych powodów zakupu, jeśli są dostępne. Nie zatrzymuj się domyślnie na pierwszym argumencie dla całej serii. Nie twórz jednak pozornej różnorodności przez parafrazy ani słabszych problemów dla zapełnienia liczby. Dobry tekst może dostać kilka różnych opraw. Wskazanie jednego angle'a zawęża temat, a nie tożsamość produktu. Przed oddaniem zredaguj gotowe słowa w tym samym pisaniu: czy powód zakupu jest jasny, czy odpowiedź wynika z SKU i czy nie dopisujesz pustego zapewnienia. Bez osobnej oceny i bez raportu z redakcji.`;

// Research reports contain factual findings and the author's marketing recommendations.
// Ordinary supplier functions do not require a laboratory study to describe their use.
export const OWN_OFFER_POLICY='offer-functions-v1';
export const OFFER_FUNCTION_METHOD=`Odróżnij fakty i źródła researchu od zaleceń jego autora dotyczących marketingu. Zalecenie „nie reklamować przed testami” albo „brak badań tego SKU” nie jest zakazem opisania zwykłej funkcji jawnie podanej w ofercie wybranego SKU. Funkcja z oferty i konstrukcja produktu wystarczają do pokazania jej normalnego zastosowania oraz bezpośredniego pożytku dla klienta; nie wymagaj badania laboratoryjnego każdej funkcji. Nie przypisuj za to niepodanych zakresów działania, zmierzonej skuteczności, gwarancji ani efektów zdrowotnych. Nie mieszaj różnych funkcji tylko dlatego, że ludzie z tej kategorii ich oczekują. Przy włączonych efektach z opinii kieruj się zgodą operatorki i rzeczywistym związkiem opinii z działaniem SKU, zamiast automatycznie przejmować zakaz z raportu. Szukaj przede wszystkim istotnej codziennej sytuacji i praktycznego powodu zakupu. Nie uciekaj domyślnie w wygląd, listę części lub chęć zakupu nowej rzeczy, gdy oferta opisuje funkcję odpowiadającą na rzeczywistą potrzebę. Opis produktu w product nie zastępuje argumentu reklamy.`;

export const OWN_COPY_FINISH_POLICY='natural-voice-v1';
export const COPY_FINISH_METHOD=`Końcowa redakcja w tym samym pisaniu: dopowiedzenie jest opcjonalne. Jeżeli tylko powtarza korzyść z nagłówka, usuń je zamiast opisywać ją drugi raz jako „produkt ma funkcję…”. Samo nazwanie funkcji nie wnosi argumentu, gdy odbiorca właśnie przeczytał ten sam pożytek. Zostaw samodzielny dobry tekst albo dopowiedzenie, które wnosi konkretną odpowiedź produktu. Nie wypełniaj z góry dwóch bloków.
Pole voice określa FORMĘ wypowiedzi, nie stopień potoczności słów. direct to reklama, również luźna, również pytanie w drugiej osobie i krótki tekst produktowy. casual to osobista krótka historia jak wpis znajomej: opowiadam o sobie, swojej sytuacji i własnym powodzie użycia rzeczy, bez prezentowania marki i zwracania się do odbiorcy jak sprzedawca. Nie oznaczaj jako casual reklamy, która pyta klienta o problem i przedstawia mu markowy produkt. Jeśli zlecono naturalną historię, napisz taką historię; nie zastępuj jej reklamą włożoną w napisy na zdjęciu.`;

// Cautious copy describes construction and leaves the reader to guess why the product helps.
// Every author writing new words gets this.
export const OWN_BOLD_COPY_POLICY='bold-cure-v1';
export const BOLD_COPY_METHOD=`ODWAGA ZAMIAST ZACHOWAWCZOŚCI (ma pierwszeństwo przed wcześniejszymi wskazówkami o ostrożnym tonie). Reklama sprzedaje lekarstwo na to, czego odbiorca się boi albo co go męczy. Zacznij od wroga: konkretnej przyczyny problemu nazwanej wprost, i od stawki: co ten wróg odbiorcy zabiera, czym grozi, co go wkurza. Możesz to wyostrzyć i nastraszyć, byle wróg był prawdziwy dla tej sytuacji. Potem powiedz wprost, że TEN produkt to rozwiązuje, i nazwij efekt, który dostaje człowiek. Odbiorca nie może sam dopowiadać związku: problem → co produkt robi z jego przyczyną → efekt.
Pisz efekt, nie konstrukcję. Zdanie o części, materiale albo wkładzie jest dobre tylko wtedy, gdy od razu mówi, co z tego ma klient. Słabo: „Ochraniacz Lumo ma membranę i zamek dookoła.” Mocno: „Roztocza z materaca zostają pod zapiętym ochraniaczem Lumo, a nie w twoim nosie.” Słabo: „Mata Vento ma przyssawki.” Mocno: „Mata Vento trzyma się wanny, więc mokra stopa już nie ucieka.” To przykłady formy dla innych produktów, nie tekst do przeniesienia.
Nie osłabiaj tekstu słowami „może”, „trochę”, „mniej”, „delikatnie”, „pomaga”, gdy efekt wynika z funkcji oferty, deklaracji sprzedawcy albo relacji klientów. Nie piszesz w reklamie, czego produkt NIE robi, i nie dodajesz zastrzeżeń; ograniczenia zostają w Twojej wiedzy o tym, czego nie obiecać. Wolno koloryzować język, emocje i obraz efektu. Granica jest jedna: rodzaj działania i efektu wynika z produktu, oferty albo opinii klientów; nie dopisujesz nowej funkcji, leczenia choroby, liczb, wyników badań ani gwarancji.
Przed oddaniem sprawdź każdy tekst: czy wróg albo problem jest nazwany mocno, czy zdanie o produkcie mówi efekt i jego powód, czy nie ma asekuracji. Jeśli nie, przepisz go.`;

// A story caption must not read like a counting rhyme (line-broken fragments chained with „a…”,
// no sentences and no punctuation). A story is a friend's post: normal sentences with a small turn.
export const OWN_STORY_POLICY='friend-post-v1';
export const STORY_METHOD=`KRÓTKA HISTORIA JAK POST ZNAJOMEGO (ma pierwszeństwo przed wcześniejszymi zasadami i przykładami historii voice=casual, także o małych literach i liniach bez interpunkcji). Historia to podpis, który znajomy wrzuciłby pod zdjęcie albo rolkę na Instagramie: luźno, swoimi słowami, potocznie, ale normalnymi zdaniami z pełną interpunkcją — wielka litera na początku zdania, przecinki, kropka na końcu. Ma mały przebieg z emocją: konkretna chwila, co mnie w niej wkurza albo ile mnie kosztuje (z odrobiną humoru albo przesady), moment, w którym pojawia się ta rzecz, i jak jest teraz. Dwa do czterech zdań różnej długości. caption_lines dzielą te zdania jak napis na telefonie: zdanie może przejść do następnej linii, ale linia kończy się w naturalnym miejscu (po przecinku, kropce albo całej frazie).
To nie wyliczanka: kolejne linie nie zaczynają się od „a”, „i”, „a ja”, „a potem”, nie mają tej samej budowy i nie są listą czynności. Słabo (inny produkt, tylko forma): „niedziela, goście za godzinę / a ja na kolanach przy fugach / szoruję szczoteczką po kolei / a zanim skończę, mam już dość”. Dobrze: „Niedziela, goście za godzinę, a ja na kolanach szoruję fugi szczoteczką. / Po dwudziestu minutach bolały mnie plecy, a różnicy nie było widać. / Teraz przejeżdżam je parą Vento i w pięć minut są jasne.” Przed oddaniem przeczytaj historię na głos: jeśli brzmi jak wierszyk, lista albo opowiadanie dziecka („a potem…, a potem…”), przepisz ją.`;

export const opinionPermission=(allowed:boolean)=>allowed
  ?'Możesz korzystać również z efektów opisanych przez klientów w opiniach i materiałach operatorki, także bez badań. Zachowaj rzeczywiste pochodzenie i zakres takiej informacji; nie wymyślaj własnej opinii, gwarancji ani dowodu. To możliwość, nie wymagany temat ani gotowa formuła językowa.'
  :'Oprzyj działanie i korzyści na aktualnej ofercie SKU, konstrukcji i funkcjach. Opinie wykorzystaj do zrozumienia problemów i języka klientów; nie obiecuj efektów, których jedyną podstawą jest opinia.';

export const GROUNDED_COPY_METHOD=COPYWRITING_METHOD
  .replace('Wybrany angle, forma i uwagi użytkownika wiążą.', 'Wybrany angle wiąże jako kierunek problemu; aktualne SKU nadal rozstrzyga skład i działanie. Forma i uwagi użytkownika wiążą.')
  .replace('Oddaj wyłącznie {"copy":', 'Oddaj wyłącznie JSON z product (description, components) oraz copy według schematu. Część copy ma postać {"copy":')+'\n\n'+ARGUMENT_METHOD;
// Models sometimes return a component as {name, description}. It is the same information; reading it as text
// keeps a paid answer instead of rejecting it and buying the step again.
const componentText=(c:unknown)=>c&&typeof c==='object'&&!Array.isArray(c)?[(c as any).name??(c as any).component??(c as any).part,(c as any).description??(c as any).details].filter(x=>typeof x==='string'&&x.trim()).join(': '):c;
export const ProductIdentity=z.object({description:z.string().trim().min(5),components:z.preprocess(v=>Array.isArray(v)?v.map(componentText):v,z.array(z.string().trim().min(2)).min(1).max(20))}).strict();
export type ProductIdentity=z.infer<typeof ProductIdentity>;
export const productSchema={type:'object',additionalProperties:false,required:['description','components'],properties:{description:{type:'string'},components:{type:'array',minItems:1,maxItems:20,items:{type:'string'}}}};
export const GroundedWritingReply=WritingReply.extend({product:ProductIdentity});
export const groundedWritingSchema={...writingSchema,required:['product','copy'],properties:{product:productSchema,...writingSchema.properties}};
export const IdentityReply=z.object({product:ProductIdentity}).strict();
export const identitySchema={type:'object',additionalProperties:false,required:['product'],properties:{product:productSchema}};
export const GROUNDED_ART_METHOD=`ZAMKNIĘTA TOŻSAMOŚĆ SKU w product ma pierwszeństwo przed marketingowym angle'em, starym obrazem i opisem sceny. Zachowaj dokładnie opis i wszystkie elementy zestawu. Użycie jednej części nie zmienia zestawu w pojedynczy produkt; pozostałe elementy pokaż czytelnie w tej samej scenie lub kompozycji. Dopasuj użycie i skalę do zdjęcia SKU. Nie twórz obietnic ani nie zmieniaj słów copywritera.`;

export const angleSchema=(count:number)=>({type:'object',additionalProperties:false,required:['product','angle'],properties:{product:productSchema,angle:{type:'array',minItems:1,maxItems:count,items:{type:'object',additionalProperties:false,required:['nazwa','bol','obietnica','hook','dla_kogo','z_opinii'],properties:{nazwa:{type:'string'},bol:{type:'string'},obietnica:{type:'string'},hook:{type:'string'},dla_kogo:{type:'string'},z_opinii:{type:'boolean'}}}}}});
export const ANGLE_METHOD=GROUNDED_COPY_METHOD+`\nTeraz proponujesz argumenty do wyboru, jeszcze nie gotowe obrazy. Zamiast copy zwróć product i angle według schematu. Dla każdego: nazwa (krótko), bol (rozpoznawalna sytuacja słowami klienta), obietnica (konkretna odpowiedź aktualnego SKU na tę sytuację), hook (naturalny nagłówek), dla_kogo, z_opinii (czy efekt opiera się na opinii). Liczba to maksimum, nie obowiązek zapełnienia. Bez narzucania proporcji tematów ze screenów, bez wierszy i bez różnych nazw dla tej samej myśli. Wcześniejsze nowe propozycje to kontekst, nie zakaz ponownego użycia mocnych argumentów. Uwzględnij powody odrzucenia przez operatorkę. Podpowiedź zawęża kierunek, ale nie uzasadnia wymyślania działania.`;

// Used for both the selector and admission of a new job. Raw lookup stays available
// for historical jobs: retiring an angle must not rewrite a paid operation on resume.
export const currentAnglesSql=`SELECT a.* FROM own_angles a JOIN app_sessions s ON s.id=a.session_id
 WHERE a.product_id=$1 AND NOT a.excluded AND s.input->'options'->>'own_angle_policy'='${OWN_ARGUMENT_POLICY}'
 AND s.input->'previous_sessions'->>'research'=(SELECT id::text FROM app_sessions WHERE product_id=$1 AND stage='research' ORDER BY created_at DESC LIMIT 1)
 AND s.input->'previous'->'supplier'->'selected_product'->>'product_id'=(SELECT result->'selected_product'->>'product_id' FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY created_at DESC LIMIT 1)
 AND s.input->'previous'->'supplier'->'selected_product'->>'sku_id'=(SELECT result->'selected_product'->>'sku_id' FROM app_sessions WHERE product_id=$1 AND stage='supplier' ORDER BY created_at DESC LIMIT 1)`;
export async function assertCurrentAngle(db:{query:Function},productId:string,id:string){
  if(!(await db.query(currentAnglesSql+' AND a.id=$2',[productId,id])).rows.length)
    throw new Error('Ten angle jest wycofany lub pochodzi ze starszego researchu albo SKU. Wybierz Mix lub zaproponuj nowe angle.');
}
