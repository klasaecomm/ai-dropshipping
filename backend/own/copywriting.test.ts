import {bindStyledDirections,visualRenderInstruction} from './visual-direction';
import {expect,it} from 'vitest';
import {bindDirections,WritingReply} from './copywriting';

const copy={id:'c1',angle:'Biurko po zmroku',voice:'direct' as const,visible_text:['Znowu za ciemno?','Zapal ją jednym dotykiem.'],primary_text:''};
const direction={copy_id:'c1',image_prompt:'Duża rękawica na ciemnym tle, napisy po lewej.',execution:'ciemny plakat'};

it('one finished text can have several compositions with identical words and no shared mutable text array',()=>{
  const ads=bindDirections({ads:[direction,{...direction,execution:'fotografia',image_prompt:'Zdjęcie swetra w przedpokoju, naturalne światło.'}]},[copy],2);
  expect(ads.map(a=>a.visible_text)).toEqual([copy.visible_text,copy.visible_text]);
  expect(ads.map(a=>a.copy_id)).toEqual(['c1','c1']);
  ads[0].visible_text[0]='zmiana';expect(ads[1].visible_text[0]).toBe(copy.visible_text[0]);
});
it('art direction cannot return replacement copy or point to an unwritten text',()=>{
  expect(()=>bindDirections({ads:[{...direction,visible_text:['Inne słowa']}]},[copy],1)).toThrow();
  expect(()=>bindDirections({ads:[direction],copy:[{...copy,visible_text:['Inne słowa']} ]},[copy],1)).toThrow();
  expect(()=>bindDirections({ads:[{...direction,copy_id:'unknown'}]},[copy],1)).toThrow('nieznanego tekstu');
  expect(()=>bindDirections({ads:[direction]},[copy],2)).toThrow('liczba kompozycji');
});
it('the writing result has to contain actual text, including a caption for a photo without overlays',()=>{
  expect(()=>WritingReply.parse({copy:[{...copy,visible_text:[],primary_text:''}]})).toThrow();
  expect(WritingReply.parse({copy:[{...copy,visible_text:[],primary_text:'Krótki wpis pod zdjęciem.'}]}).copy[0].primary_text).toBe('Krótki wpis pod zdjęciem.');
});

it('visual identity stays independent of copy and reaches the renderer as a complete direction',()=>{
  const visual_identity={image_treatment:'ilustracja płaska',typography:'wąska bezszeryfowa',color_direction:'fiolet i limonka',composition:'asymetryczne pola'};
  const [ad]=bindStyledDirections({ads:[{...direction,visual_identity}]},[copy],1);
  expect(ad.visible_text).toEqual(copy.visible_text);expect(ad.visual_identity).toEqual(visual_identity);
  expect(visualRenderInstruction(ad.visual_identity)).toContain(JSON.stringify(visual_identity));
  expect(()=>bindStyledDirections({ads:[direction]},[copy],1)).toThrow();
  expect(()=>bindStyledDirections({ads:[{...direction,visual_identity,visible_text:['Przepisane słowa']}]},[copy],1)).toThrow();
});
