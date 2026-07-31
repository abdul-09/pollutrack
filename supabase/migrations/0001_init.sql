-- Pollutrack: core schema.
-- Deliberately smaller than a production schema -- no wards/population
-- table, no auth-gated roles. See README "known hackathon-scope
-- simplifications" for why.

create extension if not exists postgis;
create extension if not exists pgcrypto; -- gen_random_uuid()

-- ---------------------------------------------------------------------
-- readings: raw data points, plus Gemma's classification when the
-- reading came with a photo. Append-only.
-- ---------------------------------------------------------------------
create table if not exists readings (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('openaq', 'citizen_report')),
  parameter text not null default 'pm25' check (parameter in ('pm25', 'pm10', 'no2', 'so2', 'o3')),
  value numeric not null,                 -- µg/m3. citizen_report rows use -1 as a sentinel (qualitative, not measured)
  unit text not null default 'µg/m3',
  location geography(Point, 4326) not null,
  location_name text,
  note text,                              -- citizen-entered free text, may be English or Swahili
  photo_url text,                         -- Supabase Storage public URL, citizen_report only

  -- Gemma 4 vision classification, filled in by citizen-report when a
  -- photo is present. Null for openaq rows and photo-less citizen reports.
  pollution_type text check (pollution_type in ('smoke', 'dust', 'open_burning', 'industrial_emission', 'vehicle_exhaust', 'none', 'unclear')),
  severity int check (severity between 1 and 5),
  likely_source text,
  confidence numeric check (confidence between 0 and 1),
  caption_en text,
  caption_sw text,
  classified_at timestamptz,

  reported_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists readings_location_idx on readings using gist (location);
create index if not exists readings_reported_at_idx on readings (reported_at desc);
create index if not exists readings_source_idx on readings (source);

comment on table readings is
  'Raw PM2.5 readings from OpenAQ or citizen reports. Citizen reports carry '
  'a Gemma 4 vision classification when they include a photo.';

-- ---------------------------------------------------------------------
-- hotspots: computed clusters with a deterministic 24h prediction and a
-- Gemma 4 generated bilingual dispatch alert. Refreshed by
-- compute-hotspots.
-- ---------------------------------------------------------------------
create table if not exists hotspots (
  id uuid primary key default gen_random_uuid(),
  cluster_key text not null unique,        -- stable hash of rounded centroid, for idempotent upserts
  centroid_lat double precision not null,
  centroid_lon double precision not null,
  avg_pm25 numeric not null,
  max_pm25 numeric not null,
  reading_count int not null,

  -- representative classification for this hotspot (from nearby citizen
  -- reports with photos -- see nearby_classified_reports below)
  pollution_type text,
  severity int,
  likely_source text,

  -- deterministic prediction, see compute-hotspots/index.ts for the formula
  predicted_pm25_24h numeric,
  predicted_spike_time timestamptz,
  prediction_basis text,

  -- Gemma 4 alert generation output
  recommended_resource text check (recommended_resource in ('water_mist_cannon', 'cleanup_crew', 'traffic_diversion', 'community_advisory', 'monitor_only')),
  urgency text check (urgency in ('low', 'medium', 'high')),
  alert_en text,
  alert_sw text,
  alert_reasoning text,
  alert_generated_at timestamptz,

  status text not null default 'open' check (status in ('open', 'flagged', 'actioned', 'resolved')),
  status_updated_at timestamptz,

  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists hotspots_status_idx on hotspots (status);

comment on table hotspots is
  'Computed pollution clusters: PM2.5 stats, a 24h prediction, and a '
  'Gemma-generated bilingual dispatch alert. status is the accountability '
  'loop: open -> flagged -> actioned -> resolved.';

-- ---------------------------------------------------------------------
-- RLS
--
-- Everything is publicly readable -- this is a public accountability
-- dashboard by design. Status updates are open to anyone for this
-- hackathon build (no auth system in scope -- see README). Inserts to
-- readings/hotspots only happen via Edge Functions using the service
-- role key, which bypasses RLS entirely, so there is no public insert
-- policy on either table.
-- ---------------------------------------------------------------------
alter table readings enable row level security;
alter table hotspots enable row level security;

create policy "readings are publicly readable" on readings
  for select using (true);

create policy "hotspots are publicly readable" on hotspots
  for select using (true);

create policy "hotspot status is publicly updatable (demo scope)" on hotspots
  for update using (true) with check (true);

-- ---------------------------------------------------------------------
-- Hotspot clustering function. Plain SQL on purpose: same readings in,
-- same clusters out, every time, auditable with a direct SELECT. Returns
-- plain lat/lon doubles, not a geography column, so nothing downstream
-- has to parse WKB/GeoJSON.
-- ---------------------------------------------------------------------
-- min_points defaults to 1, not the more statistically conventional 2+,
-- on purpose: with 2+, a single citizen report with no corroborating
-- reading nearby is DBSCAN "noise" and gets silently dropped -- it never
-- becomes a hotspot at all. For a demo where one submitted photo should
-- visibly show up, that's the wrong default. With 1, every reading forms
-- at least its own single-point hotspot, and still merges with nearby
-- readings into one cluster via the same eps-distance logic. The
-- trade-off: "hotspot" now sometimes means one report, not a
-- corroborated cluster -- worth saying out loud to judges, not hiding.
create or replace function cluster_readings(
  window_hours int default 6,
  eps_meters numeric default 800,
  min_points int default 1
)
returns table (
  cluster_id int,
  centroid_lat double precision,
  centroid_lon double precision,
  avg_pm25 numeric,
  max_pm25 numeric,
  reading_count bigint
)
language sql
stable
as $$
  with recent as (
    select
      id,
      value,
      location,
      st_clusterdbscan(location::geometry, eps := eps_meters, minpoints := min_points)
        over (order by id) as cid
    from readings
    where parameter = 'pm25'
      and value >= 0  -- excludes citizen_report sentinel rows from the PM2.5 average
      and reported_at >= now() - make_interval(hours => window_hours)
  ),
  centroids as (
    select
      cid,
      st_centroid(st_collect(location::geometry)) as centroid_geom,
      avg(value) as avg_pm25,
      max(value) as max_pm25,
      count(*) as reading_count
    from recent
    where cid is not null
    group by cid
  )
  select
    cid as cluster_id,
    st_y(centroid_geom) as centroid_lat,
    st_x(centroid_geom) as centroid_lon,
    avg_pm25,
    max_pm25,
    reading_count
  from centroids;
$$;

comment on function cluster_readings is
  'Deterministic DBSCAN clustering of recent quantitative PM2.5 readings. '
  'Called by compute-hotspots; safe to call directly for debugging.';

-- ---------------------------------------------------------------------
-- Classified citizen reports near a cluster centroid: the source for a
-- hotspot's representative pollution_type/severity/likely_source, and
-- for corroboration context passed into the Gemma alert prompt.
-- ---------------------------------------------------------------------
create or replace function nearby_classified_reports(
  lat double precision,
  lon double precision,
  radius_m numeric default 800,
  window_hours int default 6
)
returns table (
  pollution_type text,
  severity int,
  likely_source text,
  confidence numeric,
  caption_en text,
  caption_sw text,
  note text,
  location_name text,
  reported_at timestamptz
)
language sql
stable
as $$
  select pollution_type, severity, likely_source, confidence, caption_en, caption_sw, note, location_name, reported_at
  from readings
  where source = 'citizen_report'
    and reported_at >= now() - make_interval(hours => window_hours)
    and pollution_type is not null
    and st_dwithin(
      location,
      st_setsrid(st_makepoint(lon, lat), 4326)::geography,
      radius_m
    )
  order by severity desc nulls last, reported_at desc;
$$;