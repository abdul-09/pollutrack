// compute-hotspots
//
// PROMPT.md steps 4-6. Three phases, each in the space it belongs to:
//
//   4. DETERMINISTIC: cluster_readings SQL function (PostGIS
//      ST_ClusterDBSCAN). Same readings in, same clusters out, every time.
//   5. DETERMINISTIC: a documented time-of-day/season multiplier on the
//      trailing PM2.5 average. Plain arithmetic -- never sent to Gemma.
//   6. LATENT: Gemma 4 generates a bilingual dispatch alert from the
//      cluster stats + prediction + representative photo classification
//      -- and ONLY for hotspots that are new or have moved enough to
//      matter, so an unchanged hotspot doesn't burn a call every run for
//      no new information.
//
// Trigger manually for a demo (see README) -- no cron in this build.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, handleOptions, jsonError } from "../_shared/cors.ts";
import { callGemmaFunction, type ToolSchema } from "../_shared/gemma.ts";

// How far avg_pm25 has to move before an existing hotspot's alert is
// worth regenerating.
const RECOMPUTE_ALERT_THRESHOLD_UGM3 = 3;
const CORROBORATION_RADIUS_M = 800;

// Mombasa is UTC+3 year-round (EAT, no DST).
const MOMBASA_UTC_OFFSET_HOURS = 3;

// Coastal Kenya's bimodal monsoon pattern: two dry-ish stretches
// (Jan-Mar, Jun-Oct) bracketing the long and short rains (Apr-May,
// Nov-Dec). Matches the seasonal pattern in the cited Mombasa PM2.5
// study. Verify against current climatological data if this matters
// beyond a demo -- it's a documented approximation, not a live forecast.
const DRY_SEASON_MONTHS = new Set([1, 2, 3, 6, 7, 8, 9, 10]);

const ALERT_TOOL: ToolSchema = {
  name: "generate_dispatch_alert",
  description: "Turn a detected pollution hotspot into an actionable alert for a municipal team.",
  parameters: {
    type: "object",
    properties: {
      recommended_resource: {
        type: "string",
        enum: ["water_mist_cannon", "cleanup_crew", "traffic_diversion", "community_advisory", "monitor_only"],
      },
      urgency: { type: "string", enum: ["low", "medium", "high"] },
      alert_en: { type: "string", description: "2-3 sentences, English. Where, what, why, what to do." },
      alert_sw: { type: "string", description: "2-3 sentences, natural Swahili, same content." },
      reasoning: { type: "string", description: "1 sentence: why this resource, for the writeup/judges." },
    },
    required: ["recommended_resource", "urgency", "alert_en", "alert_sw", "reasoning"],
  },
};

interface ClusterRow {
  cluster_id: number;
  centroid_lat: number;
  centroid_lon: number;
  avg_pm25: number;
  max_pm25: number;
  reading_count: number;
}

interface ClassifiedReport {
  pollution_type: string;
  severity: number;
  likely_source: string;
  confidence: number;
  caption_en: string;
  caption_sw: string;
  note: string | null;
  location_name: string | null;
  reported_at: string;
}

Deno.serve(async (req: Request) => {
  const optionsResponse = handleOptions(req);
  if (optionsResponse) return optionsResponse;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    const { data: clusters, error: clusterError } = await supabase.rpc("cluster_readings", {
      window_hours: 6,
      eps_meters: 800,
      min_points: 2,
    });
    if (clusterError) throw new Error(`cluster_readings RPC failed: ${clusterError.message}`);

    const results = [];
    for (const cluster of (clusters ?? []) as ClusterRow[]) {
      const { lat, lon } = { lat: cluster.centroid_lat, lon: cluster.centroid_lon };
      const clusterKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;

      const { data: reportsData } = await supabase.rpc("nearby_classified_reports", {
        lat,
        lon,
        radius_m: CORROBORATION_RADIUS_M,
        window_hours: 6,
      });
      const reports = (reportsData ?? []) as ClassifiedReport[];
      const representative = reports[0]; // already ordered by severity desc in the SQL function

      const prediction = predictNext24h(cluster.avg_pm25, new Date());

      const existing = await fetchExistingHotspot(supabase, clusterKey);
      const needsNewAlert =
        !existing?.alert_en ||
        Math.abs((existing.avg_pm25 as number) - cluster.avg_pm25) >= RECOMPUTE_ALERT_THRESHOLD_UGM3;

      let alert: Record<string, unknown> | null = existing
        ? {
            recommended_resource: existing.recommended_resource,
            urgency: existing.urgency,
            alert_en: existing.alert_en,
            alert_sw: existing.alert_sw,
            reasoning: existing.alert_reasoning,
          }
        : null;
      let alertGeneratedAt = existing?.alert_generated_at ?? null;
      let alertError: string | null = null;

      if (needsNewAlert) {
        try {
          alert = await callGemmaFunction({
            prompt: alertPrompt({
              locationName: representative?.location_name ?? "an unmatched Mombasa location",
              avgPm25: cluster.avg_pm25,
              predictedPm25: prediction.predictedPm25,
              predictedTime: prediction.predictedSpikeTime,
              predictionBasis: prediction.basis,
              pollutionType: representative?.pollution_type ?? "unclear",
              severity: representative?.severity ?? null,
              likelySource: representative?.likely_source ?? "unknown",
              reportCount: reports.length,
            }),
            tool: ALERT_TOOL,
          });
          alertGeneratedAt = new Date().toISOString();
        } catch (e) {
          alertError = (e as Error).message;
          console.error("Gemma alert generation failed:", alertError);
        }
      }

      const { error: upsertError } = await supabase.from("hotspots").upsert(
        {
          cluster_key: clusterKey,
          centroid_lat: lat,
          centroid_lon: lon,
          avg_pm25: cluster.avg_pm25,
          max_pm25: cluster.max_pm25,
          reading_count: cluster.reading_count,
          pollution_type: representative?.pollution_type ?? null,
          severity: representative?.severity ?? null,
          likely_source: representative?.likely_source ?? null,
          predicted_pm25_24h: prediction.predictedPm25,
          predicted_spike_time: prediction.predictedSpikeTime,
          prediction_basis: prediction.basis,
          recommended_resource: alert?.recommended_resource ?? null,
          urgency: alert?.urgency ?? null,
          alert_en: alert?.alert_en ?? null,
          alert_sw: alert?.alert_sw ?? null,
          alert_reasoning: alert?.reasoning ?? null,
          alert_generated_at: alertGeneratedAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "cluster_key" },
      );
      if (upsertError) throw new Error(`upsert hotspot failed: ${upsertError.message}`);

      results.push({ clusterKey, avgPm25: cluster.avg_pm25, recomputedAlert: needsNewAlert, alertError });
    }

    return new Response(JSON.stringify({ ok: true, hotspots_processed: results.length, results }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return jsonError((e as Error).message, 500);
  }
});

// ---------------------------------------------------------------------
// Deterministic: 24h prediction (PROMPT.md step 5). Plain arithmetic on
// purpose -- never sent to Gemma to compute, only to explain.
// ---------------------------------------------------------------------
function predictNext24h(
  avgPm25: number,
  now: Date,
): { predictedPm25: number; predictedSpikeTime: string; basis: string } {
  const mombasaHour = (now.getUTCHours() + MOMBASA_UTC_OFFSET_HOURS) % 24;
  const mombasaMonth = now.getUTCMonth() + 1; // getUTCMonth is 0-indexed

  const rushHourInNext6h = hoursUntilNextRushHour(mombasaHour) <= 6;
  const timeOfDayMultiplier = rushHourInNext6h ? 1.4 : 1.0;
  const seasonMultiplier = DRY_SEASON_MONTHS.has(mombasaMonth) ? 1.2 : 1.0;

  const predictedPm25 = Math.round(avgPm25 * timeOfDayMultiplier * seasonMultiplier * 10) / 10;

  const hoursToSpike = rushHourInNext6h ? hoursUntilNextRushHour(mombasaHour) : 24;
  const predictedSpikeTime = new Date(now.getTime() + hoursToSpike * 3600_000).toISOString();

  const basis = `${timeOfDayMultiplier}x rush-hour multiplier (${rushHourInNext6h ? "applies" : "does not apply"} in next 6h) x ${seasonMultiplier}x season multiplier (${DRY_SEASON_MONTHS.has(mombasaMonth) ? "dry" : "wet"} season) on 6h trailing average`;

  return { predictedPm25, predictedSpikeTime, basis };
}

function hoursUntilNextRushHour(currentMombasaHour: number): number {
  const rushStarts = [7, 17]; // 7-9am, 5-7pm
  const upcoming = rushStarts
    .map((h) => (h >= currentMombasaHour ? h - currentMombasaHour : h + 24 - currentMombasaHour))
    .sort((a, b) => a - b);
  return upcoming[0];
}

// ---------------------------------------------------------------------
// Latent: Gemma 4 alert prompt (PROMPT.md step 6, verbatim)
// ---------------------------------------------------------------------
function alertPrompt(ctx: {
  locationName: string;
  avgPm25: number;
  predictedPm25: number;
  predictedTime: string;
  predictionBasis: string;
  pollutionType: string;
  severity: number | null;
  likelySource: string;
  reportCount: number;
}): string {
  return `You are generating a dispatch alert for Mombasa County's environment
response team. Call generate_dispatch_alert. Do not invent numbers -- use
only the data given below. Be specific about location and cause, not
generic ("reduce emissions" is not acceptable).

Hotspot data:
- Location: near ${ctx.locationName}
- Current average PM2.5 (last 6h): ${ctx.avgPm25.toFixed(1)} µg/m3 (WHO annual guideline: 5)
- Predicted PM2.5 in next 24h: ${ctx.predictedPm25} µg/m3 at ${ctx.predictedTime}
  (model: ${ctx.predictionBasis})
- Citizen photo classification: ${ctx.pollutionType}, severity ${ctx.severity ?? "unknown"}/5,
  likely source: ${ctx.likelySource}
- Citizen reports corroborating this location in the last 6h: ${ctx.reportCount}

Match recommended_resource to the actual pollution_type: open_burning or
smoke from a fixed source -> cleanup_crew; vehicle idling/exhaust at a
choke point -> traffic_diversion or water_mist_cannon depending on
severity; dust -> water_mist_cannon; low severity/uncertain -> monitor_only
or community_advisory.`;
}

async function fetchExistingHotspot(supabase: ReturnType<typeof createClient>, clusterKey: string) {
  const { data } = await supabase
    .from("hotspots")
    .select("avg_pm25, alert_en, alert_sw, alert_reasoning, recommended_resource, urgency, alert_generated_at")
    .eq("cluster_key", clusterKey)
    .maybeSingle();
  return data;
}
