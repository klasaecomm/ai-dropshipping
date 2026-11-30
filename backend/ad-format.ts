// Format kopii reklamy konkurencji z rzeczywistych wymiarów pliku (np. reklamy 1125×1332 ≈ 4:5 i 1004×1352
// ≈ 3:4 wracały jako „nie potwierdzono proporcji”, bo dopuszczaliśmy tylko ±2,5% od 9:16, 4:5, 1:1, 16:9). Kopię i tak
// generujemy od nowa w obsługiwanym formacie, więc plik dostaje najbliższy z nich; odrzucamy tylko skrajne banery.
export const AD_FORMATS=['9:16','4:5','1:1','16:9'] as const;
export type AdFormat=typeof AD_FORMATS[number];
const ratioOf=(format:string)=>{const [w,h]=format.split(':').map(Number);return w/h;};
// Dokładny format: dawna tolerancja ±2,5% (plik w tym formacie bez przycinania).
const EXACT=.025;
// Odległość w skali logarytmicznej: 3:4 → 4:5, 2:3 → 9:16, 1,91:1 → 16:9, 4:3 → 1:1. ln(1,35) przyjmuje wszystko między
// ok. 1:2,4 a 2,4:1; dalej (np. baner 3:1 albo 1:3) żaden format nie oddaje układu reklamy.
const MAX_LOG_DISTANCE=Math.log(1.35);
export function nearestAdFormat(width:number,height:number):{format:AdFormat;exact:boolean;ratio:number}|null{
 if(!(width>0&&height>0))return null;
 const ratio=width/height;
 const [best]=AD_FORMATS.map(format=>({format,distance:Math.abs(Math.log(ratio/ratioOf(format)))})).sort((a,b)=>a.distance-b.distance);
 if(best.distance>MAX_LOG_DISTANCE)return null;
 return {format:best.format,exact:Math.abs(ratio-ratioOf(best.format))<EXACT,ratio:Math.round(ratio*1000)/1000};
}
