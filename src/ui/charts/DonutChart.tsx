import type { Chart } from "../../cards/contract";
import { valueAt } from "./plot";
import { format, tint } from "./scale";

/** A circle 100 around, so a slice's length is its percent. */
const RADIUS = 15.915;

/** Shares of the first series, a slice per x in tints of the card's colour, each named beside it with its value. What is missing or under zero has no slice. */
export function DonutChart({ chart }: { chart: Chart }) {
  const [series] = chart.series;
  const values = chart.x.map((_, index) => valueAt(series, index));
  const sizes = values.map((value) => Math.max(0, value ?? 0));
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const shares = sizes.map((size) => (total > 0 ? (size / total) * 100 : 0));
  const starts = shares.map((_, index) => shares.slice(0, index).reduce((sum, share) => sum + share, 0));
  const gap = shares.filter((share) => share > 0).length > 1 ? 0.9 : 0;

  /** A dash as long as the slice, then a space for the rest of the circle. */
  const dashOf = (share: number) => `${Math.max(0.3, share - gap)} ${100 - Math.max(0.3, share - gap)}`;

  return (
    <>
      {chart.label ? <figcaption className="ui-reading">{chart.label}</figcaption> : null}
      <div className="ui-donut">
        <svg viewBox="0 0 38 38" role="img" aria-label={chart.label ?? series?.name ?? "Donut chart"}>
          <circle className="ui-donut-ground" cx="19" cy="19" r={RADIUS} />
          {shares.map((share, index) =>
            share > 0 ? (
              <circle key={index} className="ui-slice" cx="19" cy="19" r={RADIUS} opacity={tint(index)} strokeDasharray={dashOf(share)} strokeDashoffset={25 - (starts[index] ?? 0) - gap / 2} />
            ) : null
          )}
        </svg>
        <ul className="ui-legend" data-stacked="true">
          {chart.x.map((label, index) => (
            <li key={index}>
              <i className="ui-key-square" style={{ opacity: tint(index) }} aria-hidden="true" />
              <span>{label}</span>
              <b>{format(values[index] ?? null, chart.unit)}</b>
              <span className="quiet">{(shares[index] ?? 0) > 0 ? `${Math.round(shares[index] ?? 0)}%` : "—"}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
