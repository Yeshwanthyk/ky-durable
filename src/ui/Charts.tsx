import type { Chart } from "../cards/contract";
import { BarChart } from "./charts/BarChart";
import { DonutChart } from "./charts/DonutChart";
import { LineChart } from "./charts/LineChart";

const KINDS = { bar: BarChart, line: LineChart, donut: DonutChart };

/** A ui card's chart block, drawn from its numbers in the card's one colour; with marks and no series, it is a strip of when they happen. */
export function ChartBlock({ chart }: { chart: Chart }) {
  const Kind = chart.series.length === 0 ? LineChart : KINDS[chart.kind];

  return (
    <figure className="ui-chart" data-kind={chart.kind}>
      <Kind chart={chart} />
    </figure>
  );
}
