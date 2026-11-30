/** Version pinned when a new image job is created; older jobs keep their contract. */
export const OWN_FAST_POLICY='copy-then-art-v5';

/** Own UGC film: author script from research → one production session → reel in the gallery. */
export const OWN_FILM_POLICY='own-ugc-film-v1';
/** Who speaks in the film. One of the ad settings; the author casts "auto" from the product and its buyer. */
export const FILM_PRESENTER_IDS=['auto','gentleman','seductive'] as const;
export type FilmPresenter=typeof FILM_PRESENTER_IDS[number];
export const FILM_PRESENTERS:ReadonlyArray<readonly [FilmPresenter,string,string]>=[
  ['auto','Dobierze autor','Seksowna kobieta albo przystojny facet, dobrani do produktu i klienta.'],
  ['gentleman','Przystojny gentleman','Seksowny, wysportowany facet z luzem; domowe jest wnętrze.'],
  ['seductive','Seksowna młoda kobieta','Skąpy strój, lekko wyzywająco, ale w granicach zasad Meta.'],
];
export const FILM_LENGTH_IDS=['short','standard','long'] as const;
export type FilmLength=typeof FILM_LENGTH_IDS[number];
export const FILM_LENGTHS:ReadonlyArray<readonly [FilmLength,string,number]>=[['short','ok. 20 s',20],['standard','ok. 30 s',30],['long','ok. 45 s',45]];
export const filmSeconds=(length:FilmLength)=>FILM_LENGTHS.find(([id])=>id===length)![2];
/** Production limit of one film (USD), reserved at 0.056 USD per Higgsfield credit (HIGGSFIELD_PRICING): Seedance 2.5 720p takes
 * ~7 credits per second with or without native audio. The selfie-story format renders the background and the selfie window,
 * ~2× the film length (30 s ≈ 420 credits ≈ 23.5 USD); the rest covers voice, ambience, lip-sync, retakes and one automatic correction. */
export const filmBudgetUsd=(length:FilmLength)=>length==='short'?32:length==='long'?62:45;
