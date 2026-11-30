import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp,readFile,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { KnownToolError,type ToolContext } from './types';

const exec=promisify(execFile);
const options=z.object({image_asset_id:z.string().uuid(),name:z.string().min(1).max(120),x:z.number().int().min(0).max(8191),y:z.number().int().min(0).max(8191),width:z.number().int().min(64).max(4096),height:z.number().int().min(64).max(4096),caption:z.string().max(180).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/).default('')});
function footerText(text:string,width:number,fontSize:number,padding:number){
 // A conservative one-em character budget keeps Polish text inside the added
 // footer without shrinking or drawing on the product pixels.
 const capacity=Math.floor((width-2*padding)/fontSize);const lines:string[]=[];let line='';
 for(const word of text.split(/\s+/)){
  const chunks=Array.from(word);while(chunks.length>capacity){if(line){lines.push(line);line='';}lines.push(chunks.splice(0,capacity).join(''));}
  const tail=chunks.join('');if(!tail)continue;if(line&&Array.from(line+' '+tail).length>capacity){lines.push(line);line=tail;}else line=line?line+' '+tail:tail;
 }
 if(line)lines.push(line);if(lines.length>4)throw new KnownToolError('Podpis nie mieści się w czterech wierszach stopki. Skróć tekst lub wybierz szerszy kadr.');
 return lines.join('\n');
}

export async function editImage(args:Record<string,any>,ctx:ToolContext){
 const a=options.parse(args);const source=await ctx.getAsset(a.image_asset_id);
 if(source.kind!=='generated'||!/^image\/(png|jpeg|webp|avif)$/i.test(source.mime_type))throw new KnownToolError('Edytuj wyłącznie własny wygenerowany obraz statyczny; nie wolno kadrować plików konkurencji.');
 if(source.size_bytes>40*1024*1024)throw new KnownToolError('Obraz do edycji przekracza limit 40 MB.');
 const measured=await exec('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-count_frames','-select_streams','v:0','-show_entries','stream=width,height,nb_read_frames','-of','json',source.absolutePath],{timeout:20000,maxBuffer:100000});const stream=JSON.parse(measured.stdout).streams?.[0];
 if(!Number.isInteger(stream?.width)||!Number.isInteger(stream?.height)||stream.width<=0||stream.height<=0||stream.width>8192||stream.height>8192||stream.width*stream.height>33554432||Number(stream.nb_read_frames)!==1)throw new KnownToolError('Edycja wymaga pojedynczego obrazu do 8192 px i 32 megapikseli; animacje nie są obsługiwane.');
 if(a.x+a.width>stream.width||a.y+a.height>stream.height)throw new KnownToolError(`Kadr wychodzi poza zmierzony obraz ${stream.width}×${stream.height} px.`);
 const caption=a.caption.normalize('NFC').trim().replace(/\s+/g,' ');
 if(!caption&&a.x===0&&a.y===0&&a.width===stream.width&&a.height===stream.height)throw new KnownToolError('Nie wybrano żadnej zmiany obrazu. Podaj mniejszy kadr lub własny podpis.');
 if(caption&&a.width<240)throw new KnownToolError('Podpis wymaga kadru o szerokości co najmniej 240 px.');
 const fontSize=Math.max(14,Math.min(36,Math.round(a.width/28))),padding=Math.max(16,Math.round(fontSize*.8)),lineSpacing=Math.round(fontSize*.3);
 const wrapped=caption?footerText(caption,a.width,fontSize,padding):'';
 const footerHeight=caption?2*padding+Math.ceil(wrapped.split('\n').length*fontSize*1.4):0;
 const dir=await mkdtemp(join(tmpdir(),'ai-image-edit-'));
 try{
  let filter=`format=rgba,crop=${a.width}:${a.height}:${a.x}:${a.y}:exact=1,setsar=1`;
  if(caption){
   let font:Buffer;try{font=await readFile(process.env.IMAGE_EDIT_FONT_PATH??'/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');}catch{throw new KnownToolError('Brak fontu DejaVu Sans do polskiej stopki. Samo kadrowanie pozostaje dostępne.');}
   await writeFile(join(dir,'font.ttf'),font);await writeFile(join(dir,'caption.txt'),wrapped,'utf8');
   filter+=`,pad=${a.width}:${a.height+footerHeight}:0:0:color=0xf7f7f2,drawtext=fontfile=font.ttf:textfile=caption.txt:expansion=none:fontcolor=0x202822:fontsize=${fontSize}:line_spacing=${lineSpacing}:x=(w-text_w)/2:y=${a.height}+(${footerHeight}-text_h)/2`;
  }
  await exec('ffmpeg',['-y','-v','error','-protocol_whitelist','file,pipe','-noautorotate','-i',source.absolutePath,'-vf',filter,'-frames:v','1','-update','1','-c:v','png','-pix_fmt','rgba','output.png'],{cwd:dir,timeout:60000,maxBuffer:500000});
  const file=join(dir,'output.png');const probe=await exec('ffprobe',['-v','error','-show_entries','stream=width,height','-of','json',file],{timeout:20000,maxBuffer:100000});const output=JSON.parse(probe.stdout).streams?.[0];
  if(output?.width!==a.width||output?.height!==a.height+footerHeight)throw new KnownToolError('Edytor nie zachował wymaganych wymiarów obrazu.');
  const bytes=await readFile(file);const crop={x:a.x,y:a.y,width:a.width,height:a.height};
  const name=a.name.replace(/[^\p{L}\p{N}._-]+/gu,'-').replace(/\.[a-z0-9]{2,5}$/i,'').slice(0,100)+'.png';
  // Fresh metadata deliberately excludes all previous visual/publication flags.
  const asset=await ctx.saveAsset({bytes,name,mimeType:'image/png',kind:'generated',metadata:{provider:'local_ffmpeg',operation:'crop_with_footer',purpose:source.metadata?.purpose==='product'?'product':'graphic',image_asset_id:source.id,source_dimensions:{width:stream.width,height:stream.height},crop,width:output.width,height:output.height,caption:caption||null,footer_height:footerHeight,rights:'original_derived',needs_product_review:true}});
  return {assets:[asset],cost_usd:0,review_required:true,source_dimensions:{width:stream.width,height:stream.height},crop,footer_height:footerHeight,message:'Zapisano edycję bez zmiany skali produktu. Przed użyciem wymagane nowe inspect_media ze źródłowym produktem.'};
 }finally{await rm(dir,{recursive:true,force:true});}
}
