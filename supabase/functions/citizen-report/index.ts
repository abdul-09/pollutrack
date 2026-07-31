// citizen-report
//
// Public endpoint the web form posts to. Runs with the service role key
// server-side so anon clients never get direct insert access to
// `readings` (see RLS in migrations/0001_init.sql). When a photo is
// attached, this is also where the Gemma 4 vision classification
// (PROMPT.md "Project details -- the logic", step 2) happens, so the
// reading is inserted already classified -- compute-hotspots doesn't
// need to touch Gemma for classification at all, only for alert
// generation.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, handleOptions, jsonError } from "../_shared/cors.ts";
import { callGemmaFunction, type ToolSchema } from "../_shared/gemma.ts";

const MOMBASA_BOUNDS = { minLat: -4.25, maxLat: -3.85, minLon: 39.45, maxLon: 39.85 };

const CLASSIFY_TOOL: ToolSchema = {
  name: "classify_pollution_photo",
  description: "Classify a citizen-submitted photo of suspected local pollution.",
  parameters: {
    type: "object",
    properties: {
      pollution_type: {
        type: "string",
        enum: ["smoke", "dust", "open_burning", "industrial_emission", "vehicle_exhaust", "none", "unclear"],
      },
      severity: { type: "integer", description: "1 (barely visible) to 5 (severe, dense, actively spreading)" },
      likely_source: { type: "string", description: "Short guess at the source, e.g. 'idling diesel trucks'. Max 10 words." },
      confidence: { type: "number", description: "0 to 1" },
      caption_en: { type: "string", description: "One sentence, English." },
      caption_sw: { type: "string", description: "One sentence, Swahili." },
    },
    required: ["pollution_type", "severity", "likely_source", "confidence", "caption_en", "caption_sw"],
  },
};

function classifyPrompt(note: string, locationName: string): string {
  return `You are reviewing a citizen-submitted photo reporting possible air
pollution in Mombasa, Kenya. Call classify_pollution_photo with your
assessment.

Rules:
- Base pollution_type strictly on what is visible in the image. If the
  image doesn't show a clear pollution source, use "unclear" or "none" --
  do not guess to be helpful.
- severity reflects visible density/spread only, not assumed health impact.
- likely_source should name a plausible physical cause a municipal team
  could act on (e.g. "truck idling", "open waste burning"), not a vague
  description.
- caption_sw must be natural Swahili, not a literal machine translation.

Citizen-provided context (may be empty, may be in English or Swahili):
"${note}"

Location hint: ${locationName}`;
}

Deno.serve(async (req: Request) => {
  const optionsResponse = handleOptions(req);
  if (optionsResponse) return optionsResponse;

  if (req.method !== "POST") return jsonError("Only POST is supported", 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    const form = await req.formData();
    const lat = Number(form.get("lat"));
    const lon = Number(form.get("lon"));
    const note = ((form.get("note") as string | null) ?? "").slice(0, 500);
    const locationName = ((form.get("location_name") as string | null) ?? "").slice(0, 200);
    const photo = form.get("photo") as File | null;

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return jsonError("lat and lon are required and must be numbers", 400);
    }
    if (
      lat < MOMBASA_BOUNDS.minLat || lat > MOMBASA_BOUNDS.maxLat ||
      lon < MOMBASA_BOUNDS.minLon || lon > MOMBASA_BOUNDS.maxLon
    ) {
      return jsonError("Coordinates fall outside the Mombasa area covered by this demo", 400);
    }

    let photoUrl: string | null = null;
    let classification: Record<string, unknown> | null = null;
    let classificationError: string | null = null;

    if (photo && photo.size > 0) {
      if (photo.size > 8 * 1024 * 1024) {
        return jsonError("Photo must be under 8MB", 400);
      }

      const bytes = new Uint8Array(await photo.arrayBuffer());
      const path = `citizen-reports/${crypto.randomUUID()}-${photo.name}`;
      const { error: uploadError } = await supabase.storage
        .from("pollution-reports")
        .upload(path, bytes, { contentType: photo.type });
      if (uploadError) return jsonError(`Photo upload failed: ${uploadError.message}`, 500);

      const { data: publicUrlData } = supabase.storage.from("pollution-reports").getPublicUrl(path);
      photoUrl = publicUrlData.publicUrl;

      // Base64-encode for the Gemma call. Re-using `bytes` avoids a second
      // fetch of the file we just uploaded.
      const imageBase64 = base64Encode(bytes);

      try {
        classification = await callGemmaFunction({
          prompt: classifyPrompt(note, locationName),
          tool: CLASSIFY_TOOL,
          imageBase64,
          imageMimeType: photo.type || "image/jpeg",
        });
      } catch (e) {
        // Don't fail the whole report if classification errors -- the
        // report is still useful as a located, photographed data point.
        // Surface the error to the caller so it's visible during the
        // hackathon, not silently swallowed.
        classificationError = (e as Error).message;
        console.error("Gemma classification failed:", classificationError);
      }
    }

    const { data: inserted, error } = await supabase
      .from("readings")
      .insert({
        source: "citizen_report",
        parameter: "pm25",
        value: -1, // sentinel: qualitative report, excluded from PM2.5 averaging -- see cluster_readings
        unit: "n/a",
        location: `POINT(${lon} ${lat})`,
        location_name: locationName || null,
        note: note || null,
        photo_url: photoUrl,
        pollution_type: classification?.pollution_type ?? null,
        severity: classification?.severity ?? null,
        likely_source: classification?.likely_source ?? null,
        confidence: classification?.confidence ?? null,
        caption_en: classification?.caption_en ?? null,
        caption_sw: classification?.caption_sw ?? null,
        classified_at: classification ? new Date().toISOString() : null,
      })
      .select("id")
      .single();

    if (error) return jsonError(error.message, 500);

    return new Response(
      JSON.stringify({
        ok: true,
        report_id: inserted.id,
        classified: !!classification,
        classification_error: classificationError,
      }),
      { status: 201, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    return jsonError((e as Error).message, 500);
  }
});

function base64Encode(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}
