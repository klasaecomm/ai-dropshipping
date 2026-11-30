import {expect,it} from 'vitest';
import {nearestAdFormat} from './ad-format';
// Wymiary spotykane w reklamach i typowe formaty reklam; skrajne banery nadal bez formatu.
it.each([
 [1125,1332,'4:5',false],[1004,1352,'4:5',false],[1122,1402,'4:5',true],[1080,1080,'1:1',true],[720,1280,'9:16',true],
 [1080,1620,'9:16',false],[1200,628,'16:9',false],[1920,1080,'16:9',true],[1080,1350,'4:5',true],
])('%ix%i → %s (exact: %s)',(w,h,format,exact)=>{expect(nearestAdFormat(w,h)).toMatchObject({format,exact});});
it('rejects extreme or missing dimensions',()=>{
 for(const [w,h] of [[900,300],[300,900],[0,100],[NaN,100]])expect(nearestAdFormat(w,h)).toBeNull();
});
