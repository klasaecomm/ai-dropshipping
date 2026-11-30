import { KnownToolError } from './types';

export const VIDEO_LAYOUT_VERSION='native-ass-v1';
export type SubtitleCue={start:number,end:number,text:string,lines:string[]};
export type SubtitleLayout={version:string,width:number,height:number,content_height:number,band_top:number,band_height:number,font_size:number,outline:number,margin_horizontal:number,margin_bottom:number};
export function cleanCaption(value:string){
 return value.normalize('NFC').replace(/\{[^}]*\}/g,'').replace(/[{}]/g,'').replace(/\\/g,'/').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();
}
function wrapCaption(text:string,maxLength:number){
 const lines:string[]=[];let line='';
 for(const word of text.split(' ')){const letters=Array.from(word);while(letters.length>maxLength){if(line){lines.push(line);line='';}lines.push(letters.splice(0,maxLength).join(''));}const tail=letters.join('');if(!tail)continue;if(line&&Array.from(line+' '+tail).length>maxLength){lines.push(line);line=tail;}else line=line?line+' '+tail:tail;}
 if(line)lines.push(line);return lines;
}
const srtTime=(seconds:number)=>new Date(Math.round(seconds*1000)).toISOString().slice(11,23).replace('.',',');
const assTime=(seconds:number)=>{const n=Math.round(seconds*100);return `${Math.floor(n/360000)}:${String(Math.floor(n/6000)%60).padStart(2,'0')}:${String(Math.floor(n/100)%60).padStart(2,'0')}.${String(n%100).padStart(2,'0')}`;};
export function buildSubtitleTrack(scenes:{duration:number,caption?:string}[],width:number,height:number){
 const fontSize=Math.max(30,Math.min(36,Math.round(Math.min(width,height)/22.5)));
 const marginH=Math.max(32,Math.round(width*.055)),marginBottom=Math.max(32,Math.round(height*.035));
 const maxChars=Math.max(12,Math.floor((width-2*marginH)/fontSize));const cues:SubtitleCue[]=[];let elapsed=0;
 for(const scene of scenes){const text=cleanCaption(scene.caption??'');if(text.length>140||!Number.isFinite(scene.duration)||scene.duration<=0)throw new KnownToolError('Nieprawidłowy podpis lub czas sceny.');if(text)cues.push({start:elapsed,end:elapsed+scene.duration,text,lines:wrapCaption(text,maxChars)});elapsed+=scene.duration;}
 const maxLines=Math.max(0,...cues.map(c=>c.lines.length));
 // Even dimensions are necessary for yuv420p. A separate band is reserved for
 // the full caption block; the original image/video is contained above it.
 const bandHeight=maxLines?Math.ceil(Math.max(144,maxLines*Math.ceil(fontSize*1.3)+20+marginBottom+8)/2)*2:0;
 if(bandHeight>height*.45)throw new KnownToolError('Podpis zajmuje zbyt dużą część filmu. Skróć go.');
 const layout:SubtitleLayout={version:VIDEO_LAYOUT_VERSION,width,height,content_height:height-bandHeight,band_top:height-bandHeight,band_height:bandHeight,font_size:fontSize,outline:1,margin_horizontal:marginH,margin_bottom:marginBottom};
 const ass=`[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nScaledBorderAndShadow: yes\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Caption,DejaVu Sans,${fontSize},&H00222820,&H00222820,&H00EBF1F7,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,${marginH},${marginH},${marginBottom},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${cues.map(c=>`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Caption,,0,0,0,,${c.lines.join('\\N')}`).join('\n')}\n`;
 const srt=cues.map((c,i)=>`${i+1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.lines.join('\n')}\n`).join('\n');
 return {layout,cues,ass,srt};
}
export function sceneCanvasFilter(layout:SubtitleLayout,duration:number){
 return `scale=${layout.width}:${layout.content_height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${layout.width}:${layout.content_height}:(ow-iw)/2:(oh-ih)/2:color=0xf7f1eb,setsar=1,pad=${layout.width}:${layout.height}:0:0:color=0xf7f1eb,fps=25,tpad=stop_mode=clone:stop_duration=${duration}`;
}
