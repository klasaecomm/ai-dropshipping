import {z} from 'zod';
import {PHONE_AUDIO_POLICY,PHONE_AUDIO_PRODUCTION} from './copy-audio';
import {SPEECH_FLOW} from './copy-speech';
import {PRODUCT_UNDERSTANDING} from './copy-video-product';

/** Higgsfield quotes credits only. Extra credits come from Auto-Refill at 1 USD = 18 credits (Plus plan credits ~0.049 USD),
 * so reserves and limits count real dollars at 0.056 USD per credit (the former 0.10 doubled the panel cost). */
export const HIGGSFIELD_PRICING=`Higgsfield wycenia w kredytach: reserved_usd = kredyty × 0,056 USD, w górę do centa (Auto-Refill: 1 USD = 18 kredytów); Seedance 2.5 720p ≈ 7 kredytów/s.`;
/** Agent pracuje na Windows: tekst czytany domyślnym kodowaniem PowerShella szedł do dostawcy jako „zwykĹ‚y” albo „r?k?”
 * (opłacony render z bełkotem). Pełniejszą kontrolę robią reserve_operation i finish_operation. */
export const PROVIDER_UTF8='Polski tekst wysyłaj dostawcom jako UTF-8.';
/** Brzmienie głosu kopii ocenia operator w galerii (jak przy własnych filmach); bez tego gotowa kopia blokowała się na zawsze. */
export const COPY_LISTENING='ODSŁUCH: brzmienie ocenia operator w galerii („Odsłuchałem — przyjmij”), więc brak narzędzia do słuchania nie blokuje finish_copy ani samooceny. Sam sprawdź automatycznie cały miks: transkrypcja słowo w słowo, LUFS i true peak, przestery, cisze; qa.audio_checked=true oznacza tę kontrolę, nie odsłuch.';
export const REFERENCE_FIRST_POLICY='source-video-product-photo-v1';
export const REFERENCE_FIRST_VERSION='full-film-reference-first-v11';
/** Get_context kopii pokazywał
 * agentowi tylko definitywne zdjęcie SKU, więc kopie w każdym kraju stanęły na „Blokadzie zgodności SKU” przy złączu i sterowniku,
 * które galeria oferty pokazuje. Agent widzi wszystkie zdjęcia oferty w
 * product_understanding (copy-video-product.ts), a nie jako galeria w photos; generator nadal dostaje jedno
 * definitywne zdjęcie (assertReferenceFirstRequest). evidence_policy w context zlecenia: tura produkcji widziała wszystkie zdjęcia
 * oferty (nowe zlecenia od założenia, starsze od pierwszej nowej tury) — znacznik jednorazowego ponowienia (auto-recovery.ts). */
export const SKU_GALLERY_POLICY='sku-gallery-evidence-v1';
/** Brak elementu po obejrzeniu zdjęć i danych oferty: zmiana scen zamiast czekania na człowieka (blokada tylko, gdy reklama traci sens). */
export const MISSING_ELEMENT_SCENES=`BRAK ELEMENTU: czego po obejrzeniu wszystkich zdjęć i danych oferty (product_understanding) naprawdę nie ma u nas, nie wymyślaj i nie kopiuj od konkurenta, ale nie czekaj też na operatora: w tym samym czasie, kadrze i rytmie pokaż to, co nasz produkt faktycznie ma, a mowę i napisy tej sceny dopasuj, bez obietnic brakującej funkcji. Zapisz to w manifeście: scene_adaptations [{start,end,source_element,shown_instead}]; takie sceny realizują scenariusz (qa.timeline_matches). report_blocker tylko wtedy, gdy bez tych scen reklama traci sens — z tym, czego brakuje po obejrzeniu zdjęć i danych oferty.`;
/** Samoocena i odbiór: wygląd z definitywnego zdjęcia, budowa z pasujących zdjęć i danych oferty, zmienione sceny według scene_adaptations. */
export const SKU_GALLERY_REVIEW=`Wygląd, kolor i wzór produktu porównuj z product_photo (zdjęcie wybranego SKU — rozstrzyga), elementy budowy z pasującymi zdjęciami i danymi product_understanding; inny kolor czy wariant na zdjęciu oferty nie jest wadą finalu. Sceny z manifest.scene_adaptations są zgodne ze scenariuszem, gdy zachowują czas, kadr i rytm źródła i pokazują tylko to, co produkt ma.`;
/** Kopia zachowuje historię i tekst źródła, ale ma inne wnętrze, osobę i oprawę, żeby nie była kopią wizualną.
 * Klip konkurencji w video_references dawał w Seedance tę samą dziewczynę, strój i kuchnię — zmieniał się tylko produkt. Sesja
 * ogląda źródło sama, a generator dostaje naszą osobę i nasze wnętrze z obejrzanych klatek, jak przy własnych filmach. */
export const OWN_LOOK_POLICY='own-look-v1';
export const OWN_LOOK_MAX_SHOT_SECONDS=15;
export const isOwnLook=(context:any)=>context?.production_policy===REFERENCE_FIRST_POLICY&&context?.look_policy===OWN_LOOK_POLICY;
const SEEDANCE_RATIOS=['21:9','16:9','4:3','1:1','3:4','9:16'];
export const REFERENCE_FIRST_TASK=`Odtwórz reklamę z rzeczywistego klipu konkurencji z NASZYM produktem dokładnie z jednego głównego zdjęcia SKU. Seedance 2.5 przez Higgsfield dostaje klip jako video_references i zdjęcie jako image_references. Zachowaj akcje, tempo, kamerę i montaż źródła, bez sztucznego zwalniania; nie wymyślaj funkcji ani interfejsu produktu. Tekst i logo w obrazie tylko tam, gdzie ma je źródło: po polsku, krótko jak w źródle, zgodnie z narracją; bez tekstu w źródle film jest bez napisów w obrazie (napisy-pl.srt to osobny plik). Usuń angielskie podpisy oraz nazwy i logo konkurencji z kadru. Obraz i napisy powstają natywnie w generatorze, bez doklejanych plansz. GPT Image 2.5 przez generate_reference_image bramki jest opcjonalny; nie wymagaj klatki na każdą scenę. Dziel klip tylko według limitów modelu. Zachowuj jedynie poprawne materiały; odrzucone przez operatora audio wymaga nowej wersji.`;

export const OWN_LOOK_TASK=`Odtwórz reklamę konkurencji z NASZYM produktem z jednego głównego zdjęcia SKU: ta sama historia, inna oprawa. Ze źródła (source.url) bierzesz scenariusz: kolejność scen, sytuację, akcje, gesty, demonstrację produktu, kadr i ruch kamery, tempo, długość, cięcia, miejsca napisów i sens wypowiedzi. Nie bierzesz wyglądu: osoby, twarzy, fryzury, stroju, wnętrza, mebli, kolorów i dekoracji. Film źródłowy oglądasz SAM (ffmpeg, klatki, transkrypcja) i NIE podłączasz go do generatora: bez video_references, motion_reference i klatek źródła jako referencji.
1. ROZPISKA: z całego źródła zapisz tabelę scen z timestampami: co robi osoba, poza i gest, użycie produktu, kadr (plan, kąt, wysokość), ruch kamery, tempo, napisy, wypowiedź.
2. OBSADA I MIEJSCE: JEDNA nowa osoba — ta sama rola, płeć i zbliżony wiek co w źródle, zadbana i atrakcyjna, ale wyraźnie inna twarz, fryzura, kolor włosów i strój (krój i kolor). JEDNO nowe miejsce tego samego typu (kuchnia zostaje kuchnią, jeśli wymaga tego akcja), ale inne mieszkanie: inny układ, meble, kolory ścian i podłogi, dekoracje, okno i światło. Zapisz opisy po angielsku (cast_en, set_en) w analysis_markdown i powtarzaj je dosłownie w każdym prompcie obrazu i wideo.
3. PORTRET i KLATKA BAZOWA MIEJSCA (generate_reference_image albo Higgsfield gpt_image_2_5): obejrzyj; osobę lub wnętrze podobne do źródła wygeneruj ponownie, zanim cokolwiek animujesz.
4. KLATKA STARTOWA KAŻDEGO UJĘCIA: nasza osoba w naszym wnętrzu, w pozie, kadrze i momencie akcji z początku tej sceny źródła, z naszym produktem (reference_asset_ids = portret i baza). Obejrzyj: produkt zgodny ze zdjęciem SKU, osoba zgodna z portretem.
5. SEEDANCE: start_image = ta klatka, image_references = zdjęcie SKU i continuity_references (portret, baza; maks. 2). Akcję opisz w prompcie według rozpiski, sekunda po sekundzie: ruchy rąk i ciała, gesty, ruch kamery, "real-time speed, no slow motion". Ujęcie 4–${OWN_LOOK_MAX_SHOT_SECONDS} s; dłuższą scenę podziel w miejscu cięcia albo pauzy.
Tekst i logo w obrazie tylko tam, gdzie ma je źródło: po polsku, krótko, w tym samym miejscu i rytmie, w kolorach naszej marki; bez tekstu w źródle film jest bez napisów w obrazie (napisy-pl.srt to osobny plik). Usuń angielskie podpisy oraz nazwy i logo konkurencji. Obraz i napisy powstają natywnie w generatorze, bez doklejanych plansz. Nie wymyślaj funkcji ani interfejsu produktu. Zachowuj jedynie poprawne materiały; odrzucone przez operatora audio wymaga nowej wersji. Ujęcia tej kopii zrobione wcześniej z klipem konkurencji (operacje z motion_reference) pokazują cudzą osobę i wnętrze: wymień je według kroków 2–5, a pasującą mowę v4 i ambient zachowaj.`;
/** Self-review of the look; the same check reaches the follow-up self-review message. */
export const OWN_LOOK_REVIEW=`WYGLĄD (look_distinct): porównaj klatki finalu z klatkami źródła w tych samych scenach. Osoba (twarz, fryzura, strój) i wnętrze mają być wyraźnie inne, a historia, akcje i kadry te same. Dodaj do JSON samooceny look_distinct=true wyłącznie po takim porównaniu; podobna osoba, ten sam strój albo to samo wnętrze to look_distinct=false, issue z timestampem i publication_ready=false.`;

const narrative=`NARRACJA: Z całej reklamy źródłowej ustal sytuację, przebieg, osobę mówiącą i sens jej wypowiedzi. Na tej podstawie napisz od nowa JEDNĄ spójną opowieść naturalnym mówionym polskim, pasującą do tego, co widzimy. To adaptacja kontekstu i intencji, nie dosłowne tłumaczenie, lista funkcji ani podpisy „co robi ręka”. Jedna perspektywa, zwykłe słowa, płynne przejścia, bez sloganów, wymuszonego CTA i zmyślonych doświadczeń. Najpierw zredaguj całość, dopiero potem podziel według scen. ${SPEECH_FLOW} Ustal dokładne polskie napisy z tej narracji przed renderem; sprawdź ich pisownię i zgodność z mową.`;
export const REFERENCE_FIRST_AUDIO=`${narrative} Każda wypowiedź, także off-screen: ElevenLabs v4 (model_id=eleven_v4); Seedance generate_audio=false. Zachowaj emocje, tempo i pauzy mowy źródła (niemy klip nie ma pauz mowy do zachowania), bez recytacji, ucinania zdań i zwalniania obrazu pod głos. Mówiąca twarz wymaga rzeczywistego lip-sync z tym samym audio v4; tło i miks naturalne. Przed TTS script_review: text=params.prompt, conversational, scene_grounded, unforced_cta, speaker_consistent, reason. Sam model v4 nie dowodzi jakości. Obecnego głosu odrzuconego przez operatora nie używaj jako „poprawnego”. Odsłuchaj cały nowy miks; bez odsłuchu audio_checked i natural_audio_checked=false.`;

// Agent bywa szuka narzędzi dostawców w tools/list naszego dziennika, uznaje, że ich nie ma, i zostawia rezerwację, której
// nigdy nie wysyła. Narzędzia dostawców są w serwerze MCP „zespol” tej sesji.
export const PROVIDER_TOOLS=`Narzędzia Higgsfield/ElevenLabs są w MCP „zespol”: execute z tools.search({namespace:"higgsfield"}), tools.describe.tool i tools.<path>(). mcp_url to tylko nasz dziennik, bez narzędzi dostawców. Rezerwuj dokładne żądanie: media_id z media_import_url i prompt.`;
export function referenceFirstPrompt(context:any){
 const access={job_id:context.job_id,capability:context.capability,mcp_url:context.mcp_url};
 const audio=context.audio_render_policy===PHONE_AUDIO_POLICY
  ?`${narrative} Zapisz narracja-pl.txt, napisy-pl.srt i mapowanie scen przed nową syntezą, także przy braku budżetu. Odrzuconego głosu nie używaj ponownie. Mówiąca twarz wymaga rzeczywistego lip-sync. ${PHONE_AUDIO_PRODUCTION}`
  :REFERENCE_FIRST_AUDIO;
 const look=isOwnLook(context);
 return `${look?OWN_LOOK_TASK:REFERENCE_FIRST_TASK}

${PRODUCT_UNDERSTANDING}

${MISSING_ELEMENT_SCENES}

${audio}

Obsługa: zacznij od get_context przez HTTP JSON-RPC tools/call pod mcp_url, z job_id i capability. tools/list podaje schematy. Źródło, product_photo, product_understanding, marka, umowa manifestu i istniejące operacje są w kontekście; uwagi operatora mają pierwszeństwo. ${PROVIDER_TOOLS} ${PROVIDER_UTF8} Sprawdź live schema i wyceń cały plan w remaining_budget_usd. ${HIGGSFIELD_PRICING} Przed płatnym wywołaniem reserve_operation, wysyłaj tylko przy submit_allowed=true; od razu finish_operation z rzeczywistym provider_id i odpowiedzią. Odbieraj ten sam job, nigdy duplikat. Jawne odrzucenie dostawcy zapisz z pełnym błędem; nie myl go z timeoutem. Nieznany koszt pozostaje nieznany. Nie podnoś limitu. Nie rezerwuj fikcyjnych 3,50 USD na samoocenę; lokalne oględziny i montaż nie są płatną analizą. Przy queued odbieraj istniejące joby i czekaj na running przed nowym zakupem.

${COPY_LISTENING}

Zapisz całe MP4 i manifest z rzeczywistymi identyfikatorami oraz scenami wewnątrz zakresów wygenerowanych klipów. Upload POST output_url: Content-Type video/mp4, x-content-sha256; podmiana wyłącznie przy final.replaceable, z x-replaces-sha256=final.sha256. Po pełnym sprawdzeniu finish_copy, potem samoocena JSON według review_example.${look?` ${OWN_LOOK_REVIEW}`:''} Nie zaliczaj odsłuchu z transkrypcji lub pomiarów. Jeśli nie możesz wykonać kontroli albo budżet/model blokuje realizację, zachowaj pliki i report_blocker, publication_ready=false. Nie regeneruj prawidłowego audio z powodu braku odsłuchu.

Dostęp (dane): ${JSON.stringify(access)}`;
}

const ref=z.object({asset_id:z.string().min(1),media_id:z.string().min(1)});
const frame=ref.extend({operation_id:z.string().min(1),product_matches:z.literal(true),evidence:z.string().min(20)});
const request=z.object({product_references:z.array(ref).length(1),continuity_references:z.array(frame).max(1).default([]),start_frame:frame.optional(),motion_reference:ref.extend({source_start:z.number().nonnegative(),source_end:z.number().positive()} ).optional(),shot:z.object({id:z.string().min(1),source_start:z.number().nonnegative(),source_end:z.number().positive()}).optional(),params:z.object({duration:z.number().optional(),aspect_ratio:z.string().optional(),medias:z.array(z.object({role:z.string(),value:z.string().min(1)}))}).passthrough()});
export function assertReferenceFirstRequest(kind:'image'|'video',raw:unknown,context:any,images:any[]){
 if(isOwnLook(context))return assertOwnLookRequest(kind,raw,context,images);
 const a=request.parse(raw),selected=context.supplier?.selected_image_asset_id;
 if(!selected||!context.photo_ids.includes(selected)||a.product_references[0].asset_id!==selected||(context.supplier?.assets??[]).some((x:any)=>(x.id??x.asset_id)===selected&&x.metadata?.other_variant_only===true))throw Error('Użyj jednego głównego zdjęcia wybranego SKU.');
 const product=a.product_references[0];
 if(a.params.medias.filter(m=>m.role==='image_references'&&m.value===product.media_id).length!==1)throw Error('Podłącz główne zdjęcie SKU jako image_references.');
 const frames=[...a.continuity_references,...(a.start_frame?[a.start_frame]:[])];
 if(frames.length>1||frames.some(f=>f.media_id===product.media_id||!images.some(c=>c.id===f.operation_id&&c.status==='complete'&&c.arguments?.kind==='image'&&(c.result?.asset_id===f.asset_id||c.provider_checkpoint?.provider_id===f.media_id))))throw Error('Opcjonalna klatka musi pochodzić z ukończonej operacji tego filmu.');
 if(kind==='image'&&(frames.length||a.motion_reference||a.params.medias.some(m=>m.role!=='image_references'||m.value!==product.media_id)))throw Error('GPT Image dostaje wyłącznie główne zdjęcie produktu.');
 if(kind==='video'){
  const s=a.shot,m=a.motion_reference,duration=a.params.duration;
  if(!s||s.source_end<=s.source_start||s.source_end>context.source_duration_s+.15)throw Error('Podaj zakres filmu źródłowego.');
  if(!m||m.asset_id!==context.source_asset_id||Math.abs(m.source_start-s.source_start)>.15||Math.abs(m.source_end-s.source_end)>.15||a.params.medias.filter(x=>x.role==='video_references'&&x.value===m.media_id).length!==1)throw Error('Podłącz rzeczywisty klip źródłowy jako video_references dla tego zakresu.');
  if(m.media_id===product.media_id||!duration||!Number.isInteger(duration)||duration<4||duration>30||s.source_end-s.source_start>duration+.15)throw Error('Seedance wymaga klipu 4–30 s pokrywającego zakres źródła.');
  // Rezerwacja to dokładne żądanie do wysłania: z identyfikatorami plików w Higgsfield i promptem. Zamiar z asset_id panelu
  // i bez promptu nie może zostać wysłany i zablokowałby kopię jako „nieznany wynik”.
  if(product.media_id===product.asset_id||m.media_id===m.asset_id)throw Error('media_id to identyfikator pliku w Higgsfield (media_import_url), nie asset_id panelu. Zaimportuj klip i zdjęcie przed rezerwacją; nic nie zarezerwowano.');
  if(typeof a.params.prompt!=='string'||!a.params.prompt.trim())throw Error('Zarezerwuj dokładne żądanie z promptem, który wyślesz do Higgsfield; nic nie zarezerwowano.');
  if(!SEEDANCE_RATIOS.includes(a.params.aspect_ratio??''))throw Error('Wybierz obsługiwany format Seedance; 4:5 przygotuj kadrowaniem.');
  const allowed=[{value:product.media_id,role:'image_references'},{value:m.media_id,role:'video_references'},...frames.map(f=>({value:f.media_id,role:a.start_frame?'start_image':'image_references'}))];
  if(!sameMedias(a.params.medias,allowed))throw Error('Dołącz tylko klip, jedno zdjęcie SKU i opcjonalną ocenioną klatkę.');
 }
 return a;
}

type Media={role:string;value:string};
const sameMedias=(medias:Media[],allowed:Media[])=>medias.length===allowed.length&&medias.every(x=>allowed.some(y=>x.value===y.value&&x.role===y.role))&&allowed.every(y=>medias.filter(x=>x.value===y.value&&x.role===y.role).length===1);
const lookFrame=ref.extend({operation_id:z.string().min(1),role:z.enum(['presenter','frame']).default('frame'),product_matches:z.boolean(),evidence:z.string().min(20)});
const lookRequest=z.object({product_references:z.array(ref).length(1),continuity_references:z.array(lookFrame).max(2).default([]),start_frame:lookFrame.optional(),
 shot:z.object({id:z.string().min(1),source_start:z.number().nonnegative(),source_end:z.number().positive()}).optional(),
 params:z.object({duration:z.number().optional(),aspect_ratio:z.string().optional(),medias:z.array(z.object({role:z.string(),value:z.string().min(1)}))}).passthrough()});
/** Own look: the selected SKU photo, up to two inspected images of this copy (our person, our room) and, for video, a checked
 * start frame. The competitor clip stays with the session for the scenario; the generator never sees it. */
function assertOwnLookRequest(kind:'image'|'video',raw:any,context:any,images:any[]){
 const a=lookRequest.parse(raw),selected=context.supplier?.selected_image_asset_id;
 if(!selected||!context.photo_ids.includes(selected)||a.product_references[0].asset_id!==selected||(context.supplier?.assets??[]).some((x:any)=>(x.id??x.asset_id)===selected&&x.metadata?.other_variant_only===true))throw Error('Użyj jednego głównego zdjęcia wybranego SKU.');
 const product=a.product_references[0];
 if(a.params.medias.filter(m=>m.role==='image_references'&&m.value===product.media_id).length!==1)throw Error('Podłącz główne zdjęcie SKU jako image_references.');
 if(raw?.motion_reference||a.params.medias.some(m=>m.role==='video_references'))throw Error('Klip konkurencji oglądasz sam, do generatora go nie podłączaj (bez video_references i motion_reference). Wygląd daje nasza osoba i nasze wnętrze z klatki startowej.');
 const frames=[...a.continuity_references,...(a.start_frame?[a.start_frame]:[])];
 if(frames.some(f=>f.media_id===product.media_id||!images.some(c=>c.id===f.operation_id&&c.status==='complete'&&c.arguments?.kind==='image'&&(c.result?.asset_id===f.asset_id||c.provider_checkpoint?.provider_id===f.media_id))))throw Error('Portret, miejsce i klatki muszą pochodzić z ukończonej operacji obrazu tej kopii.');
 if(frames.some(f=>f.role==='frame'&&f.product_matches!==true))throw Error('Klatka z produktem wymaga potwierdzonej zgodności ze zdjęciem SKU.');
 const continuity=a.continuity_references.map(f=>({value:f.media_id,role:'image_references'}));
 if(kind==='image'){
  if(a.start_frame||a.shot)throw Error('Obraz dostaje zdjęcie SKU i ewentualnie obejrzane obrazy tej kopii (portret, miejsce).');
  if(!sameMedias(a.params.medias,[{value:product.media_id,role:'image_references'},...continuity]))throw Error('Obraz dostaje wyłącznie zdjęcie SKU i obejrzane obrazy tej kopii.');
  return a;
 }
 const s=a.shot,duration=a.params.duration;
 if(!s||s.source_end<=s.source_start||s.source_end>context.source_duration_s+.15)throw Error('Podaj zakres filmu źródłowego.');
 if(!duration||!Number.isInteger(duration)||duration<4||duration>OWN_LOOK_MAX_SHOT_SECONDS||s.source_end-s.source_start>duration+.15)throw Error(`Ujęcie Seedance ma 4–${OWN_LOOK_MAX_SHOT_SECONDS} s i pokrywa swój zakres źródła; dłuższą scenę podziel.`);
 if(!SEEDANCE_RATIOS.includes(a.params.aspect_ratio??''))throw Error('Wybierz obsługiwany format Seedance; 4:5 przygotuj kadrowaniem.');
 if(a.start_frame?.role!=='frame')throw Error('Każde ujęcie zaczyna się od obejrzanej klatki z naszą osobą w naszym wnętrzu (start_frame, role=frame).');
 if(!sameMedias(a.params.medias,[{value:product.media_id,role:'image_references'},...continuity,{value:a.start_frame.media_id,role:'start_image'}]))throw Error('Dołącz zdjęcie SKU, obejrzane obrazy tej kopii i klatkę startową — nic więcej.');
 return a;
}

/** What get_context shows the production agent for an own-look copy. */
export function ownLookContractExample(context:any,sourceDuration:number){
 const selected=context.supplier?.selected_image_asset_id,end=Math.min(OWN_LOOK_MAX_SHOT_SECONDS,sourceDuration);
 const person={operation_id:'COMPLETED_PORTRAIT_OPERATION_ID',asset_id:'GENERATED_PORTRAIT_ASSET_ID',media_id:'IMPORTED_PORTRAIT_ID',role:'presenter',product_matches:false,evidence:'Nasza osoba: inna twarz, fryzura i strój niż w źródle'};
 return {selected_asset_id:selected,max_shot_seconds:OWN_LOOK_MAX_SHOT_SECONDS,start_frame_required:true,source_video_to_generator:false,final_aspect_ratio:context.format,
  frame_example:{tool:'generate_reference_image',reference_asset_ids:['GENERATED_PORTRAIT_ASSET_ID','GENERATED_ROOM_ASSET_ID']},
  request_example:{product_references:[{asset_id:selected,media_id:'IMPORTED_PRODUCT_PHOTO_ID'}],continuity_references:[person],
   start_frame:{operation_id:'COMPLETED_FRAME_OPERATION_ID',asset_id:'GENERATED_FRAME_ASSET_ID',media_id:'IMPORTED_FRAME_ID',role:'frame',product_matches:true,evidence:'Nasza osoba w naszym wnętrzu w pozie z 0 s źródła; produkt zgodny ze zdjęciem SKU'},
   shot:{id:'s1',source_start:0,source_end:end},
   params:{...context.video_policy,duration:Math.max(4,Math.ceil(end)),aspect_ratio:context.format==='4:5'?'3:4':context.format,medias:[{role:'image_references',value:'IMPORTED_PRODUCT_PHOTO_ID'},{role:'image_references',value:'IMPORTED_PORTRAIT_ID'},{role:'start_image',value:'IMPORTED_FRAME_ID'}]}}};
}

export function assertReferenceFirstManifest(manifest:any,context:any,calls:any[]){
 for(const scene of manifest.scenes){
  const call=calls.find(c=>c.status==='complete'&&c.arguments?.kind==='video'&&c.provider_checkpoint?.provider_id===scene.video_job.id),a=call?.arguments?.arguments,s=a?.shot;
  // Komunikat z liczbami: render 22,04 s dla źródła 21,872 s — agent nie obciął ogona, a ogólny błąd wziął za usterkę walidacji.
  if(!s||scene.shot_id!==s.id)throw Error(`Scena ${scene.start}–${scene.end} s wskazuje klip ${scene.video_job?.id??'?'} i ujęcie ${scene.shot_id??'?'}, a takiego ukończonego renderu tego ujęcia nie ma.`);
  if(scene.start<s.source_start-.15||scene.end>s.source_end+.15)throw Error(`Scena ${scene.start}–${scene.end} s wychodzi poza zakres ujęcia ${s.id} (${s.source_start}–${s.source_end} s źródła, tolerancja 0,15 s).${scene.end>s.source_end+.15?' Render bywa dłuższy niż źródło: przytnij finał do source_end i zgłoś krótszy film, nie generuj od nowa.':''}`);
  if(a.product_references?.length!==1||a.product_references[0].asset_id!==context.supplier?.selected_image_asset_id||scene.product_reference_asset_ids?.length!==1||scene.product_reference_asset_ids[0]!==a.product_references[0].asset_id)throw Error('Manifest wymaga jednego rzeczywistego zdjęcia SKU z renderu.');
  // An explicit correction of an older copy inherits clips rendered from the competitor clip; they show its person and room.
  if(isOwnLook(context)&&(a.motion_reference||!a.start_frame||a.params?.medias?.some((m:any)=>m.role==='video_references')))throw Error(`Scena ${scene.start}–${scene.end} s pochodzi z ujęcia ${s.id} zrobionego z klipem konkurencji (jego osoba i wnętrze). Wymień je na ujęcie z naszą osobą i wnętrzem z klatki startowej.`);
 }
}
