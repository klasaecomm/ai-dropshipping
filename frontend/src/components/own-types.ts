import { fileUrl } from "../lib/api";

// Wspólne typy i drobiazgi zakładki „Własne kreacje” (etap 2 kreacji).
export type Medium = "obraz" | "wideo" | "karuzela";
export type HeadlineTest = { co_rozumiem?: string; przeszedl?: boolean; poprawiony?: boolean; dlaczego?: string; wczesniej?: string };
export type Concept = { kierunek?: { id: string; nazwa: string } | null; editorial?: {gallery_archived_at?:string; fast?: {visual_policy?: string}; film?: {presenter_setting?: string; length?: string}}; id: string; numer: number; source: string; angle: string; slogan: string; aspect: string; excluded: boolean; medium?: Medium;
  format_id?:string|null;copy_pl?:{primary_text?:string};generation_method?:string|null;produkcja?:string|null;
  /** Skąd wygląd kreacji: wzór z biblioteki niszy, z marki źródłowej albo styl. */
  wyglad?: string | null; warning?: string | null; naglowek_test?: HeadlineTest | null };
/** awaiting_listen: an own film nobody listened to yet — the operator listens and accepts it. */
export type Review = { ready?: boolean; issues?: string[]; awaiting_listen?: boolean; quality_blocked?: boolean; listened_at?: string; accepted_despite_issues?: boolean; source?: string };
export type Version = { asset_id: string; reason?: string };
export type RuleCheck = { numer: number; zlamana: boolean; co?: string };
export type Creative = { id: string; concept_id: string; numer: number; status: string; asset_id: string | null; versions: Version[];
  review: Review | null; error: string | null; cancel_requested?: boolean; for_ads?: boolean; ulubiona?: boolean; session_id?: string | null;
  /** Wynik sprawdzenia pod zasady produktu. */
  rules_result?: { zasady?: RuleCheck[]; do_poprawy?: boolean } | null };
/** Angle sprzedażowy do wyboru: ból klienta, co mu dajemy, przykładowy hak. */
export type Angle = { id: string; numer: number; nazwa: string; bol: string; obietnica: string; hook: string; dla_kogo: string; z_opinii?: boolean };
/** Propozycja doradcy zasad: zasada przepisana tak, żeby generator i ocena ją rozumiały. */
export type RuleAdvice = { ok: boolean; uwagi: string; tresc: string; kiedy: string; powtarza: number | null };
/** Zasada dla wszystkich kreacji produktu (np. „przed i po: ta sama kanapa”). */
export type Rule = { id: string; numer: number; tresc: string; kiedy: string; aktywna: boolean };
export type Facts = { photo_asset_id: string | null } | null;
export type AssetRow = { id: string; mime_type?: string; metadata?: Record<string, any> };
export type Inspiration = { id: string; brand_name: string; title: string | null; share_url: string | null; performance_score: number | null; score_title: string | null; asset_id: string | null };
export type Niche = { key: string; name: string; queries: string[] };
/** Zlecenie czekające w kolejce na maszynę AI; continued — kontynuacja rozmowy, która musi trafić na tę samą maszynę. */
export type Queue = { session_id: string; since: string | null; minutes: number; continued: boolean; own: Record<string, unknown> | null;
  /** Czekające wznowienie po błędzie AI: model_overloaded / rate_limit / worker_lost, termin kolejnej próby i jej numer. */
  reason?: string | null; retry_at?: string | null; attempt?: number | null };
export type View = { concepts: Concept[]; creatives: Creative[]; facts: Facts; assets: AssetRow[]; photos: AssetRow[]; rules?: Rule[]; angles?: Angle[]; inspiration?: { niche: Niche | null; items: Inspiration[] }; kolejka?: Queue | null ; copy_favorites?: number };
export type Format = { id: string; name: string; tier: string; medium: Medium };
/** extra: pola zlecenia obok own, np. variant — kolor produktu. */
/** confirmed — zlecenie już potwierdzone w tym samym kroku (np. „Dodaj i popraw kreacje”). */
export type Start = (job: Record<string, unknown>, extra?: Record<string, unknown>, confirmed?: boolean) => Promise<boolean>;
export type Act = (fn: () => Promise<unknown>) => Promise<void>;

export const image = (id: string | null | undefined) => (id ? fileUrl(`/api/assets/${id}`) : undefined);
export const list = <T,>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : []);
export const ASPECTS: [string, string][] = [["4:5", "4:5 · feed"], ["1:1", "1:1 · kwadrat"], ["9:16", "9:16 · stories"], ["16:9", "16:9 · poziom"]];
/** Pomysły sprzed scenariuszy wideo nie mają rodzaju materiału — to grafiki. */
export const isImage = (c: Concept) => (c.medium ?? "obraz") === "obraz";
