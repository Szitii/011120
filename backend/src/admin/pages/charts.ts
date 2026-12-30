/** Line charts and the numbers along their axes, as SVG. */
import { Safe, html, count } from "./html.ts";

interface Series { readonly name: string; readonly color: string; readonly values: readonly number[] }
/** The reference categorical palette, in its fixed order: a series gets its slot by what it is, never by rank. */
export const SLOTS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"] as const;
/** The total's line: the text colour, so it reads in light and dark. */
export const INK = "currentColor";
const r1 = (n: number) => Math.round(n * 10) / 10;
/** A round number at or above `max`, for the top of a y axis. */
function niceMax(max: number): number {
  if (max <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map(f => f * unit).find(v => v >= max)!;
}

/** Lines over days (or months), one y axis. Up to four series are also named at their line's end. */
export function lineChart(labels: readonly string[], series: readonly Series[], format: (n: number) => string, label: (d: string) => string, whole = false): Safe {
  if (labels.length === 0 || series.length === 0) return html`<p class="muted">还没有数据。</p>`;
  const named = series.length <= 4, W = 1000, H = 180, L = 64, R = named ? 110 : 16, T = 12, B = 28;
  // Counts get whole-number ticks: the top is a multiple of the four steps.
  const top = niceMax(Math.max(0, ...series.flatMap(s => s.values))), max = whole ? Math.max(4, Math.ceil(top / 4) * 4) : top;
  const span = W - L - R, step = labels.length > 1 ? span / (labels.length - 1) : span;
  const x = (i: number) => r1(labels.length === 1 ? L + span / 2 : L + i * step);
  const y = (v: number) => r1(T + (H - T - B) * (1 - v / max));
  const every = Math.ceil(labels.length / 10);
  const ends = series.map(s => ({ name: s.name, y: y(s.values.at(-1) ?? 0) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i]!.y = Math.max(ends[i]!.y, ends[i - 1]!.y + 15);
  // …and none below the x axis: push the lowest back up, and the others above it.
  for (let i = ends.length - 1; i >= 0; i--) ends[i]!.y = Math.min(ends[i]!.y, i === ends.length - 1 ? H - B - 4 : ends[i + 1]!.y - 15);
  return html`${series.length > 1 ? html`<div class="legend">${series.map(s => html`<span><i style="background:${s.color}"></i>${s.name}</span>`)}</div>` : ""}
<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${series.map(s => s.name).join("、")}">
${[0.25, 0.5, 0.75].map(f => html`<line class="grid" x1="${L}" x2="${W - R}" y1="${y(max * f)}" y2="${y(max * f)}"/>`)}
${labels.map((_, i) => i % every === 0 && i > 0 && i < labels.length - 1 ? html`<line class="grid" x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}"/>` : "")}
<rect class="frame" x="${L}" y="${T}" width="${W - R - L}" height="${H - T - B}"/>
${[0, 0.25, 0.5, 0.75, 1].map(f => html`<text x="${L - 8}" y="${y(max * f) + 4}" text-anchor="end">${format(max * f)}</text>`)}
${labels.map((d, i) => i % every === 0 || i === labels.length - 1 ? html`<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${label(d)}</text>` : "")}
${series.map(s => html`<polyline fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linejoin="miter" points="${s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}"/>
${labels.length <= 31 ? s.values.map((v, i) => html`<rect x="${r1(x(i) - 3.5)}" y="${r1(y(v) - 3.5)}" width="7" height="7" fill="${s.color}"/>`) : ""}`)}
${named ? ends.map(e => html`<text class="end" x="${W - R + 8}" y="${e.y + 4}">${e.name}</text>`) : ""}
${labels.map((d, i) => html`<rect class="hit" x="${r1(x(i) - step / 2)}" y="${T}" width="${r1(step)}" height="${H - T - B}"><title>${d}
${series.map(s => `${s.name}:${format(s.values[i] ?? 0)}`).join("\n")}</title></rect>`)}
</svg>`;
}

/** A tiny line of one model's days, no axes. */
export function spark(values: readonly number[], color: string): Safe {
  const max = Math.max(0, ...values), W = 160, H = 36;
  return html`<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="2"
 vector-effect="non-scaling-stroke" points="${values.map((v, i) => `${r1(values.length === 1 ? W / 2 : i * W / (values.length - 1))},${r1(H - 3 - (max > 0 ? v / max : 0) * (H - 6))}`).join(" ")}"/></svg>`;
}

/** Each day from `from` to `to`, but not past today (UTC). */
export function daysOf(from: string, to: string, now: Date): string[] {
  const last = Math.min(Date.parse(`${to}T00:00:00Z`), Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`));
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= last; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
/** From the first item that has anything in it: the days (or months) before the App started are left out. */
export const fromFirst = <T>(items: readonly T[], used: (item: T) => boolean): T[] => {
  const i = items.findIndex(used);
  return i < 0 ? [] : items.slice(i);
};

export const compact = (n: number) => n >= 1e6 ? `${r1(n / 1e6)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : count(n);
