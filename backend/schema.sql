CREATE TABLE IF NOT EXISTS ai_product_search_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'running' CHECK(status IN ('running','complete','partial','failed','cancelled','interrupted')),
 target int NOT NULL CHECK(target BETWEEN 5 AND 10), hints text NOT NULL DEFAULT '',
 min_days int NOT NULL DEFAULT 30 CHECK(min_days>=30), budget_units int NOT NULL DEFAULT 500 CHECK(budget_units BETWEEN 1 AND 500),
 reserved_units int NOT NULL DEFAULT 0 CHECK(reserved_units>=0 AND reserved_units<=budget_units),
 used_units int NOT NULL DEFAULT 0 CHECK(used_units>=0), unknown_cost boolean NOT NULL DEFAULT false,
 balance_before numeric, balance_after numeric, step int NOT NULL DEFAULT 0,
 prompt text NOT NULL, settings jsonb NOT NULL, message text NOT NULL DEFAULT 'Uruchamianie agenta',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 deadline_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes', finished_at timestamptz
);
-- New searches may reserve up to 5 credits; historical session budgets stay unchanged.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='ai_product_search_sessions'::regclass AND conname='ai_product_search_sessions_budget_units_check' AND pg_get_constraintdef(oid) NOT LIKE '%500%') THEN
  ALTER TABLE ai_product_search_sessions DROP CONSTRAINT ai_product_search_sessions_budget_units_check;
  ALTER TABLE ai_product_search_sessions ADD CONSTRAINT ai_product_search_sessions_budget_units_check CHECK(budget_units BETWEEN 1 AND 500);
 END IF;
END $$;
ALTER TABLE ai_product_search_sessions ALTER COLUMN budget_units SET DEFAULT 500;
ALTER TABLE ai_product_search_sessions ADD COLUMN IF NOT EXISTS error text;
CREATE UNIQUE INDEX IF NOT EXISTS ai_product_search_single_running ON ai_product_search_sessions ((true)) WHERE status='running';
CREATE TABLE IF NOT EXISTS ai_product_search_calls (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES ai_product_search_sessions(id),
 tool text NOT NULL, fingerprint text NOT NULL, arguments jsonb NOT NULL,
 reserved_units int NOT NULL DEFAULT 0, used_units int, status text NOT NULL DEFAULT 'reserved',
 result jsonb, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 UNIQUE(session_id,tool,fingerprint)
);
CREATE TABLE IF NOT EXISTS ai_product_search_results (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES ai_product_search_sessions(id),
 ad_id bigint NOT NULL UNIQUE, name text NOT NULL, family text NOT NULL, family_key text NOT NULL UNIQUE,
 canonical_url text NOT NULL UNIQUE, landing_page text NOT NULL, share_url text NOT NULL,
 days_active int NOT NULL CHECK(days_active>=30), brand_name text, evidence jsonb NOT NULL,
 problem text NOT NULL, reason text NOT NULL, risks text NOT NULL, next_check text NOT NULL,
 product_id uuid, dismissed boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_product_search_results_session ON ai_product_search_results(session_id);
-- „Usuń produkt”: produkt znika z listy i z wyników wyszukiwania,
-- ale zostaje w bazie z powodem — da się go przywrócić, a wyszukiwanie nadal go nie zaproponuje.
ALTER TABLE ai_product_search_results ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE ai_product_search_results ADD COLUMN IF NOT EXISTS delete_reason text;
CREATE TABLE IF NOT EXISTS known_product_exclusions (id bigserial PRIMARY KEY,name text NOT NULL,url text,family text,ad_id bigint, fingerprint text UNIQUE);
CREATE TABLE IF NOT EXISTS search_trends (id bigserial PRIMARY KEY,name text,domain text,wzrost_ruchu_pct numeric,widziany_at timestamptz);
CREATE TABLE IF NOT EXISTS app_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),request_id uuid NOT NULL UNIQUE,
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id), stage text NOT NULL CHECK(stage IN ('ads','store','supplier','research','brand','media','creatives','own','page','supplier_archive')),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','partial','failed','cancelled','interrupted')),
 prompt text NOT NULL,prompt_version text NOT NULL,input jsonb NOT NULL,result jsonb,error text,
 message text NOT NULL DEFAULT 'Oczekiwanie na agenta',step int NOT NULL DEFAULT 0,max_steps int NOT NULL DEFAULT 24,
 budget_gethookd_units int NOT NULL DEFAULT 200,reserved_gethookd_units int NOT NULL DEFAULT 0,used_gethookd_units int NOT NULL DEFAULT 0,
 budget_usd numeric NOT NULL DEFAULT 12,reserved_usd numeric NOT NULL DEFAULT 0,model_usd numeric NOT NULL DEFAULT 0,generation_usd numeric NOT NULL DEFAULT 0,
 unknown_cost boolean NOT NULL DEFAULT false,worker_id uuid,lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,
 deadline_at timestamptz NOT NULL DEFAULT now()+interval '45 minutes'
);
-- Etap „research”: istniejąca baza ma stary CHECK etapów; podmieniamy go tylko raz.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='app_sessions'::regclass AND conname='app_sessions_stage_check' AND pg_get_constraintdef(oid) NOT LIKE '%research%') THEN
  ALTER TABLE app_sessions DROP CONSTRAINT app_sessions_stage_check;
  ALTER TABLE app_sessions ADD CONSTRAINT app_sessions_stage_check CHECK(stage IN ('ads','store','supplier','research','brand','media','creatives','page'));
 END IF;
END $$;
-- Etap „own”: ten sam jednorazowy zabieg na CHECK etapów.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='app_sessions'::regclass AND conname='app_sessions_stage_check' AND pg_get_constraintdef(oid) NOT LIKE '%''own''%') THEN
  ALTER TABLE app_sessions DROP CONSTRAINT app_sessions_stage_check;
  ALTER TABLE app_sessions ADD CONSTRAINT app_sessions_stage_check CHECK(stage IN ('ads','store','supplier','research','brand','media','creatives','own','page'));
 END IF;
END $$;
-- Archiwum dostawcy: sprawdzenie linku operatorki, które odpadło przy gotowym dostawcy, i zastąpione nim
-- nieudane próby — poza etapem „supplier”, tylko zakończone (nie trafi do kolejki ani do automatycznego ponawiania).
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='app_sessions'::regclass AND conname='app_sessions_stage_check' AND pg_get_constraintdef(oid) NOT LIKE '%supplier_archive%') THEN
  ALTER TABLE app_sessions DROP CONSTRAINT app_sessions_stage_check;
  -- Zapisy sprawdzenia linku z wcześniejszej wersji tej zmiany (tylko bazy testowe) przechodzą do archiwum.
  UPDATE app_sessions SET stage='supplier_archive' WHERE stage='supplier_check';
  ALTER TABLE app_sessions ADD CONSTRAINT app_sessions_stage_check CHECK(stage IN ('ads','store','supplier','research','brand','media','creatives','own','page','supplier_archive'));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='app_sessions'::regclass AND conname='app_sessions_supplier_archive_done') THEN
  ALTER TABLE app_sessions ADD CONSTRAINT app_sessions_supplier_archive_done CHECK(stage<>'supplier_archive' OR status IN ('completed','cancelled'));
 END IF;
END $$;
-- Jedna aktywna sesja etapu na produkt; etapy rynkowe — na produkt i rynek (app_sessions_active_stage_market niżej, po kolumnie market_id).
CREATE INDEX IF NOT EXISTS app_sessions_product_stage ON app_sessions(product_id,stage,created_at DESC);
-- Explicit maintenance batches; their paid sessions begin only after current SKU research is ready.
CREATE TABLE IF NOT EXISTS own_regeneration_queue (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),campaign text NOT NULL,position int NOT NULL,
 request_id uuid NOT NULL UNIQUE,product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 creative_ids uuid[] NOT NULL CHECK(cardinality(creative_ids) BETWEEN 1 AND 10),
 session_id uuid REFERENCES app_sessions(id),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','blocked','running','completed','partial','failed','cancelled')),
 error text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(campaign,product_id,position)
);
-- Autopilot produktu: ▶ przechodzi etapy po kolei do wygenerowanej marki. Wiersz przeżywa restart;
-- run_id to jedno naciśnięcie ▶ (z niego request_id etapów), attempts — sesje, które ten przebieg już uruchomił albo wznowił.
CREATE TABLE IF NOT EXISTS product_autopilot (
 product_id uuid PRIMARY KEY REFERENCES ai_product_search_results(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false,target text NOT NULL DEFAULT 'brand' CHECK(target IN ('brand')),
 run_id uuid NOT NULL DEFAULT gen_random_uuid(),attempts jsonb NOT NULL DEFAULT '{}',
 current_stage text,paused_stage text,paused_reason text,
 started_at timestamptz,finished_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_autopilot_enabled ON product_autopilot(updated_at) WHERE enabled;
CREATE TABLE IF NOT EXISTS app_calls (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES app_sessions(id),
 tool text NOT NULL,fingerprint text NOT NULL,arguments jsonb NOT NULL,status text NOT NULL DEFAULT 'reserved',
 paid boolean NOT NULL DEFAULT false,reserved_units int NOT NULL DEFAULT 0,used_units int,
 reserved_usd numeric NOT NULL DEFAULT 0,cost_usd numeric,result jsonb,error text,provider_checkpoint jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,
 UNIQUE(session_id,tool,fingerprint)
);
ALTER TABLE app_calls ADD COLUMN IF NOT EXISTS source_call_id uuid REFERENCES app_calls(id);
ALTER TABLE app_calls ADD COLUMN IF NOT EXISTS cache_hit boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS app_assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 session_id uuid NOT NULL REFERENCES app_sessions(id),kind text NOT NULL CHECK(kind IN ('source','generated','document')),
 name text NOT NULL,mime_type text NOT NULL,size_bytes bigint NOT NULL,sha256 text NOT NULL,storage_key text NOT NULL,
 source_url text,metadata jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(product_id,kind,sha256)
);
CREATE INDEX IF NOT EXISTS app_assets_product ON app_assets(product_id);
-- Zdjęcie produktu na liście (PRODUCT_QUERY „thumb”): pierwsze zdjęcie źródłowe bez czytania wszystkich plików produktu.
CREATE INDEX IF NOT EXISTS app_assets_product_photo ON app_assets(product_id,(CASE WHEN kind='source' THEN 0 ELSE 1 END),created_at)
 WHERE mime_type LIKE 'image/%' AND COALESCE(metadata->>'purpose','')<>'logo' AND (kind='source' OR metadata->>'purpose'='product');
CREATE TABLE IF NOT EXISTS app_search_model_calls (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES ai_product_search_sessions(id),
 prompt text NOT NULL,status text NOT NULL DEFAULT 'reserved',result jsonb,error text,cost_usd numeric,
 created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz
);
CREATE TABLE IF NOT EXISTS app_imports (source text PRIMARY KEY, imported_at timestamptz NOT NULL DEFAULT now(),counts jsonb NOT NULL);

-- One selection store for both UIs. These are drafts, not runnable jobs.
CREATE TABLE IF NOT EXISTS store_build_drafts (
 id uuid PRIMARY KEY,
 source text NOT NULL CHECK(source IN ('ai','main')),
 product_id uuid NOT NULL,
 request_id uuid NOT NULL,
 request_hash text NOT NULL,
 template_id text NOT NULL,
 template_version text NOT NULL,
 notes text NOT NULL DEFAULT '',
 spec jsonb NOT NULL,
 status text NOT NULL CHECK(status IN ('awaiting_instruction')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source,request_id)
);
CREATE INDEX IF NOT EXISTS store_build_drafts_product ON store_build_drafts(source,product_id,created_at DESC);

-- Runs preserve immutable input, dispatch intent, candidate version and independent review.
CREATE TABLE IF NOT EXISTS store_build_runs (
 id uuid PRIMARY KEY, draft_id uuid NOT NULL REFERENCES store_build_drafts(id),
 request_id uuid NOT NULL UNIQUE, instruction_version text NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','building','reviewing','repairing','publishing','ready','blocked','failed')),
 revision int NOT NULL DEFAULT 0, build_session text, review_session text,
 candidate_hash text, candidate_url text, live_url text, commerce jsonb,
 report jsonb, error text, lease_until timestamptz, lease_token uuid,
 budget_usd numeric NOT NULL DEFAULT 35 CHECK(budget_usd>0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS lease_token uuid;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS instructions jsonb NOT NULL DEFAULT '{}';
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS build_mode text NOT NULL DEFAULT 'full' CHECK(build_mode IN ('full','visual_preview'));
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS trial_batch text;
-- Wysiłek Opusa przy budowie i poprawkach; high tylko jawnie, do porównania jakości i kosztu.
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS build_effort text NOT NULL DEFAULT 'xhigh' CHECK(build_effort IN ('high','xhigh'));
CREATE TABLE IF NOT EXISTS store_trial_batches (
 batch text PRIMARY KEY,selected_build_ids uuid[] NOT NULL CHECK(cardinality(selected_build_ids)=2),
 not_before timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE store_trial_batches ADD COLUMN IF NOT EXISTS paused boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS store_file_manifest (
 storage_key text PRIMARY KEY,sha256 text NOT NULL,size_bytes bigint NOT NULL,
 kind text NOT NULL CHECK(kind IN ('reference','candidate','evidence')),
 build_id uuid REFERENCES store_build_runs(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS store_build_active_draft ON store_build_runs(draft_id) WHERE status NOT IN ('ready','blocked','failed');
CREATE TABLE IF NOT EXISTS store_build_steps (
 id uuid PRIMARY KEY, build_id uuid NOT NULL REFERENCES store_build_runs(id),
 kind text NOT NULL CHECK(kind IN ('build','review','repair')), revision int NOT NULL,
 request_key text NOT NULL UNIQUE, request_body jsonb NOT NULL, previous_session text,
 gateway_session text, state text NOT NULL DEFAULT 'pending', result jsonb,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(build_id,kind,revision)
);
ALTER TABLE store_build_steps ADD COLUMN IF NOT EXISTS resume_count int NOT NULL DEFAULT 0;
ALTER TABLE store_build_steps ADD COLUMN IF NOT EXISTS resume_epoch int NOT NULL DEFAULT 0;
ALTER TABLE store_build_steps ADD COLUMN IF NOT EXISTS retry_after timestamptz;
CREATE TABLE IF NOT EXISTS store_build_operations (
 id uuid PRIMARY KEY, build_id uuid NOT NULL REFERENCES store_build_runs(id),
 operation_key text NOT NULL, tool text NOT NULL, arguments jsonb NOT NULL,
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','pending','complete','uncertain','failed')),
 reserved_usd numeric NOT NULL CHECK(reserved_usd>=0), cost_usd numeric, provider_id text,
 result jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(build_id,operation_key)
);
CREATE TABLE IF NOT EXISTS store_launches (
 build_id uuid PRIMARY KEY REFERENCES store_build_runs(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'searching', domain text UNIQUE, contact_email text UNIQUE,
 quote_id uuid, approved_at timestamptz, approved_by text, purchase_started_at timestamptz,
 purchased_at timestamptz, zone_id text, resend_domain_id text, edge_ready boolean NOT NULL DEFAULT false,
 mail_ready boolean NOT NULL DEFAULT false,tls_ready boolean NOT NULL DEFAULT false,
 error text,next_attempt_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS store_domain_quotes (
 id uuid PRIMARY KEY,build_id uuid NOT NULL REFERENCES store_launches(build_id) ON DELETE CASCADE,
 domain text NOT NULL,amount integer NOT NULL CHECK(amount>0),renewal_amount integer NOT NULL CHECK(renewal_amount>=0),
 currency text NOT NULL,years integer NOT NULL CHECK(years=1),expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_domain_quotes_build ON store_domain_quotes(build_id);
CREATE TABLE IF NOT EXISTS store_inbox_messages (
 id uuid PRIMARY KEY,build_id uuid NOT NULL REFERENCES store_launches(build_id),
 direction text NOT NULL CHECK(direction IN ('in','out')),provider_id text UNIQUE,message_id text,
 reply_to_id uuid REFERENCES store_inbox_messages(id),sender text NOT NULL,recipient text NOT NULL,
 subject text NOT NULL,body text NOT NULL DEFAULT '',attachments jsonb NOT NULL DEFAULT '[]',
 state text NOT NULL DEFAULT 'received',request_id uuid UNIQUE,error text,read_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_inbox_build_time ON store_inbox_messages(build_id,created_at DESC);
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS verified_order_id uuid;
CREATE TABLE IF NOT EXISTS store_merchant_profile (
 id text PRIMARY KEY CHECK(id='default'),profile jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE store_launches ADD COLUMN IF NOT EXISTS merchant jsonb;
-- Automatyczne odnowienie kupionej domeny po publikacji sklepu: kiedy potwierdzone i ostatnia próba.
ALTER TABLE store_launches ADD COLUMN IF NOT EXISTS auto_renew_at timestamptz;
ALTER TABLE store_launches ADD COLUMN IF NOT EXISTS auto_renew_attempt_at timestamptz;
ALTER TABLE store_build_steps ADD COLUMN IF NOT EXISTS resource_resume_count integer NOT NULL DEFAULT 0;
-- Kroki w środowisku wykonawczym: srodowisko ustala się przy kolejkowaniu kroku (stare kroki dokańcza bramka),
-- gateway_session to wtedy session_id, a srodowisko_run pierwszy przebieg kroku — korzeń łańcucha automatycznych wznowień.
ALTER TABLE store_build_steps ADD COLUMN IF NOT EXISTS srodowisko boolean NOT NULL DEFAULT false;
ALTER TABLE store_build_steps ADD COLUMN IF NOT EXISTS srodowisko_run text;
-- Pełny sklep: publikacja live dopiero po „Opublikuj” zalogowanego użytkownika panelu
-- (awaiting_publish); oferta i cena liczone przez serwer (offer), sprawdzenia paczki przed odbiorem (server_checks),
-- oczekiwanie bramki publikacji z limitem czasu (wait_key/wait_since), nagłówki odebranych maili dla odbioru.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='store_build_runs'::regclass AND conname='store_build_runs_status_check' AND pg_get_constraintdef(oid) NOT LIKE '%awaiting_publish%') THEN
  ALTER TABLE store_build_runs DROP CONSTRAINT store_build_runs_status_check;
  ALTER TABLE store_build_runs ADD CONSTRAINT store_build_runs_status_check CHECK(status IN ('queued','building','reviewing','repairing','awaiting_publish','publishing','ready','blocked','failed'));
 END IF;
END $$;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS offer jsonb;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS server_checks jsonb;
-- Termin dostawy przypięty do wersji sklepu: hash paczki → {max_days,text,basis}, z którym kandydat przeszedł
-- sprawdzenia serwera i odbiór. Publikacja i kasa (migawka w zamówieniu) czytają termin tej wersji, którą widzi kupujący — nie
-- bieżącej oferty, która w trakcie nieodebranej edycji może mieć już nowy termin. Zostają wpisy wersji opublikowanej i ostatniego kandydata.
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS delivery_promises jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS publish_approved_at timestamptz;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS publish_approved_by text;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS wait_key text;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS wait_since timestamptz;
-- Kolejność zmieniamy tylko dla nowych budów i tych, które jeszcze nie zleciły pierwszego kroku.
-- Trwające/zakończone sesje oraz zatwierdzony zakup domeny zachowują dotychczasowy kontrakt.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='store_build_runs' AND column_name='sale_stage') THEN
  ALTER TABLE store_build_runs ADD COLUMN sale_stage text NOT NULL DEFAULT 'design' CHECK(sale_stage IN ('design','setup','sale'));
  UPDATE store_build_runs r SET sale_stage='sale' WHERE r.build_mode='full' AND
   (r.status<>'queued' OR r.commerce IS NOT NULL OR EXISTS(SELECT 1 FROM store_build_steps s WHERE s.build_id=r.id)
    OR EXISTS(SELECT 1 FROM store_launches l WHERE l.build_id=r.id AND (l.approved_at IS NOT NULL OR l.purchase_started_at IS NOT NULL)));
  UPDATE store_build_runs SET error=NULL WHERE build_mode='full' AND sale_stage='design' AND status='queued';
 END IF;
END $$;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS design_hash text;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS design_report jsonb;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS design_completed_at timestamptz;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS sale_revision int NOT NULL DEFAULT 0;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS working_hash text;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS working_updated_at timestamptz;
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS headers jsonb NOT NULL DEFAULT '{}';
-- Wersja HTML przychodzącej wiadomości: Poczta pokazuje mail tak, jak widzi go klient, nie tylko tekst.
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS html text;

-- Produkty dodane ręcznie: bez reklamy źródłowej, więc bez liczby dni emisji;
-- ujemny ad_id z własnej sekwencji nie koliduje z identyfikatorami GetHookd.
ALTER TABLE ai_product_search_results ALTER COLUMN days_active DROP NOT NULL;
CREATE SEQUENCE IF NOT EXISTS manual_product_seq;

-- Etap 2 kreacji „Stwórz własne kreacje” (generator z głównego panelu). Pomysły, kreacje z wersjami,
-- zasady sceny produktu i fakty o produkcie spisane ze zdjęcia. Płatne operacje idą przez sesje etapu
-- „own” i dziennik app_calls; tu leży tylko stan, który operatorka widzi i zmienia.
-- job_key + session_id: wznowienie tej samej sesji nie dubluje pomysłów ani kreacji.
CREATE TABLE IF NOT EXISTS own_concepts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 session_id uuid REFERENCES app_sessions(id), job_key text, numer int NOT NULL,
 source text NOT NULL CHECK(source IN ('research','pattern','idea','format','variation','upload')),
 typ text, format_id text, angle text NOT NULL DEFAULT '', slogan text NOT NULL DEFAULT '', copy_pl jsonb NOT NULL DEFAULT '{}',
 image_prompt text NOT NULL DEFAULT '', produkcja text, pattern_asset_id uuid, pattern_ad_id text, parent_creative_id uuid,
 aspect text NOT NULL DEFAULT '4:5', warning text, excluded boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(product_id,numer)
);
CREATE UNIQUE INDEX IF NOT EXISTS own_concepts_job ON own_concepts(session_id,job_key) WHERE job_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS own_creatives (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 concept_id uuid NOT NULL REFERENCES own_concepts(id), session_id uuid REFERENCES app_sessions(id), job_key text, numer int NOT NULL, wariant int,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','rendering','done','error')),
 asset_id uuid, versions jsonb NOT NULL DEFAULT '[]', review jsonb, uwagi text, error text,
 for_ads boolean NOT NULL DEFAULT false, rules_result jsonb, meta_text jsonb,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(product_id,numer)
);
CREATE UNIQUE INDEX IF NOT EXISTS own_creatives_job ON own_creatives(session_id,job_key) WHERE job_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS own_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 numer int NOT NULL, tresc text NOT NULL, kiedy text NOT NULL DEFAULT '', aktywna boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(product_id,numer)
);
CREATE TABLE IF NOT EXISTS own_product_facts (
 product_id uuid PRIMARY KEY REFERENCES ai_product_search_results(id), photo_asset_id uuid, wyglad text, uzycie text,
 uzycie_manual boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now()
);

-- Etap 2 w pełnym zakresie głównego panelu: serie kreacji, KPI z wynikami reklam,
-- scenariusze wideo i plany karuzel, przerwanie renderu, wybór zdjęcia produktu, ustawienia kreacji.
-- Wyniki reklam wpisuje operatorka: panel ai nie ma dostępu do wymiany Meta.
CREATE TABLE IF NOT EXISTS own_series (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 session_id uuid REFERENCES app_sessions(id), numer int NOT NULL,
 tryb text NOT NULL CHECK(tryb IN ('odwzorowanie','wariacje','nowe')), medium text NOT NULL DEFAULT 'obraz' CHECK(medium IN ('obraz','wideo','karuzela')),
 cel text NOT NULL DEFAULT '', format_id text, parent_creative_id uuid, dowody jsonb NOT NULL DEFAULT '[]',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(product_id,numer)
);
CREATE UNIQUE INDEX IF NOT EXISTS own_series_session ON own_series(session_id) WHERE session_id IS NOT NULL;
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS seria_id uuid REFERENCES own_series(id);
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS medium text NOT NULL DEFAULT 'obraz';
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS format_uzasadnienie jsonb;
ALTER TABLE own_creatives ADD COLUMN IF NOT EXISTS cancel_requested boolean NOT NULL DEFAULT false;
ALTER TABLE own_product_facts ADD COLUMN IF NOT EXISTS photo_manual boolean NOT NULL DEFAULT false;
ALTER TABLE own_product_facts ADD COLUMN IF NOT EXISTS source_key text;
ALTER TABLE own_product_facts ADD COLUMN IF NOT EXISTS source_basis jsonb;
-- A resumed paid session keeps the same product description used by its brief and renderer.
CREATE TABLE IF NOT EXISTS own_session_facts (
 session_id uuid PRIMARY KEY REFERENCES app_sessions(id),
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id), facts jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- Kolory produktu: warianty tej samej oferty AliExpress, które różnią się tylko kolorem,
-- wybrane w zakładce AliExpress. Brak wiersza = propozycja serwera (backend/product-colors.ts). Wybór dotyczy jednej
-- oferty i jednego głównego SKU; po zmianie oferty albo SKU wraca propozycja.
CREATE TABLE IF NOT EXISTS product_color_choices (
 product_id uuid PRIMARY KEY REFERENCES ai_product_search_results(id),
 offer_product_id text NOT NULL, main_sku_id text NOT NULL, sku_ids jsonb NOT NULL DEFAULT '[]',
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS own_kpi (
 product_id uuid PRIMARY KEY REFERENCES ai_product_search_results(id), max_cpa numeric, min_roas numeric,
 min_zakupy int NOT NULL DEFAULT 5, min_dni int NOT NULL DEFAULT 3, waluta text NOT NULL DEFAULT 'PLN', zapas int NOT NULL DEFAULT 5,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS own_results (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 creative_id uuid NOT NULL REFERENCES own_creatives(id), nazwa text NOT NULL DEFAULT '', okno_od date NOT NULL, okno_do date NOT NULL,
 waluta text NOT NULL, wydatek numeric, zakupy numeric, przychod numeric, dni int,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS own_results_product ON own_results(product_id);
-- Liczba automatycznych wznowień sesji (auto-recovery.ts); najwyżej 3 na sesję.
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS auto_retries int NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS own_settings (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

-- Biblioteka inspiracji: najskuteczniejsze zdjęciowe reklamy różnych
-- marek z niszy produktu (GetHookd, najwyżej 2 na markę). Wspólna dla niszy, więc drugi produkt
-- dla zwierząt korzysta z tej samej. Obraz to materiał do wewnętrznej analizy: kreacja bierze z niego
-- tylko układ. asset_id wskazuje kopię zapisaną przy pobieraniu (w produkcie, który ją pobrał).
CREATE TABLE IF NOT EXISTS own_inspirations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), niche_key text NOT NULL, niche_name text NOT NULL DEFAULT '',
 ad_id text NOT NULL, brand_name text NOT NULL DEFAULT '', title text, body text, media_url text NOT NULL, share_url text,
 performance_score numeric, score_title text, days_active int, asset_id uuid REFERENCES app_assets(id),
 excluded boolean NOT NULL DEFAULT false, session_id uuid REFERENCES app_sessions(id),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(niche_key,ad_id)
);
ALTER TABLE own_product_facts ADD COLUMN IF NOT EXISTS niche_key text;
ALTER TABLE own_product_facts ADD COLUMN IF NOT EXISTS niche_name text;
ALTER TABLE own_product_facts ADD COLUMN IF NOT EXISTS niche_queries jsonb;
-- Skąd wygląd kreacji: wzór układu (lib:<id inspiracji> albo ad:<id reklamy marki źródłowej>) albo styl.
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS inspiration_ref text;
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS visual_style text;
-- Test nagłówka „zimnym czytelnikiem” (czy z samych napisów wiadomo, o co chodzi).
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS naglowek_test jsonb;

-- Full-film copy agent; provider operations use the existing app_calls ledger.
CREATE TABLE IF NOT EXISTS ad_copy_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid NOT NULL REFERENCES app_sessions(id),
 source_ad_id text NOT NULL, source_asset_id uuid NOT NULL REFERENCES app_assets(id),
 context jsonb NOT NULL, source_probe jsonb NOT NULL,
 output_asset_id uuid REFERENCES app_assets(id), manifest jsonb, blocker text,
 status text NOT NULL DEFAULT 'producing' CHECK(status IN ('producing','produced','reviewed','blocked')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(session_id,source_ad_id)
);

-- Each corrected film keeps the previous immutable MP4 and provider receipts.
ALTER TABLE ad_copy_jobs ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 1);
ALTER TABLE ad_copy_jobs ADD COLUMN IF NOT EXISTS parent_job_id uuid REFERENCES ad_copy_jobs(id);
ALTER TABLE ad_copy_jobs DROP CONSTRAINT IF EXISTS ad_copy_jobs_session_id_source_ad_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS ad_copy_jobs_revision_key ON ad_copy_jobs(session_id,source_ad_id,revision);
-- Angle sprzedażowe do wyboru przed generowaniem: ból klienta + co mu dajemy.
CREATE TABLE IF NOT EXISTS own_angles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 session_id uuid, numer int NOT NULL, nazwa text NOT NULL, bol text NOT NULL, obietnica text NOT NULL,
 hook text NOT NULL DEFAULT '', dla_kogo text NOT NULL DEFAULT '', excluded boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(product_id,numer)
);
-- Angle z obietnicą z opinii klientów — operatorka decyduje, czy go użyć.
ALTER TABLE own_angles ADD COLUMN IF NOT EXISTS z_opinii boolean NOT NULL DEFAULT false;
-- Usunięte przez operatorkę z powodem — powód idzie do kolejnych propozycji.
ALTER TABLE own_angles ADD COLUMN IF NOT EXISTS excluded_reason text;
ALTER TABLE own_angles ADD COLUMN IF NOT EXISTS excluded_at timestamptz;


-- Brief is shared by all ads for an exact supplier/research revision; raw research stays outside writing/rendering.
CREATE TABLE IF NOT EXISTS own_ad_briefs (
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id), source_key text NOT NULL,
 session_id uuid REFERENCES app_sessions(id), brief jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(product_id,source_key)
);
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS brief_key text;
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS editorial jsonb;
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS visible_text jsonb;

-- Copies automatically await upstream refill without occupying a worker.
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS provider_retry_at timestamptz;
-- Etap jako sesja agenta: wynik oddany narzędziem finish.
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS agent_result jsonb;
-- Jedna polityka automatycznego wznawiania (auto-recovery.ts): termin następnej próby i ocena ostatniej porażki
-- w wierszu sesji, żeby restart aplikacji nie gubił harmonogramu. auto_retries liczy próby automatyczne (najwyżej 3).
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS next_auto_retry_at timestamptz;
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS auto_recovery jsonb;
CREATE INDEX IF NOT EXISTS app_sessions_next_auto_retry ON app_sessions(next_auto_retry_at) WHERE next_auto_retry_at IS NOT NULL;
-- Limit GetHookd na etap: 5 kredytów (jednostki = setne kredytu).
ALTER TABLE app_sessions ALTER COLUMN budget_gethookd_units SET DEFAULT 500;

-- Odpięcie dawnej bramki floty. Jednorazowo i idempotentnie
-- (schemat biegnie przy każdym starcie, ale każdy wiersz pasuje tylko raz):
-- 1) Nierozliczone tury zlecone dawnej bramce (bez runtime=srodowisko): bramki już nie odpytujemy, więc wynik i koszt
--    zostają nieznane, a tura ma status failed. Wznowienie etapu porzuca znane porażki tur i wykonuje je od nowa w środowisku.
WITH legacy AS (
 UPDATE app_calls SET status='failed',cost_usd=NULL,finished_at=COALESCE(finished_at,now()),
  error='Krok zlecono dawnej bramce floty, która została odpięta; jego wyniku i kosztu nie da się już odebrać.',
  provider_checkpoint=COALESCE(provider_checkpoint,'{}'::jsonb)||'{"legacy_gateway":true}'::jsonb
 WHERE status IN ('reserved','uncertain') AND tool IN ('research_step','research_deep','brand_step','copy_video_step','copy_video_review','stage_agent')
  AND COALESCE(provider_checkpoint->>'runtime','')<>'srodowisko' AND (provider_checkpoint ? 'sesja' OR provider_checkpoint ? 'submission_key')
 RETURNING session_id)
UPDATE app_sessions SET unknown_cost=true WHERE id IN (SELECT session_id FROM legacy);
-- 2) Nieprzetworzone kroki sklepu dawnej bramki (srodowisko=false): failed z oznaczeniem legacy_gateway (poprzedni stan
--    w legacy_state). Budowa z takim bieżącym krokiem stoi jako blocked z wyjaśnieniem; ponowne uruchomienie zaczyna krok
--    od nowa jako nową sesję środowiska (store-runtime.ts: restartLegacyStep).
WITH legacy AS (
 UPDATE store_build_steps SET state='failed',retry_after=NULL,updated_at=now(),
  result=COALESCE(result,'{}'::jsonb)||jsonb_build_object('legacy_gateway',true,'legacy_state',state)
 WHERE NOT srodowisko AND state<>'processed' AND NOT COALESCE(result ? 'legacy_gateway',false)
 RETURNING build_id,revision)
UPDATE store_build_runs r SET status=CASE WHEN r.status IN ('queued','building','reviewing','repairing') THEN 'blocked' ELSE r.status END,
 error='Krok zlecono dawnej bramce floty, która została odpięta; jego wyniku nie da się już odebrać. Uruchom budowę ponownie — krok zacznie się od nowa w środowisku wykonawczym.'||COALESCE(' Wcześniej: '||r.error,''),
 updated_at=now()
FROM (SELECT DISTINCT build_id,revision FROM legacy) l WHERE l.build_id=r.id AND l.revision=r.revision AND r.status NOT IN ('ready','failed');

-- ═══ Sprzedaż (commerce) przeniesiona z poprzedniej wersji backendu ═══
-- Końcowy stan tabel i procedur płatności/realizacji starej apki (ai_dropshipping), bez RLS i grantów Supabase.
-- products→commerce_products, my_brands→commerce_brands z tymi samymi UUID (zamówienia i sklepy wskazują je wprost).
-- Procedury trzymają search_path='' jak w oryginale: obca funkcja w schemacie nie podmieni nazw w przelewie pieniędzy.
CREATE TABLE IF NOT EXISTS commerce_brands (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 name text NOT NULL,logo_url text,palette jsonb
);
CREATE TABLE IF NOT EXISTS commerce_products (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 name text NOT NULL,ad_name text,thumbnail_url text,status text NOT NULL DEFAULT 'Odkryty',
 price numeric,price_currency text NOT NULL DEFAULT 'PLN',cogs numeric,cogs_currency text NOT NULL DEFAULT 'PLN',
 supplier text,country text,my_brand_id uuid REFERENCES commerce_brands(id) ON DELETE SET NULL,notes text
);
CREATE INDEX IF NOT EXISTS commerce_products_my_brand_id_idx ON commerce_products(my_brand_id);
-- Kolumny sklepu potrzebne sprzedaży; treści dawnego generatora (content, analysis, stage) zostają w archiwum starej bazy.
CREATE TABLE IF NOT EXISTS stores (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 product_id uuid REFERENCES commerce_products(id) ON DELETE CASCADE,my_brand_id uuid REFERENCES commerce_brands(id) ON DELETE SET NULL,
 template_id text,mode text NOT NULL DEFAULT 'showcase',status text NOT NULL DEFAULT 'idle',brief jsonb,
 content_url text,preview_url text,live_url text,
 origin text NOT NULL DEFAULT 'generated' CHECK(origin IN ('generated','manual')),
 fulfillment_mode text NOT NULL DEFAULT 'auto' CHECK(fulfillment_mode IN ('auto','manual')),
 manual_shipping_amount integer NOT NULL DEFAULT 0 CHECK(manual_shipping_amount>=0),
 shipping_cost_source text NOT NULL DEFAULT 'fixed' CHECK(shipping_cost_source IN ('quote','fixed')),
 meta_konto_id uuid,meta_piksel_id text,
 payment_mode text NOT NULL DEFAULT 'live' CHECK(payment_mode IN ('live','test')),
 autonomous_offer jsonb,autonomous_build_id uuid,contact_email text,mail_domain_verified boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS stores_product_id_idx ON stores(product_id);
CREATE TABLE IF NOT EXISTS autonomous_product_map (
 source text NOT NULL CHECK(source IN ('ai','main')),source_product_id uuid NOT NULL,
 product_id uuid NOT NULL REFERENCES commerce_products(id),PRIMARY KEY(source,source_product_id)
);
CREATE TABLE IF NOT EXISTS autonomous_store_builds (
 build_id uuid PRIMARY KEY,source text NOT NULL CHECK(source IN ('ai','main')),source_product_id uuid NOT NULL,
 product_id uuid NOT NULL REFERENCES commerce_products(id),test_store_id uuid NOT NULL REFERENCES stores(id),live_store_id uuid NOT NULL REFERENCES stores(id),
 offer jsonb,candidate_url text,live_url text,accepted_hash text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),contact_email text,domain text
);
CREATE TABLE IF NOT EXISTS store_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,product_id uuid NOT NULL REFERENCES commerce_products(id) ON DELETE RESTRICT,
 quantity integer NOT NULL DEFAULT 1 CONSTRAINT store_orders_quantity_check CHECK(quantity>0),
 status text NOT NULL DEFAULT 'checkout_pending',currency text NOT NULL,
 unit_amount integer NOT NULL CONSTRAINT store_orders_unit_amount_check CHECK(unit_amount>=0),
 total_amount integer NOT NULL CONSTRAINT store_orders_total_amount_check CHECK(total_amount>=0),
 customer_email text,customer_name text,customer_phone text,shipping_address jsonb,
 source_preference text NOT NULL DEFAULT 'ALLOW_BACKUP',source_id bigint,logistics_service_name text,
 stripe_checkout_session_id text UNIQUE,stripe_payment_intent_id text,aliexpress_order_id text,
 bff_request jsonb,bff_response jsonb,last_error text,metadata jsonb NOT NULL DEFAULT '{}',
 paid_at timestamptz,fulfilled_at timestamptz,aliexpress_status text,aliexpress_status_updated_at timestamptz,aliexpress_raw_status jsonb,
 tracking_number text,tracking_status text,tracking_updated_at timestamptz,aliexpress_raw_tracking jsonb,
 last_aliexpress_sync_at timestamptz,next_aliexpress_sync_at timestamptz,aliexpress_sync_error text,
 checkout_idempotency_key text UNIQUE,checkout_request_fingerprint text,stripe_checkout_url text,
 product_cost_amount integer NOT NULL DEFAULT 0,shipping_cost_amount integer NOT NULL DEFAULT 0,minimum_charge_amount integer NOT NULL DEFAULT 0,
 cost_breakdown jsonb NOT NULL DEFAULT '{}',confirmation_email_sent_at timestamptz,tracking_email_sent_at timestamptz,last_email_error text,
 financial_hold boolean NOT NULL DEFAULT true,checkout_checked_at timestamptz NOT NULL DEFAULT '-infinity',
 CONSTRAINT store_orders_cost_amounts_check CHECK(product_cost_amount>=0 AND shipping_cost_amount>=0 AND minimum_charge_amount=product_cost_amount+shipping_cost_amount),
 CONSTRAINT store_orders_total_covers_cost_check CHECK(total_amount>=minimum_charge_amount)
);
CREATE INDEX IF NOT EXISTS idx_store_orders_pending_confirmation_email ON store_orders(paid_at) WHERE confirmation_email_sent_at IS NULL AND customer_email IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_store_orders_pending_tracking_email ON store_orders(tracking_updated_at) WHERE tracking_email_sent_at IS NULL AND tracking_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_orders_aliexpress_status_idx ON store_orders(aliexpress_status,aliexpress_status_updated_at DESC);
CREATE INDEX IF NOT EXISTS store_orders_aliexpress_sync_due_idx ON store_orders(next_aliexpress_sync_at,last_aliexpress_sync_at) WHERE aliexpress_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_orders_checkout_reconciliation_idx ON store_orders(checkout_checked_at,id) WHERE status IN ('checkout_pending','checkout_created') AND paid_at IS NULL AND stripe_checkout_session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_orders_payment_intent_idx ON store_orders(stripe_payment_intent_id);
CREATE INDEX IF NOT EXISTS store_orders_product_created_idx ON store_orders(product_id,created_at DESC);
CREATE INDEX IF NOT EXISTS store_orders_status_idx ON store_orders(status,created_at DESC);
CREATE INDEX IF NOT EXISTS store_orders_store_created_idx ON store_orders(store_id,created_at DESC);
CREATE TABLE IF NOT EXISTS store_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,provider text NOT NULL DEFAULT 'stripe',
 provider_session_id text NOT NULL,provider_payment_intent_id text,status text NOT NULL,
 amount integer NOT NULL CONSTRAINT store_payments_amount_check CHECK(amount>=0),currency text NOT NULL,raw_event jsonb
);
-- Tryb płatności z podpisanego zdarzenia Stripe ({event,retrieved_session}), a w zapasie z sesji i prefiksu cs_live_/cs_test_.
-- Brak dowodu = NULL, a NULL nigdy nie kupuje u dostawcy.
ALTER TABLE store_payments ADD COLUMN IF NOT EXISTS livemode boolean GENERATED ALWAYS AS (CASE
 WHEN jsonb_typeof(raw_event#>'{event,livemode}')='boolean' THEN (raw_event#>>'{event,livemode}')::boolean
 WHEN jsonb_typeof(raw_event#>'{retrieved_session,livemode}')='boolean' THEN (raw_event#>>'{retrieved_session,livemode}')::boolean
 WHEN provider_session_id LIKE 'cs\_live\_%' THEN true WHEN provider_session_id LIKE 'cs\_test\_%' THEN false END) STORED;
CREATE INDEX IF NOT EXISTS store_payments_order_idx ON store_payments(store_order_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS store_payments_provider_session_uidx ON store_payments(provider,provider_session_id);
CREATE TABLE IF NOT EXISTS store_payment_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),provider text NOT NULL DEFAULT 'stripe',
 provider_event_id text NOT NULL,event_type text NOT NULL,processed boolean NOT NULL DEFAULT false,payload jsonb NOT NULL,error_message text,
 attempt_count integer NOT NULL DEFAULT 0,processing_token uuid,processing_started_at timestamptz,processed_at timestamptz,last_attempt_at timestamptz,
 next_retry_at timestamptz,max_attempts integer NOT NULL DEFAULT 12 CONSTRAINT store_payment_events_max_attempts_check CHECK(max_attempts>0),
 dead_lettered_at timestamptz,processing_result jsonb
);
CREATE INDEX IF NOT EXISTS store_payment_events_processing_idx ON store_payment_events(processed,processing_started_at,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS store_payment_events_provider_event_uidx ON store_payment_events(provider,provider_event_id);
CREATE INDEX IF NOT EXISTS store_payment_events_recovery_idx ON store_payment_events(next_retry_at,processing_started_at,created_at) WHERE processed=false AND dead_lettered_at IS NULL;
CREATE INDEX IF NOT EXISTS store_payment_events_type_idx ON store_payment_events(event_type,created_at DESC);
-- Zdarzenie checkoutu przypięte do zamówienia przy przetwarzaniu (commerce_status nie miał
-- wyniku webhooka zamówienia, więc order_webhook nie miał dowodu). Także nieudane i czekające próby, nie tylko przyjęta płatność.
ALTER TABLE store_payment_events ADD COLUMN IF NOT EXISTS store_order_id uuid REFERENCES store_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS store_payment_events_order_idx ON store_payment_events(store_order_id,created_at) WHERE store_order_id IS NOT NULL;
-- Dziennik każdej dostawy z poprawnym podpisem; raw_payload to dokładne bajty użyte do weryfikacji (zawiera dane klienta).
CREATE TABLE IF NOT EXISTS stripe_webhook_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),provider text NOT NULL DEFAULT 'stripe' CHECK(provider='stripe'),
 provider_event_id text,event_type text,correlation_id text NOT NULL CHECK(length(correlation_id)>=8 AND length(correlation_id)<=128),
 signature_timestamp bigint NOT NULL,payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[0-9a-f]{64}$'),raw_payload text NOT NULL,parsed_payload jsonb,
 request_metadata jsonb NOT NULL DEFAULT '{}',
 delivery_status text NOT NULL DEFAULT 'received' CHECK(delivery_status IN ('received','invalid_payload','duplicate','in_progress','dead_letter','demo_relayed','processed','failed')),
 response_status integer CHECK(response_status IS NULL OR (response_status>=100 AND response_status<=599)),
 result_payload jsonb,error_code text,error_message text,received_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stripe_webhook_deliveries_correlation_idx ON stripe_webhook_deliveries(correlation_id);
CREATE INDEX IF NOT EXISTS stripe_webhook_deliveries_event_idx ON stripe_webhook_deliveries(provider_event_id,received_at DESC);
CREATE INDEX IF NOT EXISTS stripe_webhook_deliveries_status_idx ON stripe_webhook_deliveries(delivery_status,received_at DESC);
CREATE TABLE IF NOT EXISTS store_fulfillment_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,status text NOT NULL DEFAULT 'queued',attempt_count integer NOT NULL DEFAULT 0,
 request_payload jsonb,response_payload jsonb,error_message text,next_retry_at timestamptz,event_type text NOT NULL DEFAULT 'ALIEXPRESS_ORDER_REQUESTED',
 processing_token uuid,processing_started_at timestamptz,processed_at timestamptz,last_attempt_at timestamptz,
 max_attempts integer NOT NULL DEFAULT 12 CONSTRAINT store_fulfillment_jobs_max_attempts_check CHECK(max_attempts>0),
 correction_count integer NOT NULL DEFAULT 0,last_corrected_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS store_fulfillment_jobs_order_uidx ON store_fulfillment_jobs(store_order_id);
CREATE INDEX IF NOT EXISTS store_fulfillment_jobs_outbox_claim_idx ON store_fulfillment_jobs(status,next_retry_at,processing_started_at,created_at) WHERE status IN ('pending','retry','processing');
CREATE INDEX IF NOT EXISTS store_fulfillment_jobs_status_idx ON store_fulfillment_jobs(status,next_retry_at,created_at);
-- Ponowne zamówienie u dostawcy: AliExpress zamknął zamówienie, bo nie zapłaciliśmy w dobę
-- (PAYMENT_TIMEOUT_BUYER) — system zamawia od nowa zamiast zwracać klientowi pieniądze (supplier-reorder.ts). Runda 2+ ma własny
-- klucz idempotencji i externalOrderId: BFF i exchange na ten sam odpowiadają zamkniętym zamówieniem.
ALTER TABLE store_fulfillment_jobs ADD COLUMN IF NOT EXISTS supplier_round integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS store_supplier_reorders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
 fulfillment_job_id uuid NOT NULL REFERENCES store_fulfillment_jobs(id) ON DELETE CASCADE,round integer NOT NULL,
 previous_aliexpress_order_id text NOT NULL,previous_aliexpress_status text,previous_raw_status jsonb,reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(store_order_id,round)
);
CREATE TABLE IF NOT EXISTS store_fulfillment_corrections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fulfillment_job_id uuid NOT NULL REFERENCES store_fulfillment_jobs(id) ON DELETE CASCADE,
 store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,previous_job_status text NOT NULL,previous_address jsonb,
 corrected_address jsonb NOT NULL,previous_error_message text,previous_response_payload jsonb,corrected_by uuid,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_fulfillment_corrections_job_created_idx ON store_fulfillment_corrections(fulfillment_job_id,created_at DESC);
CREATE TABLE IF NOT EXISTS store_fulfillment_reconciliations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),fulfillment_job_id uuid NOT NULL REFERENCES store_fulfillment_jobs(id) ON DELETE CASCADE,
 store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,aliexpress_order_id text NOT NULL,previous_job_status text NOT NULL,
 previous_error_message text,previous_response_payload jsonb,operator_note text NOT NULL,reconciled_by uuid,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_fulfillment_reconciliations_order_idx ON store_fulfillment_reconciliations(store_order_id,created_at DESC);
CREATE TABLE IF NOT EXISTS store_financial_state (
 payment_id uuid PRIMARY KEY REFERENCES store_payments(id),lease_token uuid,lease_until timestamptz,checked_at timestamptz,
 next_sync_at timestamptz NOT NULL DEFAULT now(),last_error text,state jsonb,pending_triggers jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS store_financial_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,payment_id uuid NOT NULL REFERENCES store_payments(id),
 recorded_at timestamptz NOT NULL DEFAULT now(),event_id text,state jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS store_financial_adjustments (
 id text PRIMARY KEY,payment_id uuid NOT NULL REFERENCES store_payments(id),kind text NOT NULL CHECK(kind IN ('refund','dispute')),
 status text NOT NULL,amount bigint NOT NULL CHECK(amount>=0),currency text NOT NULL CHECK(currency ~ '^[a-z]{3}$'),
 created_at timestamptz NOT NULL,payload jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS store_stripe_balance_entries (
 id text PRIMARY KEY,payment_id uuid NOT NULL REFERENCES store_payments(id),amount bigint NOT NULL,fee bigint NOT NULL,net bigint NOT NULL,
 currency text NOT NULL CHECK(currency ~ '^[a-z]{3}$'),status text NOT NULL,created_at timestamptz NOT NULL,payload jsonb NOT NULL,
 CONSTRAINT store_stripe_balance_entries_check CHECK(net=amount-fee)
);
CREATE TABLE IF NOT EXISTS store_order_email_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('confirmation','tracking')),
 status text NOT NULL DEFAULT 'prepared' CHECK(status IN ('prepared','sending','retry','sent','uncertain')),
 payload jsonb NOT NULL,recipient_email text NOT NULL,tracking_number text,provider_message_id text,first_attempt_at timestamptz,
 lease_token uuid,lease_until timestamptz,next_retry_at timestamptz,attempt_count integer NOT NULL DEFAULT 0,last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz,
 provider_last_event text,verified_at timestamptz,UNIQUE(store_order_id,kind)
);
CREATE INDEX IF NOT EXISTS store_order_email_delivery_retry_idx ON store_order_email_deliveries(status,next_retry_at);
CREATE UNIQUE INDEX IF NOT EXISTS store_order_email_provider_receipt_unique ON store_order_email_deliveries(provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS store_order_email_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
 delivery_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('confirmation','tracking')),
 decision text NOT NULL CHECK(decision IN ('verified_receipt','confirmed_not_sent')),provider_message_id text,
 previous_status text NOT NULL,note text,correlation_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS store_order_status_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),
 store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,provider text NOT NULL DEFAULT 'aliexpress',
 status text NOT NULL,status_at timestamptz NOT NULL DEFAULT now(),raw_payload jsonb
);
CREATE INDEX IF NOT EXISTS store_order_status_history_order_idx ON store_order_status_history(store_order_id,status_at DESC);
CREATE TABLE IF NOT EXISTS store_order_tracking_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),
 store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,provider text NOT NULL DEFAULT 'aliexpress',
 tracking_number text,status_description text,event_at timestamptz NOT NULL DEFAULT now(),raw_payload jsonb
);
CREATE INDEX IF NOT EXISTS store_order_tracking_events_order_idx ON store_order_tracking_events(store_order_id,event_at DESC);
-- Przebiegi synchronizacji z dostawcą: tylko te, które coś zrobiły (dawny cron zapisywał wiersz co minutę, także pusty).
CREATE TABLE IF NOT EXISTS store_order_sync_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz,
 source text NOT NULL DEFAULT 'manual',status text NOT NULL DEFAULT 'running',requested_limit integer,
 processed_count integer NOT NULL DEFAULT 0,success_count integer NOT NULL DEFAULT 0,failed_count integer NOT NULL DEFAULT 0,
 payload jsonb,error_message text
);
CREATE INDEX IF NOT EXISTS store_order_sync_runs_created_idx ON store_order_sync_runs(created_at DESC);
-- Płatność u dostawcy przez agenta (commerce-supplier-pay.ts): jeden przebieg = jedna sesja agenta ze zamówieniami do opłacenia
-- albo samo sprawdzenie logowania do AliExpress (orders = []).
CREATE TABLE IF NOT EXISTS supplier_pay_runs (
 id uuid PRIMARY KEY,orders jsonb NOT NULL,request jsonb NOT NULL,session_id text,run_id text,
 state text NOT NULL DEFAULT 'starting' CHECK(state IN ('starting','running','done','failed')),
 outcome text,result jsonb,error text,created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS supplier_pay_runs_created_idx ON supplier_pay_runs(created_at DESC);
-- Paragon przyjęcia wyniku zlecenia agenta (przyjecie-wyniku.ts): jeden work_result_id = jeden zapis w aplikacji,
-- w tej samej transakcji co zapis biznesowy (app_calls, supplier_pay_runs).
CREATE TABLE IF NOT EXISTS flota_przyjecia (
 work_result_id text PRIMARY KEY,praca text NOT NULL,wlasciciel text NOT NULL,cel text NOT NULL,rewizja text NOT NULL,
 ladunek_sha256 text NOT NULL CHECK(ladunek_sha256 ~ '^[0-9a-f]{64}$'),wynik text NOT NULL CHECK(wynik IN ('w_toku','przyjete','nieaktualne')),
 przyjeto_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS flota_przyjecia_cel_idx ON flota_przyjecia(cel,przyjeto_at DESC);
CREATE TABLE IF NOT EXISTS store_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),created_at timestamptz NOT NULL DEFAULT now(),
 store_id uuid REFERENCES stores(id) ON DELETE CASCADE,step text NOT NULL,level text NOT NULL DEFAULT 'info',message text,payload jsonb
);
CREATE INDEX IF NOT EXISTS store_logs_store_id_idx ON store_logs(store_id);
-- Historia cen: każda faktyczna zmiana ceny sprzedaży sklepu w danym trybie. unit_amount to cena,
-- po której sklep wtedy sprzedawał; regular_amount to przekreślona cena pokazana klientowi (NULL = bez promocji), wyliczona
-- z tej historii, nigdy z tekstu agenta. Ostatni wiersz to cena, którą pobiera checkout.
CREATE TABLE IF NOT EXISTS store_price_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
 mode text NOT NULL CHECK(mode IN ('live','test')),unit_amount integer NOT NULL CHECK(unit_amount>0),
 regular_amount integer CHECK(regular_amount IS NULL OR regular_amount>unit_amount),currency text NOT NULL CHECK(currency ~ '^[a-z]{3}$'),
 valid_from timestamptz NOT NULL DEFAULT now(),source text NOT NULL,stripe_price_id text
);
CREATE INDEX IF NOT EXISTS store_price_history_store_idx ON store_price_history(store_id,mode,valid_from DESC,id DESC);

CREATE OR REPLACE FUNCTION commerce_touch_updated_at() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
CREATE OR REPLACE TRIGGER commerce_brands_touch_updated_at BEFORE UPDATE ON commerce_brands FOR EACH ROW EXECUTE FUNCTION commerce_touch_updated_at();
CREATE OR REPLACE TRIGGER commerce_products_touch_updated_at BEFORE UPDATE ON commerce_products FOR EACH ROW EXECUTE FUNCTION commerce_touch_updated_at();
CREATE OR REPLACE TRIGGER touch_stores_updated_at BEFORE UPDATE ON stores FOR EACH ROW EXECUTE FUNCTION commerce_touch_updated_at();
CREATE OR REPLACE TRIGGER touch_store_orders_updated_at BEFORE UPDATE ON store_orders FOR EACH ROW EXECUTE FUNCTION commerce_touch_updated_at();
CREATE OR REPLACE TRIGGER touch_store_payments_updated_at BEFORE UPDATE ON store_payments FOR EACH ROW EXECUTE FUNCTION commerce_touch_updated_at();
CREATE OR REPLACE TRIGGER touch_store_fulfillment_jobs_updated_at BEFORE UPDATE ON store_fulfillment_jobs FOR EACH ROW EXECUTE FUNCTION commerce_touch_updated_at();

-- Każda potwierdzona płatność dostaje stan finansowy do uzgodnienia; wcześniejsze zdarzenia zwrotu/sporu stają się wymaganymi wyzwalaczami.
CREATE OR REPLACE FUNCTION queue_store_financial_sync() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF NEW.provider='stripe' AND NEW.status='paid' THEN
    INSERT INTO public.store_financial_state(payment_id,pending_triggers)
    SELECT NEW.id,coalesce(jsonb_agg(jsonb_build_object('id',e.payload#>>'{data,object,id}',
      'kind',CASE WHEN e.event_type LIKE 'charge.dispute.%' THEN 'dispute' ELSE 'refund' END)),'[]'::jsonb)
    FROM public.store_payment_events e WHERE NOT e.processed AND e.provider='stripe'
      AND e.payload#>>'{data,object,payment_intent}'=NEW.provider_payment_intent_id
      AND (e.event_type LIKE 'refund.%' OR e.event_type='charge.refund.updated' OR e.event_type LIKE 'charge.dispute.%')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER queue_store_financial_sync AFTER INSERT OR UPDATE ON store_payments FOR EACH ROW EXECUTE FUNCTION queue_store_financial_sync();

-- Koszyk wielu kolorów: pozycje zamówienia [{variant_sku_id,variant_name,variant_label,quantity,source_id}] — jedna
-- na kolor, każda kupowana u dostawcy z FORCE_SOURCE pod źródło swojego koloru; store_orders.quantity to suma ilości. NULL = zamówienie
-- jednej pozycji (sprzed koszyka albo produkt bez kolorów) — realizacja, maile i panel czytają je jak dotąd.
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS items jsonb;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='store_orders'::regclass AND conname='store_orders_items_check') THEN
  ALTER TABLE store_orders ADD CONSTRAINT store_orders_items_check CHECK(items IS NULL OR (jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 10));
 END IF;
END $$;
CREATE OR REPLACE FUNCTION reserve_store_checkout_v2(p_idempotency_key text, p_request_fingerprint text, p_store_id uuid, p_product_id uuid, p_quantity integer, p_currency text, p_unit_amount integer, p_total_amount integer, p_product_cost_amount integer, p_shipping_cost_amount integer, p_minimum_charge_amount integer, p_cost_breakdown jsonb, p_customer_email text, p_source_preference text, p_source_id bigint, p_logistics_service_name text, p_metadata jsonb, p_items jsonb)
RETURNS TABLE(order_id uuid, order_status text, stripe_checkout_session_id text, stripe_checkout_url text, created boolean) LANGUAGE plpgsql SET search_path TO '' AS $_$
declare
  v_order public.store_orders%rowtype;
  v_created boolean := false;
  v_items_ok boolean;
  v_items_sum numeric;
begin
  if p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,200}$' then
    raise exception using errcode = '22023', message = 'Invalid checkout Idempotency-Key';
  end if;
  if p_request_fingerprint is null or p_request_fingerprint !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid checkout request fingerprint';
  end if;
  if p_quantity < 1 or p_unit_amount < 1 or p_total_amount <> p_unit_amount * p_quantity then
    raise exception using errcode = '22023', message = 'Invalid checkout amount or quantity';
  end if;
  if p_product_cost_amount < 0 or p_shipping_cost_amount < 0 or p_minimum_charge_amount <> p_product_cost_amount + p_shipping_cost_amount then
    raise exception using errcode = '22023', message = 'Invalid checkout cost snapshot';
  end if;
  if p_total_amount < p_minimum_charge_amount then
    raise exception using errcode = '22023', message = 'Checkout amount is below fulfillment cost';
  end if;
  if p_currency is null or p_currency !~ '^[a-z]{3}$' then
    raise exception using errcode = '22023', message = 'Invalid checkout currency';
  end if;
  -- Pozycje koszyka: 1–10 kolorów, każda z ilością ≥ 1 i źródłem BFF; suma ilości = ilość zamówienia.
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 10 then
      raise exception using errcode = '22023', message = 'Invalid checkout items';
    end if;
    select bool_and(jsonb_typeof(i->'quantity') = 'number' and (i->>'quantity')::numeric >= 1
        and (i->>'quantity')::numeric = trunc((i->>'quantity')::numeric) and nullif(i->>'source_id', '') is not null),
      sum(case when jsonb_typeof(i->'quantity') = 'number' then (i->>'quantity')::numeric end)
      into v_items_ok, v_items_sum from jsonb_array_elements(p_items) i;
    if v_items_ok is not true or v_items_sum is distinct from p_quantity::numeric then
      raise exception using errcode = '22023', message = 'Checkout items do not match the order quantity';
    end if;
  end if;
  insert into public.store_orders (checkout_idempotency_key, checkout_request_fingerprint, store_id, product_id, quantity, status, currency,
    unit_amount, total_amount, product_cost_amount, shipping_cost_amount, minimum_charge_amount, cost_breakdown, customer_email,
    source_preference, source_id, logistics_service_name, metadata, items)
  values (p_idempotency_key, p_request_fingerprint, p_store_id, p_product_id, p_quantity, 'checkout_pending', p_currency,
    p_unit_amount, p_total_amount, p_product_cost_amount, p_shipping_cost_amount, p_minimum_charge_amount, coalesce(p_cost_breakdown, '{}'::jsonb),
    nullif(trim(p_customer_email), ''), p_source_preference, p_source_id, nullif(trim(p_logistics_service_name), ''), coalesce(p_metadata, '{}'::jsonb), p_items)
  on conflict (checkout_idempotency_key) do nothing
  returning * into v_order;
  if found then
    v_created := true;
  else
    select o.* into v_order from public.store_orders o where o.checkout_idempotency_key = p_idempotency_key for update;
  end if;
  if v_order.id is null then
    raise exception 'Could not reserve store checkout';
  end if;
  if v_order.checkout_request_fingerprint <> p_request_fingerprint then
    raise exception using errcode = '23505', message = 'Idempotency-Key was already used with a different checkout request';
  end if;
  return query select v_order.id, v_order.status, v_order.stripe_checkout_session_id, v_order.stripe_checkout_url, v_created;
end;
$_$;

CREATE OR REPLACE FUNCTION reserve_store_checkout(p_idempotency_key text, p_request_fingerprint text, p_store_id uuid, p_product_id uuid, p_quantity integer, p_currency text, p_unit_amount integer, p_total_amount integer, p_product_cost_amount integer, p_shipping_cost_amount integer, p_minimum_charge_amount integer, p_cost_breakdown jsonb, p_customer_email text, p_source_preference text, p_source_id bigint, p_logistics_service_name text, p_metadata jsonb)
RETURNS TABLE(order_id uuid, order_status text, stripe_checkout_session_id text, stripe_checkout_url text, created boolean) LANGUAGE plpgsql SET search_path TO '' AS $_$
begin
  -- Dawne wywołanie (zamówienie jednej pozycji, np. pod starym podem w trakcie wdrożenia): ta sama rezerwacja bez pozycji.
  return query select * from public.reserve_store_checkout_v2(p_idempotency_key, p_request_fingerprint, p_store_id, p_product_id, p_quantity, p_currency, p_unit_amount, p_total_amount, p_product_cost_amount, p_shipping_cost_amount, p_minimum_charge_amount, p_cost_breakdown, p_customer_email, p_source_preference, p_source_id, p_logistics_service_name, p_metadata, null::jsonb);
end;
$_$;

CREATE OR REPLACE FUNCTION complete_store_checkout_session(p_order_id uuid, p_idempotency_key text, p_session_id text, p_checkout_url text)
RETURNS TABLE(order_id uuid, checkout_session_id text, checkout_url text) LANGUAGE plpgsql SET search_path TO '' AS $$
declare
  v_order public.store_orders%rowtype;
begin
  if nullif(trim(p_session_id), '') is null or nullif(trim(p_checkout_url), '') is null then
    raise exception using errcode = '22023', message = 'Stripe Checkout Session response is incomplete';
  end if;
  select o.* into v_order from public.store_orders o where o.id = p_order_id and o.checkout_idempotency_key = p_idempotency_key for update;
  if not found then
    raise exception 'Reserved store checkout was not found';
  end if;
  if v_order.stripe_checkout_session_id is not null and v_order.stripe_checkout_session_id <> p_session_id then
    raise exception 'Reserved checkout is already assigned to another Stripe session';
  end if;
  update public.store_orders set stripe_checkout_session_id = p_session_id, stripe_checkout_url = p_checkout_url, status = 'checkout_created', last_error = null
  where id = p_order_id returning * into v_order;
  return query select v_order.id, v_order.stripe_checkout_session_id, v_order.stripe_checkout_url;
end;
$$;

CREATE OR REPLACE FUNCTION accept_stripe_store_payment_v2(p_event_id text, p_processing_token uuid, p_order_id uuid, p_session_id text, p_payment_intent_id text, p_customer_email text, p_customer_name text, p_customer_phone text, p_shipping_address jsonb, p_amount integer, p_currency text, p_raw_event jsonb, p_paid_at timestamp with time zone)
RETURNS TABLE(job_id uuid, job_status text) LANGUAGE plpgsql SET search_path TO '' AS $_$
declare
  v_order public.store_orders%rowtype;
  v_existing_payment public.store_payments%rowtype;
  v_payment_id uuid;
  v_job_id uuid;
  v_job_status text;
  v_event_row_id uuid;
  v_shipping_complete boolean := p_shipping_address is not null;
begin
  if nullif(trim(p_session_id), '') is null then
    raise exception 'Stripe Checkout Session id is required';
  end if;
  if p_amount is null or p_amount < 0 then
    raise exception 'Stripe payment amount cannot be negative';
  end if;
  if p_paid_at is null then
    raise exception 'Stripe payment time is required';
  end if;
  if p_currency is null or p_currency !~ '^[a-zA-Z]{3}$' then
    raise exception 'Stripe payment currency must be a three-letter ISO code';
  end if;
  select o.* into v_order from public.store_orders o where o.id = p_order_id for update;
  if not found then
    raise exception 'Store order was not found';
  end if;
  if v_order.stripe_checkout_session_id is not null and v_order.stripe_checkout_session_id <> p_session_id then
    raise exception 'Store order does not match Stripe Checkout Session';
  end if;
  if v_order.total_amount <> p_amount then
    raise exception 'Stripe payment amount does not match store order';
  end if;
  if lower(v_order.currency) <> lower(p_currency) then
    raise exception 'Stripe payment currency does not match store order';
  end if;
  -- Kolejny typ zdarzenia dla tego samego checkoutu potwierdza odbiór, nie ponawia zakupu i nie cofa daty, statusu ani danych dostawy.
  select p.* into v_existing_payment from public.store_payments p
  where p.provider = 'stripe' and p.provider_session_id = p_session_id for update;
  if found then
    if v_existing_payment.store_order_id <> p_order_id then
      raise exception 'Stripe Checkout Session is already assigned to another store order';
    end if;
    if v_existing_payment.amount <> p_amount or lower(v_existing_payment.currency) <> lower(p_currency)
      or (v_existing_payment.provider_payment_intent_id is not null and
        v_existing_payment.provider_payment_intent_id is distinct from p_payment_intent_id) then
      raise exception 'Stripe payment differs from the previously recorded payment';
    end if;
    if v_existing_payment.status <> 'validation_failed' then
      if v_existing_payment.status not in ('paid','refunded','partially_refunded','disputed','chargeback') then
        raise exception 'Unknown existing Stripe payment status requires reconciliation';
      end if;
      select j.id,j.status into v_job_id,v_job_status from public.store_fulfillment_jobs j where j.store_order_id = p_order_id;
      if not found then
        raise exception 'Confirmed payment has no fulfillment job; manual reconciliation required';
      end if;
      update public.store_payment_events set processed=true,processed_at=now(),
        processing_token=null,processing_started_at=null,next_retry_at=null,error_message=null,
        processing_result=jsonb_build_object('payment_already_accepted',true)
      where provider='stripe' and provider_event_id=p_event_id and processing_token=p_processing_token and processed=false
      returning id into v_event_row_id;
      if v_event_row_id is null then raise exception 'Stripe event processing claim was lost'; end if;
      return query select v_job_id,v_job_status;
      return;
    end if;
  end if;
  if v_order.status not in ('checkout_pending','checkout_created','payment_validation_failed') then
    raise exception 'Store order state requires reconciliation before accepting payment';
  end if;
  update public.store_orders
  set status = case when v_shipping_complete then 'payment_succeeded' else 'fulfillment_blocked' end,
      stripe_checkout_session_id = coalesce(stripe_checkout_session_id, p_session_id),
      stripe_payment_intent_id = p_payment_intent_id,
      customer_email = coalesce(p_customer_email, customer_email),
      customer_name = p_customer_name,
      customer_phone = p_customer_phone,
      shipping_address = p_shipping_address,
      paid_at = p_paid_at,
      last_error = case when v_shipping_complete then null else 'Stripe payment succeeded, but shipping address is incomplete.' end
  where id = p_order_id;
  insert into public.store_payments (store_order_id, provider, provider_session_id, provider_payment_intent_id, status, amount, currency, raw_event)
  values (p_order_id, 'stripe', p_session_id, p_payment_intent_id, 'paid', p_amount, lower(p_currency), p_raw_event)
  on conflict (provider, provider_session_id) do update
  set provider_payment_intent_id = excluded.provider_payment_intent_id, status = excluded.status, amount = excluded.amount,
      currency = excluded.currency, raw_event = excluded.raw_event
  where public.store_payments.store_order_id = excluded.store_order_id
  returning id into v_payment_id;
  if v_payment_id is null then
    raise exception 'Stripe Checkout Session is already assigned to another store order';
  end if;
  insert into public.store_fulfillment_jobs (store_order_id, event_type, status, request_payload, error_message, next_retry_at)
  values (p_order_id, 'ALIEXPRESS_ORDER_REQUESTED', case when v_shipping_complete then 'pending' else 'blocked' end,
    jsonb_build_object('store_order_id', p_order_id),
    case when v_shipping_complete then null else 'Missing complete shipping address from Stripe.' end, null)
  on conflict (store_order_id) do update
  set event_type = excluded.event_type,
      request_payload = coalesce(public.store_fulfillment_jobs.request_payload, excluded.request_payload)
  returning id, status into v_job_id, v_job_status;
  update public.store_payment_events
  set processed = true, processed_at = now(), processing_token = null, processing_started_at = null, error_message = null, next_retry_at = null
  where provider = 'stripe' and provider_event_id = p_event_id and processing_token = p_processing_token and processed = false
  returning id into v_event_row_id;
  if v_event_row_id is null then
    raise exception 'Stripe event processing claim was lost';
  end if;
  return query select v_job_id, v_job_status;
end;
$_$;

CREATE OR REPLACE FUNCTION reject_stripe_store_payment(p_event_id text, p_processing_token uuid, p_order_id uuid, p_session_id text, p_payment_intent_id text, p_amount integer, p_currency text, p_raw_event jsonb, p_message text, p_paid_at timestamp with time zone, p_expected_order jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE
  v_order public.store_orders%rowtype;
  v_event uuid;
  v_payment uuid;
BEGIN
  SELECT * INTO v_order FROM public.store_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Store order was not found'; END IF;
  IF v_order.status NOT IN ('checkout_pending','checkout_created','payment_validation_failed')
    OR EXISTS(SELECT 1 FROM public.store_payments WHERE store_order_id=p_order_id AND status<>'validation_failed') THEN
    RAISE EXCEPTION 'Previously confirmed or progressed order requires reconciliation';
  END IF;
  IF jsonb_build_object('total_amount',v_order.total_amount,'currency',v_order.currency,
    'quantity',v_order.quantity,'unit_amount',v_order.unit_amount,'product_id',v_order.product_id,
    'store_id',v_order.store_id,'stripe_checkout_session_id',v_order.stripe_checkout_session_id)
      IS DISTINCT FROM p_expected_order THEN
    RAISE EXCEPTION 'Store order changed during payment validation';
  END IF;
  UPDATE public.store_orders SET status='payment_validation_failed',
    stripe_payment_intent_id=p_payment_intent_id, paid_at=coalesce(paid_at,p_paid_at),last_error=p_message
  WHERE id=p_order_id;
  INSERT INTO public.store_payments(store_order_id,provider,provider_session_id,provider_payment_intent_id,status,amount,currency,raw_event)
    VALUES(p_order_id,'stripe',p_session_id,p_payment_intent_id,'validation_failed',p_amount,p_currency,p_raw_event)
  ON CONFLICT(provider,provider_session_id) DO UPDATE SET
    provider_payment_intent_id=excluded.provider_payment_intent_id,status=excluded.status,
    amount=excluded.amount,currency=excluded.currency,raw_event=excluded.raw_event
  WHERE public.store_payments.store_order_id=excluded.store_order_id
    AND public.store_payments.status='validation_failed'
  RETURNING id INTO v_payment;
  IF v_payment IS NULL THEN RAISE EXCEPTION 'Stripe Checkout Session is already assigned to another payment'; END IF;
  INSERT INTO public.store_fulfillment_jobs(store_order_id,status,response_payload,error_message,next_retry_at)
    VALUES(p_order_id,'blocked',jsonb_build_object('code','PAYMENT_VALIDATION_FAILED','validation_issues',p_raw_event->'validation_issues'),p_message,null)
  ON CONFLICT(store_order_id) DO UPDATE SET
    status='blocked',response_payload=excluded.response_payload,error_message=p_message,next_retry_at=null
  WHERE public.store_fulfillment_jobs.status IN ('queued','pending','blocked');
  IF NOT FOUND THEN RAISE EXCEPTION 'Fulfillment already progressed; manual reconciliation required'; END IF;
  UPDATE public.store_payment_events SET processed=true,processed_at=now(),processing_token=null,
    processing_started_at=null,next_retry_at=null,error_message=null,
    processing_result=jsonb_build_object('blocked',true,'code','PAYMENT_VALIDATION_FAILED')
  WHERE provider='stripe' AND provider_event_id=p_event_id AND processing_token=p_processing_token AND processed=false
  RETURNING id INTO v_event;
  IF v_event IS NULL THEN RAISE EXCEPTION 'Stripe event processing claim was lost'; END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION fail_store_payment_event(p_event_id text, p_processing_token uuid, p_message text, p_retry_seconds integer DEFAULT 300)
RETURNS text LANGUAGE plpgsql SET search_path TO '' AS $$
declare
  v_event public.store_payment_events%rowtype;
  v_status text;
begin
  select e.* into v_event from public.store_payment_events e
  where e.provider = 'stripe' and e.provider_event_id = p_event_id and e.processed = false and e.processing_token = p_processing_token
  for update;
  if not found then
    return null;
  end if;
  v_status := case when v_event.attempt_count >= v_event.max_attempts then 'dead_letter' else 'retry' end;
  update public.store_payment_events
  set error_message = left(p_message, 4000), processing_token = null, processing_started_at = null,
      next_retry_at = case when v_status = 'retry' then
        now() + make_interval(secs => greatest(10, least(coalesce(p_retry_seconds, 300), 86400))) else null end,
      dead_lettered_at = case when v_status = 'dead_letter' then now() else null end
  where id = v_event.id;
  return v_status;
end;
$$;

CREATE OR REPLACE FUNCTION claim_store_payment_events(p_limit integer DEFAULT 10, p_lease_seconds integer DEFAULT 600)
RETURNS TABLE(provider_event_id text, processing_token uuid, attempt_count integer, max_attempts integer, payload jsonb) LANGUAGE sql SET search_path TO '' AS $$
  with candidates as (
    select e.id from public.store_payment_events e
    where e.provider = 'stripe' and e.processed = false and e.dead_lettered_at is null and e.attempt_count < e.max_attempts
      and ((e.processing_token is null and (e.next_retry_at is null or e.next_retry_at <= now()))
        or (e.processing_token is not null and e.processing_started_at < now() - make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 600), 3600)))))
    order by e.next_retry_at nulls first, e.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 10), 25))
  ), claimed as (
    update public.store_payment_events e
    set processing_token = gen_random_uuid(), processing_started_at = now(), last_attempt_at = now(),
        attempt_count = e.attempt_count + 1, next_retry_at = null, error_message = null
    from candidates c where e.id = c.id
    returning e.*
  )
  select c.provider_event_id, c.processing_token, c.attempt_count, c.max_attempts, c.payload from claimed c;
$$;

CREATE OR REPLACE FUNCTION expire_store_checkout(p_session_id text) RETURNS uuid LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE v_order public.store_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM public.store_orders WHERE stripe_checkout_session_id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v_order.status NOT IN ('checkout_pending', 'checkout_created')
    OR v_order.paid_at IS NOT NULL OR v_order.stripe_payment_intent_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  -- Serializacja z przyjęciem płatności, które blokuje to samo zamówienie przed zapisem.
  IF EXISTS (SELECT 1 FROM public.store_payments WHERE store_order_id = v_order.id)
    OR EXISTS (SELECT 1 FROM public.store_fulfillment_jobs WHERE store_order_id = v_order.id) THEN
    RETURN NULL;
  END IF;
  UPDATE public.store_orders SET status = 'checkout_expired', checkout_checked_at = now() WHERE id = v_order.id;
  RETURN v_order.id;
END;
$$;

-- Poprawka: u dostawcy kupujemy wyłącznie za potwierdzoną płatność LIVE sklepu live z automatyczną realizacją.
-- Wcześniej płatność testowa i sklep „manual” omijały AliExpress tylko przypadkiem (blokada finansowa po odczycie kluczem live).
CREATE OR REPLACE FUNCTION claim_store_fulfillment_jobs_v2(p_limit integer DEFAULT 10, p_lease_seconds integer DEFAULT 600)
RETURNS TABLE(job_id uuid, processing_token uuid, attempt_count integer, max_attempts integer, store_order_id uuid, product_id uuid, quantity integer, source_preference text, source_id bigint, logistics_service_name text, shipping_address jsonb) LANGUAGE sql SET search_path TO '' AS $$
  with candidates as (
    select j.id
    from public.store_fulfillment_jobs j
    join public.store_orders o on o.id = j.store_order_id
    join public.stores s on s.id = o.store_id
    where o.shipping_address is not null
      and o.financial_hold=false
      and exists(select 1 from public.store_payments p where p.store_order_id=o.id and p.provider='stripe' and p.status IN ('paid','partially_refunded'))
      and ((j.status in ('pending', 'retry') and (j.next_retry_at is null or j.next_retry_at <= now())
          and s.payment_mode='live' and s.fulfillment_mode='auto'
          and exists(select 1 from public.store_payments p where p.store_order_id=o.id and p.provider='stripe' and p.status IN ('paid','partially_refunded') and p.livemode is true))
        -- Porzucona dzierżawa wraca zawsze; gdy sklep nie kupuje już automatycznie, procesor oddaje ją do uzgodnienia bez BFF.
        or (j.status = 'processing' and j.processing_started_at < now() - make_interval(secs => greatest(90, least(coalesce(p_lease_seconds, 600), 3600)))))
    order by j.next_retry_at nulls first, j.created_at
    for update of j skip locked
    limit greatest(1, least(coalesce(p_limit, 10), 25))
  ), claimed as (
    update public.store_fulfillment_jobs j
    set status = 'processing', processing_token = gen_random_uuid(), processing_started_at = now(), last_attempt_at = now(),
        attempt_count = j.attempt_count + 1, error_message = null
    from candidates c where j.id = c.id
    returning j.*
  )
  select c.id, c.processing_token, c.attempt_count, c.max_attempts, o.id, o.product_id, o.quantity, o.source_preference, o.source_id,
    o.logistics_service_name, o.shipping_address
  from claimed c join public.store_orders o on o.id = c.store_order_id;
$$;

CREATE OR REPLACE FUNCTION complete_store_fulfillment_job(p_job_id uuid, p_processing_token uuid, p_aliexpress_order_id text, p_request_payload jsonb, p_response_payload jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
declare
  v_order_id uuid;
begin
  if nullif(trim(p_aliexpress_order_id), '') is null then
    raise exception 'AliExpress order id is required';
  end if;
  select j.store_order_id into v_order_id from public.store_fulfillment_jobs j
  where j.id = p_job_id and j.status = 'processing' and j.processing_token = p_processing_token for update;
  if not found then
    return false;
  end if;
  update public.store_orders
  set status = 'fulfilled', aliexpress_order_id = p_aliexpress_order_id, aliexpress_status = 'PLACE_ORDER_SUCCESS',
      aliexpress_status_updated_at = now(), next_aliexpress_sync_at = now() + interval '15 minutes',
      bff_request = p_request_payload, bff_response = p_response_payload, fulfilled_at = now(), last_error = null
  where id = v_order_id;
  update public.store_fulfillment_jobs
  set status = 'succeeded', request_payload = p_request_payload, response_payload = p_response_payload, error_message = null,
      next_retry_at = null, processing_token = null, processing_started_at = null, processed_at = now()
  where id = p_job_id;
  return true;
end;
$$;

CREATE OR REPLACE FUNCTION complete_simulated_store_fulfillment_job(p_job_id uuid, p_processing_token uuid, p_request_payload jsonb, p_response_payload jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
declare
  v_order_id uuid;
begin
  select j.store_order_id into v_order_id
  from public.store_fulfillment_jobs j join public.store_orders o on o.id = j.store_order_id
  where j.id = p_job_id and j.status = 'processing' and j.processing_token = p_processing_token
    and o.metadata @> '{"testFixture": true}'::jsonb
  for update of j, o;
  if not found then
    return false;
  end if;
  update public.store_orders
  set status = 'simulation_completed', bff_request = p_request_payload, bff_response = p_response_payload, fulfilled_at = now(),
      last_error = null, aliexpress_order_id = null, next_aliexpress_sync_at = null
  where id = v_order_id;
  update public.store_fulfillment_jobs
  set status = 'succeeded', request_payload = p_request_payload, response_payload = p_response_payload, error_message = null,
      next_retry_at = null, processing_token = null, processing_started_at = null, processed_at = now()
  where id = p_job_id;
  return true;
end;
$$;

CREATE OR REPLACE FUNCTION fail_store_fulfillment_job(p_job_id uuid, p_processing_token uuid, p_category text, p_message text, p_request_payload jsonb, p_response_payload jsonb, p_retry_seconds integer DEFAULT 900)
RETURNS text LANGUAGE plpgsql SET search_path TO '' AS $$
declare
  v_order_id uuid;
  v_job_status text;
  v_order_status text;
  v_attempt_count integer;
  v_max_attempts integer;
begin
  if p_category not in ('RETRY', 'MANUAL_ACTION', 'RECONCILIATION_REQUIRED') then
    raise exception 'Unsupported fulfillment failure category';
  end if;
  select j.store_order_id, j.attempt_count, j.max_attempts into v_order_id, v_attempt_count, v_max_attempts
  from public.store_fulfillment_jobs j
  where j.id = p_job_id and j.status = 'processing' and j.processing_token = p_processing_token for update;
  if not found then
    return null;
  end if;
  v_job_status := case
    when p_category = 'RETRY' and v_attempt_count >= v_max_attempts then 'dead_letter'
    when p_category = 'RETRY' then 'retry'
    when p_category = 'MANUAL_ACTION' then 'manual_action'
    else 'reconciliation_required' end;
  v_order_status := case
    when p_category = 'RETRY' and v_attempt_count >= v_max_attempts then 'fulfillment_blocked'
    when p_category = 'RETRY' then 'fulfillment_retry'
    when p_category = 'MANUAL_ACTION' then 'fulfillment_blocked'
    else 'fulfillment_reconciliation_required' end;
  update public.store_orders
  set status = v_order_status, bff_request = p_request_payload, bff_response = p_response_payload, last_error = left(p_message, 4000)
  where id = v_order_id;
  update public.store_fulfillment_jobs
  set status = v_job_status, request_payload = p_request_payload, response_payload = p_response_payload, error_message = left(p_message, 4000),
      next_retry_at = case when v_job_status = 'retry' then now() + make_interval(secs => greatest(10, least(coalesce(p_retry_seconds, 900), 86400))) else null end,
      processing_token = null, processing_started_at = null,
      processed_at = case when v_job_status = 'retry' then null else now() end
  where id = p_job_id;
  return v_job_status;
end;
$$;

CREATE OR REPLACE FUNCTION correct_store_fulfillment_address(p_job_id uuid, p_shipping_address jsonb, p_corrected_by uuid)
RETURNS TABLE(job_id uuid, job_status text, store_order_id uuid) LANGUAGE plpgsql SET search_path TO '' AS $_$
declare
  v_job public.store_fulfillment_jobs%rowtype;
  v_order public.store_orders%rowtype;
  v_country text;
begin
  if p_shipping_address is null or jsonb_typeof(p_shipping_address) <> 'object' then
    raise exception using errcode = '22023', message = 'Shipping address must be a JSON object';
  end if;
  if nullif(trim(p_shipping_address->>'fullName'), '') is null
     or nullif(trim(p_shipping_address->>'phoneNumber'), '') is null
     or nullif(trim(p_shipping_address->>'countryIsoCode'), '') is null
     or nullif(trim(p_shipping_address->>'city'), '') is null
     or nullif(trim(p_shipping_address->>'addressLine1'), '') is null
     or nullif(trim(p_shipping_address->>'zipCode'), '') is null then
    raise exception using errcode = '22023', message = 'Shipping address is incomplete';
  end if;
  v_country := upper(trim(p_shipping_address->>'countryIsoCode'));
  if v_country !~ '^[A-Z]{2}$' then
    raise exception using errcode = '22023', message = 'Shipping country must be an ISO-3166 alpha-2 code';
  end if;
  if v_country = 'PL' and trim(p_shipping_address->>'zipCode') !~ '^[0-9]{2}-[0-9]{3}$' then
    raise exception using errcode = '22023', message = 'Polish postal code must use NN-NNN format';
  end if;
  select j.* into v_job from public.store_fulfillment_jobs j where j.id = p_job_id for update;
  if not found then
    raise exception 'Fulfillment job was not found';
  end if;
  if v_job.status not in ('manual_action', 'blocked', 'dead_letter') then
    raise exception using errcode = '55000', message = 'Fulfillment job is not waiting for a manual correction';
  end if;
  select o.* into v_order from public.store_orders o where o.id = v_job.store_order_id for update;
  if not found then
    raise exception 'Store order was not found';
  end if;
  if v_order.aliexpress_order_id is not null then
    raise exception using errcode = '55000', message = 'Store order is already linked to AliExpress';
  end if;
  if v_order.paid_at is null or not exists (
    select 1 from public.store_payments p
    where p.store_order_id = v_order.id
      and ((p.provider = 'stripe' and p.status in ('paid', 'partially_refunded'))
        or (v_order.metadata @> '{"testFixture": true}'::jsonb and p.provider = 'stripe_test_fixture' and p.status = 'simulated_paid'))
  ) then
    raise exception using errcode = '55000', message = 'Store order does not have a confirmed payment';
  end if;
  insert into public.store_fulfillment_corrections (fulfillment_job_id, store_order_id, previous_job_status, previous_address, corrected_address,
    previous_error_message, previous_response_payload, corrected_by)
  values (v_job.id, v_order.id, v_job.status, v_order.shipping_address, p_shipping_address || jsonb_build_object('countryIsoCode', v_country),
    v_job.error_message, v_job.response_payload, p_corrected_by);
  update public.store_orders
  set shipping_address = p_shipping_address || jsonb_build_object('countryIsoCode', v_country),
      customer_name = trim(p_shipping_address->>'fullName'), customer_phone = trim(p_shipping_address->>'phoneNumber'),
      customer_email = coalesce(nullif(trim(p_shipping_address->>'email'), ''), customer_email),
      status = 'fulfillment_retry', last_error = null
  where id = v_order.id;
  update public.store_fulfillment_jobs
  set status = 'pending', error_message = null, response_payload = null, next_retry_at = now(), processing_token = null,
      processing_started_at = null, processed_at = null, correction_count = correction_count + 1, last_corrected_at = now()
  where id = v_job.id;
  return query select v_job.id, 'pending'::text, v_order.id;
end;
$_$;

CREATE OR REPLACE FUNCTION reconcile_store_fulfillment_job(p_job_id uuid, p_aliexpress_order_id text, p_operator_note text, p_reconciled_by uuid DEFAULT NULL::uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
declare
  v_job public.store_fulfillment_jobs%rowtype;
  v_order public.store_orders%rowtype;
  v_aliexpress_order_id text;
begin
  v_aliexpress_order_id := nullif(trim(p_aliexpress_order_id), '');
  if v_aliexpress_order_id is null or length(v_aliexpress_order_id) > 128 then
    raise exception using errcode = '22023', message = 'AliExpress order id is required and must not exceed 128 characters';
  end if;
  if nullif(trim(p_operator_note), '') is null then
    raise exception using errcode = '22023', message = 'Operator reconciliation note is required';
  end if;
  select j.* into v_job from public.store_fulfillment_jobs j where j.id = p_job_id for update;
  if not found then
    raise exception 'Fulfillment job was not found';
  end if;
  if v_job.status <> 'reconciliation_required' then
    raise exception using errcode = '55000', message = 'Fulfillment job does not require reconciliation';
  end if;
  select o.* into v_order from public.store_orders o where o.id = v_job.store_order_id for update;
  if not found then
    raise exception 'Store order was not found';
  end if;
  if v_order.aliexpress_order_id is not null then
    raise exception using errcode = '55000', message = 'Store order is already linked to AliExpress';
  end if;
  if v_order.paid_at is null or not exists (
    select 1 from public.store_payments p where p.store_order_id = v_order.id and p.provider = 'stripe' and p.status in ('paid', 'partially_refunded')
  ) then
    raise exception using errcode = '55000', message = 'Store order does not have a confirmed Stripe payment';
  end if;
  insert into public.store_fulfillment_reconciliations (fulfillment_job_id, store_order_id, aliexpress_order_id, previous_job_status,
    previous_error_message, previous_response_payload, operator_note, reconciled_by)
  values (v_job.id, v_order.id, v_aliexpress_order_id, v_job.status, v_job.error_message, v_job.response_payload, left(trim(p_operator_note), 2000), p_reconciled_by);
  update public.store_orders
  set status = 'fulfilled', aliexpress_order_id = v_aliexpress_order_id, aliexpress_status = 'MANUALLY_RECONCILED',
      aliexpress_status_updated_at = now(), next_aliexpress_sync_at = now(), fulfilled_at = now(), last_error = null,
      bff_response = coalesce(bff_response, '{}'::jsonb) || jsonb_build_object('manualReconciliation', true,
        'aliExpressOrderId', v_aliexpress_order_id, 'operatorNote', left(trim(p_operator_note), 2000))
  where id = v_order.id;
  update public.store_fulfillment_jobs
  set status = 'succeeded',
      response_payload = coalesce(response_payload, '{}'::jsonb) || jsonb_build_object('manualReconciliation', true,
        'aliExpressOrderId', v_aliexpress_order_id, 'operatorNote', left(trim(p_operator_note), 2000)),
      error_message = null, next_retry_at = null, processing_token = null, processing_started_at = null, processed_at = now(), updated_at = now()
  where id = v_job.id;
  return true;
end;
$$;

CREATE OR REPLACE FUNCTION claim_store_financial_sync(p_payment_id uuid, p_financial_event boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE s public.store_financial_state%rowtype;p public.store_payments%rowtype;t uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO p FROM public.store_payments WHERE id=p_payment_id AND provider='stripe';
  IF NOT FOUND THEN RAISE EXCEPTION 'Stripe payment not found'; END IF;
  INSERT INTO public.store_financial_state(payment_id) VALUES(p_payment_id) ON CONFLICT DO NOTHING;
  SELECT * INTO s FROM public.store_financial_state WHERE payment_id=p_payment_id FOR UPDATE;
  IF NOT p_financial_event AND s.lease_until>now() THEN RETURN null; END IF;
  -- Webhook finansowy unieważnia starszy odczyt i blokuje nową realizację już przed połączeniem ze Stripe.
  IF p_financial_event THEN UPDATE public.store_orders SET financial_hold=true WHERE id=p.store_order_id; END IF;
  UPDATE public.store_financial_state SET lease_token=t,lease_until=now()+interval '5 minutes',next_sync_at=now() WHERE payment_id=p_payment_id;
  RETURN jsonb_build_object('token',t,'payment',to_jsonb(p)-'raw_event');
END; $$;

CREATE OR REPLACE FUNCTION fail_store_financial_sync(p_payment_id uuid, p_token uuid, p_error text) RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  UPDATE public.store_financial_state SET lease_token=null,lease_until=null,last_error=left(p_error,2000),next_sync_at=now()+interval '15 minutes'
  WHERE payment_id=p_payment_id AND lease_token=p_token;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.store_orders SET financial_hold=true WHERE id=(SELECT store_order_id FROM public.store_payments WHERE id=p_payment_id);
  RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION note_store_financial_event(p_payment_intent_id text, p_trigger jsonb DEFAULT NULL::jsonb) RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE p public.store_payments%rowtype;
BEGIN
  SELECT * INTO p FROM public.store_payments WHERE provider='stripe' AND provider_payment_intent_id=p_payment_intent_id;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.store_financial_state(payment_id) VALUES(p.id) ON CONFLICT DO NOTHING;
  UPDATE public.store_financial_state SET lease_token=null,lease_until=null,next_sync_at=now(),
    last_error='Oczekuje na uzgodnienie zdarzenia Stripe',
    pending_triggers=CASE WHEN p_trigger IS NULL OR pending_triggers @> jsonb_build_array(p_trigger) THEN pending_triggers
      ELSE pending_triggers || jsonb_build_array(p_trigger) END
  WHERE payment_id=p.id;
  UPDATE public.store_orders SET financial_hold=true WHERE id=p.store_order_id;
  RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION save_store_financial_state(p_payment_id uuid, p_token uuid, p_state jsonb, p_event_id text DEFAULT NULL::text, p_event_token uuid DEFAULT NULL::uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE s public.store_financial_state%rowtype;p public.store_payments%rowtype;a jsonb;v_owner uuid;v_event uuid;
BEGIN
  SELECT * INTO s FROM public.store_financial_state WHERE payment_id=p_payment_id FOR UPDATE;
  IF NOT FOUND OR s.lease_token IS DISTINCT FROM p_token OR p_token IS NULL OR s.lease_until<now() THEN
    RAISE EXCEPTION 'Financial sync lease lost';
  END IF;
  SELECT * INTO p FROM public.store_payments WHERE id=p_payment_id FOR UPDATE;
  IF p.provider<>'stripe' OR p.provider_payment_intent_id IS DISTINCT FROM p_state->>'paymentIntentId'
    OR p.amount IS DISTINCT FROM (p_state->>'capturedAmount')::bigint
    OR lower(p.currency) IS DISTINCT FROM p_state->>'currency' THEN RAISE EXCEPTION 'Financial snapshot does not match payment'; END IF;
  IF jsonb_typeof(p_state->'adjustments') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_state->'balanceTransactions') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_state->'balanceTransactions')=0 THEN RAISE EXCEPTION 'Incomplete financial snapshot'; END IF;
  IF EXISTS(SELECT 1 FROM public.store_financial_adjustments old WHERE old.payment_id=p_payment_id
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_state->'adjustments') x WHERE x->>'id'=old.id)) THEN
    RAISE EXCEPTION 'Previously recorded adjustment missing from snapshot';
  END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(s.pending_triggers) t
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_state->'adjustments') x WHERE x->>'id'=t->>'id' AND x->>'kind'=t->>'kind')) THEN
    RAISE EXCEPTION 'Pending financial event is not visible in Stripe snapshot yet';
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(p_state->'adjustments') LOOP
    INSERT INTO public.store_financial_adjustments(id,payment_id,kind,status,amount,currency,created_at,payload)
    VALUES(a->>'id',p_payment_id,a->>'kind',a->>'status',(a->>'amount')::bigint,a->>'currency',to_timestamp((a->>'created')::bigint),a)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status,amount=excluded.amount,payload=excluded.payload
    WHERE public.store_financial_adjustments.payment_id=excluded.payment_id
      AND public.store_financial_adjustments.kind=excluded.kind AND public.store_financial_adjustments.currency=excluded.currency
    RETURNING payment_id INTO v_owner;
    IF v_owner IS DISTINCT FROM p_payment_id THEN RAISE EXCEPTION 'Adjustment belongs to another payment'; END IF;
  END LOOP;
  FOR a IN SELECT * FROM jsonb_array_elements(p_state->'balanceTransactions') LOOP
    INSERT INTO public.store_stripe_balance_entries(id,payment_id,amount,fee,net,currency,status,created_at,payload)
    VALUES(a->>'id',p_payment_id,(a->>'amount')::bigint,(a->>'fee')::bigint,(a->>'net')::bigint,a->>'currency',a->>'status',to_timestamp((a->>'created')::bigint),a)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status,payload=excluded.payload
    WHERE public.store_stripe_balance_entries.payment_id=excluded.payment_id
      AND public.store_stripe_balance_entries.amount=excluded.amount AND public.store_stripe_balance_entries.fee=excluded.fee
      AND public.store_stripe_balance_entries.net=excluded.net AND public.store_stripe_balance_entries.currency=excluded.currency
    RETURNING payment_id INTO v_owner;
    IF v_owner IS DISTINCT FROM p_payment_id THEN RAISE EXCEPTION 'Conflicting Stripe balance transaction'; END IF;
  END LOOP;
  -- Stan płatności i zamówienia ze zwrotów i sporów: apply_store_financial_status niżej w pliku.
  PERFORM public.apply_store_financial_status(p_payment_id);
  IF s.state IS DISTINCT FROM p_state THEN
    INSERT INTO public.store_financial_history(payment_id,event_id,state) VALUES(p_payment_id,p_event_id,p_state);
  END IF;
  UPDATE public.store_financial_state SET state=p_state,checked_at=now(),next_sync_at=now()+interval '24 hours',
    lease_token=null,lease_until=null,last_error=null,pending_triggers='[]'::jsonb WHERE payment_id=p_payment_id;
  IF p_event_id IS NOT NULL THEN
    UPDATE public.store_payment_events SET processed=true,processed_at=now(),processing_token=null,processing_started_at=null,
      next_retry_at=null,error_message=null,processing_result=jsonb_build_object('financial_state_saved',true,'payment_id',p_payment_id)
    WHERE provider='stripe' AND provider_event_id=p_event_id AND processing_token=p_event_token AND processed=false
    RETURNING id INTO v_event;
    IF v_event IS NULL THEN RAISE EXCEPTION 'Stripe event processing claim was lost'; END IF;
  END IF;
  RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION store_financial_payments_due(p_limit integer DEFAULT 5) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
SELECT coalesce(jsonb_agg(d),'[]'::jsonb) FROM (
  SELECT s.payment_id FROM public.store_financial_state s WHERE s.next_sync_at<=now()
    AND (s.lease_until IS NULL OR s.lease_until<=now())
  ORDER BY s.next_sync_at,s.payment_id LIMIT greatest(1,least(coalesce(p_limit,5),25))
) d;
$$;

CREATE OR REPLACE FUNCTION store_order_financially_clear(p_order_id uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
SELECT EXISTS(SELECT 1 FROM public.store_orders o JOIN public.store_payments p ON p.store_order_id=o.id
  JOIN public.store_financial_state s ON s.payment_id=p.id WHERE o.id=p_order_id AND NOT o.financial_hold
  AND p.provider='stripe' AND p.status IN ('paid','partially_refunded') AND s.checked_at IS NOT NULL AND s.last_error IS NULL);
$$;

CREATE OR REPLACE FUNCTION store_orders_due_for_supplier_sync(p_now timestamp with time zone, p_limit integer) RETURNS SETOF store_orders LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT o.* FROM public.store_orders o
  WHERE o.aliexpress_order_id IS NOT NULL
    AND (o.next_aliexpress_sync_at IS NULL OR o.next_aliexpress_sync_at <= p_now)
    AND (upper(trim(coalesce(o.aliexpress_status,''))) NOT IN ('CANCELLED','CANCELED','CLOSED','PLACE_ORDER_FAILED')
      OR o.last_aliexpress_sync_at IS NULL OR o.aliexpress_sync_error IS NOT NULL)
  ORDER BY o.next_aliexpress_sync_at ASC NULLS FIRST, o.id
  LIMIT greatest(1,least(coalesce(p_limit,25),100));
$$;

CREATE OR REPLACE FUNCTION save_store_supplier_snapshot(p_order_id uuid, p_supplier_id text, p_expected_status text, p_order_status text, p_status jsonb, p_tracking jsonb, p_synced_at timestamp with time zone, p_next_sync timestamp with time zone, p_tracking_error text)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE
  v_old public.store_orders%rowtype;
  v_status text := nullif(trim(p_status->>'status'), '');
  v_number text := nullif(trim(p_tracking->>'trackingNumber'), '');
  v_tracking_status text := nullif(trim(p_tracking->>'statusDescription'), '');
  v_status_at timestamptz := coalesce((p_status->>'statusUpdatedAt')::timestamptz, (p_status->>'updatedAt')::timestamptz, p_synced_at);
  v_tracking_at timestamptz := coalesce((p_tracking->>'updatedAt')::timestamptz, p_synced_at);
BEGIN
  IF v_status IS NULL OR p_synced_at IS NULL THEN RAISE EXCEPTION 'Missing supplier status or sync time'; END IF;
  SELECT * INTO v_old FROM public.store_orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND OR v_old.aliexpress_order_id IS DISTINCT FROM p_supplier_id
    OR v_old.status IS DISTINCT FROM p_expected_status
    OR v_old.last_aliexpress_sync_at > p_synced_at THEN RETURN false; END IF;
  UPDATE public.store_orders SET
    status = p_order_status, aliexpress_status = v_status, aliexpress_status_updated_at = v_status_at, aliexpress_raw_status = p_status,
    tracking_number = coalesce(v_number, tracking_number), tracking_status = coalesce(v_tracking_status, tracking_status),
    tracking_updated_at = CASE WHEN v_number IS NOT NULL OR v_tracking_status IS NOT NULL THEN v_tracking_at ELSE tracking_updated_at END,
    aliexpress_raw_tracking = coalesce(p_tracking, aliexpress_raw_tracking), last_aliexpress_sync_at = p_synced_at,
    next_aliexpress_sync_at = p_next_sync, aliexpress_sync_error = p_tracking_error
  WHERE id=p_order_id;
  IF v_old.aliexpress_status IS DISTINCT FROM v_status THEN
    INSERT INTO public.store_order_status_history(store_order_id,provider,status,status_at,raw_payload)
    VALUES(p_order_id,'aliexpress',v_status,v_status_at,p_status);
  END IF;
  IF (v_number IS NOT NULL AND v_number IS DISTINCT FROM v_old.tracking_number)
    OR (v_tracking_status IS NOT NULL AND v_tracking_status IS DISTINCT FROM v_old.tracking_status) THEN
    INSERT INTO public.store_order_tracking_events(store_order_id,provider,tracking_number,status_description,event_at,raw_payload)
    VALUES(p_order_id,'aliexpress',coalesce(v_number,v_old.tracking_number),coalesce(v_tracking_status,v_old.tracking_status),v_tracking_at,p_tracking);
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION fail_store_supplier_sync(p_order_id uuid, p_supplier_id text, p_expected_status text, p_started_at timestamp with time zone, p_error text)
RETURNS boolean LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_changed integer;
BEGIN
  UPDATE public.store_orders SET aliexpress_sync_error=p_error, next_aliexpress_sync_at=p_started_at + interval '15 minutes'
  WHERE id=p_order_id AND aliexpress_order_id=p_supplier_id AND status IS NOT DISTINCT FROM p_expected_status
    AND (last_aliexpress_sync_at IS NULL OR last_aliexpress_sync_at <= p_started_at);
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed > 0;
END;
$$;

-- Nowa kampania z panelu: zlecenie startu w meta-ads-exchange, jedno na potwierdzenie operatora (request_id).
CREATE TABLE IF NOT EXISTS meta_launches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL UNIQUE,
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id), account_id uuid NOT NULL, idempotency_key text NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('validating','accepted','processing','completed','failed','rejected')),
 exchange_request_id text, meta_campaign_id text, daily_budget integer NOT NULL CHECK(daily_budget>=370), asset_ids uuid[] NOT NULL,
 payload jsonb NOT NULL, error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meta_launches_product ON meta_launches(product_id,created_at DESC);
-- Ulubione kreacje (serduszko; brane pod uwagę przy kampanii):
-- własna kreacja ma znacznik (idzie za kreacją przez kolejne wersje), kopia konkurencji — po pliku.
ALTER TABLE own_creatives ADD COLUMN IF NOT EXISTS ulubiona boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS copy_favorites (
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id), asset_id uuid NOT NULL REFERENCES app_assets(id),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(product_id,asset_id)
);

-- Retire the previous angle library without deleting ads or semantic rejection history.
-- Also safe if an old, already paid job finishes after the rollout.
UPDATE own_angles a SET excluded=true,excluded_reason='method-retired: zastąpione nową metodą argumentów z aktualnego researchu',excluded_at=now()
 WHERE NOT a.excluded AND NOT EXISTS(SELECT 1 FROM app_sessions s WHERE s.id=a.session_id AND s.input->'options'->>'own_angle_policy'='research-arguments-v1');

-- Rynki docelowe: jeden globalny profil rynku dla NOWYCH prac (domyślnie Polska). Prace zapisują snapshot
-- przy przyjęciu (app_sessions.input->'market' + market_id); NULL w market_id to prace sprzed rynków — jawna grupa legacy-PL
-- (cała dotychczasowa aplikacja działała na Polskę). Kolumny są addytywne: stary kod je ignoruje, nic nie jest przepisywane.
CREATE TABLE IF NOT EXISTS app_market_setting (
 id text PRIMARY KEY CHECK(id='global'), market_id text NOT NULL, revision int NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(), updated_by text
);
INSERT INTO app_market_setting(id,market_id) VALUES('global','pl-PL') ON CONFLICT(id) DO NOTHING;
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS market_id text;
CREATE INDEX IF NOT EXISTS app_sessions_product_stage_market ON app_sessions(product_id,stage,(COALESCE(market_id,'pl-PL')),created_at DESC);
ALTER TABLE own_concepts ADD COLUMN IF NOT EXISTS market_id text;
ALTER TABLE own_creatives ADD COLUMN IF NOT EXISTS market_id text;
ALTER TABLE own_series ADD COLUMN IF NOT EXISTS market_id text;
ALTER TABLE store_build_drafts ADD COLUMN IF NOT EXISTS market_id text;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS market_id text;
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS market_id text;
-- Rynek sklepu sprzedaży (kopiowany raz w prepare z budowy): język maili, waluta, kraje dostawy. NULL = sklep sprzed rynków (PL).
ALTER TABLE stores ADD COLUMN IF NOT EXISTS market jsonb;
ALTER TABLE autonomous_store_builds ADD COLUMN IF NOT EXISTS market jsonb;
-- Wycena dostawy wybranego SKU do kraju klienta (AliExpress przez BFF). Kraj bez dostawy to jawny wynik unsupported,
-- nigdy podmiana na PL. Wycena ma datę i źródło; sprzedaż korzysta z najnowszej udanej dla dokładnie tego SKU i kraju.
-- Kolory sklepu: kolor produktu (SKU AliExpress) → źródło w BFF, pod które idzie zakup (FORCE_SOURCE). Wiersze
-- zapisuje konfiguracja realizacji kreatora; produkt z co najmniej dwoma wierszami kupuje zawsze dokładnie kolor z zamówienia.
CREATE TABLE IF NOT EXISTS store_variant_sources (
 product_id uuid NOT NULL REFERENCES commerce_products(id), sku_id text NOT NULL, source_id bigint NOT NULL, main boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(product_id,sku_id)
);
CREATE TABLE IF NOT EXISTS market_shipping_quotes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES ai_product_search_results(id),
 aliexpress_product_id text NOT NULL, sku_id text NOT NULL, country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'), quantity int NOT NULL DEFAULT 1,
 status text NOT NULL CHECK(status IN ('ok','unsupported','failed')), result jsonb NOT NULL DEFAULT '{}', error text,
 checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS market_shipping_quotes_lookup ON market_shipping_quotes(product_id,aliexpress_product_id,sku_id,country,quantity,checked_at DESC);
-- Magazyn nadania jest częścią trasy: ten sam SKU, kraj i ilość z innego magazynu to inna cena i termin.
-- Zapisy sprzed tej kolumny (ship_from NULL) zostają do wglądu, ale odczyt wymaga znanego magazynu, więc nie udają pewnej trasy.
ALTER TABLE market_shipping_quotes ADD COLUMN IF NOT EXISTS ship_from text CHECK(ship_from ~ '^[A-Z]{2}$');
CREATE INDEX IF NOT EXISTS market_shipping_quotes_route ON market_shipping_quotes(product_id,aliexpress_product_id,sku_id,country,ship_from,quantity,checked_at DESC);
-- Jedna domena, wiele wersji językowych: budowa innego
-- rynku tego samego produktu może dołączyć do już kupionej domeny pod własnym prefiksem ścieżki (np. /de-de/), bez osobnego
-- zakupu domeny, wdrożenia ani kopii aplikacji. Korzeń domeny zostaje przy budowie, która ją kupiła.
-- Kolejna budowa tego samego rynku (przebudowa) dostaje tę samą ścieżkę; serwowana jest najnowsza opublikowana.
CREATE TABLE IF NOT EXISTS store_market_routes (
 build_id uuid PRIMARY KEY REFERENCES store_build_runs(id) ON DELETE CASCADE, domain text NOT NULL,
 path text NOT NULL CHECK(path ~ '^[a-z]{2}-[a-z]{2}$'), owner_build_id uuid NOT NULL REFERENCES store_build_runs(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_market_routes_domain_path ON store_market_routes(domain,path);

-- Poprawki operatora do dokładnej wersji sklepu; osobny opublikowany hash utrzymuje live podczas odbioru kolejnej wersji.
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS edit_id uuid;
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS edit_mode text CHECK(edit_mode IN ('visual','sale'));
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS published_hash text;
CREATE TABLE IF NOT EXISTS store_build_edits (
 id uuid PRIMARY KEY,request_id uuid NOT NULL UNIQUE,build_id uuid NOT NULL REFERENCES store_build_runs(id) ON DELETE CASCADE,
 base_hash text NOT NULL,notes text NOT NULL,target jsonb,mode text NOT NULL CHECK(mode IN ('visual','sale')),
 completed_hash text,created_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS store_build_edits_build ON store_build_edits(build_id,created_at DESC);

-- Zakup do Meta przez trwałą kolejkę: bez niej webhook oznaczał zdarzenie Stripe jako przetworzone,
-- a chwilowa awaria BFF gubiła konwersję. Wiersz powstaje przy przyjęciu płatności live; worker sprzedaży dosyła zaległe z czasem
-- płatności i odtwarza brakujące wiersze opłaconych zamówień. Meta przyjmuje zdarzenia do 7 dni wstecz — starsze są expired.
CREATE TABLE IF NOT EXISTS store_meta_purchases (
 store_order_id uuid PRIMARY KEY REFERENCES store_orders(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed','expired')),
 attempt_count integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),
 processing_token uuid,processing_started_at timestamptz,last_error text,result jsonb,sent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_meta_purchases_due ON store_meta_purchases(next_attempt_at) WHERE status='pending';

-- Wersja językowa sklepu: pełna budowa innego rynku
-- startuje od zaakceptowanej paczki sklepu źródłowego (translation_of + dokładny hash) i tłumaczy wyłącznie teksty klienta
-- i strony prawne. Trasa na wspólnej domenie i reszta sprzedaży — jak każda budowa rynku (store_market_routes, commerce).
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS translation_of uuid REFERENCES store_build_runs(id);
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS translation_source_hash text CHECK(translation_source_hash ~ '^[a-f0-9]{64}$');
CREATE INDEX IF NOT EXISTS store_build_runs_translation_of ON store_build_runs(translation_of) WHERE translation_of IS NOT NULL;
-- „Usuń sklep” z panelu: miękkie usunięcie — sklep znika z listy, podglądu, etapu produktu i pracy workera.
ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
-- Potwierdzenie zakupu wersji rynku na wspólnej domenie trafia na kontakt@ właściciela domeny (build_id = jego store_launches),
-- ale potwierdza zamówienie budowy, która je podpisała (order_build_id). Bramka publikacji i odbiór czytają COALESCE(order_build_id,build_id).
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS order_build_id uuid REFERENCES store_build_runs(id);
CREATE INDEX IF NOT EXISTS store_inbox_order_build ON store_inbox_messages(order_build_id) WHERE order_build_id IS NOT NULL;

-- Kampanie: osobny zestaw na wideo i na zdjęcia z własnymi budżetami; kolejne zestawy w istniejącej kampanii.
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS budgets jsonb;
CREATE TABLE IF NOT EXISTS meta_adset_appends (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),request_id uuid NOT NULL UNIQUE,launch_id uuid NOT NULL REFERENCES meta_launches(id),
 account_id uuid NOT NULL,meta_campaign_id text NOT NULL,name text NOT NULL,
 status text NOT NULL CHECK(status IN ('creating','completed','partial','failed','unknown')),
 daily_budget integer NOT NULL CHECK(daily_budget>=370),asset_ids uuid[] NOT NULL,payload jsonb NOT NULL,
 meta_adset_id text,failures jsonb,error text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meta_adset_appends_campaign ON meta_adset_appends(meta_campaign_id,created_at DESC);
-- Automat wyłączania zestawów: tylko pauza, nigdy włączenie ani podniesienie budżetu.
-- Progi: domyślne w kodzie, nadpisanie na kampanię albo zestaw (NULL = dziedziczy). Stan zestawu: okno liczenia od startu
-- albo od ręcznego wznowienia po pauzie automatu (bazowe sumy z Meta w chwili wznowienia), decyzje z liczbami i powodem.
CREATE TABLE IF NOT EXISTS meta_autostop_rules (
 scope text NOT NULL CHECK(scope IN ('campaign','adset')),meta_id text NOT NULL,campaign_id text NOT NULL,
 enabled boolean,no_sale_spend_x numeric CHECK(no_sale_spend_x>0),roas_check_spend_x numeric CHECK(roas_check_spend_x>0),min_roas numeric CHECK(min_roas>0),
 updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(scope,meta_id)
);
CREATE TABLE IF NOT EXISTS meta_autostop_adsets (
 adset_id text PRIMARY KEY,account_id uuid NOT NULL,campaign_id text NOT NULL,launch_id uuid REFERENCES meta_launches(id),
 window_from timestamptz NOT NULL,baseline_spend numeric NOT NULL DEFAULT 0,baseline_purchases numeric NOT NULL DEFAULT 0,baseline_value numeric NOT NULL DEFAULT 0,
 paused_at timestamptz,last_checked_at timestamptz,last_note text,last_numbers jsonb,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS meta_autostop_decisions (
 id bigserial PRIMARY KEY,adset_id text NOT NULL,campaign_id text NOT NULL,account_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('pause','reset','skip')),rule text CHECK(rule IN ('no_sale','low_roas')),
 result text NOT NULL CHECK(result IN ('paused','dry_run','failed','noted')),reason text NOT NULL,numbers jsonb NOT NULL DEFAULT '{}',error text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meta_autostop_decisions_campaign ON meta_autostop_decisions(campaign_id,created_at DESC);
CREATE TABLE IF NOT EXISTS meta_autostop_state (id integer PRIMARY KEY CHECK(id=1),last_run_at timestamptz);
-- Faktyczny stan kampanii z panelu (shared/campaign-delivery.ts): czy reklamy się wyświetlają, a jeśli nie — dlaczego. Zapis przy każdym odczycie z Meta
-- (ekran Kampanie, panel produktu, krok campaign_state co 3 min i po każdej pauzie/wznowieniu); krok „Kampania” produktu i „Wymaga
-- uwagi” czytają bazę. since — od kiedy w tym stanie (alert dopiero po chwili, nie przy przejściu).
CREATE TABLE IF NOT EXISTS meta_campaign_state (
 campaign_id text PRIMARY KEY,account_id uuid NOT NULL,state text NOT NULL,label text NOT NULL,tone text NOT NULL,note text,
 running boolean NOT NULL,attention boolean NOT NULL,since timestamptz NOT NULL DEFAULT now(),checked_at timestamptz NOT NULL DEFAULT now()
);
-- Początek ciągłego braku emisji wymagającego uwagi (odrzucone → bez reklam to dalej ten sam okres) — alert liczy od niego.
ALTER TABLE meta_campaign_state ADD COLUMN IF NOT EXISTS attention_since timestamptz;

-- Uwagi operatora w trakcie budowy: kind='note' to uwaga dodana na roboczym podglądzie trwającej budowy
-- (bez nowej rewizji i zmiany stanu), kind='notes_edit' — zwykła poprawka, którą serwer sam zlecił z uwagami, które zastały
-- gotowy sklep. delivered_at: uwaga trafiła do agenta (get_context, preview-state albo polecenie kroku); completed_hash: wersja z nią.
ALTER TABLE store_build_edits ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'edit' CHECK(kind IN ('edit','note','notes_edit'));
ALTER TABLE store_build_edits ADD COLUMN IF NOT EXISTS delivered_at timestamptz;
CREATE INDEX IF NOT EXISTS store_build_edits_pending_notes ON store_build_edits(build_id,created_at) WHERE kind='note' AND completed_hash IS NULL;
-- Produkt gotowy do wystawienia na kampanię — ptaszek operatorki na karcie.
ALTER TABLE ai_product_search_results ADD COLUMN IF NOT EXISTS campaign_ready_at timestamptz;
-- Przypięty produkt — sekcja „Przypięte” nad listą.
ALTER TABLE ai_product_search_results ADD COLUMN IF NOT EXISTS pinned_at timestamptz;
-- Marka sklepów z AI: maile, numer zamówienia, „Sprzedaż” i kampanie czytają ją z commerce_brands, a sklep z AI
-- dostawał ją tylko od agenta (configure_fulfillment). Uzupełnienie z etapu „marka” produktu (ta sama sesja co kreator sklepu).
INSERT INTO commerce_brands(id,name,palette)
SELECT a.live_store_id,left(trim(bs.result->>'name'),200),'{}'::jsonb FROM autonomous_store_builds a JOIN stores s ON s.id=a.live_store_id
 JOIN LATERAL (SELECT result FROM app_sessions WHERE product_id=a.source_product_id AND stage='brand' AND status='completed' ORDER BY created_at DESC,id DESC LIMIT 1) bs ON true
 WHERE a.source='ai' AND s.my_brand_id IS NULL AND nullif(trim(bs.result->>'name'),'') IS NOT NULL
ON CONFLICT (id) DO NOTHING;
UPDATE stores s SET my_brand_id=a.live_store_id FROM autonomous_store_builds a
 WHERE a.source='ai' AND s.id IN (a.test_store_id,a.live_store_id) AND s.my_brand_id IS NULL AND EXISTS(SELECT 1 FROM commerce_brands b WHERE b.id=a.live_store_id);
-- Strona marki na Facebooku (facebook-pages.ts). Jedna Strona na produkt; przebieg = jedna Strona.
-- retry_from: od tej chwili liczą się nieudane próby produktu (operator „Spróbuj ponownie” po stanie manual).
CREATE TABLE IF NOT EXISTS facebook_pages (
 product_id uuid PRIMARY KEY REFERENCES ai_product_search_results(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','creating','ready','manual')),
 name text NOT NULL,source text NOT NULL DEFAULT 'auto' CHECK(source IN ('auto','operator')),
 page_id text,page_url text,error text,retry_from timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS facebook_page_runs (
 id uuid PRIMARY KEY,product_id uuid NOT NULL REFERENCES ai_product_search_results(id) ON DELETE CASCADE,request jsonb NOT NULL,
 session_id text,run_id text,state text NOT NULL DEFAULT 'starting' CHECK(state IN ('starting','running','done','failed')),
 outcome text,result jsonb,error text,created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS facebook_page_runs_created_idx ON facebook_page_runs(created_at DESC);
CREATE INDEX IF NOT EXISTS facebook_page_runs_product_idx ON facebook_page_runs(product_id,created_at DESC);
-- Wygląd i posty Strony:
-- content_version Strony gotowej z kompletem (logo, wygenerowane tło, 3 posty z grafikami, zrzut); starsze wracają do kolejki.
-- facebook_page_images: grafiki narysowane dla przebiegu (generate_image MCP), pliki w ASSET_DIR/facebook-pages/.
ALTER TABLE facebook_pages ADD COLUMN IF NOT EXISTS content_version integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS facebook_page_images (
 id uuid PRIMARY KEY,run_id uuid NOT NULL REFERENCES facebook_page_runs(id) ON DELETE CASCADE,
 placement text NOT NULL CHECK(placement IN ('cover','post')),prompt text NOT NULL,storage_key text NOT NULL,sha256 text NOT NULL,
 width integer NOT NULL,height integer NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS facebook_page_images_run_idx ON facebook_page_images(run_id,placement);

-- Agent domen: raz na sklep sesja
-- agenta dobiera adresy .com z marką i słowem o produkcie (store-domain-agent.ts); ideas = jego wolne adresy od najlepszego,
-- checked = licznik sprawdzeń w rejestratorze (limit na przebieg). rank propozycji: adresy agenta 0…n, warianty marki 100.
CREATE TABLE IF NOT EXISTS store_domain_idea_runs (
 id uuid PRIMARY KEY,build_id uuid NOT NULL REFERENCES store_launches(build_id) ON DELETE CASCADE,
 session_id text,run_id text,state text NOT NULL DEFAULT 'starting' CHECK(state IN ('starting','running','done','failed')),
 ideas jsonb NOT NULL DEFAULT '[]'::jsonb,checked integer NOT NULL DEFAULT 0,error text,created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS store_domain_idea_runs_build_idx ON store_domain_idea_runs(build_id,created_at DESC);
ALTER TABLE store_domain_quotes ADD COLUMN IF NOT EXISTS rank integer NOT NULL DEFAULT 100;

-- Karta budowy produktu: raz na wybrany SKU (product_key =
-- researchProductKey), ze zdjęć oferty i klatek filmu dostawcy (product-anatomy.ts); wklejana do każdego promptu obrazu produktu.
CREATE TABLE IF NOT EXISTS product_anatomy (
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id) ON DELETE CASCADE,product_key text NOT NULL,
 state text NOT NULL CHECK(state IN ('ready','failed')),card jsonb,error text,attempts integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(product_id,product_key)
);
-- Uwagi operatora do Strony: „Popraw Stronę” w panelu kolejkuje przebieg
-- z uwagami w poleceniu; znikają po przebiegu z kompletem.
ALTER TABLE facebook_pages ADD COLUMN IF NOT EXISTS operator_notes text;
-- Podtrzymanie logowania Facebooka: krótkie przebiegi agenta sprawdzające
-- facebook.com i portfolio w Chrome maszyny Windows; outcome ok|login_required|checkpoint|blocked|failed (facebook-pages.ts facebookSessionTick).
CREATE TABLE IF NOT EXISTS facebook_session_runs (
 id uuid PRIMARY KEY,request jsonb NOT NULL,session_id text,run_id text,
 state text NOT NULL DEFAULT 'starting' CHECK(state IN ('starting','running','done','failed')),
 outcome text,result jsonb,error text,created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS facebook_session_runs_created_idx ON facebook_session_runs(created_at DESC);
-- Instagram w „Szukaj z AI” (źródło do zaznaczenia w tej samej sesji co GetHookd).
-- Agent w Chrome maszyny Windows zapisuje na bieżąco przejrzane materiały i profile (liczniki w panelu), interakcje z potwierdzeniem
-- (unikalne na konto i cel: wznowienie nie klika drugi raz) i sprawdzenia logowania. Produkty trafiają do ai_product_search_results.
CREATE TABLE IF NOT EXISTS search_instagram_materials (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),session_id uuid NOT NULL REFERENCES ai_product_search_sessions(id),
 url text NOT NULL,post_id text,kind text NOT NULL DEFAULT 'reel' CHECK(kind IN ('reel','post','story','profile','other')),stream text,author_handle text,
 published_at text,metrics jsonb NOT NULL DEFAULT '{}',metrics_source text,
 watch_level text NOT NULL DEFAULT 'skipped' CHECK(watch_level IN ('skipped','glanced','watched')),has_product boolean NOT NULL DEFAULT false,
 outcome text NOT NULL DEFAULT 'skipped' CHECK(outcome IN ('skipped','checked','rejected','candidate','duplicate')),note text,access_limit text,
 product_id uuid REFERENCES ai_product_search_results(id),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(session_id,url)
);
CREATE INDEX IF NOT EXISTS search_instagram_materials_url ON search_instagram_materials(url);
CREATE TABLE IF NOT EXISTS search_instagram_interactions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account text NOT NULL,session_id uuid NOT NULL REFERENCES ai_product_search_sessions(id),
 target_url text NOT NULL,target_kind text NOT NULL CHECK(target_kind IN ('post','profile')),action text NOT NULL CHECK(action IN ('like','follow','not_interested')),
 intent text NOT NULL DEFAULT '',result text NOT NULL CHECK(result IN ('done','already','unavailable','failed')),confirmed boolean NOT NULL DEFAULT false,
 note text,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(account,target_url,action)
);
CREATE TABLE IF NOT EXISTS search_instagram_checks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account text NOT NULL,source text NOT NULL CHECK(source IN ('check','session')),search_session_id uuid,
 request jsonb,env_session text,env_run text,state text NOT NULL DEFAULT 'starting' CHECK(state IN ('starting','running','ok','blocked','failed')),
 logged_in boolean,username text,blocker text,note text,created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS search_instagram_checks_account ON search_instagram_checks(account,created_at DESC);
-- Ocena operatorki, osobno produktu i profilu: „dobry sklep, słaby produkt” nie jest ani akceptacją, ani zakazem marki.
CREATE TABLE IF NOT EXISTS product_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),product_id uuid NOT NULL REFERENCES ai_product_search_results(id) ON DELETE CASCADE,
 scope text NOT NULL CHECK(scope IN ('product','profile')),
 verdict text NOT NULL CHECK(verdict IN ('good_direction','weak_results','common','no_wow','bad_profile','other')),
 note text NOT NULL DEFAULT '',created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_reviews_product ON product_reviews(product_id,scope,created_at DESC);
-- Znany odrzucony produkt („za słabe wyniki”) nie wraca jako nowa propozycja; ten sam przykład podaje prompt wyszukiwania (search/instagram.ts).
INSERT INTO known_product_exclusions(name,url,family,fingerprint)
 VALUES('FoldaBake — mata do pieczenia składana w tackę','https://www.instagram.com/foldabake.example/','składana silikonowa mata do pieczenia z rantem','instagram-foldabake')
 ON CONFLICT(fingerprint) DO NOTHING;
-- Kampanie z panelu domyślnie wstrzymane: start
-- bez zaznaczonego „Uruchom od razu” idzie z publish=false (payload), a started_at to pierwsze „Wznów” kampanii w panelu (albo
-- koniec startu z publish=true). Nieudany start z kampanią w Meta (limit Meta, pauza kompensacyjna exchange'u
-- też padła, kampania wydawała poza automatem) worker sprawdza raz: campaign_guard = stan kampanii, kompensacja exchange'u i czy
-- panel ją wstrzymał. exchange_state = ostatni odczyt zlecenia (krok, kompensacja, ponowienie).
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS campaign_guard jsonb;
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS exchange_state jsonb;
-- Zwroty i spory ustawiają stan: wcześniej save_store_financial_state zmieniał
-- tylko financial_hold, więc zwrócone zamówienie zostawało w „Do zapłaty” (agent płatności mógł je opłacić u dostawcy), spór
-- wyglądał jak „Płatność do uzgodnienia”, a częściowy zwrot blokował wysyłkę na zawsze. Teraz ze zwrotów i sporów płatności:
-- store_payments.status = paid | partially_refunded | refunded | disputed (spór otwarty) | chargeback (spór przegrany);
-- store_orders.status = refunded | disputed | chargeback dla zwrotu całości i sporu — zamówienie stoi, „Do zapłaty” i agent go
-- pomijają. Częściowy zwrot nie zmienia etapu zamówienia: wysyłka idzie dalej (decyzja człowieka = zwrot reszty w Stripe).
-- Etap sprzed stanu finansowego czeka w status_before_financial (realizacja, synchronizacja z dostawcą i korekta adresu
-- aktualizują go w tym czasie) i wraca po wygranym sporze albo cofniętym zwrocie.
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS status_before_financial text;
CREATE OR REPLACE FUNCTION keep_store_order_financial_status() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF OLD.status IN ('refunded','disputed','chargeback') AND NEW.status IS DISTINCT FROM OLD.status
    AND NEW.status NOT IN ('refunded','disputed','chargeback') AND coalesce(current_setting('dropshipping.financial_status',true),'')<>'on' THEN
    NEW.status_before_financial:=NEW.status;NEW.status:=OLD.status;
  END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER keep_store_order_financial_status BEFORE UPDATE OF status ON store_orders FOR EACH ROW EXECUTE FUNCTION keep_store_order_financial_status();
CREATE OR REPLACE FUNCTION apply_store_financial_status(p_payment_id uuid) RETURNS text LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE p public.store_payments%rowtype;o public.store_orders%rowtype;v_refunded bigint;v_pending boolean;v_open boolean;v_lost boolean;
  v_status text;v_order text;v_new text;v_before text;v_hold boolean;
BEGIN
  SELECT * INTO p FROM public.store_payments WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RETURN null; END IF;
  SELECT * INTO o FROM public.store_orders WHERE id=p.store_order_id FOR UPDATE;
  -- Płatność odrzucona przy walidacji (validation_failed) zostaje sobą i nigdy nie zdejmuje blokady.
  IF p.status NOT IN ('paid','partially_refunded','refunded','disputed','chargeback') THEN
    IF NOT o.financial_hold THEN UPDATE public.store_orders SET financial_hold=true WHERE id=o.id; END IF;
    RETURN p.status;
  END IF;
  SELECT coalesce(sum(amount) FILTER(WHERE kind='refund' AND status='succeeded'),0),
    coalesce(bool_or(kind='refund' AND status IN ('pending','requires_action')),false),
    coalesce(bool_or(kind='dispute' AND status IN ('needs_response','under_review','warning_needs_response','warning_under_review')),false),
    coalesce(bool_or(kind='dispute' AND status='lost'),false)
  INTO v_refunded,v_pending,v_open,v_lost FROM public.store_financial_adjustments WHERE payment_id=p_payment_id;
  v_status:=CASE WHEN v_lost THEN 'chargeback' WHEN v_open THEN 'disputed' WHEN p.amount>0 AND v_refunded>=p.amount THEN 'refunded'
    WHEN v_refunded>0 THEN 'partially_refunded' ELSE 'paid' END;
  IF p.status<>v_status THEN UPDATE public.store_payments SET status=v_status WHERE id=p.id; END IF;
  v_order:=CASE WHEN v_status IN ('refunded','disputed','chargeback') THEN v_status END;
  v_new:=CASE WHEN v_order IS NOT NULL THEN v_order WHEN o.status IN ('refunded','disputed','chargeback') THEN coalesce(o.status_before_financial,'payment_succeeded') ELSE o.status END;
  v_before:=CASE WHEN v_order IS NULL THEN NULL WHEN o.status IN ('refunded','disputed','chargeback') THEN o.status_before_financial ELSE o.status END;
  -- Zwrot w toku, zwrot całości i spór blokują nową realizację; częściowy zwrot nie.
  v_hold:=v_pending OR v_status NOT IN ('paid','partially_refunded');
  IF (o.status,o.status_before_financial,o.financial_hold) IS DISTINCT FROM (v_new,v_before,v_hold) THEN
    PERFORM set_config('dropshipping.financial_status','on',true);
    UPDATE public.store_orders SET status=v_new,status_before_financial=v_before,financial_hold=v_hold WHERE id=o.id;
    PERFORM set_config('dropshipping.financial_status','off',true);
  END IF;
  RETURN v_status;
END; $$;
-- Uzupełnienie wierszy sprzed zmiany: tylko płatności uzgodnione do końca (bez dzierżawy, błędu i czekających zdarzeń).
SELECT apply_store_financial_status(p.id) FROM store_payments p JOIN store_financial_state s ON s.payment_id=p.id
 WHERE s.checked_at IS NOT NULL AND s.last_error IS NULL AND s.lease_token IS NULL AND s.pending_triggers='[]'::jsonb
  AND EXISTS(SELECT 1 FROM store_financial_adjustments a WHERE a.payment_id=p.id);
-- Od kiedy trwa blokada finansowa („Wymaga uwagi” po 2 h, nie od płatności sprzed tygodni) i opłacona sesja Stripe bez webhooka
-- (odczyt checkoutu co 15 min widzi payment_status=paid, a zamówienie dalej nie ma płatności).
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS financial_hold_since timestamptz;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS stripe_paid_seen_at timestamptz;
CREATE OR REPLACE FUNCTION track_store_order_financial_hold() RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF TG_OP='INSERT' OR NEW.financial_hold IS DISTINCT FROM OLD.financial_hold THEN
    NEW.financial_hold_since:=CASE WHEN NEW.financial_hold THEN now() END;
  END IF;
  RETURN NEW;
END; $$;
CREATE OR REPLACE TRIGGER track_store_order_financial_hold BEFORE INSERT OR UPDATE OF financial_hold ON store_orders FOR EACH ROW EXECUTE FUNCTION track_store_order_financial_hold();
UPDATE store_orders SET financial_hold_since=coalesce(paid_at,created_at) WHERE financial_hold AND financial_hold_since IS NULL;
-- „Wymaga uwagi” i alerty mailowe (alerty na adres operatora i jedna lista w panelu, nie w „Poczcie”).
-- Pozycje liczy operator-attention.ts z bieżącego stanu; tu zostaje ich przebieg: od kiedy, czy minęła (resolved_at), na którym
-- etapie poszedł mail (alerted_stage) i czy człowiek oznaczył ją jako załatwioną (dismissed_stage). Mail idzie raz na etap: ponownie
-- tylko po eskalacji (wyższy etap) albo po zniknięciu i powrocie problemu.
CREATE TABLE IF NOT EXISTS operator_alerts (
 key text PRIMARY KEY,kind text NOT NULL,severity text NOT NULL CHECK(severity IN ('urgent','warning')),stage integer NOT NULL,item jsonb NOT NULL,
 first_seen_at timestamptz NOT NULL DEFAULT now(),last_seen_at timestamptz NOT NULL DEFAULT now(),resolved_at timestamptz,
 alerted_stage integer,alerted_at timestamptz,dismissed_stage integer,dismissed_at timestamptz
);
CREATE INDEX IF NOT EXISTS operator_alerts_open ON operator_alerts(severity,stage) WHERE resolved_at IS NULL;
CREATE TABLE IF NOT EXISTS operator_alert_sends (
 id uuid PRIMARY KEY,kind text NOT NULL CHECK(kind IN ('immediate','digest','test')),recipient text NOT NULL,keys text[] NOT NULL DEFAULT '{}',
 subject text NOT NULL,status text NOT NULL DEFAULT 'sending' CHECK(status IN ('sending','sent','failed')),provider_message_id text,error text,
 created_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS operator_alert_sends_created ON operator_alert_sends(created_at DESC);
-- recipient: adres, na który ostatnio szły alerty; jego zmiana (także pierwsze ustawienie) to cicha linia bazowa zamiast lawiny maili.
CREATE TABLE IF NOT EXISTS operator_alert_state (id integer PRIMARY KEY CHECK(id=1),recipient text,baseline_at timestamptz,digest_on text);
-- Ostatni błąd kroku workera sprzedaży (wcześniej tylko console.error): seria błędów z rzędu trafia do „Wymaga uwagi”.
CREATE TABLE IF NOT EXISTS commerce_worker_steps (
 name text PRIMARY KEY,error_count integer NOT NULL DEFAULT 0,last_error text,error_since timestamptz,last_error_at timestamptz,last_ok_at timestamptz
);
-- Błąd przebiegu automatu wyłączania (konto, kampania) i nieudane pauzy z ostatniego przebiegu (wcześniej tylko w logu).
ALTER TABLE meta_autostop_state ADD COLUMN IF NOT EXISTS last_error text;
ALTER TABLE meta_autostop_state ADD COLUMN IF NOT EXISTS error_since timestamptz;
ALTER TABLE meta_autostop_state ADD COLUMN IF NOT EXISTS failed_pauses integer NOT NULL DEFAULT 0;
-- Dostęp do reklam ze Strony marki: ostatni świeży odczyt exchange'u (promote_pages, potem
-- /me/accounts z ADVERTISE), czy token konta reklamowego może reklamować z tej Strony. Panel odświeża go najwyżej co 2 min
-- (i od razu po „Sprawdź ponownie”); ścieżka produktu czyta stąd, czy Strona marki jest gotowa także do reklam.
CREATE TABLE IF NOT EXISTS meta_page_promotions (
 account_id uuid NOT NULL,page_id text NOT NULL,status text NOT NULL CHECK(status IN ('ELIGIBLE','ABSENT','UNVERIFIED')),
 code text,error text,checked_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(account_id,page_id)
);
-- Przerwa Meta: exchange w czasie blokady zapytań konta zwraca META_RATE_LIMITED z końcem przerwy.
-- retry_at to ten koniec; do niego Strony się nie sprawdza, a znany wcześniej stan (ELIGIBLE/ABSENT) zostaje bez zmian.
ALTER TABLE meta_page_promotions ADD COLUMN IF NOT EXISTS retry_at timestamptz;
-- Wiele rynków naraz. market_ids to zaznaczone rynki w kolejności (pierwszy = rynek główny); market_id zostaje i zawsze równa się
-- pierwszemu — starszy kod i odczyty widzą rynek główny. Migracja addytywna: dotychczasowy wybór staje się listą jednego rynku.
ALTER TABLE app_market_setting ADD COLUMN IF NOT EXISTS market_ids text[];
UPDATE app_market_setting SET market_ids=ARRAY[market_id] WHERE market_ids IS NULL OR cardinality(market_ids)=0 OR market_ids[1] IS DISTINCT FROM market_id;
-- Aktywna sesja: jedna na produkt i etap, a dla etapów rynkowych (kopie, Własne) jedna na produkt, etap i rynek — PL i DE
-- tego samego produktu pracują równolegle. Pozostałe etapy (market_id zawsze NULL) mają jedną wspólną grupę ''.
DROP INDEX IF EXISTS app_sessions_active_stage;
CREATE UNIQUE INDEX IF NOT EXISTS app_sessions_active_stage_market ON app_sessions(product_id,stage,(CASE WHEN stage IN ('creatives','own') THEN COALESCE(market_id,'pl-PL') ELSE '' END)) WHERE status IN ('queued','running');
-- Kraje produktu (flagi na liście i w nagłówku produktu): rynek trafia tu, gdy rusza dla niego praca rynkowa (createStage),
-- w kolejności dodania. Osobna tabela zamiast liczenia z sesji: lista czyta ją po kluczu jednym zapytaniem, kraj zostaje
-- przy produkcie także po odrzuceniu błędu albo usunięciu sesji, a kolejne kroki (kampania na kraj, sklep z wykrywaniem
-- kraju) mają jedno źródło listy krajów produktu. Uzupełnienie z dotychczasowych prac (reklamy, Własne, sklep, kampania)
-- jest idempotentne (ON CONFLICT) — prace sprzed rynków (market_id NULL) to Polska.
CREATE TABLE IF NOT EXISTS product_markets (
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id) ON DELETE CASCADE,market_id text NOT NULL,
 added_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(product_id,market_id)
);
INSERT INTO product_markets(product_id,market_id,added_at)
 SELECT product_id,market_id,min(at) FROM (
  SELECT s.product_id,COALESCE(s.market_id,'pl-PL') AS market_id,s.created_at AS at FROM app_sessions s WHERE s.stage IN ('creatives','own')
  UNION ALL SELECT d.product_id,COALESCE(d.market_id,'pl-PL'),d.created_at FROM store_build_drafts d WHERE d.source='ai'
  UNION ALL SELECT m.product_id,COALESCE(m.market_id,'pl-PL'),m.created_at FROM meta_launches m
 ) x WHERE EXISTS(SELECT 1 FROM ai_product_search_results p WHERE p.id=x.product_id) GROUP BY product_id,market_id
 ON CONFLICT(product_id,market_id) DO NOTHING;
-- Pakiet kampanii na kraje: jedno „Uruchom kampanie” w panelu = grupa (id = requestId panelu)
-- i osobny start (meta_launches) na każdy kraj, z request_id pochodnym od grupy i rynku (meta-launch.ts launchRequestId). request_hash
-- pilnuje, że ten sam requestId to ten sam wybór krajów, kreacji i budżetów; errors = kraje, które przy ostatnim przebiegu nie ruszyły
-- (powód). Migracja addytywna: dotychczasowe starty mają group_id NULL i działają jak dotąd.
CREATE TABLE IF NOT EXISTS meta_launch_groups (
 id uuid PRIMARY KEY,product_id uuid NOT NULL REFERENCES ai_product_search_results(id),market_ids text[] NOT NULL,budgets jsonb NOT NULL DEFAULT '{}',
 activate boolean NOT NULL DEFAULT false,request_hash text NOT NULL,errors jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meta_launch_groups_product ON meta_launch_groups(product_id,created_at DESC);
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS group_id uuid REFERENCES meta_launch_groups(id);
CREATE INDEX IF NOT EXISTS meta_launches_group ON meta_launches(group_id) WHERE group_id IS NOT NULL;
-- Wersje językowe na kraje produktu zlecane przez worker sprzedaży (store-versions.ts). Jeden wiersz na
-- sklep główny i rynek: requested — zlecona budowa wersji (request_id = derivedRequestId(sklep,'translate:'+rynek)), refused —
-- odmowa z powodem (brak trasy dostawy, odmowa zlecenia), bez ponawiania co takt — kolejną wersję zleca człowiek „Wersja językowa”;
-- waiting — chwilowy brak wyceny dostawy, kolejna próba po next_attempt_at.
CREATE TABLE IF NOT EXISTS store_translation_auto (
 source_build_id uuid NOT NULL REFERENCES store_build_runs(id) ON DELETE CASCADE,market_id text NOT NULL,
 request_id uuid NOT NULL,state text NOT NULL CHECK(state IN ('requested','refused','waiting')),
 build_id uuid REFERENCES store_build_runs(id) ON DELETE SET NULL,reason text,next_attempt_at timestamptz,attempts integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(source_build_id,market_id)
);
-- Materiały i logo konkurencji wgrane przez operatorkę nie należą do żadnej sesji etapu: lista jest w evidence produktu
-- (competitor_materials, competitor_identity.logo_asset_id), a plik w app_assets bez sesji.
ALTER TABLE app_assets ALTER COLUMN session_id DROP NOT NULL;
-- Kraje produktu z uzupełnianiem. auto_fill: kraj
-- dodany w produkcie dostaje od zera te prace rynku głównego, które dały gotowe reklamy (product-market-fill.ts); kraje dopisane
-- przez rozdział nowej pracy i backfill zostają bez uzupełniania (false), więc wdrożenie samo niczego nie zleca.
ALTER TABLE product_markets ADD COLUMN IF NOT EXISTS auto_fill boolean NOT NULL DEFAULT false;
ALTER TABLE product_markets ADD COLUMN IF NOT EXISTS fill_added_at timestamptz;
-- Jeden wiersz na produkt, kraj i pracę rynku głównego (work_key = wspólny klucz pracy krajów): zlecona (session_id), czeka po
-- błędzie (next_attempt_at, attempts) albo odmowa po kolejnych błędach (reason; „Ponów” w panelu kasuje wiersz).
CREATE TABLE IF NOT EXISTS product_market_fill (
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id) ON DELETE CASCADE,market_id text NOT NULL,work_key text NOT NULL,
 stage text NOT NULL CHECK(stage IN ('creatives','own')),source_session_id uuid REFERENCES app_sessions(id) ON DELETE SET NULL,request_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('requested','waiting','refused')),session_id uuid REFERENCES app_sessions(id) ON DELETE SET NULL,
 reason text,attempts integer NOT NULL DEFAULT 1,next_attempt_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(product_id,market_id,work_key)
);
CREATE INDEX IF NOT EXISTS product_markets_auto_fill ON product_markets(product_id) WHERE auto_fill;
-- Finał produktu (product-finale.ts). Zgoda na publikację całego
-- produktu: kto i kiedy kliknął „Opublikuj sklep”; po niej krok workera sam publikuje każdą wersję kraju po zaliczonym odbiorze (także
-- kraje dodane później). revoked_at — cofnięta zgoda (opublikowane zostają, nowe czekają na kliknięcie); ponowna zgoda zeruje cofnięcie.
CREATE TABLE IF NOT EXISTS product_publish_consent (
 product_id uuid PRIMARY KEY REFERENCES ai_product_search_results(id) ON DELETE CASCADE,
 approved_at timestamptz NOT NULL DEFAULT now(),approved_by text NOT NULL,revoked_at timestamptz,revoked_by text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Kroki finału, których system próbował sam: publikacja budowy (kind=publish, target=id budowy) i wstrzymana kampania kraju
-- (kind=campaign, target=rynek). settling — warunki kraju spełnione, kampania powstanie po next_attempt_at (czas na wybór kreacji);
-- requested — zlecone (ref_id = start kampanii); waiting — po błędzie, ponowienie po next_attempt_at; gate — czeka na konto albo
-- Stronę marki (bez liczenia prób); refused — po 3 próbach, z powodem („Wznów” w panelu).
CREATE TABLE IF NOT EXISTS product_finale_steps (
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id) ON DELETE CASCADE,kind text NOT NULL CHECK(kind IN ('publish','campaign')),
 target text NOT NULL,market_id text NOT NULL,state text NOT NULL CHECK(state IN ('settling','requested','waiting','gate','refused')),
 attempts integer NOT NULL DEFAULT 0,reason text,request_id uuid,ref_id uuid,next_attempt_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(product_id,kind,target)
);
-- Start produktu do finału: autopilot
-- po marce prowadzi też nasze reklamy i nasz sklep, a na decyzji człowieka czeka włączony. gate — na co czeka (offer, price, shipping,
-- domain, merchant, product, store, copy_pick — wybór reklam konkurencji do kopii, copies, own, favorites), gate_text — krótka decyzja („zatwierdź cenę”), gate_detail — powód do
-- podpowiedzi. retries — chwilowe błędy uruchomień autopilota: {zadanie: {n, at, reason}} (3 próby co 10 min, potem zatrzymanie z powodem).
ALTER TABLE product_autopilot ADD COLUMN IF NOT EXISTS gate text;
ALTER TABLE product_autopilot ADD COLUMN IF NOT EXISTS gate_text text;
ALTER TABLE product_autopilot ADD COLUMN IF NOT EXISTS gate_detail text;
ALTER TABLE product_autopilot ADD COLUMN IF NOT EXISTS retries jsonb NOT NULL DEFAULT '{}';
-- Uzgadnianie nieudanego startu z kampanią w Meta („Nieudany start”, a kampania powstała w całości):
-- worker porównuje strukturę kampanii z planem startu i sam dokłada brakujące zestawy i reklamy (wstrzymane), najwyżej 3 próby.
-- {state: waiting|refused|done, attempts, nextAt, missing, total, error, reason, manual, checkedAt}; refused = powód i „Wznów” w panelu.
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS completion jsonb;
-- Powielenie pracy na kraj z nieaktualnym kolorem (SKU koloru polskiej kopii spoza listy kolorów po
-- zmianie oferty AliExpress, powód „Tego koloru nie ma na liście kolorów produktu”): od tej wersji uzupełnianie odrzuca SKU spoza
-- listy (gdy nie zostaje żaden — kolor główny), więc wpisy stojące na tym powodzie wracają do kolejki od razu, z nową pulą prób.
-- Jednorazowo i idempotentnie: powód znika, kolejny start nic tu nie zmienia.
UPDATE product_market_fill SET state='waiting',attempts=0,reason=NULL,next_attempt_at=now(),updated_at=now()
 WHERE state IN ('waiting','refused') AND reason LIKE 'Tego koloru nie ma na liście kolorów%';
-- Ulubione między krajami (market-favorites.ts):
-- kreacja, która dostała już decyzję z innego kraju — odziedziczoną przy powstaniu (source=inherited, from_asset_id = odpowiednik)
-- albo z kliknięcia serduszka przy niej lub przy jej odpowiedniku (source=click). Taka kreacja nie jest dziedziczona drugi raz, więc
-- ręczna zmiana nie wraca sama.
CREATE TABLE IF NOT EXISTS market_favorite_marks (
 product_id uuid NOT NULL REFERENCES ai_product_search_results(id) ON DELETE CASCADE,asset_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('inherited','click')),from_asset_id uuid,favorite boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(product_id,asset_id)
);
-- Kontrola doręczeń maili do klientów: worker czyta stan każdej
-- nadanej wiadomości w Resend (doręczona, odbita, spam, wstrzymana, opóźniona) aż do stanu końcowego, najwyżej 3 doby po nadaniu.
-- provider_next_check_at rośnie z odstępami; odbicie i podobne trafiają do last_error dyspozycji i zamówienia oraz do „Wymaga uwagi”.
ALTER TABLE store_order_email_deliveries ADD COLUMN IF NOT EXISTS provider_checked_at timestamptz;
ALTER TABLE store_order_email_deliveries ADD COLUMN IF NOT EXISTS provider_next_check_at timestamptz;
ALTER TABLE store_order_email_deliveries ADD COLUMN IF NOT EXISTS provider_check_count integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS store_order_email_delivery_monitor_idx ON store_order_email_deliveries(provider_next_check_at) WHERE status='sent' AND provider_message_id IS NOT NULL;
-- Kopia wysłanego maila w Poczcie: potwierdzenie i wiadomość o przesyłce zapisane jako wiadomość wychodząca sklepu
-- (direction='out', verified_order_id = zamówienie, delivery_id = dyspozycja), raz na dyspozycję; stan = ostatni stan z Resend.
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS delivery_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS store_inbox_messages_delivery_uidx ON store_inbox_messages(delivery_id) WHERE delivery_id IS NOT NULL;
-- Zdarzenia ścieżki zakupu do Meta Conversions API z serwera: PageView, ViewContent, AddToCart, InitiateCheckout —
-- te same eventID co piksel w przeglądarce (Meta skleja duplikaty), wyłącznie po zgodzie klienta na cookies Meta. Trwała kolejka
-- z ponowieniami jak przy zakupach; wiersze starsze niż 14 dni usuwa worker.
CREATE TABLE IF NOT EXISTS store_meta_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_id uuid NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
 event_name text NOT NULL CHECK(event_name IN ('PageView','ViewContent','AddToCart','InitiateCheckout')),event_id text NOT NULL,
 payload jsonb NOT NULL,status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
 attempt_count integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),processing_token uuid,processing_started_at timestamptz,
 last_error text,result jsonb,sent_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(store_id,event_name,event_id)
);
CREATE INDEX IF NOT EXISTS store_meta_events_due ON store_meta_events(next_attempt_at) WHERE status='pending';
CREATE INDEX IF NOT EXISTS store_meta_events_store_time ON store_meta_events(store_id,created_at DESC);
-- Zdjęcia pozycji w kasie Stripe:
-- packshot na czystej bieli osobno dla każdego koloru (SKU) i dla produktu bez kolorów (sku_id=''), rysowany z autorytatywnego
-- zdjęcia SKU z AliExpress i zdjęcia koloru ze sklepu, przycięty do kwadratu i sprawdzony (tło, kadr, zgodność z SKU).
-- Klucz: produkt, SKU i zdjęcie źródłowe — nowa wersja sklepu nie rysuje go od nowa. Plik w ASSET_DIR/checkout-images/<id>.jpg.
CREATE TABLE IF NOT EXISTS store_checkout_images (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),product_id uuid NOT NULL,sku_id text NOT NULL DEFAULT '',source_key text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','generating','ready','failed')),method text,
 attempt_count integer NOT NULL DEFAULT 0,lease_until timestamptz,next_attempt_at timestamptz NOT NULL DEFAULT now(),
 sha256 text,width integer,height integer,review jsonb,last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(product_id,sku_id,source_key)
);
CREATE INDEX IF NOT EXISTS store_checkout_images_lookup ON store_checkout_images(product_id,sku_id,updated_at DESC) WHERE status='ready';
-- „Własne” krajów jako tłumaczenia 1:1 (own-translations.ts, own/translate.ts): kreacja kraju powstała z ulubionej kreacji rynku głównego wskazuje ją jawnie — jedno
-- tłumaczenie oryginału na kraj (ponowienie przerabia tę samą kreację). Usunięcie oryginału nie usuwa tłumaczenia.
ALTER TABLE own_creatives ADD COLUMN IF NOT EXISTS source_creative_id uuid REFERENCES own_creatives(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS own_creatives_translation ON own_creatives(source_creative_id,(COALESCE(market_id,'pl-PL'))) WHERE source_creative_id IS NOT NULL;
-- Ulubione między krajami obejmują tłumaczenia „Własnych”: wpis decyzji kreacji własnej ma w asset_id identyfikator kreacji (serduszko
-- idzie za kreacją przez kolejne wersje), kind odróżnia go od pliku kopii.
ALTER TABLE market_favorite_marks ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'copy';
-- Uzupełnianie krajów nie powtarza już od zera „Własnych” z obrazem (kraj dostaje tłumaczenia ulubionych): wpisy kolejki takich prac,
-- które jeszcze nie ruszyły (czekają albo odmówione), znikają — prace już zlecone (requested) kończą się jak dotąd. Idempotentne:
-- takie wpisy nie powstają już w kodzie, więc kolejny start nic tu nie zmienia.
DELETE FROM product_market_fill f WHERE f.stage='own' AND f.state IN ('waiting','refused') AND f.work_key NOT LIKE 'translate:%'
 AND EXISTS(SELECT 1 FROM app_sessions s WHERE s.id=f.source_session_id AND (s.input->'options'->'own'->>'job'='auto_source'
  OR s.input->'options'->'own'->>'job'='concepts' AND COALESCE(s.input->'options'->'own'->>'medium','obraz')='obraz'));
-- Build aplikacji przy sesjach (w trakcie rolling update stary pod nie może brać z kolejki sesji, których joba
-- nie zna). app_builds: build (APP_GIT_SHA) z pierwszym i ostatnim zgłoszeniem poda;
-- app_sessions.app_build: build, który zapisał sesję — domyślnie z ustawienia połączenia app.build (backend/db.ts). Pod nie bierze z kolejki
-- sesji nowszego, działającego buildu (backend/app-build.ts). Kolumna bez wartości dla istniejących wierszy, domyślna dopiero potem
-- (ADD COLUMN z domyślną wpisałby wszystkim build poda wykonującego migrację).
CREATE TABLE IF NOT EXISTS app_builds (
 sha text PRIMARY KEY,first_seen_at timestamptz NOT NULL DEFAULT now(),last_seen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS app_build text;
ALTER TABLE app_sessions ALTER COLUMN app_build SET DEFAULT NULLIF(current_setting('app.build',true),'');
-- Znaczniki przebiegów workerów jednej kopii (backend/db.ts SesjaBlokad): blokada doradcza znika razem z połączeniem
-- blokad, a znacznik zostaje do końca przebiegu (odnawiany co 5 s). Inny proces nie zaczyna, dopóki znacznik jest świeży.
CREATE TABLE IF NOT EXISTS app_jedna_kopia (
 klucz text PRIMARY KEY,wlasciciel text NOT NULL,odnowiono timestamptz NOT NULL DEFAULT now()
);
-- Automatyczna poprawka terminu dostawy przy publikacji. Gdy termin oferty zmienił się po odbiorze, serwer sam zleca poprawkę strony z nowym terminem (kind 'delivery_edit'),
-- a po jej zaliczonym odbiorze publikacja rusza dalej z tym samym zatwierdzeniem „Opublikuj”.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='store_build_edits'::regclass AND conname='store_build_edits_kind_check' AND pg_get_constraintdef(oid) NOT LIKE '%delivery_edit%') THEN
  ALTER TABLE store_build_edits DROP CONSTRAINT store_build_edits_kind_check;
  ALTER TABLE store_build_edits ADD CONSTRAINT store_build_edits_kind_check CHECK(kind IN ('edit','note','notes_edit','delivery_edit'));
 END IF;
END $$;
-- „Dostosuj sklep do nowej oferty” (dostawca zmienił się po publikacji sklepu): poprawka sklepu z notatką
-- o rozjazdach z obecną ofertą AliExpress (kind 'supplier_edit'); po zaliczonym odbiorze publikacja rusza sama.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='store_build_edits'::regclass AND conname='store_build_edits_kind_check' AND pg_get_constraintdef(oid) NOT LIKE '%supplier_edit%') THEN
  ALTER TABLE store_build_edits DROP CONSTRAINT store_build_edits_kind_check;
  ALTER TABLE store_build_edits ADD CONSTRAINT store_build_edits_kind_check CHECK(kind IN ('edit','note','notes_edit','delivery_edit','supplier_edit'));
 END IF;
END $$;
-- Paczka po wysyłce i adres przekazania. store_parcel_events: każdy wpis śledzenia dostawcy i każdy mail
-- przewoźnika na adres przekazania (paczka-<zamówienie>@domena sklepu) z etapem z zamkniętej listy (parcel-tracking.ts); milestone
-- NULL = zwrot czeka na klasyfikację AI. parcel_phrases: etap raz sklasyfikowanego zwrotu (reguła, AI albo operator), wspólny dla
-- wszystkich zamówień (reguły nie trafiają do tabeli — są w kodzie). Stan paczki zamówienia (parcel_*) liczy refreshParcelState; parcel_notified_rank to najwyższy etap, o którym
-- klient już dostał mail (mail z numerem przesyłki też go podnosi), więc spóźniona synchronizacja wysyła jeden mail o bieżącym
-- etapie zamiast serii zaległych.
CREATE TABLE IF NOT EXISTS store_parcel_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),store_order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
 source text NOT NULL CHECK(source IN ('supplier','mail')),event_at timestamptz NOT NULL,text text NOT NULL,location text,
 phrase_key text NOT NULL,milestone text CHECK(milestone IN ('info','shipped','in_transit','in_country','out_for_delivery','pickup_ready','delivered','delivery_failed','returning')),
 detail jsonb NOT NULL DEFAULT '{}',message_id uuid,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(store_order_id,source,event_at,phrase_key)
);
CREATE INDEX IF NOT EXISTS store_parcel_events_order ON store_parcel_events(store_order_id,event_at DESC);
CREATE INDEX IF NOT EXISTS store_parcel_events_unclassified ON store_parcel_events(phrase_key) WHERE milestone IS NULL;
CREATE TABLE IF NOT EXISTS parcel_phrases (
 phrase_key text PRIMARY KEY,sample text NOT NULL,
 milestone text NOT NULL CHECK(milestone IN ('info','shipped','in_transit','in_country','out_for_delivery','pickup_ready','delivered','delivery_failed','returning')),
 source text NOT NULL CHECK(source IN ('ai','operator')),created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS parcel_milestone text;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS parcel_milestone_at timestamptz;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS parcel_problem text;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS parcel_problem_at timestamptz;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS parcel_carrier text;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS parcel_pickup jsonb;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS parcel_notified_rank integer NOT NULL DEFAULT 0;
-- Poczta: mail na adres przekazania jest przypięty do zamówienia (parcel_order_id), a parcel_state mówi, czy AI już go odczytało.
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS parcel_order_id uuid;
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS parcel_state text CHECK(parcel_state IN ('pending','done','failed'));
CREATE INDEX IF NOT EXISTS store_inbox_parcel_pending ON store_inbox_messages(created_at) WHERE parcel_state='pending';
-- Maile o etapach paczki to kolejne rodzaje tej samej trwałej dyspozycji (jedna wiadomość na zamówienie i rodzaj).
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='store_order_email_deliveries'::regclass AND conname='store_order_email_deliveries_kind_check' AND pg_get_constraintdef(oid) NOT LIKE '%parcel_problem%') THEN
  ALTER TABLE store_order_email_deliveries DROP CONSTRAINT store_order_email_deliveries_kind_check;
  ALTER TABLE store_order_email_deliveries ADD CONSTRAINT store_order_email_deliveries_kind_check CHECK(kind IN ('confirmation','tracking','parcel_in_country','parcel_out_for_delivery','parcel_pickup_ready','parcel_delivered','parcel_problem'));
 END IF;
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='store_order_email_decisions'::regclass AND conname='store_order_email_decisions_kind_check' AND pg_get_constraintdef(oid) NOT LIKE '%parcel_problem%') THEN
  ALTER TABLE store_order_email_decisions DROP CONSTRAINT store_order_email_decisions_kind_check;
  ALTER TABLE store_order_email_decisions ADD CONSTRAINT store_order_email_decisions_kind_check CHECK(kind IN ('confirmation','tracking','parcel_in_country','parcel_out_for_delivery','parcel_pickup_ready','parcel_delivered','parcel_problem'));
 END IF;
END $$;
-- Logowanie przez link (backend/service-login.ts): okno logowania serwisu agenta (Facebook, Instagram, AliExpress)
-- w Chrome maszyny, obsługiwane z panelu. Kto (sesja panelu — skrót, IP, przeglądarka) i kiedy; haseł i kodów nie zapisujemy.
CREATE TABLE IF NOT EXISTS service_logins (
 id uuid PRIMARY KEY,service text NOT NULL,worker_id text NOT NULL,url text NOT NULL,runtime_login_id text NOT NULL,
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','done','closed','failed')),
 opened_by text NOT NULL,opened_ip text,opened_agent text,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,
 finished_at timestamptz,check_started jsonb,error text
);
CREATE INDEX IF NOT EXISTS service_logins_created_idx ON service_logins(created_at DESC);
-- Logowanie przez agenta: zamiast
-- okna przeglądarki panel ma formularz, a konto loguje sesja agenta w Chrome właściwej maszyny (to samo urządzenie i IP), pytając
-- człowieka o kod albo potwierdzenie przez MCP „aplikacja” (backend/service-login.ts). Wiersz to jedno logowanie: kto (sesja panelu,
-- IP, przeglądarka), kiedy, przebieg środowiska, wynik agenta (status, widoczna nazwa konta) i login jako podpowiedź następnego
-- logowania (e-mail, telefon albo nazwa — nie sekret). Hasła, kody i treść pytań są tylko w pamięci procesu; tu ich nie ma.
-- Dawne kolumny okna (url, runtime_login_id) zostają dla historii, bez NOT NULL. Jedno trwające logowanie na serwis (indeks unikalny).
ALTER TABLE service_logins ALTER COLUMN url DROP NOT NULL;
ALTER TABLE service_logins ALTER COLUMN runtime_login_id DROP NOT NULL;
ALTER TABLE service_logins ADD COLUMN IF NOT EXISTS login_hint text;
ALTER TABLE service_logins ADD COLUMN IF NOT EXISTS session_id text;
ALTER TABLE service_logins ADD COLUMN IF NOT EXISTS run_id text;
ALTER TABLE service_logins ADD COLUMN IF NOT EXISTS request jsonb;
ALTER TABLE service_logins ADD COLUMN IF NOT EXISTS outcome text;
ALTER TABLE service_logins ADD COLUMN IF NOT EXISTS account text;
ALTER TABLE service_logins ADD COLUMN IF NOT EXISTS result jsonb;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='service_logins'::regclass AND conname='service_logins_state_check' AND pg_get_constraintdef(oid) NOT LIKE '%running%') THEN
  ALTER TABLE service_logins DROP CONSTRAINT service_logins_state_check;
  ALTER TABLE service_logins ADD CONSTRAINT service_logins_state_check CHECK(state IN ('open','closed','starting','running','done','failed','cancelled'));
 END IF;
END $$;
DROP INDEX IF EXISTS service_logins_open_idx;
-- Okna sprzed zmiany (środowisko i tak je zamknęło po 10 min) — zamknięte także w historii.
UPDATE service_logins SET state='closed',finished_at=coalesce(finished_at,now()) WHERE state='open';
CREATE UNIQUE INDEX IF NOT EXISTS service_logins_active_idx ON service_logins(service) WHERE state IN ('starting','running');
CREATE INDEX IF NOT EXISTS service_logins_success_idx ON service_logins(service,finished_at DESC) WHERE outcome='zalogowane';

-- „Uruchom kampanię” jako zlecenie (kilka krajów naraz kończy się „local rate limit… Retry after 1 seconds” w połowie startu).
-- Start kraju to wiele zmian w Meta (reklamy, zestawy, kampania),
-- a poziom Limited przepuszcza ok. jednego kraju na 5 min — zlecenie zapisuje kliknięcie (budżety z potwierdzenia), a serwer
-- włącza po kolei reklamy, zestawy i na końcu kampanię, po przerwie Meta sam od miejsca, w którym stanął. started_at — gdy wszystko działa.
-- {requestedAt,budgets,state:'waiting'|'done'|'failed',nextAt,attempts,error,lockedUntil}
ALTER TABLE meta_launches ADD COLUMN IF NOT EXISTS start_request jsonb;

-- Filtr spamu Poczty (mail-spam.ts): nowe
-- wiadomości z zewnątrz ocenia gpt-6.1-terra przez bramkę modeli klastra. NULL = jeszcze nie sprawdzona (widoczna jak zwykła);
-- 'spam' chowa ją do folderu „Spam”, 'failed' po kilku nieudanych próbach zostaje w skrzynce. spam_by: ai | rule (klient, nasz sklep,
-- wcześniejsza decyzja o nadawcy) | operator („To spam” / „To nie spam” w Poczcie — filtr już jej nie zmienia).
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS spam_state text CHECK(spam_state IN ('clean','spam','failed'));
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS spam_by text CHECK(spam_by IN ('ai','rule','operator'));
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS spam_reason text;
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS spam_attempts int NOT NULL DEFAULT 0;
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS spam_checked_at timestamptz;
CREATE INDEX IF NOT EXISTS store_inbox_spam_pending ON store_inbox_messages(created_at) WHERE spam_state IS NULL AND direction='in' AND parcel_order_id IS NULL AND verified_order_id IS NULL;

-- Wyniki Meta w bazie (meta-insights.ts). Krok workera odczytuje dzienne wyniki kampanii, zestawów i reklam oknami (dziś/wczoraj co 5 min, tydzień co
-- godzinę, 31 dni co 12 h) — ekrany Kampanii, raport i automat wyłączania czytają bazę zamiast pytać Meta przy każdym wejściu.
-- row: wiersz z exchange'u (dateStart, campaignId, adsetId, adId, spend, impressions, clicks, purchases, purchaseValue i reszta pól).
CREATE TABLE IF NOT EXISTS meta_insight_rows (
 account_id uuid NOT NULL,level text NOT NULL CHECK(level IN ('campaign','adset','ad')),day date NOT NULL,object_id text NOT NULL,
 campaign_id text NOT NULL,adset_id text,row jsonb NOT NULL,fetched_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,level,day,object_id)
);
CREATE INDEX IF NOT EXISTS meta_insight_rows_campaign ON meta_insight_rows(account_id,level,campaign_id,day);
-- Dzień odczytany (także bez wierszy = brak emisji): okres jest „w bazie”, gdy każdy jego dzień ma odczyt.
CREATE TABLE IF NOT EXISTS meta_insight_days (
 account_id uuid NOT NULL,level text NOT NULL CHECK(level IN ('campaign','adset','ad')),day date NOT NULL,synced_at timestamptz NOT NULL,
 PRIMARY KEY(account_id,level,day)
);
-- Stan odświeżania konta: błąd i odsunięcie po przerwie Meta, ostatni udany przebieg; requested_at — konto, o które pytał ekran.
CREATE TABLE IF NOT EXISTS meta_insight_sync (
 account_id uuid PRIMARY KEY,timezone text,requested_at timestamptz,last_ok_at timestamptz,
 error_count int NOT NULL DEFAULT 0,last_error text,error_at timestamptz,error_since timestamptz,retry_at timestamptz
);

-- Anonimowa ścieżka klienta w sklepie bez cookies (store-stats.ts): krok jednego wczytania strony (visit = losowy numer z pamięci karty, bez cookies i localStorage),
-- czas od wejścia, szczegół kroku i klasa urządzenia (iPhone/Android/komputer, aplikacja, główna wersja systemu). Bez IP i pełnej
-- przeglądarki; 120 dni. Nic z tego nie idzie do Meta.
CREATE TABLE IF NOT EXISTS store_funnel_events (
 id bigserial PRIMARY KEY,build_id uuid NOT NULL,market_id text,visit text NOT NULL,step text NOT NULL,ms int,detail jsonb,
 device text,app text,os text,at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_funnel_events_build_at ON store_funnel_events(build_id,at);
CREATE INDEX IF NOT EXISTS store_funnel_events_visit ON store_funnel_events(build_id,visit);
-- Kreacje dokładane do kampanii kraju, która już powstała (campaign-additions.ts): zlecenie z panelu kampanii na kreację w kampanii jednego startu kraju.
-- ad_name zapisane przed wysłaniem do Meta — zgubiona odpowiedź uzgadniana po nazwie, bez drugiej reklamy. waiting → done (reklama
-- w Meta) albo refused (powód; ponowne serduszko w panelu wraca do waiting z nową pulą prób).
CREATE TABLE IF NOT EXISTS meta_campaign_additions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),launch_id uuid NOT NULL REFERENCES meta_launches(id) ON DELETE CASCADE,asset_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','done','refused')),attempts integer NOT NULL DEFAULT 0,next_at timestamptz,locked_until timestamptz,
 ad_name text,meta_ad_id text,meta_adset_id text,error text,reason text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(launch_id,asset_id)
);
CREATE INDEX IF NOT EXISTS meta_campaign_additions_due ON meta_campaign_additions(next_at) WHERE state='waiting';

-- Anulowanie zamówienia i automatyczny zwrot (order-cancel.ts):
-- jedno anulowanie na zamówienie. source: link „Anuluj zamówienie” z maila (customer_link), prośba w mailu do sklepu (customer_mail)
-- albo zamówienie, którego nie da się zrealizować (unfulfillable: towar wyprzedany u dostawcy, zamówienie zamknięte bez wysyłki).
-- state: requested → supplier_cancel (opłacone u dostawcy — agent anuluje w AliExpress) → refunded; shipped — paczka już wyszła,
-- anulować się nie da; failed — wymaga człowieka (error). Zwrot w Stripe z kluczem idempotencji zamówienia, mail do klienta
-- przez kolejkę Poczty (store_inbox_messages, headers.kind) — każdy rodzaj maila raz.
CREATE TABLE IF NOT EXISTS store_order_cancellations (
 order_id uuid PRIMARY KEY REFERENCES store_orders(id) ON DELETE CASCADE,
 source text NOT NULL CHECK(source IN ('customer_link','customer_mail','unfulfillable')),
 state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','supplier_cancel','refunded','shipped','failed')),
 reason text,requested_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 supplier_cancel_since timestamptz,refund_id text,refunded_at timestamptz,error text,message_id uuid
);
CREATE INDEX IF NOT EXISTS store_order_cancellations_open ON store_order_cancellations(state) WHERE state IN ('requested','supplier_cancel');
-- Prośba o anulowanie w mailu klienta (order-cancel.ts cancelMailTick): jedno pytanie do modelu na wiadomość klienta po zamówieniu.
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS cancel_checked_at timestamptz;
ALTER TABLE store_inbox_messages ADD COLUMN IF NOT EXISTS cancel_verdict jsonb;
-- Anulowania w AliExpress zlecone agentowi płatności w tym samym przebiegu co płatności (commerce-supplier-pay.ts).
ALTER TABLE supplier_pay_runs ADD COLUMN IF NOT EXISTS cancels jsonb NOT NULL DEFAULT '[]'::jsonb;
-- Ponowne zamówienie po zamknięciu u dostawcy z naszej winy (supplier-reorder.ts): pod blokadą zamówienia i zadania sprawdza, że
-- zamknięte jest dokładnie to zamówienie AliExpress, nic nie wyszło, klient nie anulował i nie dostał zwrotu, a rund jest mniej niż
-- p_max_rounds. Zapisuje poprzednie zamówienie w store_supplier_reorders, czyści stan AliExpress i oddaje zadanie do kolejki jako
-- nową rundę (attempt_count od zera). Zwraca numer nowej rundy albo NULL, gdy warunki się zmieniły.
CREATE OR REPLACE FUNCTION reorder_store_fulfillment_after_supplier_close(p_order_id uuid, p_aliexpress_order_id text, p_reason text, p_max_rounds integer)
RETURNS integer LANGUAGE plpgsql SET search_path TO '' AS $$
declare
  v_order public.store_orders%rowtype;
  v_job public.store_fulfillment_jobs%rowtype;
begin
  select o.* into v_order from public.store_orders o where o.id = p_order_id for update;
  if not found then
    return null;
  end if;
  select j.* into v_job from public.store_fulfillment_jobs j where j.store_order_id = p_order_id for update;
  if not found or v_job.status <> 'succeeded' or v_job.supplier_round >= p_max_rounds then
    return null;
  end if;
  if v_order.paid_at is null or trim(coalesce(v_order.aliexpress_order_id, '')) <> trim(coalesce(p_aliexpress_order_id, ''))
     or nullif(trim(p_aliexpress_order_id), '') is null
     or upper(trim(coalesce(v_order.aliexpress_status, ''))) not in ('CLOSED', 'CANCELLED', 'CANCELED')
     or nullif(trim(v_order.tracking_number), '') is not null
     or v_order.status in ('refunded', 'partially_refunded', 'disputed', 'chargeback')
     or exists(select 1 from public.store_order_cancellations c where c.order_id = v_order.id) then
    return null;
  end if;
  insert into public.store_supplier_reorders (store_order_id, fulfillment_job_id, round, previous_aliexpress_order_id, previous_aliexpress_status,
    previous_raw_status, reason)
  values (v_order.id, v_job.id, v_job.supplier_round + 1, trim(v_order.aliexpress_order_id), v_order.aliexpress_status, v_order.aliexpress_raw_status, p_reason);
  update public.store_orders
  set status = 'fulfillment_retry', aliexpress_order_id = null, aliexpress_status = null, aliexpress_status_updated_at = null,
      aliexpress_raw_status = null, aliexpress_sync_error = null, next_aliexpress_sync_at = null, fulfilled_at = null, last_error = null
  where id = v_order.id;
  update public.store_fulfillment_jobs
  set status = 'pending', supplier_round = v_job.supplier_round + 1, attempt_count = 0, next_retry_at = now(), error_message = null,
      response_payload = null, processing_token = null, processing_started_at = null, processed_at = null
  where id = v_job.id;
  return v_job.supplier_round + 1;
end;
$$;

-- Jeden cel automatycznej aktualizacji AliExpress: restart i dwa pody nie zlecają tej samej płatnej poprawki ponownie.
ALTER TABLE store_build_edits ADD COLUMN IF NOT EXISTS supplier_sync_key text;

-- Sprzątanie nieużywanych wersji sklepów (store-version-cleanup.ts): wiersze spisu wersji usuniętej z dysku przechodzą
-- tutaj (kopia assets-backup przestaje ich szukać), a katalog znika po kilku godzinach (removed_at). Plik zostaje w wersjonowanym
-- kubełku pod assets/files/<storage_key>; ten wpis mówi, co i kiedy zdjęto z dysku.
CREATE TABLE IF NOT EXISTS store_file_removed (
 storage_key text NOT NULL,sha256 text NOT NULL,size_bytes bigint NOT NULL,kind text NOT NULL,build_id uuid,created_at timestamptz,
 marked_at timestamptz NOT NULL DEFAULT now(),removed_at timestamptz,PRIMARY KEY(storage_key,marked_at)
);
CREATE INDEX IF NOT EXISTS store_file_removed_pending ON store_file_removed(marked_at) WHERE removed_at IS NULL;
CREATE TABLE IF NOT EXISTS store_version_cleanup (
 id integer PRIMARY KEY CHECK(id=1),lease_until timestamptz,lease_token uuid,last_run_at timestamptz,mode text,summary jsonb
);
