export const STAGES = ['ads','store','supplier','research','brand','media','creatives','own','page'] as const;
export type StageKey = typeof STAGES[number];
/** Kolejność: najpierw produkt z AliExpress, potem wszystko „nasze” wokół SKU, który dostanie klient. */
export const SUPPLIER_FIRST = 'Najpierw znajdź produkt na AliExpress (zakładka AliExpress). Research, marka, reklamy i sklep powstają wokół produktu, który dostanie klient.';
export type SessionStatus = 'queued'|'running'|'completed'|'partial'|'failed'|'cancelled'|'interrupted';
export interface Asset {
  id: string; product_id: string; session_id: string; kind: 'generated'|'source'|'document';
  name: string; mime_type: string; url: string; size_bytes: number;
  source_url?: string; metadata: Record<string, any>; created_at: string;
}
export interface ToolContext {
  sessionId: string; productId: string; callId: string;
  checkpointData?: Record<string, any>;
  saveAsset(input: {bytes: Uint8Array|string; name: string; mimeType: string; kind: Asset['kind']; sourceUrl?: string; metadata?: Record<string, any>}): Promise<Asset>;
  getAsset(id: string): Promise<Asset & {absolutePath: string}>;
  getVideoJob?(operationId:string): Promise<Record<string,any>|null>;
  checkpoint(data: Record<string, any>): Promise<void>;
  assertActive?(): Promise<void>;
  /** Rynek klienta zapisany w sesji: język napisów w generowanych obrazach i mowie. */
  market?: import('../shared/markets').MarketSnapshot|null;
}
export interface ToolDefinition {
  name: string; description: string; parameters?: Record<string, any>; paid?: boolean; reserveUsd?: number;
}
export interface StageResult {
  summary: string; warnings: string[]; sources: {title: string; url: string}[];
  [key: string]: any;
}
export class KnownToolError extends Error { known = true; }
