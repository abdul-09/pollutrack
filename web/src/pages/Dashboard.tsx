import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { MapView } from "../components/MapView";
import { StatusLegend } from "../components/StatusLegend";
import { HotspotCard } from "../components/HotspotCard";
import { ReportForm } from "../components/ReportForm";
import type { Hotspot } from "../lib/types";

export function Dashboard() {
  const [hotspots, setHotspots] = useState<Hotspot[]>([]);
  const [loading, setLoading] = useState(true);
  const [showReportForm, setShowReportForm] = useState(false);

  useEffect(() => {
    let active = true;

    async function loadHotspots() {
      const { data, error } = await supabase
        .from("hotspots")
        .select("*")
        .order("avg_pm25", { ascending: false });
      if (active && !error && data) setHotspots(data as Hotspot[]);
      setLoading(false);
    }
    loadHotspots();

    const channel = supabase
      .channel("hotspots-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "hotspots" }, () => loadHotspots())
      .subscribe();

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, []);

  return (
    <div className="min-h-screen bg-coral">
      <header className="px-6 py-5 border-b border-ink/10 flex items-center justify-between">
        <div>
          <h1 className="font-display font-bold text-2xl">PolluTrack</h1>
          <p className="text-sm text-ink/60">Live pollution hotspots across Mombasa, read by Gemma 4</p>
        </div>
        <button
          onClick={() => setShowReportForm((v) => !v)}
          className="bg-rust text-coral rounded-full px-4 py-2 text-sm font-medium"
        >
          {showReportForm ? "Close" : "Report pollution"}
        </button>
      </header>

      {showReportForm && (
        <div className="px-6 py-4 border-b border-ink/10 bg-white/50">
          <div className="max-w-md">
            <ReportForm />
          </div>
        </div>
      )}

      <main className="grid grid-cols-1 lg:grid-cols-[2fr_1fr] gap-4 p-6">
        <div className="flex flex-col gap-3 h-[70vh]">
          <StatusLegend />
          <div className="flex-1">
            <MapView hotspots={hotspots} />
          </div>
        </div>

        <div className="flex flex-col gap-3 overflow-y-auto max-h-[70vh] pr-1">
          <h2 className="font-display font-semibold text-lg">
            {loading ? "Loading hotspots…" : `${hotspots.length} tracked hotspot${hotspots.length === 1 ? "" : "s"}`}
          </h2>
          {hotspots.map((h) => (
            <HotspotCard key={h.id} hotspot={h} />
          ))}
          {!loading && hotspots.length === 0 && (
            <p className="text-sm text-ink/60">
              No hotspots yet. Submit a citizen report above, or seed demo data and run
              compute-hotspots (see README).
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
