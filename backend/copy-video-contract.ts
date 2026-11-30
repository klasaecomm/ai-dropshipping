import { z } from "zod";
export const NATURAL_AUDIO_POLICY = 'natural-room-v1';
const job = z.object({
  id: z.string().min(1),
  model: z.string().min(1),
  provider: z.enum(["higgsfield", "elevenlabs"]),
});
const scene = z.object({
  start: z.number().nonnegative(),
  end: z.number().positive(),
  source_description: z.string().min(1),
  source_speech: z.string(),
  speech: z.string(),
  visual: z.string().min(1),
  on_screen_text: z.string(),
  speaking_face: z.boolean(),
  video_job: job,
  voice_job: job.nullable(),
  lipsync_job: job.nullable(),
  product_reference_asset_ids: z.array(z.string().min(1)).optional(),
  shot_id: z.string().min(1).optional(),
  /** Own film: picture layout and the presenter clip shown in the window (pip). */
  layout: z.enum(["pip", "fullscreen", "intercut"]).optional(),
  overlay_video_job: job.nullable().optional(),
  audio_environment: z.object({
    environment: z.string().min(1),
    delivery: z.string().min(1),
    acoustics: z.string().min(1),
    ambience_job: job,
    // Do +24 dB: ciche otoczenie z ElevenLabs trzeba czasem mocno podbić; poziom względem mowy ocenia kontrola miksu.
    ambience_gain_db: z.number().finite().min(-60).max(24),
    effects: z.array(z.object({
      start: z.number().nonnegative(),
      end: z.number().positive(),
      description: z.string().min(1),
      job,
      source_offset_s: z.number().nonnegative(),
      gain_db: z.number().finite().min(-60).max(24),
    })).max(50).optional(),
  }).optional(),
});
export const rezultat = z.object({
  version: z.literal(1),
  kind: z.literal("wideo"),
  source_ad_id: z.string().min(1),
  file: z.enum(["reklama.png", "reklama.mp4"]),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  title: z.string().min(1).max(160),
  copy_pl: z.string().min(1),
  analysis_markdown: z.string().min(1),
  aspect_ratio: z.enum(["9:16", "4:5", "1:1", "16:9"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  source_duration_s: z.number().positive().nullable(),
  duration_s: z.number().positive().nullable(),
  image_job: job.nullable(),
  scenes: z.array(scene).max(150),
  /** Kopia filmu: sceny źródła z elementem, którego nasz produkt po obejrzeniu galerii nie ma, i co pokazują zamiast niego. */
  scene_adaptations: z.array(z.object({
    start: z.number().nonnegative(),
    end: z.number().positive(),
    source_element: z.string().trim().min(1).max(300),
    shown_instead: z.string().trim().min(1).max(300),
  })).max(30).optional(),
  qa: z.object({
    source_watched: z.literal(true),
    product_matches: z.boolean(),
    brand_matches: z.boolean(),
    timeline_matches: z.boolean(),
    audio_checked: z.boolean(),
    lipsync_checked: z.boolean(),
    artifact_checked: z.literal(true),
  }),
});
export type CopyResult = z.infer<typeof rezultat>;
export function validateCopyManifest(raw: string, context: {source:{id:string;kind:"wideo";duration_s:number;
  /** Allowed relative difference between the final and the source length (own film: the script is an estimate). */
  duration_tolerance?:number};audio_policy?:string;video_model?:string;product_reference_ids?:string[];allow_reported_issues?:boolean}, aspect: string): CopyResult {
  const text = raw
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Fleet may include progress text ahead of the final JSON response.
    for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i + 1)) {
      try {
        const v = JSON.parse(text.slice(i));
        if (v.version === 1) {
          parsed = v;
          break;
        }
      } catch {
        /* next root */
      }
    }
  }
  const r = rezultat.parse(parsed);
  // Only the trusted own-film context accepts a complete candidate with honestly reported defects.
  if(!context.allow_reported_issues&&(!r.qa.product_matches||!r.qa.brand_matches||!r.qa.timeline_matches))
    throw Error('Kopia wymaga zgodności produktu, marki i przebiegu filmu.');
  if (r.kind !== context.source.kind || r.source_ad_id !== context.source.id)
    throw Error("Agent oddał wynik innej reklamy albo innego rodzaju.");
  if (aspect !== "auto" && r.aspect_ratio !== aspect)
    throw Error("Agent zmienił zamówiony format reklamy.");
  const ratio = r.aspect_ratio.split(":").map(Number);
  if (Math.abs(r.width / r.height - ratio[0] / ratio[1]) > 0.03)
    throw Error("Wymiary pliku nie pasują do formatu.");
  {
    if (r.file !== "reklama.mp4" || !r.duration_s || !r.source_duration_s || !r.scenes.length)
      throw Error("Brakuje gotowego filmu i pełnego scenariusza.");
    if (Math.abs(r.duration_s - r.source_duration_s) > Math.max(0.5, r.source_duration_s * (context.source.duration_tolerance ?? 0.03)))
      throw Error(context.source.duration_tolerance ? "Film za bardzo odbiega od długości scenariusza." : "Film nie zachowuje długości oryginalnej reklamy.");
    if (
      context.source.duration_s &&
      Math.abs(context.source.duration_s - r.source_duration_s) > 0.2
    )
      throw Error("Agent nie obejrzał pełnej długości źródłowego filmu.");
    let end = 0;
    for (const s of r.scenes) {
      if (Math.abs(s.start - end) > 0.15 || s.end <= s.start || s.end > r.duration_s + 0.15)
        throw Error("Scenariusz nie pokrywa całego filmu w kolejności.");
      for (const clip of [s.video_job, s.overlay_video_job]) {
        if (!clip) continue;
        if (clip.provider !== "higgsfield")
          throw Error("Ujęcia muszą powstać przez Higgsfield MCP.");
        if (context.video_model && clip.model !== context.video_model)
          throw Error("Ujęcia wymagają wybranego Seedance 2.5.");
      }
      if (context.product_reference_ids && (s.product_reference_asset_ids?.length !== context.product_reference_ids.length || new Set(s.product_reference_asset_ids).size !== context.product_reference_ids.length || context.product_reference_ids.some(id=>!s.product_reference_asset_ids?.includes(id))))
        throw Error("Każde ujęcie wymaga wszystkich zdjęć AliExpress.");
      if (s.source_speech.trim() && !s.speech.trim())
        throw Error("Agent pominął wypowiedź źródłowej reklamy.");
      if (
        s.speech.trim() &&
        (!s.voice_job || s.voice_job.provider !== "elevenlabs" || s.voice_job.model !== "eleven_v4")
      )
        throw Error("Każda wypowiedź wymaga głosu ElevenLabs v4.");
      if (s.speaking_face && s.speech.trim() && (!s.lipsync_job || !r.qa.lipsync_checked))
        throw Error("Mówiąca twarz wymaga gotowego lip-sync.");
      if (context.audio_policy === NATURAL_AUDIO_POLICY && s.speech.trim() && !s.audio_environment)
        throw Error("Naturalna mowa wymaga opisu otoczenia i ścieżki ambientu.");
      if (s.audio_environment && (s.audio_environment.ambience_job.provider !== 'elevenlabs' || s.audio_environment.ambience_job.model !== 'eleven_text_to_sound_v2'))
        throw Error("Otoczenie wymaga ElevenLabs Sound Effects v2.");
      for (const effect of s.audio_environment?.effects??[]) {
        if (effect.job.provider !== 'elevenlabs' || effect.job.model !== 'eleven_text_to_sound_v2')
          throw Error('Efekty ruchów wymagają ElevenLabs Sound Effects v2.');
        if (effect.start < s.start || effect.end > s.end || effect.end <= effect.start)
          throw Error('Efekt dźwiękowy musi należeć do zakresu sceny.');
      }
      end = s.end;
    }
    if (Math.abs(end - r.duration_s) > 0.15) throw Error("Brakuje końca scenariusza.");
    for (const a of r.scene_adaptations ?? [])
      if (a.end <= a.start || a.end > r.duration_s + 0.15)
        throw Error("Zmieniona scena (scene_adaptations) wychodzi poza film.");
    if (r.scenes.some((s) => s.speech.trim()) && !r.qa.audio_checked)
      throw Error("Głos nie został sprawdzony.");
  }
  return r;
}
