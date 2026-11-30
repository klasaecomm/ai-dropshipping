import { beforeEach, describe, expect, it, vi } from "vitest";
import { load } from "cheerio";
import { buildPage, MISSING_PRODUCT_MEDIA } from "./page";
import type { Asset, ToolContext } from "./types";
const { reviewQuery } = vi.hoisted(() => ({ reviewQuery: vi.fn() }));
vi.mock("./db", () => ({ baza: () => ({ query: reviewQuery }) }));
const reviewId = "00000000-0000-4000-8000-000000000009";
const approved = {
  product_match: true,
  publication_ready: true,
  publication_issues: [],
};
const positiveReview = {
  result: approved,
  assessment_asset_ids: ["image1", "image2"],
  observed: ["image1", "image2", "source1"].map((asset_id) => ({ asset_id })),
};
beforeEach(() =>
  reviewQuery
    .mockReset()
    .mockResolvedValue({ rows: [{ result: positiveReview }] }),
);

const asset = (id: string, overrides: Partial<Asset> = {}): Asset => ({
  id,
  product_id: "p1",
  session_id: "s1",
  kind: "generated",
  name: `Materiał ${id}`,
  mime_type: "image/png",
  url: `/api/assets/${id}`,
  size_bytes: 1024,
  metadata: {
    reference_asset_ids: ["source1"],
    visual_review: { ...approved, call_id: reviewId },
  },
  created_at: "2026-09-29T18:00:00Z",
  ...overrides,
});
const content = {
  brand: "Nasza Marka",
  name: "Kompresor",
  tagline: "Gotowy na drogę",
  hero_title: "Powietrze tam, gdzie go potrzebujesz.",
  hero_text: "Opis potwierdzonego działania produktu.",
  price_pln: 199.9,
  colors: ["#e9f3ee"],
  gallery_asset_ids: ["image1", "image2"],
  sections: [
    {
      title: "Prosta obsługa",
      body: "Sprawdzona w materiale obsługa.",
      asset_id: "image1",
    },
    {
      title: "Kompaktowa konstrukcja",
      body: "Budowa zgodna z produktem.",
      asset_id: "image2",
    },
    { title: "Co otrzymasz", body: "Zawartość zestawu do potwierdzenia." },
  ],
  benefits: ["Cecha produktu"],
  faq: [
    {
      question: "Jak działa produkt?",
      answer: "Zgodnie z instrukcją dostawcy.",
    },
  ],
};
function setup(overrides: Record<string, Partial<Asset>> = {}) {
  let html = "";
  const saveAsset = vi.fn(async (input: any) => {
    html = String(input.bytes);
    return asset("html1", { kind: "document", mime_type: "text/html" });
  });
  const ctx: ToolContext = {
    sessionId: "s1",
    productId: "p1",
    callId: "c1",
    saveAsset,
    getAsset: vi.fn(async (id: string) => ({
      ...asset(id, {
        ...(id === "source1" ? { kind: "source", metadata: {} } : {}),
        ...(id.startsWith("logo") ? { metadata: { purpose: "logo" } } : {}),
        ...overrides[id],
      }),
      absolutePath: `/tmp/${id}`,
    })),
    checkpoint: vi.fn(),
  };
  return { ctx, html: () => html, saveAsset };
}
const session = {
  input: {
    product: { name: "Kompresor" },
    previous: { brand: { name: "Nasza Marka" } },
  },
};

describe("sales page generation", () => {
  it("builds a complete mobile-ready document with generated media, semantic sections and a disabled checkout", async () => {
    const fixture = setup();
    const result = await buildPage({ content }, fixture.ctx, session);
    const $ = load(fixture.html());
    expect($("html").attr("lang")).toBe("pl");
    expect($('meta[name="viewport"]').length).toBe(1);
    expect($("h1").length).toBe(1);
    expect($(".story-section").length).toBe(3);
    expect($(".story-section.text-section").length).toBe(1);
    expect($("section#pytania details").length).toBe(1);
    expect($("button.checkout-button").attr("disabled")).toBeDefined();
    expect($("button.checkout-button").attr("aria-describedby")).toBe(
      "purchase-note",
    );
    expect($(".hero img").attr("fetchpriority")).toBe("high");
    expect($(".gallery img").attr("loading")).toBe("lazy");
    expect($("style").text()).toContain("@media(max-width:650px)");
    expect($("style").text()).toContain("prefers-reduced-motion");
    expect($("style").text()).toContain("--brand:#435b4f");
    expect($("style").text()).toContain("--on-brand:#ffffff");
    expect($("script").length).toBe(0);
    expect(result.checkout_ready).toBe(false);
    expect(result.missing_requirements.length).toBeGreaterThan(0);
    expect(result.preview_url).toBe("/api/assets/html1");
    expect(fixture.html()).not.toContain("opinie klientów");
  });
  it.each([
    [["#FAF7F0", "#26312D", "#73907A"], "#26312D"],
    [["#FAF7F0", "#73907A"], "#435b4f"],
  ])(
    "chooses a readable brand accent from palette %j with a contrasting button label",
    async (colors, expectedAccent) => {
      const fixture = setup();
      await buildPage({ content: { ...content, colors } }, fixture.ctx, session);
      const css = load(fixture.html())("style").text();
      expect(css).toContain(`--brand:${expectedAccent}`);
      expect(css).toContain("--on-brand:#ffffff");
      expect(css).toContain("outline:3px solid var(--brand)");
      expect(css).toContain("color:var(--brand)");
    },
  );
  it("separates preview completion from future launch requirements without enabling checkout", async () => {
    const fixture = setup();
    const result = await buildPage({ content }, fixture.ctx, {
      input: { ...session.input, options: { pageMode: "preview" } },
    });
    expect(result.page_mode).toBe("preview");
    expect(result.checkout_ready).toBe(false);
    expect(result.missing_requirements).toEqual([]);
    expect(result.launch_requirements.length).toBeGreaterThan(0);
    expect(fixture.saveAsset.mock.calls[0][0].metadata).toMatchObject({
      page_mode: "preview",
      checkout_ready: false,
      missing_requirements: [],
    });
    expect(
      load(fixture.html())("button.checkout-button").attr("disabled"),
    ).toBeDefined();
    const $ = load(fixture.html());
    expect($(".preview-bar")).toHaveLength(1);
    expect($(".preview-bar").text()).toBe("Podgląd strony — zakup wyłączony");
    expect($(".readiness")).toHaveLength(0);
    expect($("footer").text()).not.toContain("wymagają uzupełnienia");
    expect($(".availability")).toHaveLength(0);
    expect($("button.checkout-button").attr("aria-describedby")).toBe(
      "preview-note",
    );
    expect($("button.checkout-button").text()).toBe("Do koszyka");
    expect(
      fixture.saveAsset.mock.calls[0][0].metadata.launch_requirements,
    ).toEqual(result.launch_requirements);
  });
  it.each([false, true])(
    "saves an explicitly incomplete preview with a neutral photo placeholder, with logo=%s",
    async (withLogo) => {
      const fixture = setup();
      const draft = {
        ...content,
        gallery_asset_ids: [],
        sections: content.sections.map(({ asset_id, ...section }) => section),
        ...(withLogo ? { logo_asset_id: "logo1" } : {}),
      };
      const result = await buildPage({ content: draft }, fixture.ctx, {
        input: { ...session.input, options: { pageMode: "preview" } },
      });
      const $ = load(fixture.html());
      expect(result.product_media_ready).toBe(false);
      expect(result.missing_requirements).toEqual([MISSING_PRODUCT_MEDIA]);
      expect($(".media-placeholder").text()).toContain(MISSING_PRODUCT_MEDIA);
      expect($("main img, main video").length).toBe(0);
      expect($(".brand-logo").length).toBe(withLogo ? 1 : 0);
      expect($(".story-section").length).toBe(3);
      expect(fixture.saveAsset.mock.calls[0][0].metadata).toMatchObject({
        product_media_ready: false,
        missing_requirements: [MISSING_PRODUCT_MEDIA],
        source_asset_ids: withLogo ? ["logo1"] : [],
      });
      expect(reviewQuery).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, "storefront"])(
    "keeps the required product photo for mode %s",
    async (mode) => {
      const fixture = setup();
      const draft = {
        ...content,
        gallery_asset_ids: [],
        sections: content.sections.map(({ asset_id, ...section }) => section),
      };
      await expect(
        buildPage({ content: draft }, fixture.ctx, {
          input: { ...session.input, options: { pageMode: mode } },
        }),
      ).rejects.toThrow("co najmniej jednego");
      expect(fixture.saveAsset).not.toHaveBeenCalled();
    },
  );
  it("does not hide a rejected image behind the new empty-preview path", async () => {
    const fixture = setup({
      image1: {
        metadata: {
          reference_asset_ids: ["source1"],
          visual_review: {
            ...approved,
            publication_ready: false,
            publication_issues: ["Błędny tekst"],
            call_id: reviewId,
          },
        },
      },
    });
    await expect(
      buildPage({ content }, fixture.ctx, {
        input: { ...session.input, options: { pageMode: "preview" } },
      }),
    ).rejects.toThrow("nie jest gotowy do publikacji");
    expect(fixture.saveAsset).not.toHaveBeenCalled();
  });
  it("rejects competitor media and does not save any publishable page", async () => {
    const fixture = setup({
      image1: {
        kind: "source",
        source_url: "https://competitor.example/photo.png",
      },
    });
    await expect(buildPage({ content }, fixture.ctx, session)).rejects.toThrow(
      "wyłącznie własne wygenerowane",
    );
    expect(fixture.saveAsset).not.toHaveBeenCalled();
  });
  it("escapes seller text and never converts arbitrary content into HTML, scripts or review markup", async () => {
    const fixture = setup();
    await buildPage(
      {
        content: {
          ...content,
          brand: "<script>alert(1)</script>",
          hero_title: "<img src=x onerror=alert(1)>",
          reviews: [{ rating: 5, text: "Wymyślona opinia" }],
        },
      },
      fixture.ctx,
      session,
    );
    const $ = load(fixture.html());
    expect($("script").length).toBe(0);
    expect($("[onerror]").length).toBe(0);
    expect($("h1").text()).toBe("<img src=x onerror=alert(1)>");
    expect(fixture.html()).not.toContain("Wymyślona opinia");
  });
  it("uses escaped per-file descriptions for images and video instead of filenames", async () => {
    const fixture = setup({
      image1: { name: "generated-output.png" },
      image2: { name: "generated-output.mp4", mime_type: "video/mp4" },
    });
    const heroAlt = 'Kompresor z uchwytem i wężem " onerror="alert(1)';
    const videoAlt = "Pokaz obsługi kompresora <bez tekstu>";
    await buildPage(
      { content: { ...content, media_alt: { image1: heroAlt, image2: videoAlt } } },
      fixture.ctx,
      session,
    );
    const $ = load(fixture.html());
    expect($(".hero img").attr("alt")).toBe(heroAlt);
    expect($("video").first().attr("aria-label")).toBe(videoAlt);
    expect($("[onerror]")).toHaveLength(0);
    expect($("script")).toHaveLength(0);
    expect(fixture.saveAsset.mock.calls[0][0].metadata.content.media_alt).toEqual({
      image1: heroAlt,
      image2: videoAlt,
    });
  });
  it("rejects empty sections and non-image generated files as unfinished inputs", async () => {
    const fixture = setup();
    await expect(
      buildPage(
        {
          content: {
            ...content,
            sections: [...content.sections, { title: "", body: "" }],
          },
        },
        fixture.ctx,
        session,
      ),
    ).rejects.toThrow("tytułu i własnej treści");
    const invalid = setup({ image2: { mime_type: "text/html" } });
    await expect(buildPage({ content }, invalid.ctx, session)).rejects.toThrow(
      "obrazem lub filmem",
    );
    expect(invalid.saveAsset).not.toHaveBeenCalled();
  });
  it("uses the generated brand logo and archives exact media provenance with the page", async () => {
    const fixture = setup();
    await buildPage({ content }, fixture.ctx, {
      input: {
        ...session.input,
        previous: { brand: { name: "Nasza Marka", logo_asset_id: "logo1" } },
      },
    });
    const $ = load(fixture.html());
    expect($(".brand-logo").attr("src")).toBe("/api/assets/logo1");
    expect(
      fixture.saveAsset.mock.calls[0][0].metadata.source_asset_ids,
    ).toEqual(["image1", "image2", "logo1"]);
    expect(fixture.saveAsset.mock.calls[0][0].metadata.checkout_ready).toBe(
      false,
    );
    expect(reviewQuery).toHaveBeenCalledTimes(2);
  });
  it.each([
    [{}, "brak pozytywnej"],
    [
      { visual_review: { product_match: false, call_id: reviewId } },
      "odrzuciła zgodność",
    ],
    [
      { visual_review: { product_match: null, call_id: reviewId } },
      "brak pozytywnej",
    ],
  ])(
    "rejects missing or negative product assessment without saving HTML",
    async (metadata, message) => {
      const fixture = setup({ image1: { metadata } });
      await expect(
        buildPage({ content }, fixture.ctx, session),
      ).rejects.toThrow(message);
      expect(fixture.saveAsset).not.toHaveBeenCalled();
      expect(reviewQuery).not.toHaveBeenCalled();
    },
  );
  it.each([
    {
      product_match: true,
      publication_ready: false,
      publication_issues: [
        "Błędna nazwa Słoikoś zamiast Słoikuś",
        "Niepotwierdzone łatwe otwieranie",
      ],
    },
    { product_match: true },
  ])(
    "blocks correct geometry with rejected or missing publication review",
    async (review) => {
      const fixture = setup({
        image1: {
          metadata: {
            reference_asset_ids: ["source1"],
            visual_review: { ...review, call_id: reviewId },
          },
        },
      });
      await expect(
        buildPage({ content }, fixture.ctx, session),
      ).rejects.toThrow("publikacji");
      expect(fixture.saveAsset).not.toHaveBeenCalled();
      expect(reviewQuery).not.toHaveBeenCalled();
    },
  );
  it.each([
    { result: { product_match: false }, observed: positiveReview.observed },
    { result: approved, observed: [{ asset_id: "source1" }] },
    {
      result: approved,
      observed: [{ asset_id: "image1" }, { asset_id: "unrelated-source" }],
    },
    {
      result: {
        ...approved,
        publication_ready: false,
        publication_issues: ["Literówka marki"],
      },
      observed: positiveReview.observed,
    },
    { result: { product_match: true }, observed: positiveReview.observed },
  ])(
    "requires actual positive observation of the generated file and its own source",
    async (result) => {
      reviewQuery.mockResolvedValue({
        rows: [
          {
            result: {
              ...result,
              assessment_asset_ids: ["image1", "image2"],
            },
          },
        ],
      });
      const fixture = setup();
      await expect(
        buildPage({ content }, fixture.ctx, session),
      ).rejects.toThrow("ocena");
      expect(fixture.saveAsset).not.toHaveBeenCalled();
    },
  );
  it("accepts a source comparison from an earlier session of the same product, following video lineage", async () => {
    const fixture = setup({
      image2: {
        session_id: "earlier-session",
        mime_type: "video/mp4",
        metadata: {
          image_asset_id: "intermediate",
          visual_review: { ...approved, call_id: reviewId },
        },
      },
      intermediate: { metadata: { reference_asset_ids: ["source1"] } },
    });
    await buildPage({ content }, fixture.ctx, session);
    expect(fixture.saveAsset).toHaveBeenCalledTimes(1);
    expect(
      reviewQuery.mock.calls.every(([, values]) => values[1] === "p1"),
    ).toBe(true);
    expect(fixture.ctx.getAsset).toHaveBeenCalledWith("intermediate");
    expect(load(fixture.html())("video").length).toBeGreaterThan(0);
  });
  it("rejects a logo used as a product image even when it is also the brand logo", async () => {
    const fixture = setup();
    await expect(
      buildPage(
        {
          content: {
            ...content,
            logo_asset_id: "logo1",
            gallery_asset_ids: ["logo1"],
          },
        },
        fixture.ctx,
        session,
      ),
    ).rejects.toThrow("nie zastępuje zdjęcia produktu");
    expect(fixture.saveAsset).not.toHaveBeenCalled();
  });
  it("leaves an unknown preview price neutral without inventing an offer or duplicating the launch checklist", async () => {
    const fixture = setup();
    const result = await buildPage(
      { content: { ...content, price_pln: null } },
      fixture.ctx,
      { input: { ...session.input, options: { pageMode: "preview" } } },
    );
    const $ = load(fixture.html());
    expect($(".price").text()).toBe("Cena do ustalenia");
    expect($(".price-area .note")).toHaveLength(0);
    expect($(".story-section")).toHaveLength(3);
    expect($(".preview-bar")).toHaveLength(1);
    expect($(".readiness")).toHaveLength(0);
    expect(result.launch_requirements.length).toBeGreaterThan(0);
    expect(result.missing_requirements).toEqual([]);
    expect(result.checkout_ready).toBe(false);
    expect($(".checkout-button").attr("disabled")).toBeDefined();
  });
});
