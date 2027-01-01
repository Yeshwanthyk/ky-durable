import { type ReactNode, useContext } from "react";
import type { Stat } from "../cards/contract";
import { Key } from "./charts/Key";
import { CardLinks, keyOf, type Links, rangeOf, tiedTo } from "./charts/links";
import { exact } from "./charts/scale";

/** A card's few numbers, on the card itself. One about a stretch of the card's chart is a button that lights it there. */
export function StatsBlock({ items }: { items: readonly Stat[] }) {
  return (
    <ul className="ui-stats">
      {items.map((stat, index) => (
        <li key={index}>
          <StatView stat={stat} />
        </li>
      ))}
    </ul>
  );
}

function StatView({ stat }: { stat: Stat }) {
  const links = useContext(CardLinks);
  const key = keyOf(stat);
  const [tied] = links.charts.flatMap((chart) => tiedTo(chart, [stat]));

  if (!tied) return <Figures stat={stat} mark={<SeriesMark stat={stat} charts={links.charts} />} />;

  return (
    <button type="button" className="ui-stat-button" aria-pressed={links.pinned === key} data-lit={(links.hot ?? links.pinned) === key} onClick={() => links.press(key)}>
      <Figures stat={stat} mark={<i className="ui-stat-bar" />} range={rangeOf(tied)} />
    </button>
  );
}

/** The key of the chart series a number is, if the card draws it. */
function SeriesMark({ stat: { series = 0 }, charts }: { stat: Stat; charts: Links["charts"] }) {
  const chart = charts.find(({ kind, x, series: all }) => series > 0 && series <= (kind === "donut" ? x.length : all.length));

  return chart ? <Key chart={chart} index={series - 1} /> : null;
}

function Figures({ stat, mark, range }: { stat: Stat; mark: ReactNode; range?: string | null }) {
  return (
    <span className="ui-stat" data-tone={stat.tone}>
      <span className="ui-stat-label">
        {mark}
        {stat.label}
        {range ? <span className="ui-stat-range">{range}</span> : null}
      </span>
      <span className="ui-stat-value" data-toned={stat.detail === undefined}>
        {Number.isFinite(stat.value) ? exact(Number(stat.value)) : stat.value}
        {stat.detail ? <small data-toned="true">{stat.detail}</small> : null}
      </span>
    </span>
  );
}
