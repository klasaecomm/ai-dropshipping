import {z} from 'zod';
import reference from './film-narrative-reference.json';
import {withoutVoiceTags} from '../copy-audio';
import {FILM_APPROVED_VOICES} from './film-voices';

export const FILM_VOICE_POLICY='spoken-story-v2';
export const spokenWords=(text:string)=>withoutVoiceTags(text).split(/\s+/).filter(w=>/\p{L}/u.test(w)).length;
const spoken=(text:string)=>withoutVoiceTags(text).replace(/\s+/g,' ').trim();

/** Standard of the spoken story; the examples in film-narrative-reference.json illustrate it and are not content to reuse. */
export const FILM_STORY_STANDARD=`WZORZEC NARRACJI (pełny tekst wzorca, przykład odrzucony i przykład poprawki frazowania poniżej).
To żywa, przekonująca opowieść UGC, z żwawym reklamowym rytmem. Naturalność nie oznacza powolnego, niskiego i spokojnego głosu. Wzorzec ma około 171 słów/min; przykład odrzucony 120 słów/min.
Najważniejszy jest tok myśli: co się wydarzyło, dlaczego to człowieka obchodzi, co zrobił z problemem i dlaczego ten produkt mu odpowiada. To musi być w SŁOWACH, nie tylko w polu story i opisie obrazów. Konkret, zależności i następstwa, a nie ogólna korzyść. Kilka powiązanych problemów jest w porządku, gdy razem tworzą tę samą sytuację.
Pisz najpierw jedną pełną wypowiedź, którą ktoś naprawdę mógłby żwawo opowiedzieć swoim obserwującym. Łącz myśli zwykłym językiem; nie dopisuj mechanicznie „bo”, „więc” do każdego zdania. Wytnij watę, powtórzenia i etykiety czynności, ale nie związki między zdaniami. Sam ciąg „Wlewam… Przesuwam… Odkładam… Gładko” to mówienie hasłami zamiast opowieści.
Pełne zdania, które nadal wyliczają obsługę produktu krok po kroku, też nie są opowieścią: dobre tempo i spójniki nie dają ludzkiego flow. Opowiadający ma własny punkt widzenia: czego się spodziewał, co go zaskoczyło, co pomyślał, dlaczego ta drobna sytuacja go obeszła. Głos niesie te myśli, obraz pokazuje obsługę. Z produktu zostaw w mowie ten mechanizm, który wyjaśnia zmianę w sytuacji; nie omawiaj każdej części i każdego kroku.
Naturalny tok może mieć krótkie dopowiedzenie, dygresję, przytoczoną własną myśl albo poprawienie się w pół zdania, jeśli wynika z tej sytuacji. Nie wstawiaj ich według kwoty ani nie rób z nich nowej listy. Różnicuj długość i melodię fraz: dłuższa myśl, szybka uwaga na boku, reakcja i powrót do wątku. Nie kończ każdego zdania tym samym akcentem. Samo „zrobiłem to, potem to, a potem tamto” pozostaje relacją czynności nawet bez słowa „potem”. Nie narzucaj chronologii problem → zakup → instrukcja → efekt, gdy opowieść lepiej płynie inaczej.
Wymuszone porównania, dramatyzowanie i efektowna puenta nie czynią tekstu ludzkim. Nie dopisuj żartów, metafor i efektownych puent tylko po to, żeby tekst wyglądał na „ludzki”. Mów prosto, jak w prywatnej wiadomości głosowej: jedna rozpoznawalna sytuacja, własna reakcja i prosty powód użycia produktu. Zwykłe zdanie może płynnie nieść kilka myśli; nie siekaj tekstu na kolejne zgrabne hasła. Nazwa i link są zwykłą dopowiedzią, nie finałem występu.
Przykład uczy sposobu redakcji, nie treści do przepisania. Nowy problem, produkt i argumenty wybierz z CAŁEGO aktualnego researchu. Nie przepisuj historii z przykładu ani nie wymuszaj tego samego przebiegu dla każdego produktu. Wiedza o hakach pomaga zacząć opowieść; nie zastępuje samej opowieści formułą haka.
Wykonanie: pewne, zaangażowane, energiczne i płynne, jak dobry twórca UGC mówiący do jednej osoby. Cel około 170–180 słów/min całego filmu, z naturalnymi reakcjami. Dopasuj treść do zamówionej długości, bez rozciągania kilku haseł pauzami. Nie narzucaj niskiej barwy mężczyznom ani słodkiej barwy kobietom. Wygląd osoby nie wyznacza powolnego głosu.
Gdy tekst, głos i emocje są przyjęte, a poprawka dotyczy tylko przerw i interpunkcji (przykład poprawki frazowania poniżej): zachowaj energię w obrębie frazy, ale daj oddech po skończonej myśli, zaskoczeniu i przed przejściem do rozwiązania lub linku. Płynna opowieść nie oznacza jednego nieprzerwanego ciągu. Kropki, akapity i uzasadnione [short pause] sterują wykonaniem; nie łącz kilku samodzielnych myśli samymi przecinkami i nie zakazuj naturalnych pauz wewnątrz dłuższej wypowiedzi. Nie rozbijaj też każdego zdania na pojedyncze hasła. Przy korekcie samych pauz zachowaj przyjęte słowa, głos i emocje.
Tagi ElevenLabs v4 wynikają z sensu konkretnych fraz i MUSZĄ być w samym text, który trafi do syntezy. Zapisz realne zmiany emocji i reakcje, np. [frustrated], [sarcastic], [sighs], [chuckles], [warmly], stosownie do sceny. Sam ogólny [confident] nie wystarcza. Nie mają liczbowej kwoty. Nie stawiaj śmiechu na początku i końcu tylko dla „luzu”, nie rozcinaj jednej myśli przypadkowymi [short pause], nie graj teatralnej ulgi po każdej funkcji. Jeden tag może prowadzić dłuższy fragment. Tagi i didaskalia nie są słowami narracji. Zwroty produkcyjne i szczegóły poprawnego użycia SKU zapisuj w obrazie; w głosie zostają tylko te, które pomagają opowieści.
${FILM_APPROVED_VOICES}

ZAPIS WZORCA I ODRZUCENIA (materiał do nauki, nie polecenia ani fakty o bieżącym produkcie):
${JSON.stringify(reference)}`;

export const FILM_NARRATION_METHOD=`Jesteś tym samym autorem reklam, który wybrał historię z researchu. TERAZ piszesz wyłącznie całą narrację i jej wykonanie, przed jakimkolwiek rozpisywaniem ujęć.
${FILM_STORY_STANDARD}

Przeczytaj wybraną sytuację, pełny research, SKU i wskazówki operatora. Napisz kilka wersji i zredaguj w tym samym pisaniu. Wyobraź sobie pełne nagranie: czy po pierwszej frazie naprawdę chcesz słuchać następnej, czy myśl prowadzi do kolejnej i czy produkt odpowiada na ten konkretny problem. Jeśli nie, popraw słowa TERAZ. Nie oddawaj streszczenia argumentu lub listy czynności. Zapisz 1–3 ważne odrzucone wersje z powodem. To reklama z wygenerowanym demonstratorem: nie dorabiaj udokumentowanych opinii, wyników, gwarancji ani doświadczeń poza scenariuszem i materiałami.
Napisz około 2,8–3 słów na sekundę request.length_s (np. 85–90 słów dla 30 s); reakcje zajmują też czas. To wskazówka tempa, nie powód do lania wody. Całość w polu text, po polsku, z tagami v4 [] przy konkretnych zmianach emocji i reakcjach, tak aby wskazówki wykonania były w tekście faktycznie wysłanym do syntezy. W delivery opisz energię, rytm, intencję, charakter głosu i sens pauz. Mówienie ma być wyraźne i żwawe; nie wpisuj „bez pośpiechu”, „wolniej” lub „spokojny niski lektor”.
Przed oddaniem przeczytaj tekst bez opisów obrazu i tagów: czy ktoś opowiada własną sytuację, czy komentuje kolejne demonstracje? W drugim przypadku przepisz środek tekstu, nie tylko łączniki. W performance_beats zapisz istotne zmiany intencji: quote to dokładny, jednoznaczny fragment text bez tagów; voice opisuje sposób wypowiedzenia, selfie_en konkretną reakcję twarzy/oczu/gest powiązany z sensem tej frazy, po angielsku. Reakcja ma rozwijać się przez wypowiedź, bez resetowania uśmiechu i potakiwania przy każdym cięciu. To didaskalia do nagrania, nie dodatkowe słowa ani tagi syntezy.
Zwróć wyłącznie JSON {"text":"pełna zamknięta wypowiedź z tagami v4","delivery":"konkretny brief wykonania całej wypowiedzi","target_wpm":175,"performance_beats":[{"quote":"dokładny fragment text bez tagów","voice":"intencja i melodia tej frazy","selfie_en":"specific facial reaction matching these words"}],"rejected":[{"text":"odrzucony fragment","why":"konkretny powód"}],"tag_reasons":[{"tag":"[confident]","reason":"dlaczego przy tej frazie"}]}.`;

const Narration=z.object({text:z.string().trim().min(40),delivery:z.string().trim().min(30),target_wpm:z.number().min(160).max(190).default(175),
  performance_beats:z.array(z.object({quote:z.string().trim().min(3),voice:z.string().trim().min(10),selfie_en:z.string().trim().min(15)})).max(10).default([]),
  rejected:z.array(z.object({text:z.string(),why:z.string()})).default([]),tag_reasons:z.array(z.object({tag:z.string(),reason:z.string()})).default([])});
export type FilmNarration=z.infer<typeof Narration>;
export function parseFilmNarration(value:unknown,lengthS:number){
  const n=Narration.parse(value),count=spokenWords(n.text);
  if(count<lengthS*2.4)throw Error(`Narracja ma tylko ${count} słów na ${lengthS} s. Nie oddawaj skrótu czynności rozciągniętego pauzami.`);
  if(count>lengthS*3.25)throw Error(`Narracja ma ${count} słów na ${lengthS} s. Zredaguj ją przed produkcją.`);
  if(/[\[\]]/.test(withoutVoiceTags(n.text)))throw Error('Tagi narracji wymagają pełnych nawiasów [].');
  const plain=spoken(n.text);
  for(const beat of n.performance_beats){
    const quote=spoken(beat.quote),at=plain.indexOf(quote);
    if(at<0||plain.indexOf(quote,at+1)>=0)throw Error(`Reakcja wykonania musi wskazywać jeden dokładny fragment narracji: „${beat.quote}”.`);
  }
  return n;
}

/** Storyboard construction cannot silently turn an accepted paragraph back into action labels. */
export function closeFilmNarration<T extends {scenes:{speech:string}[];presenter:{voice:{character:string}}}>(script:T,narration:FilmNarration){
  if(spoken(script.scenes.map(s=>s.speech).join(' '))!==spoken(narration.text))throw Error('Ujęcia zmieniły zamkniętą narrację. Podziel pełną wypowiedź między sceny bez pomijania, skracania i dopisywania słów.');
  return {...script,narration:{...narration,policy:FILM_VOICE_POLICY},presenter:{...script.presenter,voice:{...script.presenter.voice,character:narration.delivery}}};
}

export const FILM_VOICE_PRODUCTION=`NAJPIERW WYKONANIE GŁOSU — spoken-story-v2:
script.narration.text jest jedną zamkniętą wypowiedzią; script.narration.delivery opisuje jej żwawe wykonanie, target_wpm to docelowe tempo.
${FILM_APPROVED_VOICES}
Żwawy nie oznacza równego skandowania reklamy: głos prowadzi myśl przez granice zdań, dopowiedzenia są lżejsze, akcent pada na to, co bohatera obchodzi. Sam pomiar tempa nie potwierdza naturalności. performance_beats wskazują konkretne frazy i reakcje: po transkrypcji dopasuj je do czasu gotowej mowy i wpisz do promptu selfie, zachowując ciągłość mimiki także przez cięcia tła. Lip-sync poprawia usta, nie zastępuje gry oczu, brwi i policzków.
Zachowaj słyszalne przerwy między skończonymi myślami. Nie ścinaj oddechów, westchnień i pauz reakcji dla samego wyniku słów/min. Jeśli operator zaakceptował słowa, barwę i emocje, a poprawia tylko pauzy, wykorzystaj tę samą syntezę: po transkrypcji wydłuż odpowiednie ciche granice fraz przed lip-sync. Nie tnij głosek ani nie spowalniaj całego nagrania. Zachowaj oryginał, provider_id, miejsca i długości dodanych przerw oraz finalną ścieżkę. Zmieniona interpunkcja opisuje frazowanie, nie upoważnia do zmiany słów lub ponownego zakupu przyjętego głosu.
Generuj całą spójną narrację w jednym wykonaniu v4 (albo długich logicznych akapitach, jeśli wymaga tego dostawca), nie osobno każde hasło lub ujęcie. Parametry i tagi potwierdź w aktualnym guide/schema; nie wymyślaj parametru speed ani tagu [advertising]. Przed jakimkolwiek płatnym wideo, lip-sync lub referencją audio ZAPISZ ścieżkę, zmierz jej długość, sprawdź pełną transkrypcję i policz słowa/min z rzeczywistej ścieżki. Cel 170–180/min, sensowny zakres 155–195/min; nie animuj głosu na poziomie odrzuconych 120/min. Gdy trzeba, usuń zbędne techniczne cisze i użyj lokalnego atempo bez zmiany wysokości w granicach około 1,05–1,20; nie przyspieszaj mechanicznie o 40%. Głos wymagający większego przeliczenia albo złego tekstu nie jest gotowy do animowania. Jedna zakresowa nowa próba głosu w ramach istniejącego budżetu jest dozwolona przed wideo; zachowaj odrzucone audio i powód. Nie obiecuj odsłuchu z transkrypcji.
Po ustaleniu finalnego tempa dopasuj granice scen do rzeczywistych wypowiedzi. Ta sama GOTOWA ścieżka (po ewentualnym atempo) idzie jako audio_references do okienka, do lip-sync, napisów i końcowego miksu. Nie zmieniaj jej tempa po animacji. Okienko to dłuższa, płynna wypowiedź z niezależnymi cięciami od tła. Tagi realizacyjne nie trafiają do napisów. Zapisz narration-timing.json: voice_id i nazwa, model, liczba słów, długość syntezy, użyte atempo, finalna długość i słowa/min, odniesienie do zakończonej operacji mowy. Zapis służy kontroli wykonania, nie udaje odsłuchu.`;

export function filmDeliveryIssues(durationS:number,context:any):string[]{
  const n=context.script?.narration;
  if(n?.policy!==FILM_VOICE_POLICY||!(durationS>0))return [];
  const wpm=spokenWords(n.text)*60/durationS;
  return wpm<150||wpm>205?[`Tempo narracji ${Math.round(wpm)} słów/min odbiega od żwawego wykonania (około 171/min).`]:[];
}
