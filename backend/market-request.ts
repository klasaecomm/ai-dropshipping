import {LEGACY_MARKET_ID} from './markets';
import {derivedRequestId} from './research-chain';

/** Identyfikator sesji kraju pracy rozdzielonej na kraje (i jej odpowiedników z uzupełniania). Osobny moduł bez zależności od
 *  workflow.ts, żeby odpowiedniki krajów (market-favorites.ts, copy-counterparts.ts) nie tworzyły cyklu importów. */
export const marketRequestId=(requestId:string,marketId:string)=>marketId===LEGACY_MARKET_ID?requestId:derivedRequestId(requestId,`market:${marketId}`);
