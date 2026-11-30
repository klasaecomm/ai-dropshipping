import { expect, it } from "vitest";
import { NAME_MAX, adName, adSetMedia, adSetName, angleCode, campaignName, copyDna, nameCode, ownDna, uniqueNames } from "./meta-naming";

// Nazwy w Meta = DNA kreacji (konwencja z ADA; docs/kampanie-nazewnictwo.md).
const FIELD = /^[A-Z0-9-]+$/;

it("codes fields with uppercase ASCII, digits and dashes only — Polish letters folded, no field separators", () => {
  expect(nameCode("Łóżko żółte — ąę")).toBe("LOZKO-ZOLTE-AE");
  expect(nameCode("wandrell")).toBe("WANDRELL");
  expect(nameCode("Moss_Harbor")).toBe("MOSS-HARBOR");
  expect(nameCode("", "BRAK")).toBe("BRAK");
  expect(nameCode("bardzo długa nazwa grupy kreacji", "BRAK", 12)).toBe("BARDZO-DLUGA");
  expect(angleCode("Zimne stopy nocą")).toBe("ZIMNE-STOPY-NOCA");
  expect(angleCode("Splątane kable pod biurkiem")).toBe("SPLATANE-KABLE");
  expect(angleCode(null)).toBe("BRAK");
});

it("names the campaign and its ad sets by brand, country and type; a new ad set gets a timestamp", () => {
  expect(campaignName({ brand: "wandrell", tag: "PL", day: "2026-10-26" })).toBe("WANDRELL_PL_SPRZEDAZ_2026-10-26");
  expect(campaignName({ brand: "Kardelo", tag: "BE-FR", day: "2026-11-04" })).toBe("KARDELO_BE-FR_SPRZEDAZ_2026-11-04");
  expect(adSetName({ brand: "wandrell", tag: "PL", media: "image" })).toBe("WANDRELL_PL_ZDJECIA");
  expect(adSetName({ brand: "wandrell", tag: "DE", media: "video" })).toBe("WANDRELL_DE_WIDEO");
  expect(adSetName({ brand: "wandrell", tag: "PL", media: "mixed", stamp: "2026-11-04 1530" })).toBe("WANDRELL_PL_MIESZANY_2026-11-04-1530");
  // „Uruchom kampanię” zmienia budżet zestawu po jego typie — także w kampaniach sprzed konwencji.
  expect(["WANDRELL_PL_WIDEO", "wandrell — PL — wideo", "WANDRELL_PL_ZDJECIA", "Kardelo — DE — zdjęcia", "WANDRELL_PL_MIESZANY_2026-11-04-1530"].map(adSetMedia))
    .toEqual(["video", "video", "image", "image", null]);
});

it("builds the ad name from the creative's DNA: own photo, UGC film, variation and competitor copy (wandrell examples)", () => {
  const photo = ownDna({ numer: 11, wariant: null, source: "research", medium: "obraz", aspect: "4:5", created_at: "2026-10-26T10:00:00Z",
    editorial: { generation_method: "copy-then-art-v5", opus: { art: "poster" }, angle_grupa: { nazwa: "Wąż wychodzi z pompki" } } }, "image");
  expect(adName({ brand: "wandrell", tag: "PL", dna: photo })).toBe("WANDRELL_PL_W11_NOWA_ZDJ-4X5_WAZ-WYCHODZI-POMPKI_POSTER_BRAK_BRAK_2026-10-26");
  const film = ownDna({ numer: 61, source: "research", medium: "wideo", aspect: "9:16", created_at: "2026-10-27T23:30:00Z",
    editorial: { generation_method: "own-ugc-film-v1", film: { plan: { presenter: { voice: { gender: "female" } } } } } }, "video");
  // Data w strefie Warszawy (23:30 UTC to już następny dzień w Polsce).
  expect(adName({ brand: "wandrell", tag: "PL", dna: film })).toBe("WANDRELL_PL_W61_NOWA_UGC-9X16_BRAK_BRAK_BRAK_KOBIETA_2026-10-28");
  const variation = ownDna({ numer: 70, source: "variation", medium: "obraz", aspect: "4:5", created_at: "2026-10-27T10:00:00Z", editorial: { opus: { art: "split" } } }, "image");
  expect(variation).toMatchObject({ kreacja: "W70", test: "WARIANT", styl: "SPLIT" });
  const copy = copyDna({ source_ad_id: "900000110", format: "9:16" }, { id: "00000000-0000-4000-8000-0000000000a1", created_at: "2026-10-20T08:00:00Z" }, "video");
  expect(adName({ brand: "wandrell", tag: "DE", dna: copy })).toBe("WANDRELL_DE_K000110_KOPIA_WIDEO-9X16_BRAK_BRAK_BRAK_BRAK_2026-10-20");
  for (const dna of [photo, film, variation, copy]) {
    const name = adName({ brand: "Bardzo długa marka produktu", tag: "BE-NL", dna });
    expect(name.length).toBeLessThanOrEqual(NAME_MAX);
    // Zawsze 10 pól na tych samych pozycjach — podział po „_” daje kolumny arkusza.
    expect(name.split("_")).toHaveLength(10);
    for (const field of name.split("_")) expect(field).toMatch(FIELD);
  }
});

it("keeps ad names unique in a campaign without moving fields: a repeat gets -2 in the creative field", () => {
  const a = "WANDRELL_PL_W11_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26";
  expect(uniqueNames([a, a, "WANDRELL_PL_W12_NOWA_ZDJ-4X5_BRAK_SPLIT_BRAK_BRAK_2026-10-26"], [a])).toEqual([
    "WANDRELL_PL_W11-2_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26",
    "WANDRELL_PL_W11-3_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26",
    "WANDRELL_PL_W12_NOWA_ZDJ-4X5_BRAK_SPLIT_BRAK_BRAK_2026-10-26",
  ]);
});
