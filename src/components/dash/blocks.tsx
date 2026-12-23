// Peças dos dashboards desenhadas no servidor: cartões de indicador, ranking, funil, meta, mapa de calor e tabela mês a mês.
import type { ReactNode } from "react";
import { fmtValue, monthShort, variation, type Fmt, type Period } from "@/lib/dash";

/** Variação contra o mês anterior: seta + percentual; a cor diz se é bom ou ruim. */
export function Delta({ cur, prev, goodWhen = "up", points }: { cur: number; prev: number; goodWhen?: "up" | "down" | "none"; points?: boolean }) {
  const v = points ? cur - prev : variation(cur, prev);
  if (v == null) return <span className="vz-delta flat">sem base</span>;
  const r = Math.round(v);
  const tone = r === 0 || goodWhen === "none" ? "flat" : (r > 0) === (goodWhen === "up") ? "good" : "bad";
  return <span className={`vz-delta ${tone}`}>{r > 0 ? "▲" : r < 0 ? "▼" : "="} {Math.abs(r).toLocaleString("pt-BR")}{points ? " p.p." : "%"}</span>;
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2 || !values.some(Boolean)) return <div className="vz-spark" />;
  const max = Math.max(...values), min = Math.min(0, ...values), span = max - min || 1;
  const x = (i: number) => 3 + (i * 114) / (values.length - 1), y = (v: number) => 29 - ((v - min) / span) * 26;
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  return (
    <svg className="vz-spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={2.6} />
    </svg>
  );
}

/** Cartão de indicador: valor do mês, variação, linha dos últimos 12 meses e o valor anterior. */
export function Stat({ label, value, prev, fmt, goodWhen = "up", trend, note, alert }: {
  label: string; value: number | null; prev?: number | null; fmt: Fmt; goodWhen?: "up" | "down" | "none"; trend?: number[]; note?: ReactNode; alert?: boolean;
}) {
  return (
    <div className={`vz-stat${alert ? " warn" : ""}`}>
      <span className="vz-stat-l">{label}</span>
      <b title={value == null ? undefined : fmtValue(value, fmt)}>{value == null ? "—" : fmtValue(value, fmt, true)}</b>
      <div className="vz-stat-d">
        {value != null && prev != null && <><Delta cur={value} prev={prev} goodWhen={goodWhen} points={fmt === "pct"} /><small>antes {fmtValue(prev, fmt, true)}</small></>}
        {note && <small>{note}</small>}
      </div>
      {trend && <Spark values={trend} />}
    </div>
  );
}
export const Stats = ({ children }: { children: ReactNode }) => <div className="vz-stats">{children}</div>;

export function Card({ title, hint, span, children }: { title: string; hint?: ReactNode; span?: 2 | 3; children: ReactNode }) {
  return (
    <section className={`panel vz-card${span ? ` s${span}` : ""}`}>
      <h2>{title}{hint && <span className="muted h-sub">{hint}</span>}</h2>
      <div className="pb">{children}</div>
    </section>
  );
}
export const Grid = ({ children }: { children: ReactNode }) => <div className="vz-grid3">{children}</div>;

export type RankRow = { l: string; v: number; prev?: number; sub?: string; tone?: "s1" | "s2" | "s3" | "s4" | "bad" };
/** Ranking com barra, participação no total e, se informado, variação contra o mês anterior. */
export function Ranking({ rows, fmt, limit = 7, share = true, max: fixed }: { rows: RankRow[]; fmt: Fmt; limit?: number; share?: boolean; max?: number }) {
  const sorted = [...rows].filter((r) => r.v > 0).sort((a, b) => b.v - a.v);
  if (!sorted.length) return <div className="chart-empty">Sem dados no período.</div>;
  const total = sorted.reduce((a, r) => a + r.v, 0), max = fixed ?? sorted[0].v;
  const shown = sorted.slice(0, limit);
  const rest = sorted.slice(limit).reduce((a, r) => a + r.v, 0);
  return (
    <ol className="vz-rank">
      {shown.map((r) => (
        <li key={r.l}>
          <div className="vz-rank-h">
            <span title={r.l}>{r.l}</span>
            {r.prev != null && <Delta cur={r.v} prev={r.prev} />}
            <b>{fmtValue(r.v, fmt)}</b>
            {share && <em>{Math.round((r.v / total) * 100)}%</em>}
          </div>
          <div className="vz-track"><i className={r.tone ?? "s1"} style={{ width: `${(r.v / max) * 100}%` }} /></div>
          {r.sub && <small>{r.sub}</small>}
        </li>
      ))}
      {rest > 0 && <li className="vz-rest">Outros {sorted.length - limit}: <b>{fmtValue(rest, fmt)}</b></li>}
    </ol>
  );
}

/** Funil: cada etapa em relação à primeira. */
export function Funnel({ steps }: { steps: { l: string; n: number; v: number }[] }) {
  const base = steps[0]?.n ?? 0;
  if (!base) return <div className="chart-empty">Sem propostas no mês.</div>;
  return (
    <div className="vz-funnel">
      {steps.map((s, i) => (
        <div key={s.l}>
          <div className="vz-rank-h"><span>{s.l}</span><b>{s.n.toLocaleString("pt-BR")}</b><em>{Math.round((s.n / base) * 100)}%</em></div>
          <div className="vz-fbar"><i style={{ width: `${Math.max(2, (s.n / base) * 100)}%`, opacity: 1 - i * 0.22 }} /></div>
          <small>{fmtValue(s.v, "money")}</small>
        </div>
      ))}
    </div>
  );
}

/** Medidor contra uma meta (ex.: entregas no prazo). */
export function Meter({ value, target, caption }: { value: number | null; target: number; caption: ReactNode }) {
  const C = Math.PI * 80;
  const ok = value != null && value >= target;
  const a = Math.PI * (1 - target / 100);
  return (
    <div className="vz-meter">
      <svg viewBox="0 0 200 112" role="img" aria-label={value == null ? "Sem dados" : `${Math.round(value)}%, meta ${target}%`}>
        <path d="M20 100A80 80 0 0 1 180 100" className="vz-arc bg" />
        {value != null && <path d="M20 100A80 80 0 0 1 180 100" className={`vz-arc ${ok ? "good" : "bad"}`} strokeDasharray={`${(C * Math.min(100, value)) / 100} ${C}`} />}
        <line x1={100 + 68 * Math.cos(a)} y1={100 - 68 * Math.sin(a)} x2={100 + 94 * Math.cos(a)} y2={100 - 94 * Math.sin(a)} className="vz-target" />
        <text x="100" y="92" textAnchor="middle" className="vz-meter-v">{value == null ? "—" : `${Math.round(value)}%`}</text>
      </svg>
      <p>{value == null ? "Sem entregas no mês." : ok ? `✔ Dentro da meta de ${target}%` : `⚠ ${Math.round(target - value)} p.p. abaixo da meta de ${target}%`}</p>
      <small>{caption}</small>
    </div>
  );
}

export type Part = { l: string; v: number; color: string };
/** Uma barra só dividida em partes (composição), com a legenda numerada embaixo. */
export function Composition({ parts, fmt }: { parts: Part[]; fmt: Fmt }) {
  const rs = parts.filter((p) => p.v > 0), total = rs.reduce((a, p) => a + p.v, 0);
  if (!total) return <div className="chart-empty">Sem dados.</div>;
  return (
    <div>
      <div className="vz-comp">{rs.map((p) => <i key={p.l} style={{ flexGrow: p.v, background: p.color }} title={`${p.l}: ${fmtValue(p.v, fmt)}`} />)}</div>
      <ul className="vz-comp-l">{rs.map((p) => <li key={p.l}><i style={{ background: p.color }} /><span>{p.l}</span><b>{fmtValue(p.v, fmt)}</b><em>{Math.round((p.v / total) * 100)}%</em></li>)}</ul>
    </div>
  );
}

/** Mapa de calor: linhas × colunas, um só tom (quanto mais escuro, maior). */
export function Heatmap({ cols, rows, fmt }: { cols: string[]; rows: { l: string; v: number[] }[]; fmt: Fmt }) {
  const max = Math.max(0, ...rows.flatMap((r) => r.v));
  if (!max) return <div className="chart-empty">Sem horas apontadas.</div>;
  return (
    <table className="vz-heat no-cols">
      <thead><tr><th />{cols.map((c) => <th key={c}>{c}</th>)}<th>Total</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.l}>
            <th scope="row">{r.l}</th>
            {r.v.map((v, i) => <td key={i} className={v / max > 0.55 ? "dark" : undefined} style={v ? { background: `color-mix(in srgb, var(--v1) ${Math.round(12 + (v / max) * 88)}%, var(--surface))` } : undefined} title={`${r.l} · ${cols[i]}: ${fmtValue(v, fmt)}`}>{v ? Math.round(v) : ""}</td>)}
            <td className="tot">{fmtValue(r.v.reduce((a, b) => a + b, 0), fmt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export type MonthCol = { l: string; values: (number | null)[]; fmt: Fmt; goodWhen?: "up" | "down" | "none" };
/** Tabela mês a mês (6 últimos), com a variação de cada número contra o mês anterior. */
export function MonthTable({ p, cols }: { p: Period; cols: MonthCol[] }) {
  const idx = p.months.map((_, i) => i).slice(-6).reverse();
  return (
    <div className="vz-scroll">
      <table className="vz-table">
        <thead><tr><th>Mês</th>{cols.map((c) => <th key={c.l} className="num">{c.l}</th>)}</tr></thead>
        <tbody>
          {idx.map((i) => (
            <tr key={p.months[i]}>
              <td>{monthShort(p.months[i])}{i === p.months.length - 1 && p.parcial && <small> até dia {p.dia}</small>}</td>
              {cols.map((c) => (
                <td key={c.l} className="num">
                  <b>{c.values[i] == null ? "—" : fmtValue(c.values[i]!, c.fmt)}</b>
                  {/* mês incompleto ou sem base de comparação: sem variação */}
                  {!(i === p.months.length - 1 && p.parcial) && i > 0 && c.values[i] != null && !!c.values[i - 1] && <Delta cur={c.values[i]!} prev={c.values[i - 1]!} goodWhen={c.goodWhen} points={c.fmt === "pct"} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
