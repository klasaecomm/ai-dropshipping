export const EXECUTION_IDS=['phone-photo','reel-story','phone-note','photo-diary','typographic','minimal','collage','editorial','comparison','macro','illustrated','studio'] as const;
export const EXECUTIONS:ReadonlyArray<readonly [typeof EXECUTION_IDS[number],string]>=[
  ['phone-photo','Zdjęcie z telefonu'],['reel-story','Klatka relacji z historią'],['phone-note','Osobista notatka'],['photo-diary','Fotohistoria'],
  ['typographic','Plakat typograficzny'],['minimal','Minimalistyczna'],['collage','Kolaż'],['editorial','Magazynowa'],['comparison','Porównanie'],['macro','Zbliżenie'],['illustrated','Ilustracja'],['studio','Zdjęcie studyjne'],
];
