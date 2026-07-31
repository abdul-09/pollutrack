export type HotspotStatus = "open" | "flagged" | "actioned" | "resolved";
export type RecommendedResource =
  | "water_mist_cannon"
  | "cleanup_crew"
  | "traffic_diversion"
  | "community_advisory"
  | "monitor_only"
  | null;

export interface Hotspot {
  id: string;
  cluster_key: string;
  centroid_lat: number;
  centroid_lon: number;
  avg_pm25: number;
  max_pm25: number;
  reading_count: number;
  pollution_type: string | null;
  severity: number | null;
  likely_source: string | null;
  predicted_pm25_24h: number | null;
  predicted_spike_time: string | null;
  prediction_basis: string | null;
  recommended_resource: RecommendedResource;
  urgency: "low" | "medium" | "high" | null;
  alert_en: string | null;
  alert_sw: string | null;
  alert_reasoning: string | null;
  status: HotspotStatus;
  first_seen_at: string;
  updated_at: string;
}

export function pm25Severity(avgPm25: number): { label: string; colorClass: string } {
  // WHO 24h guideline is 15 µg/m3; breakpoints below loosely follow the
  // commonly used US EPA AQI scale translated to PM2.5 µg/m3.
  if (avgPm25 <= 12) return { label: "Good", colorClass: "bg-aqiGood" };
  if (avgPm25 <= 35) return { label: "Moderate", colorClass: "bg-aqiModerate" };
  if (avgPm25 <= 55) return { label: "Unhealthy", colorClass: "bg-aqiUnhealthy" };
  return { label: "Hazardous", colorClass: "bg-aqiHazardous" };
}

export const RESOURCE_LABELS: Record<string, string> = {
  water_mist_cannon: "Water-mist cannon",
  cleanup_crew: "Cleanup crew",
  traffic_diversion: "Traffic diversion",
  community_advisory: "Community advisory",
  monitor_only: "Monitor only",
};
