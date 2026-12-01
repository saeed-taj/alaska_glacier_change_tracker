import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { getJob, getYear, HttpError, listGlaciers, listYears, MOCK, startProcess, STEPS } from "./api";
import type { Glacier, Job, YearData, YearRow } from "./api";
import Chart from "./Chart";
import OutlineMap from "./OutlineMap";
import Panels from "./Panels";
import { webglOk } from "./webgl";

const Terrain3D = lazy(() => import("./Terrain3D"));
const Globe = lazy(() => import("./Globe"));

type Mode = "explore" | "inspect";

const q = new URLSearchParams(location.search);

export default function App() {
  const [glaciers, setGlaciers] = useState<Glacier[]>([]);
  const [glacier, setGlacier] = useState(q.get("glacier") ?? "");
  const [year, setYear] = useState(Number(q.get("year")) || 0);
  const [years, setYears] = useState<YearRow[]>([]);
  const [data, setData] = useState<YearData | null>(null);
  const [loading, setLoading] = useState(false);
  const [job, setJob] = useState<(Job & { g: string; y: number }) | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [compareYear, setCompareYear] = useState(Number(q.get("compare")) || 0);
  const [compareData, setCompareData] = useState<YearData | null>(null);
  const [fs, setFs] = useState(false);
  const [mode, setMode] = useState<Mode>(q.get("year") ? "inspect" : "explore");
  const gl = useMemo(webglOk, []);

  useEffect(() => {
    listGlaciers()
      .then((gs) => {
        setGlaciers(gs);
        if (!glacier && gs.length) setGlacier(gs[0].id);
      })
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!glacier) return;
    listYears(glacier).then((rows) => {
      setYears(rows);
      if (!year) setYear([...rows].reverse().find((r) => r.status === "ready")?.year ?? rows[rows.length - 1]?.year ?? 0);
    }).catch((e) => setError(String(e)));
  }, [glacier, tick]);

  useEffect(() => {
    if (!glacier || !year || mode !== "inspect") return;
    let off = false;
    setData(null); setLoading(true); setError("");
    getYear(glacier, year)
      .then((d) => !off && setData(d))
      .catch((e) => { if (!off && !(e instanceof HttpError && e.status === 404)) setError(String(e)); })
      .finally(() => !off && setLoading(false));
    return () => { off = true; };
  }, [glacier, year, tick, mode]);

  useEffect(() => {
    setCompareData(null);
    if (!glacier || !compareYear || compareYear === year || mode !== "inspect") return;
    let off = false;
    getYear(glacier, compareYear).then((d) => !off && setCompareData(d)).catch(() => {});
    return () => { off = true; };
  }, [glacier, compareYear, year, tick, mode]);

  useEffect(() => {
    if (glacier) {
      const parts = [`glacier=${glacier}`];
      if (mode === "inspect" && year) parts.push(`year=${year}`);
      if (compareYear && compareYear !== year) parts.push(`compare=${compareYear}`);
      history.replaceState(null, "", `?${parts.join("&")}`);
    }
  }, [glacier, year, compareYear, mode]);

  useEffect(() => {
    if (!glacier || mode !== "inspect") return;
    for (const y of [year - 1, year + 1]) if (years.find((r) => r.year === y)?.status === "ready") getYear(glacier, y).catch(() => {});
  }, [glacier, year, years, mode]);

  useEffect(() => {
    if (!job || job.status === "ready" || job.status === "failed") return;
    const t = setInterval(async () => {
      try {
        const j = await getJob(job.job_id);
        setJob({ ...j, g: job.g, y: job.y });
        if (j.status === "ready") setTick((n) => n + 1);
      } catch (e) { setError(String(e)); }
    }, 1500);
    return () => clearInterval(t);
  }, [job]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (fs) setFs(false);
        else if (mode === "inspect") setMode("explore");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fs, mode]);

  async function compute() {
    setError("");
    try {
      const r = await startProcess(glacier, year);
      if (r.job_id) setJob({ ...(r as Job), g: glacier, y: year }); else setTick((n) => n + 1);
    } catch (e) { setError(String(e)); }
  }

  const row = years.find((r) => r.year === year);
  const runningHere = job && job.g === glacier && job.y === year ? job : null;
  const range = years.length ? [years[0].year, years[years.length - 1].year] : [0, 0];
  const pick = (y: number) => { setYear(y); setJob((j) => (j && (j.status === "ready" || j.status === "failed") ? null : j)); };
  const glacierName = glaciers.find((g) => g.id === glacier)?.name ?? glacier;

  function enterInspect(id: string) {
    setGlacier(id);
    setMode("inspect");
    setFs(false);
  }

  function backToEarth() {
    setMode("explore");
    setFs(false);
    setCompareYear(0);
  }

  return (
    <div
      className="app"
      onKeyDown={(e) => {
        if (mode !== "inspect") return;
        if (e.key === "ArrowLeft") pick(Math.max(range[0], year - 1));
        if (e.key === "ArrowRight") pick(Math.min(range[1], year + 1));
      }}
      tabIndex={0}
    >
      <header>
        <div className="brand">
          <h1>Open 3D Glacier Change Tracker</h1>
          <span className="sub">Alaska · GlaViTU</span>
        </div>

        {mode === "inspect" && (
          <button type="button" className="ghost" onClick={backToEarth} title="Esc">
            ← Earth
          </button>
        )}

        <label>
          Glacier
          <select
            value={glacier}
            onChange={(e) => {
              setGlacier(e.target.value);
              setYear(0);
              setData(null);
              if (mode === "explore") {
                // keep explore; fly will run via selectedId
              }
            }}
          >
            {glaciers.map((g) => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
        </label>

        {mode === "explore" && glacier && (
          <button type="button" className="primary" onClick={() => enterInspect(glacier)}>
            Inspect {glacierName}
          </button>
        )}

        {MOCK && <span className="badge warn">mock</span>}
      </header>

      {error && <p className="error" style={{ padding: "8px 24px" }}>{error}</p>}

      {mode === "explore" ? (
        <div className="explore">
          <Suspense fallback={<div className="globe-wrap"><p className="overlay muted">Loading globe…</p></div>}>
            <Globe
              glaciers={glaciers}
              selectedId={glacier}
              onSelect={(id) => setGlacier(id)}
              onArrived={enterInspect}
            />
          </Suspense>
        </div>
      ) : (
        <div className="workspace">
          <div className={`stage${fs ? " fs" : ""}`}>
            {data ? (
              gl ? (
                <Suspense fallback={<div className="terrain"><p className="overlay muted">Loading 3D viewer…</p></div>}>
                  <Terrain3D data={data} compare={compareData} fullscreen={fs} onToggleFs={() => setFs((v) => !v)} />
                </Suspense>
              ) : (
                <div className="terrain" style={{ padding: 16 }}>
                  <OutlineMap data={data} />
                  <p className="muted">WebGL unavailable — showing flat outline.</p>
                </div>
              )
            ) : (
              <div className="terrain">
                <p className="overlay muted">
                  {loading ? "Loading…" : runningHere ? `Processing ${year}…` : year ? "No data for this year yet" : "Select a year"}
                </p>
              </div>
            )}
          </div>

          <aside className="rail">
            <div className="rail-year">
              <h2>{year || "–"}</h2>
              <span className="status">{glacierName}</span>
            </div>

            <input
              type="range"
              min={range[0] || 2000}
              max={range[1] || 2026}
              value={year || range[0] || 2000}
              onChange={(e) => pick(Number(e.target.value))}
              aria-label="Year"
              style={{ width: "100%", accentColor: "var(--accent)" }}
            />

            <div className="strip">
              {years.map((r) => (
                <button
                  key={r.year}
                  className={`${r.status} ${r.year === year ? "on" : ""}`}
                  onClick={() => pick(r.year)}
                  title={`${r.year}: ${r.status.replace("_", " ")}`}
                >
                  {String(r.year).slice(2)}
                </button>
              ))}
            </div>
            <div className="key-row">
              <span><span className="key ready" /> ready</span>
              <span><span className="key processing" /> processing</span>
              <span><span className="key" /> pending</span>
            </div>

            <div className="card">
              <h3>Area trend</h3>
              <Chart rows={years} year={year} onPick={pick} />
            </div>

            {data && (
              <>
                <label className="cmp">
                  Compare with
                  <select value={compareYear || ""} onChange={(e) => setCompareYear(Number(e.target.value))}>
                    <option value="">none</option>
                    {years.filter((r) => r.status === "ready" && r.year !== year).map((r) => (
                      <option key={r.year} value={r.year}>{r.year}</option>
                    ))}
                  </select>
                </label>
                <Panels data={data} />
              </>
            )}

            {!data && !loading && year > 0 && !runningHere && (
              <div className="empty">
                <p>{row?.status === "processing" ? "This year is being processed." : `${year} has not been processed yet.`}</p>
                {row?.status !== "processing" && (
                  <button className="primary" onClick={compute} style={{ marginTop: 12 }}>Compute {year}</button>
                )}
                <p className="muted" style={{ marginTop: 10 }}>Fetches Landsat, runs GlaViTU, clips to RGI. May take several minutes.</p>
              </div>
            )}

            {runningHere && (
              <div className="empty">
                {runningHere.status === "failed" ? (
                  <>
                    <p className="error">Processing failed.</p>
                    <pre>{runningHere.error}</pre>
                    <button className="primary" onClick={compute}>Try again</button>
                  </>
                ) : (
                  <>
                    <p>Processing {year}…</p>
                    <ol className="steps">
                      {STEPS.map((s) => (
                        <li key={s} className={s === runningHere.step ? "now" : STEPS.indexOf(s) < STEPS.indexOf(runningHere.step) ? "past" : ""}>
                          {s.replace(/_/g, " ")}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

