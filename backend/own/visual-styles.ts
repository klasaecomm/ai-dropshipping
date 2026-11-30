// Style wizualne kreacji z researchu, żeby kreacje nie wyglądały jednakowo.
// Gdy kreacja nie ma wzoru układu z biblioteki inspiracji ani z marki źródłowej, dostaje
// styl, którego produkt jeszcze nie miał albo miał najrzadziej — dzięki temu dziesięć kreacji to
// dziesięć różnych wyglądów, a nie dziesięć zdjęć „produkt na kanapie z nagłówkiem u góry”.
// Opis stylu jest po angielsku, bo trafia do opisu sceny dla generatora obrazu; napisy na grafice
// zawsze są po polsku.

export type StylWizualny={id:string;nazwa:string;opis:string};
export const STYLE_WIZUALNE:StylWizualny[]=[
  {id:'ugc-telefon',nazwa:'Zdjęcie z telefonu',opis:'Amateur smartphone photo in a real, slightly lived-in home: natural window light, slight grain, imperfect framing, no studio look. Text only as a native caption sticker (white box, black sans-serif), like an Instagram story — not a designed banner.'},
  {id:'przed-po',nazwa:'Przed i po',opis:'Split frame: one half shows the problem state, the other half the result with our product, same place and same camera angle. Two short bold labels, one per half.'},
  {id:'makro-problem',nazwa:'Zbliżenie na problem',opis:'Extreme macro close-up of the problem itself (the annoying, slightly gross detail) filling most of the frame, our product entering from the edge. Headline in a solid block across the top.'},
  {id:'w-akcji',nazwa:'Produkt w akcji',opis:'Candid lifestyle photo of a person using the product mid-motion — movement started but not finished, shallow depth of field. If a torso is visible, include the entire head within the frame; alternatively show hands and forearms only, without a torso. Correct anatomy. Small headline in a corner, plenty of photo.'},
  {id:'flat-lay',nazwa:'Flat lay z góry',opis:'Top-down flat lay on a textured surface (wood, linen or concrete): our product plus 3–5 everyday objects from the scene of the problem. Thin callout lines with short labels pointing at what matters.'},
  {id:'plakat',nazwa:'Plakat typograficzny',opis:'Poster: huge bold typography fills about 60% of the frame on a solid background, our product smaller below or beside it. One strong statement, nothing else.'},
  {id:'porownanie',nazwa:'Porównanie w tabeli',opis:'Clean two-column comparison: the usual way vs our product, 3–4 rows with check and cross icons, product photo above our column.'},
  {id:'notatka',nazwa:'Notatka lub czat z telefonu',opis:'Realistic phone screenshot — a notes app list or a chat message thread with a short personal story, our product as an attached photo inside the screenshot.'},
  {id:'opinia',nazwa:'Karta z opinią klienta',opis:'A short sourced customer quote beside a natural product photo at home. Use a quote only when an actual relevant review is available; never invent stars, a customer name, city or measured result. Without a review, use an ordinary fictional creative scenario without testimonial labels.'},
  {id:'mem',nazwa:'Mem',opis:'Meme format: a relatable everyday photo with a caption bar on top (and optionally bottom), casual internet humour, deliberately unpolished.'},
  {id:'cechy',nazwa:'Produkt i cechy',opis:'Hero shot of our product centred on a soft gradient, 3–4 benefit callouts with simple line icons placed around it.'},
  {id:'artykul',nazwa:'Jak artykuł z gazety',opis:'Editorial look of a news article: serif headline, a documentary-style photo with a caption, a few lines of body text — an advertorial, not a banner.'},
];
/** Styl, który najlepiej pasuje do typu konceptu. */
const DO_TYPU:Record<string,string>={'przed i po':'przed-po','porównanie':'porownanie','my kontra oni':'porownanie','opinia klienta':'opinia','humor':'mem','jak z prasy':'artykul','cechy i korzyści':'cechy','scenariusz koszmaru':'makro-problem'};

/**
 * Styl kolejnej kreacji: najrzadziej używany w produkcie. Styl pasujący do typu konceptu wygrywa,
 * jeśli nie był używany częściej niż najrzadszy. Remis rozstrzyga kolejność listy.
 */
export function kolejnyStyl(uzyte:ReadonlyArray<string|null|undefined>,typ?:string|null):StylWizualny{
  const ile=new Map<string,number>();for(const u of uzyte)if(u)ile.set(u,(ile.get(u)??0)+1);
  const min=Math.min(...STYLE_WIZUALNE.map(s=>ile.get(s.id)??0));
  const pasujacy=STYLE_WIZUALNE.find(s=>s.id===DO_TYPU[(typ??'').trim().toLowerCase()]);
  if(pasujacy&&(ile.get(pasujacy.id)??0)<=min)return pasujacy;
  return STYLE_WIZUALNE.find(s=>(ile.get(s.id)??0)===min)!;
}
export const nazwaStylu=(id:string|null|undefined)=>STYLE_WIZUALNE.find(s=>s.id===id)?.nazwa??null;
