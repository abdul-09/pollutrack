import { pm25Severity } from "../lib/types";

const BANDS = [8, 25, 45, 70];

export function StatusLegend() {
  return (
    <div className="flex flex-col gap-2 text-xs font-mono">
      <div className="uppercase tracking-wide text-ink/60 font-body font-medium text-[11px]">
        PM2.5 soundings (µg/m³)
      </div>
      <div className="flex flex-wrap gap-3">
        {BANDS.map((value) => {
          const severity = pm25Severity(value);
          return (
            <div key={value} className="flex items-center gap-1.5">
              <span className={`sounding-marker ${severity.colorClass} !w-6 !h-6 !text-[10px]`}>{value}</span>
              <span className="text-ink/70">{severity.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
