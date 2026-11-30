import {approveStoreDesign,DesignApprovalRefused} from './store-design-approval';
import { timingSafeEqual, createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { baza } from "./db";
import { getProduct } from "./workflow";
import catalog from "./store-template-catalog.json";
import {launchBuild,selectTrialPair,holdTrialBatch,previewToSale,canSellPreview,PreviewSaleRefused,resumeDeliverySetup,setManualPrice,confirmCurrentDelivery,resumeBlockedReview,resumeStoppedBuild} from './store-runtime';
import {REVIEW_FAILED_SQL} from './store-blocker';
import {byteRange} from './byte-range';
import {STORE_INSTRUCTION_VERSION} from './store-instructions';
import {ensureLaunch,approveDomain,saveMerchant,merchantProfile,merchantSchema,MERCHANT_LABELS} from './store-launch';
import {saleStatus,approvePublish} from './store-sale';
import {inboxList,inboxRead,inboxReply,inboxAttachment,inboxSpam} from './store-inbox';
import {preparedStoreProduct} from './store-product-preparation';
import {OfferUnavailable,buildCountry,marketCountry,offerUnavailable} from './supplier-availability';
import {storeProgress} from './store-progress';
import {DeleteRefused,EditRefused,deleteStore,stopStore,requestStoreEdit,startSupplierEdit,storeEditView,storeTargetSchema,OPERATOR_NOTES_JOIN} from './store-edits';
import {storeDrift,supplierEditNotes} from './store-drift';
import {selectedOffer} from './supplier-availability';
import {withWorkingPreview} from './store-working-preview';
import {templateEmbedUrl,templateMirrorUrl} from './store-template-embed';
import {mozliwosci,srodowiskoPodpiete} from './srodowisko';
import {LEGACY_MARKET_ID,marketForNewWork,MarketConflict} from './markets';
import {requestStoreTranslation,canTranslateStore,TranslationRefused} from './store-translation';
import {storeVersions} from './store-versions';
const appOrigin=()=>process.env.APP_ORIGIN||'http://localhost:8080';

export const BUILD_POLICY = {
  transport: "srodowisko-session",
  agent: "claude",
  model: "claude-opus-5-5",
  effort: "xhigh",
} as const;
export function builderServiceAuthenticated(req: Request) {
  const expected = process.env.STORE_BUILDER_SERVICE_KEY;
  const actual = req.headers.get("authorization")?.replace(/^Bearer /, "");
  return (
    !!expected &&
    expected.length >= 32 &&
    !!actual &&
    timingSafeEqual(
      createHash("sha256").update(actual).digest(),
      createHash("sha256").update(expected).digest(),
    )
  );
}
const response = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const inputSchema = z
  .object({
    action: z.enum(["catalog", "save", "list", "versions", "edit", "delete", "stop", "to_sale", "resume_delivery", "translate", "launch", "status", "trial_pair", "trial_hold", "launch_status", "domain_approve", "domain_refresh", "publish_approve", "merchant_get", "merchant_save", "inbox_list", "inbox_read", "inbox_reply", "inbox_attachment", "inbox_spam", "manual_price", "confirm_delivery", "resume_review", "resume_build", "approve_design", "adapt_supplier"]),
    base_hash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
    // Cena ręczna (manual_price): kolejne ceny w groszach albo następna obniżka.
    steps:z.array(z.number().int()).max(5).optional(),
    next:z.boolean().optional(),
    target:storeTargetSchema.nullable().optional(),
    build_ids:z.array(z.string().uuid()).length(2).optional(),
    not_before:z.string().datetime().optional(),
    // Walidacja pól sprzedawcy niżej (merchant_save), żeby formularz dostał nazwy błędnych pól zamiast ogólnego błędu.
    merchant:z.record(z.unknown()).optional(),
    quote_id:z.string().uuid().optional(),
    message_id:z.string().uuid().optional(),
    attachment_id:z.string().uuid().optional(),
    reply_text:z.string().trim().min(1).max(20000).optional(),
    // Folder Poczty i „To spam” / „To nie spam” (mail-spam.ts).
    folder:z.enum(['inbox','spam']).optional(),
    spam:z.boolean().optional(),
    draft_id:z.string().uuid().optional(),
    // Rynek sklepu: rewizja globalnego ustawienia widziana przez panel przy zapisie wyboru.
    market_revision:z.number().int().min(0).optional(),
    // Kraj wersji językowej (translate, jawny: kraj produktu wybrany w panelu).
    market_id:z.string().min(5).max(10).optional(),
    build_mode:z.enum(['full','visual_preview']).optional(),
    build_effort:z.enum(['high','xhigh']).optional(),
    trial_batch:z.string().regex(/^[a-z0-9-]{1,80}$/).optional(),
    build_id:z.string().uuid().optional(),
    product_id: z.string().uuid().optional(),
    request_id: z.string().uuid().optional(),
    template_id: z.string().max(80).optional(),
    notes: z.string().max(12000).default(""),
    snapshot: z.record(z.unknown()).optional(),
  })
  .strict();
export function templateById(id: string | undefined) {
  return catalog.find((item) => item.id === id);
}
export function publicTemplate(item: (typeof catalog)[number]) {
  const mobile = item as typeof item & {mobile_video_file?:string;mobile_poster_file?:string};
  return {
    ...item,
    video_url: `/api/store-builder/media/${item.preview_video_file}`,
    poster_url: `/api/store-builder/media/${item.poster_file}`,
    ...(mobile.mobile_video_file?{mobile_video_url:`/api/store-builder/media/${item.mobile_preview_video_file}`,mobile_poster_url:`/api/store-builder/media/${mobile.mobile_poster_file}`}:{})
  };
}
/**
 * Nasz sklep z autopilota produktu: ta sama droga co „Zbuduj
 * sklep” w panelu (save → launch, sklep do sprzedaży), więc te same warunki (dane produktu, dostępność oferty, rynek) i ta sama odmowa
 * z powodem. Szablon: ostatnio zapisany wybór produktu, a bez niego domyślny — pierwszy w katalogu (jak w wyborze szablonu); osobnej
 * rekomendacji szablonu nie ma. Zmiana szablonu przez człowieka zostaje: nowy wybór w „Nasz sklep” to nowa budowa. Klucze z przebiegu
 * autopilota — ponowiony krok oddaje tę samą budowę.
 */
export async function autopilotStoreBuild(productId: string, ids: { save: string; launch: string }) {
  const call = async (body: Record<string, unknown>) => {
    const res = await storeBuilderHandler(new Request("http://autopilot.local/api/store-builder", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    const data: any = await res?.json().catch(() => null);
    if (!res?.ok) throw new Error(String(data?.error ?? `Kreator sklepu odpowiedział HTTP ${res?.status ?? "—"}.`));
    return data;
  };
  const last = (await baza().query("SELECT template_id FROM store_build_drafts WHERE source='ai' AND product_id=$1 ORDER BY created_at DESC LIMIT 1", [productId])).rows[0]?.template_id;
  const template = templateById(last)?.id ?? catalog[0]?.id;
  if (!template) throw new Error("Katalog szablonów sklepu jest pusty.");
  const saved = await call({ action: "save", product_id: productId, template_id: template, notes: "", request_id: ids.save });
  const launched = await call({ action: "launch", product_id: productId, draft_id: saved.draft.id, request_id: ids.launch, build_mode: "full" });
  return { id: String(launched.build.id), template_id: template };
}
export async function builderGatewayStatus() {
  // Budowa i odbiór idą wyłącznie do środowiska wykonawczego: gotowe, gdy żyją maszyny obu agentów (Claude buduje, Codex odbiera).
  if (!srodowiskoPodpiete()) return { ready: false, reason: "srodowisko_not_configured" };
  try {
    const value = (await mozliwosci()) as any;
    const online = (agent: string) =>
      (value.workers ?? []).some((w: any) => w.agent === agent && w.online);
    const reason = !online("claude")
      ? "worker_unavailable"
      : !online("codex")
        ? "review_worker_unavailable"
        : null;
    return {
      ready: !reason,
      reason,
      model_available: (value.models?.ids ?? []).includes(BUILD_POLICY.model),
    };
  } catch {
    return { ready: false, reason: "gateway_unavailable" };
  }
}
async function media(req: Request, name: string) {
  if (
    !catalog.some((item) => {const mobile=item as typeof item & {mobile_video_file?:string;mobile_poster_file?:string};return [item.video_file,item.poster_file,mobile.mobile_video_file,mobile.mobile_poster_file,item.preview_video_file,item.mobile_preview_video_file].includes(name);})
  )
    return response({ error: "Nieznany materiał szablonu." }, 404);
  // Short previews ship with the app; full recordings may live on the data volume.
  const isPreview = catalog.some((item) =>
    [item.preview_video_file, item.mobile_preview_video_file].includes(name),
  );
  // Nagrania szablonów nie są częścią repozytorium: bez pliku 404, a panel pokazuje sam opis i żywą stronę szablonu.
  const bytes = await readFile(
    path.join(isPreview ? "reference-media" : process.env.STORE_REFERENCE_DIR || "reference-media", name),
  ).catch(() => null);
  if (!bytes) return response({ error: "Brak materiału szablonu." }, 404);
  const headers: Record<string, string> = {
    "Content-Type": name.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private,max-age=3600",
  };
  try {
    const range = byteRange(req.headers.get("range"), bytes.length);
    if (range) {
      headers["Content-Range"] =
        `bytes ${range.start}-${range.end}/${bytes.length}`;
      headers["Content-Length"] = String(range.end - range.start + 1);
      return new Response(
        req.method === "HEAD"
          ? null
          : bytes.subarray(range.start, range.end + 1),
        { status: 206, headers },
      );
    }
  } catch {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${bytes.length}` },
    });
  }
  headers["Content-Length"] = String(bytes.length);
  return new Response(req.method === "HEAD" ? null : bytes, { headers });
}
export async function storeBuilderHandler(
  req: Request,
): Promise<Response | null> {
  const pathname = new URL(req.url).pathname;
  if (!pathname.startsWith("/api/store-builder")) return null;
  try {
    const file = /^\/api\/store-builder\/media\/([a-z0-9.-]+)$/.exec(pathname);
    if (file && ["GET", "HEAD"].includes(req.method))
      return media(req, file[1]);
    if (pathname !== "/api/store-builder" || req.method !== "POST")
      return response({ error: "Nieznana operacja kreatora." }, 404);
    const input = inputSchema.parse(await req.json());
    const service = builderServiceAuthenticated(req),
      source = service ? "main" : "ai";
    if(input.action==='inbox_list')return response(await inboxList(source,input.product_id,input.folder));
    // Dane sprzedawcy są edytowalne w panelu przed jakąkolwiek budową.
    if(input.action==='merchant_get')return response(await merchantProfile());
    if(input.action==='merchant_save'){
      const checked=merchantSchema.safeParse(input.merchant??{});
      if(!checked.success){const fields=[...new Set(checked.error.issues.map(i=>MERCHANT_LABELS[String(i.path[0])]??String(i.path[0])))];return response({error:'Popraw dane sprzedawcy: '+fields.join(', '),fields:checked.error.issues.map(i=>String(i.path[0]))},400);}
      return response(await saveMerchant(checked.data));
    }
    if(input.action.startsWith('inbox_')){
      if(!input.message_id)throw Error('Wybierz wiadomość');
      if(input.action==='inbox_read')return response(await inboxRead(source,input.message_id));
      if(input.action==='inbox_attachment'&&input.attachment_id)return response(await inboxAttachment(source,input.message_id,input.attachment_id));
      if(input.action==='inbox_reply'&&input.reply_text&&input.request_id)return response(await inboxReply(source,input.message_id,input.reply_text,input.request_id),202);
      if(input.action==='inbox_spam'&&typeof input.spam==='boolean')return response(await inboxSpam(source,input.message_id,input.spam));
      throw Error('Uzupełnij odpowiedź');
    }
    if(['launch_status','domain_approve','domain_refresh','publish_approve'].includes(input.action)){
      if(!input.build_id||!input.product_id)throw Error('Wybierz budowę i produkt');
      if(!(await baza().query('SELECT 1 FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL',[input.build_id,source,input.product_id])).rowCount)return response({error:'Nieznana budowa'},404);
      const run=(await baza().query('SELECT build_mode,sale_stage FROM store_build_runs WHERE id=$1',[input.build_id])).rows[0],mode=run?.build_mode;
      if(mode==='visual_preview')return response({error:'Podgląd wizualny nie kupuje domen'},409);
      if(run?.sale_stage==='design')return input.action==='launch_status'?response(await saleStatus(input.build_id)):response({error:'Najpierw przygotuj i sprawdź wygląd sklepu'},409);
      // Publikacja live: wyłącznie kliknięcie zalogowanego użytkownika panelu; żadne narzędzie MCP ani agent jej nie wywołuje.
      if(input.action==='publish_approve'&&run?.sale_stage==='setup')return response({error:'Najpierw przygotuj sprzedaż i wykonaj pełny odbiór z zakupem testowym'},409);
      if(input.action==='publish_approve'){
        try{return response(await approvePublish(source,input.build_id,input.product_id,source+':authenticated-panel'),202);}
        catch(e){if(e instanceof OfferUnavailable)return response({error:e.message},409);throw e;}
      }
      await ensureLaunch(input.build_id);
      if(input.action==='domain_approve'){
        if(!input.quote_id)throw Error('Wybierz aktualną propozycję domeny');
        await approveDomain(input.build_id,input.quote_id,source+':authenticated-panel');return response(await saleStatus(input.build_id),202);
      }
      // Propozycje żyją 15 minut (cena z chwili sprawdzenia). Otwarty panel z samymi wygasłymi odświeża je sam
      // (link do zatwierdzenia ma od razu pokazać domeny); brak wolnych adresów (error) dalej odświeża się przyciskiem.
      if(input.action==='launch_status')await baza().query("UPDATE store_launches l SET state='searching',next_attempt_at=now() WHERE l.build_id=$1 AND l.state='proposed' AND l.error IS NULL AND l.purchase_started_at IS NULL AND l.updated_at<now()-interval '1 minute' AND NOT EXISTS(SELECT 1 FROM store_domain_quotes q WHERE q.build_id=l.build_id AND q.expires_at>now())",[input.build_id]);
      if(input.action==='domain_refresh')await baza().query("UPDATE store_launches SET state='searching',next_attempt_at=now(),error=NULL WHERE build_id=$1 AND state IN ('proposed','quote_changed') AND purchase_started_at IS NULL",[input.build_id]);
      return response(await saleStatus(input.build_id));
    }
    if (input.action === "catalog")
      return response({
        templates: await Promise.all(catalog.map(async item=>({...publicTemplate(item),embed_url:await templateEmbedUrl(item.source_url,appOrigin())??templateMirrorUrl(item.id)}))),
        policy: BUILD_POLICY,
        gateway: await builderGatewayStatus(),
        generation_enabled: true,
        instruction: { status: "active", version: STORE_INSTRUCTION_VERSION },
      });
    if(input.action==='approve_design'){
      if(service)return response({error:'Wygląd zatwierdza zalogowana operatorka w panelu'},403);
      try{return response(await approveStoreDesign(source,input),202);}
      catch(e){if(e instanceof DesignApprovalRefused)return response({error:e.message},409);throw e;}
    }
    // „Dostosuj sklep do nowej oferty”: wyłącznie zalogowana operatorka; zlecenie z listą rozjazdów (store-drift.ts).
    if(input.action==='adapt_supplier'){
      if(service)return response({error:'Sklep do nowej oferty dostosowuje operatorka w panelu'},403);
      if(!input.build_id||!input.product_id)throw Error('Wybierz sklep i produkt');
      const drift=(await storeDrift(input.product_id)).find(d=>d.build_id===input.build_id);
      if(!drift)return response({error:'Sklep pasuje do obecnej oferty AliExpress — nie ma czego dostosować.'},409);
      if(drift.adapting)return response({error:'Sklep jest już dostosowywany do nowej oferty.'},409);
      try{return response(await startSupplierEdit(source,input.build_id,input.product_id,source+':authenticated-panel',supplierEditNotes(drift.items,await selectedOffer(input.product_id))),202);}
      catch(e){if(e instanceof EditRefused)return response({error:e.message},409);throw e;}
    }
    if(input.action==='edit'){
      try{return response(await requestStoreEdit(source,input),202);}
      catch(e){if(e instanceof EditRefused)return response({error:e.message},409);throw e;}
    }
    if(input.action==='stop'){
      try{return response(await stopStore(source,input));}
      catch(e){if(e instanceof DeleteRefused)return response({error:e.message},409);throw e;}
    }
    if(input.action==='to_sale'){
      if(source==='ai'&&input.product_id){const preparation=await preparedStoreProduct(input.product_id);if(!preparation.ready)return response({error:'Najpierw przygotuj dane w panelu produktu: '+preparation.missing.join('; '),missing:preparation.missing},409);
        // Potwierdzona niedostępność wybranego SKU (supplier-availability): nie budujemy sklepu do sprzedaży i nie przechodzimy w sprzedaż.
        const unavailable=await offerUnavailable(input.product_id,input.build_id?await buildCountry(input.build_id):marketCountry(input.market_id));if(unavailable)return response({error:unavailable},409);}
      try{const r=await previewToSale(source,input);return response({build:storeEditView(r.build),created:r.created},202);}
      catch(e){if(e instanceof PreviewSaleRefused)return response({error:e.message},409);throw e;}
    }
    // Cena ręczna i kolejne obniżki: wyłącznie zalogowana operatorka, nigdy agent.
    if(input.action==='manual_price'){
      if(service)return response({error:'Cenę ustawia operatorka w panelu'},403);
      try{return response(await setManualPrice(source,input),202);}
      catch(e){if(e instanceof PreviewSaleRefused)return response({error:e.message},409);throw e;}
    }
    // „Potwierdzam do 14 dni — kontynuuj sklep” w każdym etapie: wyłącznie zalogowana operatorka.
    if(input.action==='confirm_delivery'){
      if(service)return response({error:'Termin dostawy potwierdza operatorka w panelu'},403);
      try{
        const r=await confirmCurrentDelivery(source,input);
        if(r.setup)return response({build:storeEditView(await resumeDeliverySetup(source,input))},202);
        const c=r.confirmation!;
        return response(await requestStoreEdit(source,{build_id:input.build_id,product_id:input.product_id,request_id:randomUUID(),base_hash:r.candidate_hash,target:null,
          notes:`Operatorka sprawdziła na stronie AliExpress i potwierdziła dostawę do Polski do 14 dni dla aktualnej oferty ${c.product_id} / SKU ${c.sku_id} (offer.delivery_confirmation). Szacunek API (np. samo „90”) nie jest terminem i nie blokuje sprzedaży. Kontynuuj: dostosuj sklep do aktualnego catalog_product; cenę ustawia i zatwierdza operatorka w panelu (blok ceny czyta wyłącznie GET ./offer, bez wpisanych kwot).`}),202);
      }catch(e){if(e instanceof PreviewSaleRefused||e instanceof EditRefused)return response({error:e.message},409);throw e;}
    }
    // „Wznów odbiór”: wyłącznie zalogowana operatorka — zleca odbiór Codexa z zakupem testowym w sandboxie Stripe.
    if(input.action==='resume_review'){
      if(service)return response({error:'Odbiór wznawia operatorka w panelu'},403);
      try{return response({build:storeEditView(await resumeBlockedReview(source,input))},202);}
      catch(e){if(e instanceof PreviewSaleRefused)return response({error:e.message},409);throw e;}
    }
    // „Wznów” sklepu zatrzymanego przez środowisko: ta sama sesja, nowa pula kontynuacji — wyłącznie operatorka w panelu.
    if(input.action==='resume_build'){
      if(service)return response({error:'Sklep wznawia operatorka w panelu'},403);
      try{return response({build:storeEditView(await resumeStoppedBuild(source,input))},202);}
      catch(e){if(e instanceof PreviewSaleRefused)return response({error:e.message},409);throw e;}
    }
    if(input.action==='resume_delivery'){
      if(service)return response({error:'Termin dostawy potwierdza operatorka w panelu'},403);
      try{return response({build:storeEditView(await resumeDeliverySetup(source,input))},202);}
      catch(e){if(e instanceof PreviewSaleRefused)return response({error:e.message},409);throw e;}
    }
    if(input.action==='delete'){
      try{return response(await deleteStore(source,input));}
      catch(e){if(e instanceof DeleteRefused)return response({error:e.message},409);throw e;}
    }
    // Wersja językowa zaakceptowanego sklepu na kraj wybrany w panelu; odmowa z powodem zamiast ogólnego błędu.
    if(input.action==='translate'){
      try{return response(await requestStoreTranslation(source,input),202);}
      catch(e){if(e instanceof TranslationRefused||e instanceof MarketConflict)return response({error:e.message},409);throw e;}
    }
    if (input.action === "launch"){
      // Jeden przycisk „Zbuduj sklep”: z panelu zawsze powstaje sklep do sprzedaży. Nowy podgląd wyglądu
      // tylko w serii testowej; stare podglądy przechodzą w sprzedaż przez to_sale („Zrób z tego sklep do sprzedaży”).
      if(input.build_mode==='visual_preview'&&!input.trial_batch)return response({error:'„Zbuduj sklep” buduje od razu sklep do sprzedaży. Odśwież panel i spróbuj ponownie'},409);
      if(source==='ai'&&input.product_id){const preparation=await preparedStoreProduct(input.product_id);if(!preparation.ready)return response({error:'Najpierw przygotuj dane w panelu produktu: '+preparation.missing.join('; '),missing:preparation.missing},409);
        // Potwierdzona niedostępność wybranego SKU (supplier-availability): nie budujemy sklepu do sprzedaży i nie przechodzimy w sprzedaż.
        const unavailable=await offerUnavailable(input.product_id,marketCountry(input.market_id));if(unavailable)return response({error:unavailable},409);}
      return response({build:await launchBuild(source,input)},202);
    }
    if(input.action==='trial_pair'){
      if(!input.trial_batch||!input.build_ids)throw Error('Wybierz serię i dokładnie dwie budowy');
      return response(await selectTrialPair(source,input.trial_batch,input.build_ids,input.not_before),202);
    }
    if(input.action==='trial_hold'){
      if(!input.trial_batch)throw Error('Wybierz serię prób');
      return response(await holdTrialBatch(source,input.trial_batch),202);
    }
    if(input.action==='status'){
      if(!input.build_id||!input.product_id)return response({error:'Podaj sklep i produkt'},400);
      const row=(await baza().query('SELECT r.id,r.status,r.build_mode,r.sale_stage,COALESCE(r.market_id,d.market_id,\'pl-PL\') AS market_id,d.template_id,r.revision,r.candidate_hash,r.design_completed_at,r.edit_id,r.edit_mode,r.candidate_url,r.working_hash,r.working_updated_at,r.live_url,r.error,r.report,r.translation_of,r.published_hash,EXISTS(SELECT 1 FROM store_launches l WHERE l.build_id=r.id AND l.purchase_started_at IS NOT NULL) AS domain_bought,r.created_at,r.updated_at,s.state AS execution_state,s.kind AS step_kind,s.gateway_session IS NOT NULL AS step_sent,s.blad AS step_error,'+REVIEW_FAILED_SQL+',s.retry_after,e.id AS last_edit_id,e.completed_at AS last_edit_completed_at,o.operator_notes FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id LEFT JOIN LATERAL (SELECT state,kind,retry_after,gateway_session,result->\'blad\' AS blad FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true LEFT JOIN LATERAL (SELECT id,completed_at FROM store_build_edits WHERE build_id=r.id AND kind<>\'note\' ORDER BY created_at DESC LIMIT 1) e ON true '+OPERATOR_NOTES_JOIN+' WHERE r.id=$1 AND d.source=$2 AND d.product_id=$3 AND r.deleted_at IS NULL',[input.build_id,source,input.product_id])).rows[0];
      return row?response({build:{...storeEditView(withWorkingPreview(row)),can_translate:canTranslateStore(row),display_status:storeProgress(row)},observed_at:new Date().toISOString()}):response({error:'Nieznana budowa'},404);
    }
    if (!input.product_id) return response({ error: "Wybierz produkt." }, 400);
    // Wersje krajów sklepu produktu: sklep główny, kraje produktu ze stanem i adresem, gotowe do publikacji.
    if (input.action === "versions") return response(await storeVersions(source, input.product_id));
    // Lista i status niosą stan ostatniej poprawki (last_edit: id, status, error) do panelu sklepu
    // i uwagi operatora bieżącej pracy (operator_notes: czeka, przekazana agentowi, wprowadzona).
    if (input.action === "list")
      return response({
        builds:(await baza().query('SELECT r.id,r.draft_id,r.status,r.build_mode,r.sale_stage,COALESCE(r.market_id,d.market_id,\'pl-PL\') AS market_id,d.template_id,r.revision,r.candidate_hash,r.design_completed_at,r.edit_id,r.edit_mode,r.candidate_url,r.working_hash,r.working_updated_at,r.live_url,r.error,r.translation_of,r.published_hash,EXISTS(SELECT 1 FROM store_launches l WHERE l.build_id=r.id AND l.purchase_started_at IS NOT NULL) AS domain_bought,r.created_at,r.updated_at,s.state AS execution_state,s.kind AS step_kind,s.gateway_session IS NOT NULL AS step_sent,s.blad AS step_error,'+REVIEW_FAILED_SQL+',e.id AS last_edit_id,e.completed_at AS last_edit_completed_at,o.operator_notes FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id LEFT JOIN LATERAL (SELECT state,kind,gateway_session,result->\'blad\' AS blad FROM store_build_steps WHERE build_id=r.id AND revision=r.revision ORDER BY created_at DESC LIMIT 1) s ON true LEFT JOIN LATERAL (SELECT id,completed_at FROM store_build_edits WHERE build_id=r.id AND kind<>\'note\' ORDER BY created_at DESC LIMIT 1) e ON true '+OPERATOR_NOTES_JOIN+' WHERE d.source=$1 AND d.product_id=$2 AND r.deleted_at IS NULL ORDER BY r.created_at DESC LIMIT 30',[source,input.product_id])).rows.map(row=>({...storeEditView(withWorkingPreview(row)),can_translate:canTranslateStore(row),can_sell:canSellPreview(row),display_status:storeProgress(row)})),
        drafts: (
          await baza().query(
            "SELECT id,source,product_id,template_id,template_version,notes,status,created_at,COALESCE(market_id,'pl-PL') AS market_id FROM store_build_drafts WHERE source=$1 AND product_id=$2 ORDER BY created_at DESC LIMIT 30",
            [source, input.product_id],
          )
        ).rows,
      });
    const template = templateById(input.template_id);
    if (!template || !input.request_id)
      return response(
        { error: "Wybierz szablon i podaj identyfikator zapisu." },
        400,
      );
    if (!service && input.snapshot)
      return response(
        { error: "Dane produktu są pobierane przez serwer." },
        400,
      );
    if (
      service &&
      (!input.snapshot || input.snapshot.product_id !== input.product_id)
    )
      return response({ error: "Brak spójnego snapshotu produktu." }, 400);
    // Rynek nowej budowy = bieżący globalny profil (snapshot zapisany w spec). Ten sam request_id z innym rynkiem to konflikt,
    // nie stary wynik innej intencji; sklepy PL zapisane wcześniej (bez market) zachowują dotychczasowy odcisk.
    const market = await marketForNewWork(baza(), input.market_revision);
    const legacyPolish = market.id === LEGACY_MARKET_ID;
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          source,
          product_id: input.product_id,
          template_id: template.id,
          notes: input.notes,
          snapshot: input.snapshot ?? null,
          ...(legacyPolish ? {} : { market: market.id }),
        }),
      )
      .digest("hex");
    const existing = await baza().query(
      "SELECT * FROM store_build_drafts WHERE source=$1 AND request_id=$2",
      [source, input.request_id],
    );
    if (existing.rows[0])
      return existing.rows[0].request_hash === fingerprint
        ? response({ draft: existing.rows[0], created: false })
        : response({ error: "Ten zapis dotyczy innego wyboru." }, 409);
    let snapshot = input.snapshot;
    if (!service) {
      const product = await getProduct(input.product_id);
      const [sessions, assets] = await Promise.all([
        baza().query(
          "SELECT DISTINCT ON(stage) stage,result,id FROM app_sessions WHERE product_id=$1 AND result IS NOT NULL ORDER BY stage,created_at DESC",
          [input.product_id],
        ),
        baza().query(
          "SELECT id,name,mime_type,kind,metadata FROM app_assets WHERE product_id=$1",
          [input.product_id],
        ),
      ]);
      snapshot = {
        product_id: input.product_id,
        product,
        sessions: sessions.rows,
        assets: assets.rows,
      };
    }
    const spec = {
      version: 1,
      source,
      product_id: input.product_id,
      template: publicTemplate(template),
      product_snapshot: snapshot,
      notes: input.notes,
      execution: BUILD_POLICY,
      instruction_version: STORE_INSTRUCTION_VERSION,
      market,
    };
    const saved = await baza().query(
      `INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,notes,spec,status,market_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'awaiting_instruction',$10) ON CONFLICT(source,request_id) DO NOTHING RETURNING *`,
      [
        randomUUID(),
        source,
        input.product_id,
        input.request_id,
        fingerprint,
        template.id,
        template.version,
        input.notes,
        spec,
        market.id,
      ],
    );
    const draft =
      saved.rows[0] ??
      (
        await baza().query(
          "SELECT * FROM store_build_drafts WHERE source=$1 AND request_id=$2",
          [source, input.request_id],
        )
      ).rows[0];
    if (draft.request_hash !== fingerprint)
      return response({ error: "Ten zapis dotyczy innego wyboru." }, 409);
    return response(
      { draft, created: !!saved.rows[0] },
      saved.rows[0] ? 201 : 200,
    );
  } catch (error) {
    // Bez śladu w logach nie dało się ustalić, dlaczego panel odmówił.
    if(!(error instanceof z.ZodError))console.error('[store-builder]',error instanceof Error?error.message:String(error));
    return response(
      {
        error:
          error instanceof z.ZodError
            ? "Nieprawidłowe dane kreatora."
            : "Nie udało się obsłużyć kreatora. Spróbuj ponownie.",
      },
      error instanceof z.ZodError ? 400 : 500,
    );
  }
}
