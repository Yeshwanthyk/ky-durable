import type { Chart } from "../../cards/contract";
import { tint } from "./scale";

/** How a series is drawn, small, beside its name: a bit of its own line, or a square in its tint. */
export function Key({ chart, index }: { chart: Chart; index: number }) {
  // A donut's parts are its slices, one per x.
  const parts = chart.kind === "donut" ? chart.x : chart.series;

  if (chart.kind !== "line") return <i className="ui-key-square" style={{ opacity: tint(index, parts.length) }} aria-hidden="true" />;

  return (
    <svg className="ui-key-line" viewBox="0 0 18 8" aria-hidden="true">
      <path className="ui-series" data-series={index} d="M1.5 4H16.5" />
    </svg>
  );
}

/** Each series with its key, and its amount when the chart has no other place for it. */
export function Legend({ chart, amounts }: { chart: Chart; amounts?: readonly string[] }) {
  return (
    <ul className="ui-legend">
      {chart.series.map((series, index) => (
        <li key={index}>
          <Key chart={chart} index={index} />
          {series.name}
          {amounts ? <b>{amounts[index]}</b> : null}
        </li>
      ))}
    </ul>
  );
}
