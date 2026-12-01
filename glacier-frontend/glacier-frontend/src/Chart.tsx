import type { YearRow } from "./api";

// Area per year (solid line, one dot per processed year) against the RGI baseline (dashed). Click a dot to jump to that year.
export default function Chart({ rows, year, onPick }: { rows: YearRow[]; year: number; onPick: (y: number) => void }) {
  const pts = rows.filter((r) => r.area_km2_predicted != null);
  if (!pts.length) return <p className="muted">No processed years yet for this glacier.</p>;

  const W = 640, H = 230, L = 44, R = 12, T = 18, B = 28;
  const y0 = rows[0].year, y1 = rows[rows.length - 1].year;
  const rgi = pts.find((r) => r.area_km2_rgi != null)?.area_km2_rgi ?? null;
  const vals = pts.map((r) => r.area_km2_predicted as number).concat(rgi != null ? [rgi] : []);
  const lo = Math.floor(Math.min(...vals) - 0.5), hi = Math.ceil(Math.max(...vals) + 0.5);
  const x = (v: number) => L + ((v - y0) / Math.max(1, y1 - y0)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const yTicks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const xTicks = rows.map((r) => r.year).filter((v) => v % 5 === 0);          // 2005, 2010, ...
  if (xTicks[0] - y0 >= 2) xTicks.unshift(y0);                                  // add the end years only when they don't collide
  if (y1 - xTicks[xTicks.length - 1] >= 2) xTicks.push(y1);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Predicted glacier area per year">
      {yTicks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
          <text x={L - 6} y={y(t) + 4} textAnchor="end">{t.toFixed(1)}</text>
        </g>
      ))}
      {xTicks.map((t) => <text key={t} x={x(t)} y={H - 8} textAnchor="middle">{t}</text>)}
      <text x={L} y={10} textAnchor="end">km²</text>
      {rgi != null && <line x1={L} x2={W - R} y1={y(rgi)} y2={y(rgi)} className="rgi" />}
      <polyline className="line" points={pts.map((r) => `${x(r.year)},${y(r.area_km2_predicted as number)}`).join(" ")} />
      {pts.map((r) => (
        <circle key={r.year} cx={x(r.year)} cy={y(r.area_km2_predicted as number)} r={r.year === year ? 6 : 4}
          className={r.year === year ? "dot on" : "dot"} onClick={() => onPick(r.year)}>
          <title>{r.year}: {r.area_km2_predicted} km²</title>
        </circle>
      ))}
    </svg>
  );
}
