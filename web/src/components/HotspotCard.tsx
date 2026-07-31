import { useState } from "react";
import type { Hotspot, HotspotStatus } from "../lib/types";
import { pm25Severity, RESOURCE_LABELS } from "../lib/types";
import { supabase } from "../lib/supabaseClient";

interface HotspotCardProps {
  hotspot: Hotspot;
}

const STATUS_FLOW: HotspotStatus[] = ["open", "flagged", "actioned", "resolved"];
const [SWAHILI, ENGLISH] = ["sw", "en"] as const;

export function HotspotCard({ hotspot }: HotspotCardProps) {
  const [status, setStatus] = useState<HotspotStatus>(hotspot.status);
  const [saving, setSaving] = useState(false);
  const [lang, setLang] = useState<typeof SWAHILI | typeof ENGLISH>(ENGLISH);
  const severity = pm25Severity(hotspot.avg_pm25);

  async function updateStatus(next: HotspotStatus) {
    setSaving(true);
    const { error } = await supabase
      .from("hotspots")
      .update({ status: next, status_updated_at: new Date().toISOString() })
      .eq("id", hotspot.id);
    setSaving(false);
    if (!error) setStatus(next);
    else console.error("Failed to update hotspot status:", error.message);
  }

  const alertText = lang === ENGLISH ? hotspot.alert_en : hotspot.alert_sw;

  return (
    <div className="border border-ink/10 rounded-lg p-4 bg-white/60">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <h3 className="font-display font-semibold text-lg leading-tight capitalize">
            {hotspot.pollution_type?.replace(/_/g, " ") ?? "Unclassified"}
          </h3>
          <p className="font-mono text-xs text-ink/60">
            {hotspot.centroid_lat.toFixed(4)}, {hotspot.centroid_lon.toFixed(4)}
          </p>
        </div>
        <span className={`shrink-0 px-2 py-1 rounded-full text-white text-xs font-medium ${severity.colorClass}`}>
          {severity.label}
        </span>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-sm mb-3">
        <dt className="text-ink/60">Avg PM2.5</dt>
        <dd>{hotspot.avg_pm25.toFixed(1)} µg/m³</dd>
        <dt className="text-ink/60">Readings</dt>
        <dd>{hotspot.reading_count}</dd>
        {hotspot.predicted_pm25_24h != null && (
          <>
            <dt className="text-ink/60">Predicted 24h</dt>
            <dd>{hotspot.predicted_pm25_24h} µg/m³</dd>
          </>
        )}
        {hotspot.likely_source && (
          <>
            <dt className="text-ink/60">Likely source</dt>
            <dd className="capitalize">{hotspot.likely_source}</dd>
          </>
        )}
      </dl>

      {hotspot.recommended_resource && (
        <div className="mb-2 flex items-center gap-2">
          <span className="text-xs uppercase tracking-wide text-ink/60">Recommended:</span>
          <span className="text-sm font-medium text-tide">
            {RESOURCE_LABELS[hotspot.recommended_resource] ?? hotspot.recommended_resource}
          </span>
          {hotspot.urgency && (
            <span className="text-xs px-2 py-0.5 rounded-full border border-ink/20 uppercase">
              {hotspot.urgency}
            </span>
          )}
        </div>
      )}

      {alertText && (
        <div className="mb-3">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs uppercase tracking-wide text-ink/60">Dispatch alert</span>
            <div className="flex gap-1 text-xs">
              <button
                onClick={() => setLang(ENGLISH)}
                className={`px-2 py-0.5 rounded-full ${lang === ENGLISH ? "bg-ink text-coral" : "text-ink/50"}`}
              >
                EN
              </button>
              <button
                onClick={() => setLang(SWAHILI)}
                className={`px-2 py-0.5 rounded-full ${lang === SWAHILI ? "bg-ink text-coral" : "text-ink/50"}`}
              >
                SW
              </button>
            </div>
          </div>
          <p className="text-sm leading-relaxed">{alertText}</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2 mt-2">
        {STATUS_FLOW.map((s) => (
          <button
            key={s}
            disabled={saving || s === status}
            onClick={() => updateStatus(s)}
            className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
              s === status ? "bg-ink text-coral border-ink" : "border-ink/30 text-ink/70 hover:border-ink"
            } disabled:opacity-50`}
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
