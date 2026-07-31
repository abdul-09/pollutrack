// ingest-openaq
//
// Pulls the latest PM2.5 readings for stations within ~30km of central
// Mombasa from the OpenAQ v3 API and inserts them into `readings`.
// Deterministic-space code on purpose: fetch -> validate -> write, no
// interpretation. Trigger manually for a demo (see README) rather than on
// a cron schedule -- scheduling is out of scope for this build.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, handleOptions, jsonError } from "../_shared/cors.ts";

const OPENAQ_BASE = "https://api.openaq.org/v3";
const MOMBASA_LAT = -4.0435;
const MOMBASA_LON = 39.6682;
const SEARCH_RADIUS_M = 30_000;

interface OpenAQLocation {
  id: number;
  name: string;
  coordinates: { latitude: number; longitude: number };
  sensors: { id: number; parameter: { name: string } }[];
}

Deno.serve(async (req: Request) => {
  const optionsResponse = handleOptions(req);
  if (optionsResponse) return optionsResponse;

  const openaqKey = Deno.env.get("OPENAQ_API_KEY");
  if (!openaqKey) return jsonError("OPENAQ_API_KEY is not set", 500);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    const locations = await findMombasaLocations(openaqKey);
    let written = 0;
    const errors: string[] = [];

    for (const location of locations) {
      const pm25Sensor = location.sensors.find((s) => s.parameter.name === "pm25");
      if (!pm25Sensor) continue;

      try {
        const latest = await fetchLatestForSensor(pm25Sensor.id, openaqKey);
        if (latest == null) continue;

        const { error } = await supabase.from("readings").insert({
          source: "openaq",
          parameter: "pm25",
          value: latest.value,
          unit: "µg/m3",
          location: `POINT(${location.coordinates.longitude} ${location.coordinates.latitude})`,
          location_name: location.name,
          reported_at: latest.datetime,
        });
        if (error) errors.push(`${location.name}: ${error.message}`);
        else written++;
      } catch (e) {
        errors.push(`${location.name}: ${(e as Error).message}`);
      }
    }

    return new Response(
      JSON.stringify({ ok: true, locations_checked: locations.length, readings_written: written, errors }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    return jsonError((e as Error).message, 500);
  }
});

async function findMombasaLocations(apiKey: string): Promise<OpenAQLocation[]> {
  const url = new URL(`${OPENAQ_BASE}/locations`);
  url.searchParams.set("coordinates", `${MOMBASA_LAT},${MOMBASA_LON}`);
  url.searchParams.set("radius", String(SEARCH_RADIUS_M));
  url.searchParams.set("limit", "100");

  const res = await fetch(url, { headers: { "X-API-Key": apiKey } });
  if (!res.ok) throw new Error(`OpenAQ /locations failed: ${res.status} ${await res.text()}`);
  const body = await res.json();
  return body.results ?? [];
}

async function fetchLatestForSensor(
  sensorId: number,
  apiKey: string,
): Promise<{ value: number; datetime: string } | null> {
  const url = `${OPENAQ_BASE}/sensors/${sensorId}/measurements?limit=1&sort=desc`;
  const res = await fetch(url, { headers: { "X-API-Key": apiKey } });
  if (!res.ok) return null; // sensor offline/removed -- don't fail the whole batch
  const body = await res.json();
  const latest = body.results?.[0];
  if (!latest) return null;
  return {
    value: latest.value,
    datetime: latest.period?.datetimeFrom?.utc ?? new Date().toISOString(),
  };
}
