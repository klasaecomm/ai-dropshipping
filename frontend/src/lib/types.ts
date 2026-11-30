export type StageKey =
  | "ads"
  | "store"
  | "supplier"
  | "research"
  | "brand"
  | "media"
  | "creatives"
  | "own"
  | "page";
export type Stage = {
  key: StageKey;
  status: string;
  session_id?: string;
  result?: Record<string, any>;
  message?: string;
  updated_at?: string;
  /** Ostatni ukończony wynik, gdy późniejsza próba etapu stanęła albo trwa. */
  completed_result?: Record<string, any>;
  completed_session_id?: string;
  saved_internet_session_id?: string;
  saved_internet_can_receive?: boolean;
  /** Research powstał przed wyborem produktu z AliExpress albo dla innej oferty — do zrobienia od nowa. */
  outdated?: string | null;
} & AutoRetryState;
/** Automatyczne ponawianie etapu (backend/auto-recovery.ts), tylko odczyt: termin następnej próby, liczba prób, ocena porażki. */
export type AutoRetryState = {
  next_auto_retry_at?: string | null;
  auto_retries?: number;
  auto_recovery?: { klasa?: "transient" | "partial_agent" | "partial_download" | "permanent" | "unknown_paid" | "exhausted" | "superseded"; powod?: string; komunikat?: string | null; proba?: number;
    /** Konkret z błędu (usługa, HTTP, konto, maszyna; shared/failure-reason.ts). */ szczegol?: string | null; kategoria?: string | null } | null;
};
/** Kraj produktu i stan pracy jego rynku: kopie albo Własne trwają, ostatnia praca stanęła,
 *  są gotowe kreacje albo jeszcze nic (backend/product-list.ts productMarkets). */
export type ProductMarketState = "working" | "error" | "done" | "idle";
/** Sklep tego kraju: opublikowany, czeka na „Opublikuj”, buduje/tłumaczy się, wstrzymany; brak — bez sklepu. */
export type ProductMarketStore = "live" | "publish" | "working" | "blocked";
export type ProductMarket = { id: string; country: string; state: ProductMarketState; store?: ProductMarketStore };
export type Product = {
  id: string;
  /** Kraje produktu w kolejności dodania (lista i ekran produktu). */
  markets?: ProductMarket[];
  /** Ptaszek „Gotowy do kampanii”. */
  campaign_ready_at?: string | null;
  /** Przypięty nad listą produktów. */
  pinned_at?: string | null;
  name: string;
  family: string;
  problem: string;
  reason: string;
  risks: string;
  next_check: string;
  landing_page: string;
  share_url: string;
  brand_name: string;
  brand_id?: string;
  ad_id?: string;
  ad?: Record<string, any>;
  created_at: string;
  dismissed?: boolean;
  /** „Usuń produkt”: kiedy i dlaczego operatorka go usunęła (lista go nie pokazuje). */
  deleted_at?: string | null;
  delete_reason?: string | null;
  /** Ostatnia ocena operatora osobno dla produktu i profilu (wyniki „Szukaj z AI”). */
  reviews?: Partial<Record<"product" | "profile", { verdict: string; note: string; created_at: string }>> | null;
  days_active?: number;
  product_id?: string;
  image_url?: string;
  /** Zdjęcie to wybrany produkt AliExpress (a nie zdjęcie źródłowe). */
  image_from_supplier?: boolean;
  stages?: Stage[];
  /** Najnowsza budowa naszego sklepu (stan) i czy któraś jest gotowa — do ścieżki etapów na liście. */
  store_status?: string | null;
  store_ready?: boolean;
  /** Podetap pełnego sklepu: wygląd (design) → sprzedaż (setup, sale); visual_preview to sam podgląd wyglądu. */
  store_sale_stage?: "design" | "setup" | "sale" | null;
  /** Sklep w toku czeka na decyzję człowieka (backend storeOperatorWait): cena, wysyłka, domena, dane sprzedawcy, dane produktu. */
  store_operator_wait?: "price" | "shipping" | "domain" | "merchant" | "product" | null;
  /** Opublikowany sklep sprzedaje inną aukcję niż wybrany dostawca (store-drift.ts) — „Dostosuj sklep do nowej oferty”. */
  store_offer_drift?: boolean;
  /** Sklep czeka na system, nie na człowieka (backend storeSystemWait): np. „Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40”. */
  store_system_wait?: string | null;
  store_build_mode?: "full" | "visual_preview" | null;
  /** Strona marki na Facebooku zakładana przez agenta i kolejka Stron wspólna dla listy. */
  facebook_status?: "queued" | "creating" | "ready" | "manual" | null;
  facebook_page_url?: string | null;
  facebook_error?: string | null;
  /** Czy konto reklamowe może reklamować ze Strony marki (ostatni odczyt panelu kampanii); null = jeszcze nie sprawdzone. */
  facebook_promotion?: "ELIGIBLE" | "ABSENT" | "UNVERIFIED" | null;
  facebook_queue?: { enabled: boolean; next_attempt_at?: string | null; paused?: string | null; session?: { state: string; checked_at: string; account: string | null } | null } | null;
  /** Ostatnie uruchomienie kampanii z panelu (meta_launches). */
  campaign_status?: "validating" | "accepted" | "processing" | "completed" | "failed" | "rejected" | null;
  campaign_id?: string | null;
  /** Ostatnia kampania z panelu utworzona wstrzymana i jeszcze bez „Wznów”. */
  campaign_waiting?: boolean | null;
  /** Po „Uruchom kampanię” serwer jeszcze ją włącza (zlecenie startu, kraje po kolei). */
  campaign_starting?: boolean | null;
  /** Autopilot produktu (▶ „Start”): cała ścieżka do finału z decyzjami człowieka jako bramkami; stan z backend/product-autopilot.ts. */
  autopilot?: AutopilotState | null;
};
export type AutopilotStage = "ads" | "store" | "supplier" | "research" | "brand" | "creatives" | "page";
/** Decyzja, na którą czeka włączony autopilot (backend AutopilotGate); po niej idzie dalej sam. */
export type AutopilotGate = "offer" | "price" | "shipping" | "domain" | "merchant" | "product" | "store" | "copy_pick" | "copies" | "own" | "favorites";
export type AutopilotState = {
  enabled: boolean;
  current_stage?: AutopilotStage | null;
  paused_stage?: AutopilotStage | null;
  /** Co zatrzymało autopilota i co ma zrobić człowiek; po rozwiązaniu ▶ rusza dalej. */
  paused_reason?: string | null;
  /** Włączony autopilot czeka na Twoją decyzję: rodzaj, krótka decyzja („zatwierdź cenę”) i powód do podpowiedzi. */
  gate?: AutopilotGate | null;
  gate_text?: string | null;
  gate_detail?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  updated_at?: string;
};
export type Asset = {
  id: string;
  name?: string;
  title?: string;
  filename?: string;
  url?: string;
  download_url?: string;
  mime_type?: string;
  mime?: string;
  kind?: string;
  stage?: string;
  session_id?: string;
  source_url?: string;
  size_bytes?: number;
  created_at?: string;
  status?: string;
  metadata?: Record<string, any>;
};
export type Session = {
  id: string;
  product_id?: string;
  stage?: StageKey;
  status: string;
  message?: string;
  prompt?: string;
  input?: unknown;
  result?: Record<string, any>;
  error?: string;
  created_at: string;
  updated_at?: string;
  finished_at?: string;
  step?: number;
  max_steps?: number;
  can_resume?: boolean;
  /** Limit kosztu blokuje wznowienie — operatorka może go podnieść o 10 USD (do 50). */
  can_extend_budget?: boolean;
  can_continue_after_model_timeout?: boolean;
  can_continue_after_missing_response?: boolean;
  can_restart_after_missing_response?: boolean;
  missing_response_call_ids?: string[];
  /** Kopia zatrzymana na zleceniu dostawcy: stan uzgadniania z historią Higgsfield (backend/copy-reconcile.ts). */
  copy_recovery?: CopyRecovery | null;
  provider_retry_at?: string | null;
  next_auto_retry_at?: string | null;
  auto_retries?: number;
  auto_recovery?: AutoRetryState["auto_recovery"];
  resume_reason?: string | null;
  costs?: {
    gethookd_credits?: number;
    model_usd?: number;
    generation_usd?: number;
    unknown?: boolean;
    budget_usd?: number;
  };
  used_units?: number;
  budget_units?: number;
  unknown_cost?: boolean;
  hints?: string;
  result_count?: number;
  /** „Szukaj z AI”: źródła sesji (brak = sama GetHookd, starsze sesje). */
  settings?: { sources?: ("gethookd" | "instagram")[]; instagram?: { target?: number; minutes?: number } };
};
export type Call = {
  id?: string;
  tool?: string;
  status: string;
  created_at: string;
  message?: string;
  used_units?: number;
  result?: unknown;
  error?: string;
  paid?: boolean;
  provider_checkpoint?: Record<string, any> | null;
};
export type ProductDetail = {
  product: Product;
  stages: Stage[];
  sessions: Session[];
  assets: Asset[];
  /** Wygenerowane filmy kopii, które mają MP4, ale nie zostały zapisane w wyniku sesji. */
  recoverable_copy_assets?: Record<string, any>[];
  /** Filmowe kopie widoczne przed zapisaniem wyniku `finish_copy`. */
  copy_video_progress?: Record<string, any>[];
};
export type SearchDetail = {
  session: Session;
  results: Product[];
  calls: Call[];
  /** Tor Instagrama tej sesji (null, gdy sesja go nie ma). */
  instagram?: InstagramDetail | null;
};
export type InstagramLogin = { state: "ok" | "blocked" | "failed" | "running" | "starting"; logged_in: boolean | null; username: string | null; blocker: string | null; note: string | null; checked_at: string | null; source: "check" | "session" };
export type InstagramStatus = { account: string; worker: { id: string; online: boolean; browser_ready: boolean }; login: InstagramLogin | null; checking: boolean };
export type InstagramDetail = {
  settings: { account: string; stream: "feed" | "reels"; minutes: number; target: number };
  phase: "not_started" | "starting" | "waiting_browser" | "running" | "finished" | "stopped" | "failed" | "login_required";
  login: InstagramLogin | null;
  counters: { viewed: number; skipped: number; profiles: number; duplicates: number; saved: number; likes: number; follows: number; not_interested: number };
  limitations: string[];
  summary: string | null;
};

export type CopyRecovery = {
  state: "checking" | "collecting" | "provider_unreachable" | "unresolved" | "credits" | "resuming";
  provider: string;
  model: string | null;
  kind: string | null;
  created_at: string | null;
  next_at: string | null;
  call_id: string | null;
  provider_id: string | null;
  fact: string | null;
  error: string | null;
  required_credits: number | null;
  can_confirm: boolean;
  reason: string | null;
};
