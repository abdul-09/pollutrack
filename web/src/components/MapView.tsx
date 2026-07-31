import { useEffect, useState } from "react";
import Map, { Marker, Popup } from "react-map-gl/maplibre";
import type { Hotspot } from "../lib/types";
import { pm25Severity } from "../lib/types";

const MOMBASA_VIEW = { longitude: 39.658871, latitude: -4.043740, zoom: 11.2 };

const BASEMAP_STYLE = "https://demotiles.maplibre.org/style.json"; // free, no API key -- swap before real deployment

interface MapViewProps {
  hotspots: Hotspot[];
  onSelect?: (hotspot: Hotspot) => void;
}

export function MapView({ hotspots, onSelect }: MapViewProps) {
  const [selected, setSelected] = useState<Hotspot | null>(null);

  useEffect(() => {
    if (selected) onSelect?.(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  return (
    <div className="w-full h-full rounded-lg overflow-hidden border border-ink/10">
      <Map initialViewState={MOMBASA_VIEW} mapStyle={BASEMAP_STYLE} style={{ width: "100%", height: "100%" }}>
        {hotspots.map((h) => {
          const severity = pm25Severity(h.avg_pm25);
          return (
            <Marker
              key={h.id}
              longitude={h.centroid_lon}
              latitude={h.centroid_lat}
              onClick={(e) => {
                e.originalEvent.stopPropagation();
                setSelected(h);
              }}
            >
              <button
                aria-label={`Hotspot, average PM2.5 ${h.avg_pm25.toFixed(1)}, ${severity.label}`}
                className={`sounding-marker ${severity.colorClass} bg-opacity-90`}
              >
                {Math.round(h.avg_pm25)}
              </button>
            </Marker>
          );
        })}

        {selected && (
          <Popup
            longitude={selected.centroid_lon}
            latitude={selected.centroid_lat}
            onClose={() => setSelected(null)}
            closeOnClick={false}
            anchor="bottom"
            maxWidth="300px"
          >
            <div className="font-body text-sm text-ink p-1">
              <div className="font-display font-semibold text-base mb-1">
                {selected.pollution_type ?? "Unclassified"}
                {selected.severity ? ` · severity ${selected.severity}/5` : ""}
              </div>
              <div className="font-mono text-xs mb-2">
                {selected.avg_pm25.toFixed(1)} µg/m³ avg · {pm25Severity(selected.avg_pm25).label}
              </div>
              {selected.predicted_pm25_24h != null && (
                <div className="text-xs mb-2">
                  Predicted next 24h: {selected.predicted_pm25_24h} µg/m³
                </div>
              )}
              <div className="text-xs uppercase tracking-wide text-ink/60">Status: {selected.status}</div>
            </div>
          </Popup>
        )}
      </Map>
    </div>
  );
}
