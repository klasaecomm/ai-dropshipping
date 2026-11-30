import {z} from 'zod';
import {ART_DIRECTION_METHOD,DirectionReply,bindDirections,directionSchema,type WrittenCopy} from './copywriting';

export const OWN_VISUAL_POLICY='independent-art-v1';
export const VisualIdentity=z.object({image_treatment:z.string().trim().min(3),typography:z.string().trim().min(3),color_direction:z.string().trim().min(3),composition:z.string().trim().min(3)}).strict();
export type VisualIdentity=z.infer<typeof VisualIdentity>;
const identitySchema={type:'object',additionalProperties:false,required:['image_treatment','typography','color_direction','composition'],properties:{image_treatment:{type:'string'},typography:{type:'string'},color_direction:{type:'string'},composition:{type:'string'}}};
export const StyledDirectionReply=z.object({ads:z.array(DirectionReply.shape.ads.element.extend({visual_identity:VisualIdentity})).min(1).max(10)}).strict();
export function styledDirectionSchema(count:number){
  const schema=directionSchema(count),item=schema.properties.ads.items;
  return {...schema,properties:{ads:{...schema.properties.ads,items:{...item,required:[...item.required,'visual_identity'],properties:{...item.properties,visual_identity:identitySchema}}}}};
}
export function bindStyledDirections(value:unknown,copy:z.infer<typeof WrittenCopy>[],count:number){
  const r=StyledDirectionReply.parse(value);
  const bound=bindDirections({ads:r.ads.map(({visual_identity,...a})=>a)},copy,count);
  return bound.map((a,i)=>({...a,visual_identity:r.ads[i].visual_identity}));
}

export const INDEPENDENT_ART_METHOD=ART_DIRECTION_METHOD+`
Dobierasz niezależne światy graficzne do zamkniętych treści, nie zestaw wariantów jednej kampanii. W trybie Mix widz ma dostrzec różnicę charakteru reklam od razu w miniaturach, zanim przeczyta słowa. Inny kadr, inny układ dwóch bloków tekstu lub nazwanie jednego zdjęcia kolażem nie wystarczą, jeśli wszędzie zostaje ta sama pościel, kremowe światło, beżowe tło i szeryfowa typografia. Taka jednolitość jest błędem serii.
Zanim opiszesz scenę, określ osobno visual_identity: image_treatment (jak powstaje obraz i jak pokazuje produkt), typography (charakter pisma i hierarchia), color_direction (własna decyzja o barwach całej kompozycji), composition (organizacja całego kadru). Są to swobodne opisy, nie wybór z katalogu. Przemyśl je wspólnie dla tej paczki oraz względem recent i już zaplanowanych opraw. Nie ustanawiaj stałego zestawu dla produktów, proporcji rodzin ani obowiązku konkretnej estetyki na konkretnym miejscu. Wspólna forma jawnie wybrana przez użytkownika wiąże; wtedy różnicuj sensownie w jej obrębie.
Marka daje nazwę, oryginalne logo i dostępną paletę, a nie kompletny styl reklamy. Kolory logo zachowaj. Paleta może dać akcent, ale jej bg/text/light/dark nie wyznaczają domyślnie tła, pisma, światła ani nastroju każdego obrazu. Możesz dobrać własne kolory kompozycji i własną typografię. Zdjęcie SKU określa produkt, nie jego otoczenie, tło, oświetlenie ani styl fotografii. Nie kopiuj tych cech referencji do każdej reklamy. Naturalna historia pozostaje codziennym zdjęciem i osobistą wypowiedzią; nie zamieniaj jej w plakat, żeby zwiększyć różnorodność.
image_prompt realizuje dokładnie wybrany visual_identity, zamiast wracać do domyślnego katalogowego zdjęcia. Nie przepisuj ani nie redaguj copy. Oddaj wyłącznie ads według schematu, z visual_identity obok copy_id, image_prompt i execution.`;

export const visualRenderInstruction=(identity:VisualIdentity|undefined)=>identity
  ?'LOCKED VISUAL DIRECTION: '+JSON.stringify(identity)+'. Follow this image treatment, typography, color direction and composition. Product and logo references constrain their identities only: do not inherit their backdrop, lighting, scene layout or type style. Brand colors may be accents, never an overriding full-canvas palette. '
  :'';
