import { useState } from "react";

type SubmitState = "idle" | "locating" | "submitting" | "success" | "error";

export function ReportForm() {
  const [note, setNote] = useState("");
  const [locationName, setLocationName] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [state, setState] = useState<SubmitState>("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const [lastResult, setLastResult] = useState<{ classified: boolean; classificationError: string | null } | null>(null);

  function useMyLocation() {
    setState("locating");
    if (!navigator.geolocation) {
      setErrorMessage("This browser can't share your location. Enter it manually below.");
      setState("error");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setState("idle");
      },
      () => {
        setErrorMessage("Location access denied. Enter it manually below.");
        setState("error");
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!coords) {
      setErrorMessage("Share your location or the report can't be placed on the map.");
      setState("error");
      return;
    }

    setState("submitting");
    const body = new FormData();
    body.set("lat", String(coords.lat));
    body.set("lon", String(coords.lon));
    if (note) body.set("note", note);
    if (locationName) body.set("location_name", locationName);
    if (photo) body.set("photo", photo);

    try {
      const functionsUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/citizen-report`;
      const res = await fetch(functionsUrl, { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);

      setLastResult({ classified: !!json.classified, classificationError: json.classification_error ?? null });
      setState("success");
      setNote("");
      setLocationName("");
      setPhoto(null);
    } catch (err) {
      setErrorMessage((err as Error).message);
      setState("error");
    }
  }

  if (state === "success") {
    return (
      <div className="border border-tide/40 bg-tide/10 rounded-lg p-4 text-sm">
        <p className="font-display font-semibold mb-1">Report received. Asante.</p>
        {lastResult?.classified && (
          <p>Gemma read the photo and classified it — check the map in a moment.</p>
        )}
        {lastResult && !lastResult.classified && lastResult.classificationError && (
          <p className="text-rust text-xs">
            Photo classification didn't complete ({lastResult.classificationError}), but your report was saved.
          </p>
        )}
        {lastResult && !lastResult.classified && !lastResult.classificationError && (
          <p>Saved. It'll show up once it's grouped with nearby readings.</p>
        )}
        <button className="mt-3 text-xs underline text-tide" onClick={() => setState("idle")}>
          Report something else
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <div>
        <button
          type="button"
          onClick={useMyLocation}
          className="text-sm px-3 py-2 rounded-full border border-ink/30 hover:border-ink transition-colors"
        >
          {coords ? `Location set (${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)})` : "Use my location"}
        </button>
        {state === "locating" && <p className="text-xs text-ink/60 mt-1">Finding you…</p>}
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-ink/70">Landmark (optional)</span>
        <input
          value={locationName}
          onChange={(e) => setLocationName(e.target.value)}
          placeholder="e.g. Near KPA Gate 5, Changamwe"
          className="border border-ink/20 rounded-md px-3 py-2 bg-white/70"
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-ink/70">What are you seeing? / Unaona nini?</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          placeholder="e.g. Thick black smoke from idling trucks since this morning"
          className="border border-ink/20 rounded-md px-3 py-2 bg-white/70"
          maxLength={500}
        />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-ink/70">Photo (recommended — Gemma reads it to classify the report)</span>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
          className="text-sm"
        />
      </label>

      {state === "error" && <p className="text-sm text-rust">{errorMessage}</p>}

      <button
        type="submit"
        disabled={state === "submitting"}
        className="bg-ink text-coral rounded-full px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {state === "submitting" ? "Sending…" : "Submit report"}
      </button>
    </form>
  );
}
