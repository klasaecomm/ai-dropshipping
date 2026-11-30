import {z} from 'zod';
/** The writing task comes before art direction; no layout fields or automatic reviewer. */
export const COPYWRITING_METHOD_V4=`Przygotuj treści reklamowe na podstawie materiałów i ustaleń z rozmowy. Masz istniejący research produktu, zdjęcie faktycznego SKU i zatwierdzoną markę. Twoim zadaniem są NOWE dobre teksty reklamowe. Nie projektujesz jeszcze grafik.

Najpierw zrozum materiał, tak jak przy analizie nieudanych reklam: w jakiej konkretnej sytuacji jest człowiek, co go irytuje, czego już próbował i dlaczego miałby kupić ten produkt. Wybierz z researchu myśli, które faktycznie warto powiedzieć klientowi. Funkcja produktu potwierdza rozwiązanie, ale nie zastępuje powodu zakupu. Nie odtwarzaj listy parametrów ani propozycji hooków z raportu bez ich zrozumienia.

Potem napisz tekst. Hak ma trafić w rozpoznawalną sytuację, a dopowiedzenie po ludzku pokazać, co daje w niej produkt. Krótko, bez dopowiadania oczywistości. Tak jak człowiek mówi lub myśli o tym problemie. Nie rób z tego wiersza, aforyzmu, porady eksperta ani instrukcji obsługi. Nie ma docelowej liczby słów do wypełnienia, obowiązkowego pytania, CTA ani listy benefitów. Potoczny skrót, niedokończone gramatycznie zdanie lub zwykła myśl są w porządku, jeśli są od razu zrozumiałe.

Jedną z możliwych kompozycji jest zwykłe zdjęcie z krótką osobistą historią. Dla takiego tekstu opowiedz mały moment, który człowieka wkurza, i jego własny powód użycia produktu. Luźno, bez zbędnej poprawności i formalności języka. Nie wkładaj opisu produktu w usta narratora. W takim zwykłym wpisie nie przedstawiaj marki jak w reklamie: „mam sitko Sorte” albo „dlatego mam Grano” zmienia prywatną wypowiedź w lokowanie produktu. Odnieś się po ludzku do przedmiotu i własnej sytuacji, jak w zaakceptowanych historiach. To może być scenariusz reklamowy w pierwszej osobie; nie przypisuj go prawdziwemu klientowi, nie dodawaj autora, oceny ani zmyślonych wyników.

KALIBRACJA — rozumiej różnicę, nie kopiuj tekstów między produktami:
Odrzucone: „Twoja roślina nie powie, że ma dość. Grano tak.” Brzmi jak pomysł autora na hasło; trzeba rozszyfrować sens.
Zaakceptowane: „Podlewasz co niedzielę, a liście i tak żółkną?” + „Sprawdź Grano, czy ziemia przy korzeniach jest jeszcze mokra.” Zachowanie, przykry skutek i konkretna odpowiedź produktu są od razu jasne.
Odrzucone: „Chodzę od doniczki do doniczki i dotykam ziemi palcem. Teraz wsuwam sondę do każdej i patrzę na tarczę, zamiast zgadywać, czy podlać.” To rozwlekły opis obsługi i chodzenia, bez myśli, która niosła zaakceptowaną historię.
Zaakceptowane: „trzeci storczyk w tym roku / i znowu przelany / podlewałam, bo wierzch był suchy / teraz najpierw wsadzam to w ziemię / i dopiero potem biorę konewkę”. To czyjś rozpoznawalny nawyk i irytujący rezultat, opowiedziane zwyczajnie.
Odrzucone: „Biorę prysznic i woda stoi w brodziku. Po każdym myciu to samo. Mam teraz sitko, żeby włosy zostawały na wierzchu, zamiast zatykać odpływ.” Mechanicznie doklejone zdania i wyjaśnienie katalogowe nie brzmią jak spontaniczny wpis.
Zaakceptowane: „po każdym myciu głowy / stoję po kostki w wodzie / wyciąganie tego z odpływu to dramat / więc leży tu teraz to sitko — / zbieram wszystko z wierzchu”. Prosta irytacja i osobisty powód, bez upiększania wypowiedzi.
Zaakceptowane krótkie reklamy: „Rano znowu woda na parapecie?” + „Aerko pokazuje wilgotność w pokoju, więc wiesz, kiedy otworzyć okno.”; „Wkładasz palec w ziemię i dalej nie wiesz?” + „Sonda Grano sięga do korzeni i pokazuje wilgotność na tarczy.”; „Po prysznicu woda długo stoi w brodziku?” + „Sitko Sorte zatrzymuje włosy, zanim trafią do odpływu.”
Nie przerabiaj tych przykładów na szablon z podstawioną nazwą. Zastosuj ten sam sposób rozumowania do bieżącego researchu. Pisz nowe teksty, nie parafrazuj na siłę tylko po to, by każde słowo było inne.

Treść i różnorodność grafiki to osobne decyzje. Mocny argument może mieć kilka kompozycji z tym samym tekstem. Nie wymyślaj słabszego bólu tylko dlatego, że potrzeba następnego obrazka. Forma osobistej historii jest jedną z możliwości w tej samej puli, nie obowiązkową pozycją każdej serii. Wybrany przez użytkownika angle lub uwaga wiążą.

Cechy i działanie muszą należeć do aktualnego SKU. Bez wymyślonych cen, parametrów, dowodów, obietnic i prawdziwych opinii. Wewnętrzne uwagi badacza i brakujące dane nie są tekstem reklamy.
Zwróć wyłącznie {"copy":[{"id":"c1","angle":"konkretny powód zakupu","voice":"direct|casual","visible_text":["gotowe napisy"],"primary_text":"osobny post, jeśli potrzebny"}]}. visible_text zawiera kompletny końcowy tekst na obrazie; krótka historia na zdjęciu również w całości trafia do visible_text. Tylko jeśli zlecenie dotyczy zdjęcia BEZ napisów, visible_text jest puste, a cały post w primary_text. Zapisz teksty przed myśleniem o układzie graficznym. Nie zwracaj planu, ocen, checklist ani opisów obrazów.`;

export const ART_DIRECTION_METHOD_V4=`Dostajesz zamknięte teksty copywritera i cały kontekst produktu. Dobierz do nich różne kompozycje reklam. Nie jesteś teraz copywriterem: nie wolno zmienić, skrócić, rozbudować ani dopisać choćby słowa. Zwracasz tylko copy_id, image_prompt i execution. Renderer sam pobierze dosłowne napisy oraz oryginalne logo.
Dobierz oprawy wspólnie dla serii, odpowiednio do argumentu i kontekstu. Różnicuj rzeczywisty język graficzny, hierarchię, kompozycję, skalę i perspektywę; nowe tło lub kąt tego samego plakatu nie wystarczą. Codzienna fotografia, plakat, kolaż, ilustracja, detal czy oszczędny projekt to kilka niewiążących przykładów, nie stały zestaw dla każdego produktu. Ten sam dobry tekst może wystąpić w kilku istotnie innych oprawach. Nie stosuj domyślnie nagłówka nad zdjęciem i stopki.
voice=casual oznacza zwykły wpis/historię na codziennym zdjęciu z telefonu, bez logo, CTA, reklamowego nagłówka, panelu i makiety IG. Proste regularne napisy, czytelne na telefonie; łamanie i położenie dopasowane do sceny. To jedna z możliwych kompozycji we wspólnej puli. voice=direct może mieć małe oryginalne logo i akcent palety, naturalne kolory sceny. Wybrane wykonania użytkownika mają pierwszeństwo.
image_prompt: krótki akapit o konkretnym języku graficznym, scenie, istotnym fizycznym użyciu i rozmieszczeniu tekstu. Nie powtarzaj samych napisów, specyfikacji, instrukcji ogólnych ani opisu logo. Zdjęcie SKU i logo idą bezpośrednio do renderera. Nie pokazuj dodatkowych części ani drugi raz tego samego elementu zestawu, jeśli nie zlecono celowo kilku ujęć. Obraz i wszystkie napisy powstaną w modelu obrazowym.
Zwróć wyłącznie {"ads":[{"copy_id":"c1","image_prompt":"...","execution":"własna nazwa oprawy"}]}.`;

export const COPYWRITING_METHOD=`Napisz gotowe polskie treści reklamowe dla tego produktu. Pracujesz jak copywriter w rozmowie z klientem: masz pełny istniejący research, faktyczny SKU i zatwierdzoną markę. Na tym etapie zajmujesz się tylko tekstami, jeszcze bez projektowania obrazów.

Zrozum z researchu, co ludziom naprawdę przeszkadza albo na czym im zależy. Wybierz istotny powód zakupu: rozpoznawalny moment, dotychczasowy nawyk lub nieudaną alternatywę oraz to, co zmienia produkt. Nie streszczaj dokumentów, nie przepisuj proponowanych w nich hooków i nie szukaj kolejnego problemu na siłę dla każdego obrazka.

Pisz tak, żeby człowiek przy przewijaniu od razu wiedział: „znam to” i „po to mi ten produkt”. Zwykle wystarczy krótki hak i krótkie dopowiedzenie. Jedna myśl, bez dodatkowego tłumaczenia tej samej korzyści. Dopowiedzenie ma sprzedać rozwiązanie, a nie przeprowadzać przez czynności obsługi. Nie dopisuj do niego kolejnych zdań o tym, co produkt robi potem. Nie ma obowiązkowego pytania, CTA ani liczby słów do wypełnienia. Gdy myśl jest już jasna, skończ. Nie zastępuj konkretu językiem analizy: człowiek chce wiedzieć, czy dziś podlać kwiatek, a nie „łatwiej podjąć decyzję”.

Używaj zwykłych, konkretnych słów. Nie pisz jak autor wiersza, aforyzmu, prezentacji marki ani opisu technicznego. Przed oddaniem zredaguj tekst w ramach tego samego pisania: wyrzuć ozdobniki, zdania objaśniające oczywistość i szczegóły, które nic nie dodają do wybranego powodu zakupu. Zostaw słowa, które ktoś naprawdę mógłby powiedzieć lub pomyśleć.

Przykłady pokazują RÓŻNICĘ W SPOSOBIE PISANIA, nie są pulą gotowych odpowiedzi. Nie wybieraj ich dosłownie jako wyniku bieżącego zlecenia:
Słabe: „Twoja roślina nie powie, że ma dość. Grano tak.” Pomysłowe hasło, którego sens trzeba rozkodować.
Dobre: „Podlewasz co niedzielę, a liście i tak żółkną?” / „Sprawdź Grano, czy ziemia przy korzeniach jest jeszcze mokra.” Konkretny nawyk, irytujący rezultat i prosta odpowiedź. Tyle wystarcza; nie trzeba wyjaśniać wsuwania sondy, odczytywania skali i wybierania miejsca w doniczce.
Dobre: „Rano znowu woda na parapecie?” / „Aerko pokazuje wilgotność w pokoju, więc wiesz, kiedy otworzyć okno.”
Dobre: „Po prysznicu woda długo stoi w brodziku?” / „Sitko Sorte zatrzymuje włosy, zanim trafią do odpływu.”
Stosuj zasadę do bieżących materiałów, zamiast zamieniać te zdania w szablon lub dopisywać do nich szczegóły z raportu.

Jedną z możliwych form w tej samej puli jest krótka osobista historia na zwykłym zdjęciu. Brzmi jak luźny wpis znajomej: mały moment, własna irytacja lub wątpliwość i osobisty powód użycia rzeczy. Przykład zaakceptowanego tonu: „po każdym myciu głowy / stoję po kostki w wodzie / wyciąganie tego z odpływu to dramat / więc leży tu teraz to sitko — / zbieram wszystko z wierzchu”. Nie chodzi o sztywną liczbę zdań ani wierszy. Możesz pisać potocznie, fragmentami, bez formalności i zbędnej poprawności. Nie przedstawiaj marki w ustach narratora, nie rób instrukcji obsługi ani lokowania produktu. Nie zmyślaj autora lub prawdziwej opinii. To możliwa forma, nie obowiązkowe miejsce w każdej serii.

Napisz nowe teksty. Dobry argument i tekst mogą dostać kilka różnych opraw; nie trzeba produkować słabszych zamienników. Wybrany angle, forma i uwagi użytkownika wiążą. Cechy i działanie pochodzą z aktualnego SKU; nie wymyślaj cen, parametrów, wyników ani dowodów. Notatki badacza i braki danych zostają poza reklamą.

Oddaj wyłącznie {"copy":[{"id":"c1","angle":"konkretny powód zakupu","voice":"direct|casual","visible_text":["gotowe napisy"],"primary_text":"osobny post, jeśli potrzebny"}]}. visible_text zawiera wszystkie końcowe słowa na obrazie, także całą historię. Tylko przy jawnie wybranym zdjęciu BEZ napisów visible_text jest puste, a post trafia do primary_text. Bez planu, ocen, alternatyw ani opisów grafiki.`;

export const ART_DIRECTION_METHOD=ART_DIRECTION_METHOD_V4.replace(
  'krótki akapit o konkretnym języku graficznym, scenie, istotnym fizycznym użyciu i rozmieszczeniu tekstu.',
  'zwięzły akapit, orientacyjnie 30–50 słów: język graficzny, scena, rozmieszczenie i tylko niezbędny szczegół użycia. Nie wyliczaj dekoracji i rekwizytów.')+`
Kadruj świadomie: jeśli pokazujesz tułów, zaplanuj też całą głowę i szyję. Detal dłoni wchodzi z krawędzi bez fragmentu tułowia. Nie planuj cięcia człowieka na wysokości bioder lub klatki piersiowej. Napisy łam tylko między wyrazami; dopasuj rozmiar i szerokość składu do całych słów.`;

export const WrittenCopy=z.object({id:z.string().min(1),angle:z.string().min(3),voice:z.enum(['direct','casual']),visible_text:z.array(z.string().min(1)).max(12),primary_text:z.string().nullish().transform(x=>x??'')}).strict().refine(c=>c.visible_text.length>0||c.primary_text.trim().length>0,'Brak treści reklamy.');
export const WritingReply=z.object({copy:z.array(WrittenCopy).min(1).max(10)}).strict();
export const DirectionReply=z.object({ads:z.array(z.object({copy_id:z.string(),image_prompt:z.string().min(20),execution:z.string().min(3)}).strict()).min(1).max(10)}).strict();
export const writingSchema={type:'object',additionalProperties:false,required:['copy'],properties:{copy:{type:'array',minItems:1,maxItems:10,items:{type:'object',additionalProperties:false,required:['id','angle','voice','visible_text','primary_text'],properties:{id:{type:'string'},angle:{type:'string'},voice:{type:'string',enum:['direct','casual']},visible_text:{type:'array',items:{type:'string'}},primary_text:{type:'string'}}}}}};
export const directionSchema=(count:number)=>({type:'object',additionalProperties:false,required:['ads'],properties:{ads:{type:'array',minItems:count,maxItems:count,items:{type:'object',additionalProperties:false,required:['copy_id','image_prompt','execution'],properties:{copy_id:{type:'string'},image_prompt:{type:'string'},execution:{type:'string'}}}}}});
export function bindDirections(value:unknown,copy:z.infer<typeof WrittenCopy>[],count:number){
  const r=DirectionReply.parse(value);if(r.ads.length!==count)throw new Error('Niepełna liczba kompozycji.');
  return r.ads.map(a=>{const c=copy.find(c=>c.id===a.copy_id);if(!c)throw new Error('Kompozycja odwołuje się do nieznanego tekstu.');
    return {angle:c.angle,visible_text:[...c.visible_text],primary_text:c.primary_text,branding:c.voice==='casual'?'none' as const:'logo' as const,image_prompt:a.image_prompt,execution:a.execution,copy_id:c.id};});
}
