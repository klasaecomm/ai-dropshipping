import { afterEach, describe, expect, it, vi } from 'vitest';

// Filmy HLS ze sklepów nie mogą być odrzucane jako „nie multimedia”.
vi.mock('node:child_process',()=>({execFile:(_c:string,_a:string[],_o:any,cb:any)=>cb(new Error('brak ffmpeg'))}));
vi.mock('./network',()=>({fetchPublic:vi.fn()}));
import { fetchPublic } from './network';
import { downloadHls, hlsSegments, hlsVariants, isHls, pickVariant } from './hls';

const master=`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480
v.SD-480p.1.2Mbps.hls.1_.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720
v.HD-720p.3.0Mbps.hls.1_.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4800000,RESOLUTION=1920x1080
v.HD-1080p.4.8Mbps.hls.1_.m3u8`;
const media=`#EXTM3U
#EXT-X-TARGETDURATION:4
#EXTINF:4.0,
seg-1.ts
#EXTINF:4.0,
seg-2.ts
#EXT-X-ENDLIST`;
const base='https://shop.example/cdn/shop/videos/c/vp/abc/abc.m3u8?v=0';
afterEach(()=>vi.mocked(fetchPublic).mockReset());

describe('HLS', () => {
  it('rozpoznaje strumień po typie albo rozszerzeniu', () => {
    expect(isHls('https://x/a.m3u8?v=0')).toBe(true);expect(isHls('https://x/a.mp4','application/vnd.apple.mpegurl')).toBe(true);expect(isHls('https://x/a.mp4','video/mp4')).toBe(false);
  });
  it('z listy głównej bierze najlepszą wersję do 720p, a fragmenty względem właściwego adresu', () => {
    const v=hlsVariants(master,base);
    expect(v.map(x=>x.height)).toEqual([480,720,1080]);
    expect(pickVariant(v)?.uri).toBe('https://shop.example/cdn/shop/videos/c/vp/abc/v.HD-720p.3.0Mbps.hls.1_.m3u8');
    expect(pickVariant([{uri:'a',bandwidth:9,height:1080},{uri:'b',bandwidth:5,height:1440}])?.uri).toBe('b');
    expect(hlsSegments(media,'https://cdn.example/x/list.m3u8')).toEqual({init:null,segments:['https://cdn.example/x/seg-1.ts','https://cdn.example/x/seg-2.ts']});
  });
  it('szyfrowany albo pusty strumień to jawny błąd', () => {
    expect(()=>hlsSegments('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"\nseg.ts',base)).toThrow('zaszyfrowanym');
    expect(hlsSegments('#EXTM3U\n#EXT-X-KEY:METHOD=NONE\nseg.ts',base).segments).toHaveLength(1);
    expect(()=>hlsSegments('#EXTM3U\n#EXT-X-ENDLIST',base)).toThrow('nie zawiera fragmentów');
  });
  it('pobiera wybraną wersję po fragmentach i zapamiętuje adresy wszystkich wersji jako ten sam film', async () => {
    vi.mocked(fetchPublic).mockImplementation(async (u:string)=>({url:u,status:200,headers:{},mimeType:u.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t',bytes:Buffer.from(u.endsWith('.m3u8')?media:`[${u.split('/').pop()}]`)}));
    const film=await downloadHls(base,master,base);
    expect(vi.mocked(fetchPublic).mock.calls.map(c=>String(c[0]).split('/').pop())).toEqual(['v.HD-720p.3.0Mbps.hls.1_.m3u8','seg-1.ts','seg-2.ts']);
    // Bez ffmpeg zostaje surowy MPEG-TS (sklejone fragmenty).
    expect(film.mimeType).toBe('video/mp2t');expect(film.bytes.toString()).toBe('[seg-1.ts][seg-2.ts]');
    expect(film.aliases).toEqual(expect.arrayContaining([base,'https://shop.example/cdn/shop/videos/c/vp/abc/v.SD-480p.1.2Mbps.hls.1_.m3u8','https://shop.example/cdn/shop/videos/c/vp/abc/v.HD-1080p.4.8Mbps.hls.1_.m3u8']));
  });
});
