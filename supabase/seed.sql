-- Synthetic demo readings at three real Mombasa locations, matching the
-- documented pattern (industrial areas run higher -- Njeru et al. 2024).
-- Citizen report rows include a pre-filled classification so the
-- dashboard shows a complete pipeline immediately, even before Gemma API
-- keys are configured. Run automatically by `supabase db reset` (Supabase
-- CLI convention: any file named supabase/seed.sql runs after
-- migrations). For a live demo, real citizen reports and ingest-openaq
-- will produce real Gemma-classified data on top of this.

insert into readings (source, parameter, value, unit, location, location_name, reported_at)
values
  ('openaq', 'pm25', 38.2, 'µg/m3', st_setsrid(st_makepoint(39.6118, -4.0091), 4326)::geography, 'Changamwe demo sensor A', now() - interval '15 minutes'),
  ('openaq', 'pm25', 41.7, 'µg/m3', st_setsrid(st_makepoint(39.6131, -4.0083), 4326)::geography, 'Changamwe demo sensor B', now() - interval '20 minutes'),
  ('openaq', 'pm25', 27.4, 'µg/m3', st_setsrid(st_makepoint(39.6618, -4.0847), 4326)::geography, 'Likoni ferry demo sensor', now() - interval '10 minutes'),
  ('openaq', 'pm25', 11.3, 'µg/m3', st_setsrid(st_makepoint(39.7175, -4.0168), 4326)::geography, 'Nyali demo sensor', now() - interval '25 minutes'),
  ('openaq', 'pm25', 9.8,  'µg/m3', st_setsrid(st_makepoint(39.7182, -4.0161), 4326)::geography, 'Nyali demo sensor B', now() - interval '40 minutes');

insert into readings (
  source, parameter, value, unit, location, location_name, note,
  pollution_type, severity, likely_source, confidence, caption_en, caption_sw, classified_at,
  reported_at
)
values
  (
    'citizen_report', 'pm25', -1, 'n/a',
    st_setsrid(st_makepoint(39.6126, -4.0087), 4326)::geography,
    'Near KPA Gate 5', 'Thick black smoke, looks like idling trucks near the gate',
    'vehicle_exhaust', 4, 'idling diesel trucks at port gate', 0.86,
    'Dense black exhaust smoke from a queue of idling trucks at the port gate.',
    'Moshi mzito mweusi kutoka kwa malori yaliyosimama mlangoni.',
    now() - interval '30 minutes',
    now() - interval '35 minutes'
  ),
  (
    'citizen_report', 'pm25', -1, 'n/a',
    st_setsrid(st_makepoint(39.6623, -4.0851), 4326)::geography,
    'Likoni ferry queue', 'Diesel fumes from queued vehicles, worse during peak crossing hours',
    'vehicle_exhaust', 3, 'idling vehicles in ferry queue', 0.78,
    'Visible exhaust haze from vehicles queued for the ferry crossing.',
    'Moshi wa magari yaliyosimama yakisubiri feri.',
    now() - interval '4 minutes',
    now() - interval '5 minutes'
  );

-- After seeding, call compute-hotspots once (locally: `supabase functions
-- serve compute-hotspots` then curl it, or deployed: hit the function URL
-- directly) to cluster this data and generate the two Gemma alerts.
