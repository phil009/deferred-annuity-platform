"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatNaira } from "@/domain/money";

/**
 * Fund growth: actual history (solid) then the projection to the payout start (dashed),
 * split by a "Today" reference line. Two series - fund value and amount paid in - with a
 * legend, a crosshair tooltip (pointer and arrow keys) and a table view, so no value is
 * reachable only by hovering or only by colour.
 *
 * Colours are slots 1 and 2 of the validated reference palette (dataviz skill): blue
 * #257de0 and orange #f47230 pass the CVD and normal-vision checks; orange is below 3:1
 * contrast on white, which the legend and table view relieve.
 *
 * The chart is laid out at its real pixel width (measured), not scaled from a fixed
 * viewBox, so axis text stays at 11px on a phone instead of shrinking with the drawing.
 */
export interface GrowthPoint {
  date: string;
  contributedMinor: number;
  fundMinor: number;
  projected: boolean;
}

/** Used for the server render, before the real width is measured. */
const DEFAULT_WIDTH = 720;
const M = { top: 16, right: 16, bottom: 28, left: 56 };
/** Minimum horizontal room for one year label, in pixels. */
const YEAR_LABEL_PX = 64;
const FUND = "#257de0";
const PAID = "#f47230";
const GRID = "#e5e7eb";
const TEXT_2 = "#64748b";

const time = (d: string) => Date.parse(`${d}T00:00:00Z`);

function compactNaira(kobo: number): string {
  const naira = kobo / 100;
  if (naira >= 1e9) return `₦${+(naira / 1e9).toFixed(1)}bn`;
  if (naira >= 1e6) return `₦${+(naira / 1e6).toFixed(1)}m`;
  if (naira >= 1e3) return `₦${+(naira / 1e3).toFixed(0)}k`;
  return `₦${naira.toFixed(0)}`;
}

/** 4–6 round tick values from 0 to at least `max`. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0];
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

const fmtDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-NG", { month: "short", year: "numeric", timeZone: "UTC" });

export function GrowthChart({ points, today }: { points: GrowthPoint[]; today: string }) {
  const titleId = useId();
  const [active, setActive] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setWidth] = useState(DEFAULT_WIDTH);
  const H = W < 480 ? 220 : 280;

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry!.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const geo = useMemo(() => {
    const t0 = time(points[0].date);
    const t1 = Math.max(time(points.at(-1)!.date), t0 + 1);
    const ticks = niceTicks(Math.max(...points.map((p) => Math.max(p.fundMinor, p.contributedMinor))));
    const yMax = ticks.at(-1)!;
    const x = (d: string) => M.left + ((time(d) - t0) / (t1 - t0)) * (W - M.left - M.right);
    const y = (v: number) => H - M.bottom - (v / yMax) * (H - M.top - M.bottom);
    const path = (subset: GrowthPoint[], key: "fundMinor" | "contributedMinor") =>
      subset.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p[key]).toFixed(1)}`).join("");

    const actual = points.filter((p) => !p.projected);
    // The projection starts from today's point so the two segments join.
    const projected = [actual.at(-1)!, ...points.filter((p) => p.projected)];
    const baseline = y(0);
    const area = (subset: GrowthPoint[]) =>
      subset.length < 2
        ? ""
        : `${path(subset, "fundMinor")}L${x(subset.at(-1)!.date).toFixed(1)},${baseline}L${x(subset[0].date).toFixed(1)},${baseline}Z`;

    const startYear = new Date(t0).getUTCFullYear();
    const endYear = new Date(t1).getUTCFullYear();
    const span = endYear - startYear;
    const pxPerYear = (W - M.left - M.right) / Math.max(span, 1);
    const every = [1, 2, 5, 10, 20].find((n) => n * pxPerYear >= YEAR_LABEL_PX) ?? 20;
    const years = Array.from({ length: span + 1 }, (_, i) => startYear + i).filter(
      (yr) => yr % every === 0 && time(`${yr}-01-01`) >= t0,
    );

    return { x, y, ticks, actual, projected, path, area, years, todayX: x(today) };
  }, [points, today, W, H]);

  function nearest(clientX: number, rect: DOMRect) {
    const px = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(geo.x(p.date) - px) < Math.abs(geo.x(points[best].date) - px)) best = i;
    });
    return best;
  }

  const onMove = (e: PointerEvent<SVGRectElement>) =>
    setActive(nearest(e.clientX, e.currentTarget.ownerSVGElement!.getBoundingClientRect()));

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight") setActive((i) => Math.min((i ?? -1) + 1, points.length - 1));
    else if (e.key === "ArrowLeft") setActive((i) => Math.max((i ?? points.length) - 1, 0));
    else if (e.key === "Escape") setActive(null);
    else return;
    e.preventDefault();
  };

  const hovered = active === null ? null : points[active];
  const end = points.at(-1)!;

  return (
    <figure className="space-y-3">
      <figcaption id={titleId} className="sr-only">
        Fund value and amount paid in, from the start of the policy to the payout start. Values after today are
        projected.
      </figcaption>

      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
        <LegendItem color={FUND} label="Fund value" />
        <LegendItem color={PAID} label="Paid in" />
        <li className="flex items-center gap-1.5">
          <svg width="18" height="6" aria-hidden="true">
            <line x1="0" y1="3" x2="18" y2="3" stroke={TEXT_2} strokeWidth="2" strokeDasharray="4 3" />
          </svg>
          Projected
        </li>
      </ul>

      <div ref={boxRef} className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          className="block max-w-full touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          role="img"
          aria-labelledby={titleId}
          tabIndex={0}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          {geo.ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={W - M.right} y1={geo.y(t)} y2={geo.y(t)} stroke={GRID} strokeWidth="1" />
              <text x={M.left - 8} y={geo.y(t)} dy="0.32em" textAnchor="end" fontSize="11" fill={TEXT_2}>
                {compactNaira(t)}
              </text>
            </g>
          ))}
          {geo.years.map((yr) => (
            <text key={yr} x={geo.x(`${yr}-01-01`)} y={H - 8} textAnchor="middle" fontSize="11" fill={TEXT_2}>
              {yr}
            </text>
          ))}

          <path d={geo.area(geo.actual)} fill={FUND} fillOpacity="0.1" />
          <path d={geo.area(geo.projected)} fill={FUND} fillOpacity="0.05" />

          {/* Today: a reference line, in the secondary text colour, under the data lines. */}
          <line
            x1={geo.todayX}
            x2={geo.todayX}
            y1={M.top}
            y2={H - M.bottom}
            stroke={TEXT_2}
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
          <text x={geo.todayX + 4} y={M.top + 10} fontSize="11" fill={TEXT_2}>
            Today
          </text>

          {(["contributedMinor", "fundMinor"] as const).map((key) => {
            const color = key === "fundMinor" ? FUND : PAID;
            return (
              <g key={key} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
                <path d={geo.path(geo.actual, key)} />
                <path d={geo.path(geo.projected, key)} strokeDasharray="5 4" />
              </g>
            );
          })}

          {/* Selective direct label: the projected fund at the payout start. */}
          <circle cx={geo.x(end.date)} cy={geo.y(end.fundMinor)} r="4" fill={FUND} stroke="#fff" strokeWidth="2" />

          {hovered && (
            <g pointerEvents="none">
              <line
                x1={geo.x(hovered.date)}
                x2={geo.x(hovered.date)}
                y1={M.top}
                y2={H - M.bottom}
                stroke="#94a3b8"
                strokeWidth="1"
              />
              {(["contributedMinor", "fundMinor"] as const).map((key) => (
                <circle
                  key={key}
                  cx={geo.x(hovered.date)}
                  cy={geo.y(hovered[key])}
                  r="4"
                  fill={key === "fundMinor" ? FUND : PAID}
                  stroke="#fff"
                  strokeWidth="2"
                />
              ))}
            </g>
          )}

          {/* The hit area is the whole plot: the crosshair snaps to the nearest date. */}
          <rect
            x={M.left}
            y={M.top}
            width={W - M.left - M.right}
            height={H - M.top - M.bottom}
            fill="transparent"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setActive(null)}
          />
        </svg>

        {hovered && (
          <div
            role="status"
            className="pointer-events-none absolute top-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
            style={
              geo.x(hovered.date) > W / 2
                ? { right: `${(1 - geo.x(hovered.date) / W) * 100 + 2}%` }
                : { left: `${(geo.x(hovered.date) / W) * 100 + 2}%` }
            }
          >
            <p className="mb-1 text-slate-500">
              {fmtDate(hovered.date)}
              {hovered.projected ? " · projected" : ""}
            </p>
            <TooltipRow color={FUND} label="Fund value" value={formatNaira(hovered.fundMinor, { wholeNaira: true })} />
            <TooltipRow
              color={PAID}
              label="Paid in"
              value={formatNaira(hovered.contributedMinor, { wholeNaira: true })}
            />
          </div>
        )}
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-teal-700">Show the figures as a table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-white text-slate-500">
              <tr>
                <th className="py-1 pr-4 font-medium">Date</th>
                <th className="py-1 pr-4 text-right font-medium">Paid in</th>
                <th className="py-1 pr-4 text-right font-medium">Fund value</th>
                <th className="py-1 font-medium" />
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={`${p.date}-${p.projected}`} className="border-t border-slate-100">
                  <td className="py-1 pr-4">{fmtDate(p.date)}</td>
                  <td className="py-1 pr-4 text-right tabular-nums">
                    {formatNaira(p.contributedMinor, { wholeNaira: true })}
                  </td>
                  <td className="py-1 pr-4 text-right tabular-nums">
                    {formatNaira(p.fundMinor, { wholeNaira: true })}
                  </td>
                  <td className="py-1 text-slate-500">{p.projected ? "Projected" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <svg width="18" height="6" aria-hidden="true">
        <line x1="0" y1="3" x2="18" y2="3" stroke={color} strokeWidth="2" strokeLinecap="round" />
      </svg>
      {label}
    </li>
  );
}

function TooltipRow({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <p className="flex items-center gap-2">
      <svg width="12" height="4" aria-hidden="true">
        <line x1="0" y1="2" x2="12" y2="2" stroke={color} strokeWidth="2" />
      </svg>
      <strong className="font-semibold text-slate-900 tabular-nums">{value}</strong>
      <span className="text-slate-500">{label}</span>
    </p>
  );
}
