import {STORE_INSTRUCTION_VERSION} from './store-instructions';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { baza, initDb, closeDb } from "./db";
import {
  storeBuilderHandler,
  builderServiceAuthenticated,
} from "./store-builder";
import catalog from "./store-template-catalog.json";
const key = "test-service-key-not-a-production-secret";
// Nagrania szablonów (reference-media/) nie są częścią repozytorium; testy plików biegną tylko, gdy katalog jest na miejscu.
const media = existsSync("reference-media");
const productId = randomUUID();
function request(body: unknown, service = true) {
  return new Request("http://test/api/store-builder", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(service ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
  });
}
const save = (overrides: Record<string, unknown> = {}) => ({
  action: "save",
  product_id: productId,
  template_id: "koffiracha",
  request_id: randomUUID(),
  snapshot: { product_id: productId, product: { name: "Test product" } },
  ...overrides,
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("requires a configured strong service key and exact bearer credential", () => {
  vi.stubEnv("STORE_BUILDER_SERVICE_KEY", key);
  expect(builderServiceAuthenticated(request({}))).toBe(true);
  expect(builderServiceAuthenticated(request({}, false))).toBe(false);
  expect(
    builderServiceAuthenticated(
      new Request("http://test", {
        headers: { authorization: "Bearer wrong" },
      }),
    ),
  ).toBe(false);
  vi.stubEnv("STORE_BUILDER_SERVICE_KEY", "short");
  expect(builderServiceAuthenticated(request({}))).toBe(false);
});
it("catalog identifies all checked reference files and their actual coverage", async () => {
  // Żywy podgląd szablonu zawsze: oryginał, gdy pozwala się osadzić, inaczej jego strona z hosta sklepów.
  vi.stubGlobal("fetch", async (url: string) => new Response("", { headers: url.includes("buntabeer") ? {} : { "x-frame-options": "DENY" } }));
  const response = await storeBuilderHandler(request({ action: "catalog" }));
  const data = await response!.json();
  expect(data.templates).toHaveLength(9);
  expect(data.templates.find((x: any) => x.id === "bunta").embed_url).toBe("https://www.buntabeer.com/");
  expect(data.templates.find((x: any) => x.id === "koffiracha").embed_url).toBe("http://shops.localhost:8080/szablony/koffiracha/");
  expect(data.generation_enabled).toBe(true);
  expect(data.templates.map((x: any) => x.id)).not.toEqual(
    expect.arrayContaining(["ciao-energy", "som"]),
  );
  for (const t of catalog) {
    const mobile=t as typeof t & {mobile_video_file?:string;mobile_sha256?:string};
    if (media) {
      const bytes = await readFile(`reference-media/${t.video_file}`);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(t.sha256);
      if(mobile.mobile_video_file){const bytes=await readFile(`reference-media/${mobile.mobile_video_file}`);expect(createHash('sha256').update(bytes).digest('hex')).toBe(mobile.mobile_sha256);}
    }
    expect(t.missing.length).toBeGreaterThan(0);
    expect(t.reference_complete).toBe(false);
    const published = data.templates.find((item: any) => item.id === t.id);
    expect(published.video_url).toBe(`/api/store-builder/media/${t.preview_video_file}`);
    expect(t.preview_duration_seconds).toBe(5);
    for (const [file, checksum] of [
      [t.preview_video_file, t.preview_sha256],
      [t.mobile_preview_video_file, t.mobile_preview_sha256],
    ]) {
      if (!file || !media) continue;
      const preview = await readFile(`reference-media/${file}`);
      expect(createHash('sha256').update(preview).digest('hex')).toBe(checksum);
    }
    if (mobile.mobile_video_file) {
      expect(published.mobile_video_url).toBe(`/api/store-builder/media/${t.mobile_preview_video_file}`);
      expect(t.mobile_preview_duration_seconds).toBe(5);
    }
  }
});
it.skipIf(media)("answers 404 for known template media when the recordings are not on disk", async () => {
  const t = catalog[0];
  for (const file of [t.video_file, t.poster_file, t.preview_video_file]) {
    const response = await storeBuilderHandler(new Request(`http://test/api/store-builder/media/${file}`));
    expect(response!.status).toBe(404);
  }
  expect((await storeBuilderHandler(new Request("http://test/api/store-builder/media/secrets.json")))!.status).toBe(404);
});
it.skipIf(!media)("serves bundled fast previews even when full references use an external directory", async () => {
  vi.stubEnv("STORE_REFERENCE_DIR", "/nonexistent-full-reference-directory");
  for (const t of catalog) {
    for (const file of [t.preview_video_file, t.mobile_preview_video_file]) {
      if (!file) continue;
      const response = await storeBuilderHandler(new Request(
        `http://test/api/store-builder/media/${file}`,
        { headers: { range: "bytes=0-31" } },
      ));
      expect(response!.status).toBe(206);
      expect(response!.headers.get("content-type")).toBe("video/mp4");
      expect(Buffer.from(await response!.arrayBuffer())).toEqual(
        (await readFile(`reference-media/${file}`)).subarray(0, 32),
      );
    }
  }
});
it.skipIf(!media)("serves video byte ranges, suffix ranges and HEAD without allowing arbitrary files", async () => {
  const url = "http://test/api/store-builder/media/" + catalog[0].video_file;
  const full = await readFile("reference-media/" + catalog[0].video_file);
  const r = await storeBuilderHandler(
    new Request(url, { headers: { range: "bytes=0-31" } }),
  );
  expect(r!.status).toBe(206);
  expect(Buffer.from(await r!.arrayBuffer())).toEqual(full.subarray(0, 32));
  expect(r!.headers.get("content-range")).toBe(`bytes 0-31/${full.length}`);
  const suffix = await storeBuilderHandler(
    new Request(url, { headers: { range: "bytes=-20" } }),
  );
  expect(Buffer.from(await suffix!.arrayBuffer())).toEqual(full.subarray(-20));
  const head = await storeBuilderHandler(new Request(url, { method: "HEAD" }));
  expect(head!.headers.get("content-length")).toBe(String(full.length));
  expect(await head!.text()).toBe("");
  const invalid = await storeBuilderHandler(
    new Request(url, { headers: { range: "bytes=99999999999-" } }),
  );
  expect(invalid!.status).toBe(416);
  expect(
    (await storeBuilderHandler(
      new Request("http://test/api/store-builder/media/secrets.json"),
    ))!.status,
  ).toBe(404);
});
it("cannot inject product snapshots from a browser", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect((await storeBuilderHandler(request(save(), false)))!.status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "persistent shared store selections",
  () => {
    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
      await initDb();
    });
    beforeEach(async () => {
      vi.stubEnv("STORE_BUILDER_SERVICE_KEY", key);
      await baza().query("TRUNCATE store_build_drafts CASCADE");
    });
    afterAll(closeDb);
    it("concurrent retries save one immutable snapshot; changed intent with same key conflicts", async () => {
      const body = save();
      const results = await Promise.all(
        Array.from({ length: 5 }, () => storeBuilderHandler(request(body))),
      );
      expect(results.map((x) => x!.status).sort()).toEqual([
        200, 200, 200, 200, 201,
      ]);
      const rows = (await baza().query("SELECT * FROM store_build_drafts"))
        .rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        source: "main",
        status: "awaiting_instruction",
        template_id: "koffiracha",
      });
      expect(rows[0].spec).toMatchObject({
        product_snapshot: body.snapshot,
        instruction_version: STORE_INSTRUCTION_VERSION,
        execution: { model: "claude-opus-5-5", effort: "xhigh" },
      });
      expect(
        (await storeBuilderHandler(request({ ...body, template_id: "palmo" })))!
          .status,
      ).toBe(409);
      const list = await (await storeBuilderHandler(
        request({ action: "list", product_id: productId }),
      ))!.json();
      expect(list.drafts[0].id).toBe(rows[0].id);
      const other = await (await storeBuilderHandler(
        request({ action: "list", product_id: productId }, false),
      ))!.json();
      expect(other.drafts).toEqual([]);
    });
    it("rejects unknown templates and mismatched server product data before writes", async () => {
      for (const body of [
        save({ template_id: "ciao-energy" }),
        save({ snapshot: { product_id: randomUUID() } }),
      ])
        expect((await storeBuilderHandler(request(body)))!.status).toBe(400);
      expect(
        (await baza().query("SELECT * FROM store_build_drafts")).rows,
      ).toEqual([]);
    });
    // Jeden przycisk „Zbuduj sklep”: z panelu nie powstaje już nowy podgląd wyglądu, nawet ze starej karty.
    it("refuses a new visual preview from the panel outside a trial batch", async () => {
      const saved = await (await storeBuilderHandler(request(save())))!.json();
      const res = await storeBuilderHandler(request({ action: "launch", product_id: productId, draft_id: saved.draft.id, request_id: randomUUID(), build_mode: "visual_preview" }));
      expect(res!.status).toBe(409);
      expect((await res!.json()).error).toContain("sklep do sprzedaży");
      expect((await baza().query("SELECT * FROM store_build_runs")).rows).toEqual([]);
    });
  },
);
