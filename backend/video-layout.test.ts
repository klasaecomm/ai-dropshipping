import { describe,expect,it } from 'vitest';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildSubtitleTrack,cleanCaption,sceneCanvasFilter } from './video-layout';
const exec=promisify(execFile);
describe('native subtitle canvas',()=>{
 it.each([[720,1280],[864,1080],[1080,1080],[1280,720]])('uses native ASS coordinates %sx%s with captions below the full image',async(width,height)=>{
  const track=buildSubtitleTrack([{duration:3,caption:'Poznaj ręczny otwieracz Słoikuś.'}],width,height);expect(track.ass).toContain(`PlayResX: ${width}`);expect(track.ass).toContain(`PlayResY: ${height}`);expect(track.layout.font_size).toBeGreaterThanOrEqual(30);expect(track.layout.font_size).toBeLessThanOrEqual(36);expect(track.layout.content_height+track.layout.band_height).toBe(height);expect(track.layout.band_top).toBe(track.layout.content_height);expect(track.layout.band_height).toBeGreaterThanOrEqual(144);expect(track.ass).toContain('&H00222820');expect(track.srt.replace(/\n/g,' ')).toContain('Poznaj ręczny otwieracz Słoikuś.');expect(track.srt).toContain('00:00:03,000');expect(sceneCanvasFilter(track.layout,3)).toContain('force_original_aspect_ratio=decrease');
 });
 it('strips ASS overrides and line injection while preserving plain Polish copy',()=>{
  const malicious='{\\pos(5,5)\\fs150}Żółć\\Ntekst\nDialogue: 0,0,0,{\\clip(0,0,999,999)}';const clean=cleanCaption(malicious);expect(clean).not.toMatch(/[{}\\\n\r]/);expect(clean).toContain('Żółć');const track=buildSubtitleTrack([{duration:2,caption:malicious}],720,1280);expect(track.ass.split('\n').filter(line=>line.startsWith('Dialogue:'))).toHaveLength(1);expect(track.ass).not.toContain('\\pos');expect(track.ass).not.toContain('\\fs150');expect(track.ass).not.toContain('\\clip');
 });
 it('wraps the 140-character limit inside an explicit band without increasing font scale',()=>{const track=buildSubtitleTrack([{duration:4,caption:'W'.repeat(140)}],720,1280);expect(track.cues[0].lines.join('').length).toBe(140);expect(track.cues[0].lines.every(line=>line.length<=20)).toBe(true);expect(track.layout.band_height).toBeGreaterThan(300);expect(track.layout.content_height).toBeGreaterThan(640);expect(track.ass).not.toContain('force_style');});
 it('keeps the full frame for a montage without captions',()=>{const track=buildSubtitleTrack([{duration:2}],720,1280);expect(track.layout.band_height).toBe(0);expect(track.layout.content_height).toBe(1280);expect(track.cues).toHaveLength(0);expect(track.srt).toBe('');});
 it('renders the complete source in the upper canvas and leaves the caption band empty',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ai-canvas-test-'));try{
   const track=buildSubtitleTrack([{duration:1,caption:'Widoczny cały obraz.'}],720,1280);const file=join(dir,'canvas.png');await exec('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=red:s=720x1280:r=25','-vf',sceneCanvasFilter(track.layout,1),'-frames:v','1',file]);const {stdout}=await exec('ffmpeg',['-v','error','-i',file,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{encoding:'buffer',maxBuffer:4*1024*1024});const pixel=(x:number,y:number)=>[...stdout.subarray((y*720+x)*3,(y*720+x)*3+3)];expect(pixel(360,10)[0]).toBeGreaterThan(230);expect(pixel(360,track.layout.content_height-8)[0]).toBeGreaterThan(230);expect(pixel(360,track.layout.content_height-8)[1]).toBeLessThan(20);expect(pixel(360,track.layout.band_top+20)[1]).toBeGreaterThan(220);expect(pixel(360,1270)[1]).toBeGreaterThan(220);
  }finally{await rm(dir,{recursive:true,force:true});}
 });
});
