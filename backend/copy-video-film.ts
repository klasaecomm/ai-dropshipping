import {z} from 'zod';
import {PHONE_AUDIO_PRODUCTION,spokenTextFromPrompt,withoutVoiceTags} from './copy-audio';
import {HIGGSFIELD_PRICING,PROVIDER_TOOLS,PROVIDER_UTF8} from './copy-video-direct';
import {FILM_VOICE_POLICY,FILM_VOICE_PRODUCTION} from './own/film-narrative';
import {assertFilmVoice} from './own/film-voices';

/**
 * Own UGC film: the copy-video production session, but the reference is the author's
 * accepted script instead of a competitor clip. Same ledger, Seedance 2.5 via Higgsfield, ElevenLabs v4,
 * Sound Effects v2, real lip-sync, self-review and one automatic correction. No video_references exist.
 * Format selfie-story-v1: a silent background from one room under a selfie window driven by the v4 voice
 * (audio_references), ordinary phone look. The operator listens to the finished film in the gallery and accepts it.
 */
export const OWN_FILM_PRODUCTION_POLICY='own-ugc-script-v1';
export const OWN_FILM_VERSION='own-ugc-film-v1';
/** source_probe.kind of an ad_copy_jobs row whose "source" is the author's script document. */
export const OWN_FILM_SOURCE='own_script';
/** The finished reel may run longer or shorter than the script estimate (TTS pace, pauses, cuts). */
export const OWN_FILM_DURATION_TOLERANCE=0.25;
export const OWN_FILM_MAX_SHOT_SECONDS=15;
export const isOwnFilm=(context:any)=>context?.production_policy===OWN_FILM_PRODUCTION_POLICY;

export const OWN_FILM_TASK=`Wyprodukuj gotową pionową rolkę UGC 9:16 dla NASZEGO produktu według zaakceptowanego scenariusza autora: context.script (pełny plik JSON pod source.url). Scenariusz jest nadrzędny: kolejność scen, dokładne polskie słowa, osoba mówiąca, układ (layout), sytuacje, demonstracje i zakończenie. Nie dopisuj argumentów, cen, opinii, cech, efektów ani obietnic.
Charakter jak wzorcowa rolka UGC: zwykłe amatorskie nagranie z telefonu, nie reklama i nie film AI. Format selfie-story-v1 (script.format): jedna osoba, jeden telefon, dwa osobne nagrania w jednym kadrze — nieme TŁO na cały ekran (osoba nagrała siebie przy zajęciu z opartego telefonu) i OKIENKO selfie w prawym dolnym rogu, z którego pochodzi cały głos: luźna opowieść z emocjami. Starszy scenariusz bez script.format realizuj według jego layout.
PRODUKT 1:1: główne zdjęcie wybranego SKU (product_photo) rozstrzyga kształt, kolor, części, skalę, materiał i fabryczne nadruki w KAŻDYM ujęciu, także w dłoniach. context.script.sku_identity_en i context.usage opisują budowę i rzeczywiste działanie. Bez wymyślonych części, interfejsu, aplikacji, akcesoriów i efektów. Nasza nazwa pada w mowie i napisach; nie nadrukowuj jej na produkt.`;

export const OWN_FILM_LOOK=`WYGLĄD: dopisz po angielsku do KAŻDEGO promptu obrazu i wideo: "Amateur smartphone footage recorded by the person themselves at home, ordinary indoor light from a ceiling lamp or window, slight sensor noise, imperfect framing, deep focus with everything sharp, lived-in room with everyday clutter, an attractive, well-groomed person in fitted casual clothes, natural skin texture, real textures of food, fur, water and dirt with no glossy sheen. No cinematic lighting, no shallow depth of field, no color grading, no lens flare, no slow motion, no studio or product-shot look, no text, no logo, no watermark." Klatkę albo ujęcie, które wygląda jak reklama, sesja zdjęciowa albo render AI (plastikowa skóra AI, błyszczące jedzenie, filmowe światło, strój z sesji zdjęciowej), odrzuć i popraw przed animacją lub montażem. Odrzuć też portret, na którym osoba wygląda zaniedbanie albo nieatrakcyjnie (seksowna osoba, domowe wnętrze).`;

export const OWN_FILM_PRESENTER=`OSOBA: context.script.presenter opisuje jedną stałą osobę; context.presenter_setting to ustawienie operatora (auto | gentleman | seductive). Najpierw przygotuj portret referencyjny tej osoby jako kadr selfie w presenter.selfie_spot_en — przednia kamerka z ręki, strój z wardrobe_en, domowe światło (starszy scenariusz: w miejscu akcji; generate_reference_image, kind=image), OBEJRZYJ go i używaj jako continuity_references (role=presenter) we wszystkich klatkach i ujęciach z tą osobą — ta sama twarz, fryzura, strój i wiek w całym filmie. Osoba zawsze wyraźnie dorosła.
Ustawienie seductive: atrakcyjna młoda kobieta (ok. 23–28 lat), skąpy, dopasowany, seksowny strój pasujący do miejsca, zadbana, lekko zalotnie i pewnie siebie — w granicach zasad reklam Meta: bez nagości, prześwitów, bielizny, erotycznych póz i podtekstów, bez zbliżeń na biust, pośladki czy uda; kadr prowadzi na twarz, dłonie i produkt. Ustawienie gentleman: seksowny, wysportowany, zadbany mężczyzna ok. 25–35 lat w dopasowanym t-shircie, bez koszuli, marynarki i ręcznika. Ustawienie auto: tak samo atrakcyjna osoba jak w seductive albo gentleman. Gdy generator odmówi ujęcia z powodu stroju, raz wybierz bardziej zakryty wariant tego samego charakteru (np. dopasowany top zamiast crop topu), zachowaj osobę, produkt i słowa, a powód zapisz w analysis_markdown. Nie obchodź polityk dostawcy.
Głos ElevenLabs v4 dobierz do tej osoby według script.presenter.voice (płeć, wiek, charakter) i trzymaj JEDEN głos przez cały film.`;

export const OWN_FILM_LAYOUT=`UKŁAD selfie-story-v1:
- POKÓJ TŁA: najpierw JEDNA klatka bazowa pustego pomieszczenia z presenter.place_en (generate_reference_image, bez ludzi, kadr z opartego telefonu: statyczny, szerszy). Każda klatka startowa tła to edycja tej bazy (reference_asset_ids = baza i portret), więc układ, meble, okno i przedmioty są te same w każdym nagraniu; inne pomieszczenie w kolejnym ujęciu to wada.
- TŁO = video_job sceny: nieme nagranie z opartego telefonu, statyczny kadr, nikt go nie trzyma, telefonu nigdy nie widać; osoba nie mówi do kamery, robi to, co visual_en i product_action. Pierwsza scena zaczyna się, gdy osoba właśnie włączyła nagrywanie i odchodzi od telefonu. Jedno ujęcie Seedance obsługuje kilka kolejnych scen tego samego zajęcia, pocięte twardo w montażu; kawałki jednego ujęcia nie zachodzą na siebie i się nie powtarzają.
- OKIENKO = overlay_video_job sceny: selfie przednią kamerką z ręki w presenter.selfie_spot_en, ta sama osoba i strój (continuity = portret). Najpierw mowa v4, potem ujęcie okienka: Seedance z audio_references = mowa v4 tego odcinka (wycięta lokalnie z gotowej syntezy, w zakresie shot), żeby głowa, oczy, brwi i dłonie szły za głosem, a śmiech i westchnienia było widać; generate_audio może być wtedy true (natywny dźwięk wyciszasz). W prompt wpisz mimikę i gesty z selfie_en w tych samych sekundach; wzrok czasem ucieka od obiektywu, lekki ruch ręki. Potem rzeczywisty lip-sync tego ujęcia z tym samym audio. Okienko jest przez CAŁY film, także w ciszy (słucha, reaguje).
- MONTAŻ: okienko w prawym dolnym rogu, ok. 36–38% szerokości, zaokrąglone rogi, delikatny cień; cięcia tła i okienka są niezależne. Bez planszy końcowej z logo. W scenie manifestu layout=pip, video_job = tło, overlay_video_job = okienko (lip-sync dotyczy okienka), speaking_face=true przy mowie.
Starszy scenariusz (bez script.format): pip = okienko nad demonstracją, fullscreen = osoba na całym ekranie, intercut = przeplatanie; okienko składasz ffmpeg overlay z ujęcia osoby po lip-sync.
NAPISY: dialog po polsku słowo w słowo z wypowiedzi (zapis written ze scenariusza, np. nazwa marki poprawnie, nigdy fonetycznie), bez tagów v4, czytelne białe z obrysem/cieniem, nad okienkiem lub na lewo od niego; nie zasłaniają produktu ani twarzy w okienku. on_screen_text wyłącznie ze scenariusza i nigdy jako powtórzenie dialogu. Bez doklejanych plansz z fałszywym interfejsem, gwiazdkami czy ceną spoza oferty.`;

export const OWN_FILM_SHOTS=`UJĘCIA: każde ujęcie Seedance to JEDNA ciągła akcja, 4–${OWN_FILM_MAX_SHOT_SECONDS} s, params: model=seedance_2_5, mode=omni_reference, resolution=720p, bitrate_mode=standard, generate_audio=false (okienko z audio_references: true albo false), aspect_ratio=9:16, duration całkowite. Krótszą scenę uzyskaj przycięciem renderu. Rezerwacja video: arguments={params,product_references:[{asset_id:product_photo.asset_id,media_id}],continuity_references,start_frame?,audio_reference?,shot:{id,source_start,source_end}}; shot.id to id sceny/ujęcia ze scenariusza, source_start/end to zakres na osi czasu finalnego filmu. Bez video_references — nie ma filmu źródłowego. params.medias: image_references = zdjęcie SKU i ocenione continuity (portret osoby, klatka), start_image = oceniona klatka startowa (start_frame), audio_references = mowa okienka (audio_reference={operation_id: ukończona operacja speech tego filmu, media_id: import odcinka u dostawcy, source_start, source_end: zakres tej mowy na osi filmu, w zakresie shot}).
Klatki startowe i portret: generate_reference_image (GPT Image 2.5 przez bramkę panelu, rezerwa 0 USD; reference_asset_ids = wcześniej wygenerowane i obejrzane obrazy tego filmu, np. portret) albo Higgsfield gpt_image_2_5. Każdą klatkę OBEJRZYJ i porównaj produkt ze zdjęciem SKU przed animacją; wadliwej nie animuj. continuity_references/start_frame: {operation_id: ukończona operacja image tego filmu, asset_id, media_id: import u dostawcy, role: presenter|frame, product_matches, evidence: konkretna obserwacja, min. 20 znaków}; role=frame wymaga product_matches=true.
Odbiór surowego ujęcia przed audio: geometria produktu, realność ruchu, sens demonstracji. Faktyczny duplikat, morfowanie albo zła część wymaga poprawki z dowodem i timestampem; proporcje i czas poprawiasz bezpłatnie w montażu.`;

/** In a live test the agent blocked before buying because Higgsfield quotes credits only and Sync 3 cannot be quoted before its inputs exist. */
export const OWN_FILM_PRICING=`WYCENA I PLAN: ${HIGGSFIELD_PRICING} Ujęcie 4 s to 28 kredytów ≈ 1,57 USD. Lip-sync, którego nie da się wycenić przed gotowym audio i wideo, zaplanuj szacunkowo na 0,10 USD za sekundę mówiącej twarzy, a rezerwuj dopiero z gotowymi plikami według ich wyceny. Wycena w kredytach i niewyceniony jeszcze lip-sync NIE są blokadą; blokadą jest dopiero plan, który po tej wycenie przekracza remaining_budget_usd. Oszczędny plan: tło i okienko to razem ok. 2× długość filmu w renderach Seedance (film 30 s ≈ 420 kredytów ≈ 23,5 USD) plus lip-sync okienka — sąsiednie sceny tego samego zajęcia generuj jako jedno ujęcie tła (do ${OWN_FILM_MAX_SHOT_SECONDS} s), okienko jako kilka dłuższych ujęć selfie, i tnij w montażu, zamiast osobnego renderu 4 s na każdą krótką scenę. Zostaw zapas ok. 8 USD na jedną poprawkę po samoocenie.`;

export const OWN_FILM_CORRECTIONS=`POPRAWKI: context.correction to Twoja samoocena poprzedniej wersji tego filmu (review z timestampami) — zmień wyłącznie wskazane elementy i zmontuj cały film od nowa. context.operator_correction to uwagi operatora po obejrzeniu gotowej rolki: notes, scope, instruction, changes (co autor zmienił w scenariuszu; previous_script to poprzednia wersja). Obejrzyj previous_final i porównaj script z previous_script: nowe lub zmienione słowa wymagają nowej mowy v4 i lip-sync tylko w tych scenach; scope=speech zachowuje odziedziczone ujęcia Seedance i ambient; scope=shots zachowuje odziedziczoną mowę i wymienia tylko wskazane ujęcia. Operacje inherited=true są opłacone — używaj ich prawdziwych media/job ID w nowym montażu i manifeście, bez reserve_operation ani finish_operation. Nowy plik wgraj pod nowe output_url; poprzedni film zostaje bez zmian.`;

const narrative=`SŁOWA ZAMKNIĘTE PRZEZ AUTORA: speech każdej sceny scenariusza to dokładny tekst do wypowiedzenia. Nie przepisuj, nie skracaj i nie dopisuj zdań. Wolno: podzielić tekst na dłuższe segmenty TTS, przenieść tagi v4 ze scenariusza ([…] w speech) do params.prompt w tych samych miejscach (możesz dodać [short pause]) i zastosować script.pronunciation (forma spoken w params.prompt, forma written w napisach). Gdy wypowiedź nie mieści się w czasie sceny, wydłuż scenę albo pauzę w montażu, nie przyspieszaj głosu. Źródłem wykonania jest scenariusz: delivery sceny opisuje emocję i rytm, więc performance.source_delivery zapisuje zamierzone wykonanie ze scenariusza z timestampami. Serwer porównuje każdą syntezę ze słowami scenariusza.`;

export function ownFilmPrompt(context:any){
 const access={job_id:context.job_id,capability:context.capability,mcp_url:context.mcp_url};
 const modern=context.script?.narration?.policy===FILM_VOICE_POLICY;
 const voice=modern?FILM_VOICE_PRODUCTION:narrative;
 const pricing=modern?OWN_FILM_PRICING.replace('0,10 USD za sekundę','0,22 USD za sekundę'):OWN_FILM_PRICING;
 return `${OWN_FILM_TASK}

${OWN_FILM_PRESENTER}

${OWN_FILM_LAYOUT}

${OWN_FILM_LOOK}

${OWN_FILM_SHOTS}

${voice} Mówiąca twarz (pełny ekran i okienko) wymaga rzeczywistego lip-sync z tym samym audio v4. ${PHONE_AUDIO_PRODUCTION}

${modern?'KADR TŁA: każda klatka i każdy klip zachowują DOKŁADNIE położenie, wysokość, kąt, ogniskową i granice JEDNEJ klatki bazowej. Nie zbliżaj kamery do grilla/stołu dla kolejnej funkcji; zbliżenie produktu pokaż w selfie. Ruch osoby i przedmiotów odbywa się wewnątrz tego kadru. Najpierw obejrzyj i porównaj kadry startowe obok bazy; inny kąt to wada przed zakupem wideo.':''}

${OWN_FILM_CORRECTIONS}

Obsługa: zacznij od get_context przez HTTP JSON-RPC tools/call pod mcp_url, z job_id i capability. tools/list podaje schematy. Scenariusz, product_photo, marka, umowa manifestu i istniejące operacje są w kontekście; context.operator_correction i context.correction mają pierwszeństwo. ${PROVIDER_TOOLS} ${PROVIDER_UTF8} Sprawdź live schema i wyceń CAŁY plan w remaining_budget_usd, zanim cokolwiek kupisz. ${pricing} Przed płatnym wywołaniem reserve_operation, wysyłaj tylko przy submit_allowed=true; od razu finish_operation z rzeczywistym provider_id i odpowiedzią. Odbieraj ten sam job, nigdy duplikat. Jawne odrzucenie dostawcy zapisz z pełnym błędem; nie myl go z timeoutem. Nieznany koszt pozostaje nieznany. Nie podnoś limitu. Brak kredytów Higgsfield: finish_operation status=failed z dokładną odmową, report_blocker i zakończ przebieg; panel wznowi pracę po doładowaniu z tym samym operation_key. Przy queued odbieraj istniejące joby i czekaj na running przed nowym zakupem. Operacje inherited=true są opłacone i ukończone: używaj ich media/job ID w nowym montażu bez ponownej rezerwacji. Operator zlecił generowanie obrazów, filmów, głosu i lip-sync w tym budżecie; pusty formularz potwierdzenia Executora (elicitation_mode=model) kontynuuj resume action=accept content="{}". Nie akceptuj logowań, subskrypcji ani zgód poza produkcją.

Montaż i odbiór: MP4 H.264 + AAC, yuv420p, faststart, 9:16 (720x1280 z Seedance), bez udawanego 1080p. Wycisz natywne głosy renderów. Zapisz manifest według manifest_example: source_ad_id=context.source_ad_id, source_duration_s=context.source_probe.duration_s (długość scenariusza), duration_s rzeczywista długość finalu (różnica najwyżej 25%), sceny od 0 do końca bez luk, source_description = opis sceny scenariusza, source_speech = jej planowana wypowiedź, speech = dokładny tekst v4 bez tagów, visual = co faktycznie widać, rzeczywiste joby. Upload całych bajtów POST output_url: Content-Type video/mp4, x-content-sha256; podmiana wyłącznie przy final.replaceable, z x-replaces-sha256=final.sha256. Po pełnym sprawdzeniu finish_copy, potem samoocena. Gdy gotowy film ma konkretną wadę, w qa wpisz uczciwe false (product_matches, brand_matches lub timeline_matches) i opisz wadę z timestampem w analysis_markdown. Kompletny plik zostanie przyjęty DO ODBIORU, a samoocena uruchomi zakresową poprawkę w budżecie lub odda wersję „Do sprawdzenia”. Nie fałszuj true i nie blokuj oddania kompletnego MP4 samą wadą jakości; nigdy nie oznaczaj takiego filmu gotowym do kampanii. ${OWN_FILM_LISTENING} Jeśli nie możesz wykonać innej kontroli albo budżet/model blokuje realizację, zachowaj pliki i report_blocker, publication_ready=false.

${OWN_FILM_SELF_REVIEW}

Dostęp (dane): ${JSON.stringify(access)}`;
}

/** No production model can listen, so the operator listens to every own film in the gallery and accepts it. */
export const OWN_FILM_LISTENING=`ODSŁUCH: brzmienie i naturalność głosu ocenia operator, odsłuchując gotowy film w galerii („Odsłuchałem — przyjmij”), więc brak narzędzia do słuchania NIE blokuje finish_copy ani samooceny. Ty wykonujesz automatyczną kontrolę audio całego miksu: transkrypcja słowo w słowo ze scenariuszem, głośność (LUFS, true peak), przestery, cisze i ich miejsca, mowa zgodna z ustami na klatkach. qa.audio_checked=true oznacza tę kontrolę; nie udawaj odsłuchu.`;

export const OWN_FILM_SELF_REVIEW=`SAMOOCENA FILMU — OBOWIĄZKOWA (ta sesja sama odbiera swój film): po zaakceptowanym finish_copy odbierz final tak surowo jak niezależny recenzent; niczego wtedy nie generuj. Pobierz source.url (scenariusz), final.url, product_photo i logo. Sprawdź lokalny SHA256 finalnego MP4. Przeczytaj CAŁY scenariusz i obejrzyj CAŁY final (klatki co sekundę i każde cięcie; ffmpeg, faster-whisper i oglądanie klatek lokalnie; płatną analizę rezerwuj osobno pod kluczem review-*). Sprawdź: każda scena scenariusza jest w filmie w kolejności, słowa co do słowa, osoba stała i zgodna z presenter, układ (okienko/pełny ekran), demonstracje i geometria produktu względem zdjęcia SKU w każdej sekundzie, napisy po polsku litera po literze, marka bez obcych logo, brak zmyślonych obietnic, strój w granicach zasad Meta, format selfie-story (tło z jednego pomieszczenia, telefonu nie widać, okienko przez cały film, mimika zgodna ze słowami i tagami) i amatorski wygląd bez filmowości. Sprawdź automatycznie cały miks (transkrypcja ze scenariuszem, głośność, przestery, pauzy, otoczenie) i lip-sync każdej mówiącej twarzy na klatkach, także w okienku; odsłuch brzmienia należy do operatora.
Ocena języka (speech_style_review przy mowie): script_conversational — zwykłe polskie zdania rolki, bez broszury i sloganów; delivery_conversational — rzeczywisty odsłuch, bez reklamowej deklamacji; scene_grounded — słowa wynikają z obrazu; unforced_cta — zakończenie pasuje do osoby, bez doklejonego sloganu; speaker_consistent — jedna osoba i perspektywa ze scenariusza, bez dopisanych doświadczeń. evidence:[{start,quote: dokładny fragment speech tej sceny,observation min15 znaków}]. Bez odsłuchu: delivery_conversational=false i natural_audio_checked=false — to nie jest issue, film poczeka w galerii na odsłuch operatora.
Pola: full_source_watched = przeczytano cały scenariusz i porównano z finałem; full_final_watched = obejrzano cały final; scenario_match = final realizuje cały scenariusz. Brak możliwości obejrzenia to issue i publication_ready=false, nigdy sukces; brak odsłuchu nie — publication_ready oceniasz z obrazu i automatycznej kontroli audio. Każdą wadę wpisz do issues z timestampem — aplikacja odeśle najwyżej jedną poprawkę w tej sesji. Przy poprawce oceniasz NOWY final od nowa i w całości.
Końcowa odpowiedź to JEDEN obiekt JSON, bez komentarza: {"job_id":context.job_id,"finished":true,"sha256":"SHA256 finalnego MP4","full_source_watched":bool,"full_final_watched":bool,"audio_checked":bool,"lipsync_checked":bool,"natural_audio_checked":bool,"speech_style_review":{…},"product_match":bool,"brand_match":bool,"scenario_match":bool,"publication_ready":bool,"issues":["…"],"evidence":"konkretne obserwacje z timestampami, min. 30 znaków"}. Przy blokadzie produkcji zamiast tego podaj konkretny powód, nie sukces.`;

/** Spoken words, compared without punctuation and case; the author's pronunciation map maps TTS spellings back. */
export function filmWords(text:string,pronunciation:{written:string;spoken:string}[]=[]){
 let t=` ${text.toLocaleLowerCase('pl-PL')} `;
 for(const p of pronunciation){const spoken=p.spoken.toLocaleLowerCase('pl-PL').trim();if(spoken)t=t.split(spoken).join(p.written.toLocaleLowerCase('pl-PL'));}
 return t.replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
export const scriptSpeech=(script:any)=>(script?.scenes??[]).map((s:any)=>withoutVoiceTags(String(s.speech??''))).join(' ');
/** Every TTS request says only the author's words (tags stripped). */
export function assertFilmSpeech(params:any,context:any){
 assertFilmVoice(params,context);
 const spoken=filmWords(spokenTextFromPrompt(String(params?.prompt??'')),context.script?.pronunciation);
 if(!spoken||!` ${filmWords(scriptSpeech(context.script),context.script?.pronunciation)} `.includes(` ${spoken} `))throw Error('Mowa filmu musi składać się dokładnie ze słów scenariusza autora (bez dopisanych i zmienionych zdań).');
}

const ref=z.object({asset_id:z.string().min(1),media_id:z.string().min(1)});
const frame=ref.extend({operation_id:z.string().min(1),role:z.enum(['presenter','frame']).default('frame'),product_matches:z.boolean(),evidence:z.string().min(20)});
const audio=z.object({operation_id:z.string().min(1),media_id:z.string().min(1),source_start:z.number().nonnegative(),source_end:z.number().positive()});
const request=z.object({product_references:z.array(ref).length(1),continuity_references:z.array(frame).max(2).default([]),start_frame:frame.optional(),audio_reference:audio.optional(),
 shot:z.object({id:z.string().min(1),source_start:z.number().nonnegative(),source_end:z.number().positive()}).optional(),
 params:z.object({duration:z.number().optional(),aspect_ratio:z.string().optional(),medias:z.array(z.object({role:z.string(),value:z.string().min(1)}))}).passthrough()});
/** Generator inputs: exactly the selected SKU photo plus inspected images of this film (and for the selfie window its own v4 speech); no competitor clip.
 * `images` are this film's image and speech operations. */
export function assertOwnFilmRequest(kind:'image'|'video',raw:unknown,context:any,images:any[]){
 const a=request.parse(raw),selected=context.supplier?.selected_image_asset_id;
 if(!selected||!context.photo_ids.includes(selected)||a.product_references[0].asset_id!==selected)throw Error('Użyj głównego zdjęcia wybranego SKU.');
 const product=a.product_references[0];
 if(a.params.medias.filter(m=>m.role==='image_references'&&m.value===product.media_id).length!==1)throw Error('Podłącz główne zdjęcie SKU jako image_references.');
 const frames=[...a.continuity_references,...(a.start_frame?[a.start_frame]:[])];
 if(frames.some(f=>f.media_id===product.media_id||!images.some(c=>c.id===f.operation_id&&c.status==='complete'&&c.arguments?.kind==='image'&&(c.result?.asset_id===f.asset_id||c.provider_checkpoint?.provider_id===f.media_id))))throw Error('Portret i klatki muszą pochodzić z ukończonej operacji obrazu tego filmu.');
 if(frames.some(f=>f.role==='frame'&&f.product_matches!==true))throw Error('Klatka z produktem wymaga potwierdzonej zgodności ze zdjęciem SKU.');
 if(a.params.medias.some(m=>m.role==='video_references'))throw Error('Film własny nie ma filmu źródłowego — bez video_references.');
 if(kind==='image'){
  if(a.start_frame||a.shot||a.audio_reference)throw Error('Obraz dostaje zdjęcie SKU i ewentualnie obejrzane obrazy tego filmu.');
  const allowed=[product.media_id,...a.continuity_references.map(f=>f.media_id)];
  if(a.params.medias.length!==allowed.length||a.params.medias.some(m=>m.role!=='image_references'||!allowed.includes(m.value)))throw Error('Obraz dostaje wyłącznie zdjęcie SKU i obejrzane obrazy tego filmu.');
  return a;
 }
 const s=a.shot,duration=a.params.duration;
 const limit=context.source_duration_s*(1+OWN_FILM_DURATION_TOLERANCE)+.15;
 if(!s||s.source_end<=s.source_start||s.source_end>limit)throw Error('Podaj zakres ujęcia na osi czasu filmu.');
 if(!duration||!Number.isInteger(duration)||duration<4||duration>OWN_FILM_MAX_SHOT_SECONDS||s.source_end-s.source_start>duration+.15)throw Error(`Ujęcie Seedance ma 4–${OWN_FILM_MAX_SHOT_SECONDS} s i pokrywa swój zakres.`);
 if(a.params.aspect_ratio!=='9:16')throw Error('Rolka wymaga aspect_ratio=9:16.');
 const voice=a.audio_reference;
 if(voice&&!images.some(c=>c.id===voice.operation_id&&c.status==='complete'&&c.arguments?.kind==='speech'))throw Error('Mowa okienka musi pochodzić z ukończonej mowy v4 tego filmu.');
 if(voice&&(voice.source_end<=voice.source_start||voice.source_start<s.source_start-.15||voice.source_end>s.source_end+.15))throw Error('Mowa okienka musi leżeć w zakresie tego ujęcia.');
 if(!voice&&a.params.generate_audio!==false)throw Error('Ujęcie bez mowy okienka wymaga generate_audio=false.');
 const allowed=[{value:product.media_id,role:'image_references'},...a.continuity_references.map(f=>({value:f.media_id,role:'image_references'})),...(a.start_frame?[{value:a.start_frame.media_id,role:'start_image'}]:[]),...(voice?[{value:voice.media_id,role:'audio_references'}]:[])];
 if(a.params.medias.length!==allowed.length||a.params.medias.some(x=>!allowed.some(y=>x.value===y.value&&x.role===y.role))||allowed.some(y=>a.params.medias.filter(x=>x.value===y.value&&x.role===y.role).length!==1))throw Error('Dołącz zdjęcie SKU, ocenione obrazy tego filmu, opcjonalną klatkę startową i mowę okienka — nic więcej.');
 return a;
}

/** Every scene picture (and its window clip) lies inside a real render of this film made from the selected SKU photo. */
export function assertOwnFilmManifest(manifest:any,context:any,calls:any[]){
 const selected=context.supplier?.selected_image_asset_id;
 const inside=(scene:any,id:string|undefined)=>{
  const call=calls.find(c=>c.status==='complete'&&c.arguments?.kind==='video'&&c.provider_checkpoint?.provider_id===id),a=call?.arguments?.arguments,s=a?.shot;
  // A fix may move an inherited clip on the timeline (a longer line before it); the scene still has to fit inside the real render.
  const length=Math.max(s?.source_end-s?.source_start,Number(a?.params?.duration)||0);
  if(!s||scene.end-scene.start>length+.15)throw Error('Scena musi zmieścić się w rzeczywiście wygenerowanym ujęciu.');
  if(a.product_references?.length!==1||a.product_references[0].asset_id!==selected)throw Error('Ujęcia wymagają jednego rzeczywistego zdjęcia SKU.');
  return s;
 };
 for(const scene of manifest.scenes){
  if(scene.speech?.trim()){
   const voice=calls.find(c=>c.status==='complete'&&c.arguments?.kind==='speech'&&c.provider_checkpoint?.provider_id===scene.voice_job?.id);
   assertFilmVoice(voice?.arguments?.arguments?.params,context);
  }
  const s=inside(scene,scene.video_job?.id);
  if(scene.shot_id!==s.id)throw Error('shot_id sceny musi odpowiadać rezerwacji ujęcia.');
  if(scene.overlay_video_job)inside(scene,scene.overlay_video_job.id);
  if(scene.layout==='pip'&&scene.speaking_face&&scene.speech.trim()&&!scene.overlay_video_job)throw Error('Okienko z mówiącą osobą wymaga ujęcia osoby (overlay_video_job).');
  if(scene.product_reference_asset_ids?.length!==1||scene.product_reference_asset_ids[0]!==selected)throw Error('Manifest wymaga jednego rzeczywistego zdjęcia SKU z renderu.');
 }
}

/** What get_context shows the production agent for an own film (the script replaces the source clip). */
export function ownFilmContractExample(context:any,durationS:number){
 const selected=context.supplier?.selected_image_asset_id;
 const presenter={operation_id:'COMPLETED_IMAGE_OPERATION_ID',asset_id:'GENERATED_PRESENTER_ASSET_ID',media_id:'IMPORTED_PRESENTER_IMAGE_ID',role:'presenter',product_matches:true,evidence:'Ta sama osoba co w portrecie: twarz, fryzura i strój zgodne'};
 return {selected_asset_id:selected,max_shot_seconds:OWN_FILM_MAX_SHOT_SECONDS,final_aspect_ratio:'9:16',timeline_s:durationS,
  presenter_portrait_example:{tool:'generate_reference_image',reference_asset_ids:[],aspect_ratio:'9:16'},
  request_example:{product_references:[{asset_id:selected,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}],continuity_references:[presenter],
   start_frame:{operation_id:'COMPLETED_FRAME_OPERATION_ID',asset_id:'GENERATED_FRAME_ASSET_ID',media_id:'IMPORTED_FRAME_ID',role:'frame',product_matches:true,evidence:'Produkt na klatce zgodny ze zdjęciem SKU: kształt, kolor i części'},
   shot:{id:'s1',source_start:0,source_end:6},params:{...context.video_policy,duration:6,aspect_ratio:'9:16',medias:[{role:'image_references',value:'IMPORTED_PRODUCT_PHOTO_ID'},{role:'image_references',value:'IMPORTED_PRESENTER_IMAGE_ID'},{role:'start_image',value:'IMPORTED_FRAME_ID'}]}},
  selfie_request_example:{product_references:[{asset_id:selected,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}],continuity_references:[presenter],
   audio_reference:{operation_id:'COMPLETED_SPEECH_OPERATION_ID',media_id:'IMPORTED_SPEECH_SEGMENT_ID',source_start:0,source_end:9},shot:{id:'okienko-1',source_start:0,source_end:9},
   params:{...context.video_policy,generate_audio:true,duration:9,aspect_ratio:'9:16',medias:[{role:'image_references',value:'IMPORTED_PRODUCT_PHOTO_ID'},{role:'image_references',value:'IMPORTED_PRESENTER_IMAGE_ID'},{role:'audio_references',value:'IMPORTED_SPEECH_SEGMENT_ID'}]}}};
}
