"use client";
import { useCallback, useRef, useState } from "react";
import { fmtValue, type Fmt } from "@/lib/dash";

/** Série de um gráfico. `tone` escolhe a cor pelo papel (ver .viz no globals.css). */
export type Series = { name: string; tone: "s1" | "s2" | "s3" | "s4" | "ctx" | "good" | "bad"; values: number[] };

const H = 230, PL = 62, PR = 16, PT = 12, PB = 26;
const IH = H - PT - PB;

/** Desenha na largura real do cartão: assim o texto não encolhe nos cartões estreitos. */
function useWidth() {
  const [W, setW] = useState(640);
  const obs = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    obs.current?.disconnect();
    if (!el) return;
    obs.current = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    obs.current.observe(el);
  }, []);
  return { ref, W, IW: W - PL - PR };
}
function niceMax(v: number) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; }

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return <div className="vz-lg">{series.map((s) => <span key={s.name}><i className={s.tone} />{s.name}</span>)}</div>;
}
function Tip({ x, W, title, rows, fmt }: { x: number; W: number; title: string; rows: { name: string; tone: string; v: number | null }[]; fmt: Fmt }) {
  return (
    <div className="vz-tip" style={{ left: `${(x / W) * 100}%`, transform: `translateX(${x > W * 0.6 ? "-105%" : "5%"})` }}>
      <b>{title}</b>
      {rows.map((r) => <div key={r.name}><i className={r.tone} />{r.name}<strong>{r.v == null ? "—" : fmtValue(r.v, fmt)}</strong></div>)}
    </div>
  );
}
function Grid({ min, max, fmt, W }: { min: number; max: number; fmt: Fmt; W: number }) {
  const y = (v: number) => PT + IH - ((v - min) / (max - min)) * IH;
  return <>{[0, 1, 2, 3, 4].map((k) => { const v = min + ((max - min) * k) / 4; return <g key={k}><line x1={PL} x2={W - PR} y1={y(v)} y2={y(v)} className="vz-grid" /><text x={PL - 8} y={y(v) + 4} textAnchor="end" className="ax">{fmtValue(v, fmt, true)}</text></g>; })}</>;
}
const Empty = () => <div className="chart-empty">Sem dados no período.</div>;

/** Colunas lado a lado (comparação) ou empilhadas (composição). A última coluna é o mês escolhido. */
export function Columns({ labels, series, fmt, stack, label }: { labels: string[]; series: Series[]; fmt: Fmt; stack?: boolean; label: string }) {
  const [hi, setHi] = useState<number | null>(null);
  const { ref, W, IW } = useWidth();
  const tot = labels.map((_, i) => (stack ? series.reduce((a, s) => a + s.values[i], 0) : Math.max(...series.map((s) => s.values[i]))));
  if (!tot.some(Boolean)) return <Empty />;
  const max = fmt === "int" ? Math.max(4, Math.ceil(Math.max(...tot) / 4) * 4) : niceMax(Math.max(...tot));
  const gw = IW / labels.length;
  const bw = stack ? Math.min(24, gw * 0.6) : Math.min(18, (gw * 0.76) / series.length);
  const h = (v: number) => (v / max) * IH;
  return (
    <div className="vz-box" ref={ref} onMouseLeave={() => setHi(null)}>
      <svg className="vb" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <Grid min={0} max={max} fmt={fmt} W={W} />
        {labels.map((l, i) => {
          const cx = PL + gw * i + gw / 2;
          let acc = 0;
          return (
            <g key={l}>
              {hi === i && <rect x={PL + gw * i} y={PT} width={gw} height={IH} className="vz-hover" />}
              {series.map((s, j) => {
                const v = s.values[i];
                if (!v) return null;
                const height = h(v);
                const x = stack ? cx - bw / 2 : cx - (bw * series.length) / 2 + j * bw;
                const y = PT + IH - (stack ? acc : 0) - height;
                if (stack) acc += height;
                return <rect key={s.name} x={x + 1} y={y} width={bw - 2} height={Math.max(1, height - (stack ? 2 : 0))} rx={2} className={s.tone} />;
              })}
              <text x={cx} y={H - 8} textAnchor="middle" className={`ax${i === labels.length - 1 ? " ax-on" : ""}`}>{l.slice(0, 3)}</text>
              <rect x={PL + gw * i} y={PT} width={gw} height={IH + PB} fill="transparent" tabIndex={0} aria-label={`${l}: ${series.map((s) => `${s.name} ${fmtValue(s.values[i], fmt)}`).join(", ")}`}
                onMouseEnter={() => setHi(i)} onFocus={() => setHi(i)} onBlur={() => setHi(null)} />
            </g>
          );
        })}
      </svg>
      {hi != null && <Tip W={W} x={PL + gw * hi + gw / 2} title={labels[hi]} fmt={fmt} rows={series.map((s) => ({ name: s.name, tone: s.tone, v: s.values[hi] }))} />}
      <Legend series={series} />
    </div>
  );
}

/** Colunas acima e abaixo do zero (resultado positivo ou negativo). */
export function Diverging({ labels, values, fmt, name, label }: { labels: string[]; values: number[]; fmt: Fmt; name: string; label: string }) {
  const [hi, setHi] = useState<number | null>(null);
  const { ref, W, IW } = useWidth();
  if (!values.some(Boolean)) return <Empty />;
  const top = niceMax(Math.max(...values.map(Math.abs)));
  const gw = IW / labels.length, bw = Math.min(24, gw * 0.6), mid = PT + IH / 2;
  return (
    <div className="vz-box" ref={ref} onMouseLeave={() => setHi(null)}>
      <svg className="vb" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <Grid min={-top} max={top} fmt={fmt} W={W} />
        <line x1={PL} x2={W - PR} y1={mid} y2={mid} className="vz-zero" />
        {labels.map((l, i) => {
          const cx = PL + gw * i + gw / 2, v = values[i], h = (Math.abs(v) / top) * (IH / 2);
          return (
            <g key={l}>
              {!!v && <rect x={cx - bw / 2} y={v > 0 ? mid - h : mid} width={bw} height={Math.max(1, h)} rx={2} className={v > 0 ? "good" : "bad"} />}
              <text x={cx} y={H - 8} textAnchor="middle" className={`ax${i === labels.length - 1 ? " ax-on" : ""}`}>{l.slice(0, 3)}</text>
              <rect x={PL + gw * i} y={PT} width={gw} height={IH + PB} fill="transparent" tabIndex={0} aria-label={`${l}: ${fmtValue(v, fmt)}`} onMouseEnter={() => setHi(i)} onFocus={() => setHi(i)} onBlur={() => setHi(null)} />
            </g>
          );
        })}
      </svg>
      {hi != null && <Tip W={W} x={PL + gw * hi + gw / 2} title={labels[hi]} fmt={fmt} rows={[{ name, tone: values[hi] >= 0 ? "good" : "bad", v: values[hi] }]} />}
      <div className="vz-lg"><span><i className="good" />Positivo</span><span><i className="bad" />Negativo</span></div>
    </div>
  );
}

/** Linhas: ritmo do mês (atual × anterior, dia a dia) ou projeção. `area` preenche a primeira série. */
export function Lines({ labels, series, fmt, area, label, every = 5 }: { labels: string[]; series: Series[]; fmt: Fmt; area?: boolean; label: string; every?: number }) {
  const [hi, setHi] = useState<number | null>(null);
  const { ref, W, IW } = useWidth();
  const all = series.flatMap((s) => s.values);
  if (!all.some(Boolean)) return <Empty />;
  const lo = Math.min(0, ...all);
  const max = fmt === "int" && lo === 0 ? Math.max(4, Math.ceil(Math.max(...all) / 4) * 4) : niceMax(Math.max(...all, 1));
  const min = lo < 0 ? -niceMax(-lo) : 0;
  const x = (i: number) => PL + (labels.length === 1 ? IW / 2 : (IW * i) / (labels.length - 1));
  const y = (v: number) => PT + IH - ((v - min) / (max - min)) * IH;
  const path = (v: number[]) => v.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join("");
  const step = labels.length > 1 ? IW / (labels.length - 1) : IW;
  const first = series[0];
  return (
    <div className="vz-box" ref={ref} onMouseLeave={() => setHi(null)}>
      <svg className="vb" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <Grid min={min} max={max} fmt={fmt} W={W} />
        {labels.map((l, i) => ((i % every === 0 || i === labels.length - 1) && (i === labels.length - 1 || labels.length - 1 - i >= every / 2) ? <text key={i} x={x(i)} y={H - 8} textAnchor={i === labels.length - 1 ? "end" : "middle"} className="ax">{l}</text> : null))}
        {area && first.values.length > 1 && <path d={`${path(first.values)}L${x(first.values.length - 1)} ${y(Math.max(0, min))}L${x(0)} ${y(Math.max(0, min))}Z`} className={`vz-area ${first.tone}`} />}
        {[...series].reverse().map((s) => <path key={s.name} d={path(s.values)} className={`vz-line ${s.tone}`} />)}
        {series.map((s) => (s.values.length ? <circle key={s.name} cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1])} r={4} className={`vz-dot ${s.tone}`} /> : null))}
        {hi != null && <line x1={x(hi)} x2={x(hi)} y1={PT} y2={PT + IH} className="vz-cross" />}
        {hi != null && series.map((s) => (s.values[hi] != null ? <circle key={s.name} cx={x(hi)} cy={y(s.values[hi])} r={4} className={`vz-dot ${s.tone}`} /> : null))}
        {labels.map((l, i) => <rect key={i} x={x(i) - step / 2} y={PT} width={step} height={IH} fill="transparent" onMouseEnter={() => setHi(i)} />)}
      </svg>
      {hi != null && <Tip W={W} x={x(hi)} title={labels[hi]} fmt={fmt} rows={series.map((s) => ({ name: s.name, tone: s.tone, v: s.values[hi] ?? null }))} />}
      <Legend series={series} />
    </div>
  );
}
