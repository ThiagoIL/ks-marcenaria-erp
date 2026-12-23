// Contas de calendário e de variação usadas nos dashboards (puras, testadas em tests/dash.test.ts).

const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MES_LONGO = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "2026-03-15" → "2026-03" */
export const monthOf = (iso: string) => iso.slice(0, 7);
export function shiftMonth(m: string, n: number): string {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm - 1 + n, 1)).toISOString().slice(0, 7);
}
export const daysIn = (m: string) => { const [y, mm] = m.split("-").map(Number); return new Date(Date.UTC(y, mm, 0)).getUTCDate(); };
export const monthShort = (m: string) => `${MES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
export const monthLong = (m: string) => `${MES_LONGO[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
export const monthsEnding = (m: string, n: number) => Array.from({ length: n }, (_, i) => shiftMonth(m, i - n + 1));

/**
 * Mês escolhido comparado ao anterior. No mês corrente a comparação é justa: só os mesmos dias
 * (1 a hoje) do mês anterior; meses fechados são comparados inteiros.
 */
export function period(param: string | undefined, hoje: string) {
  const atual = monthOf(hoje);
  const m = param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param) && param <= atual && param >= "2000-01" ? param : atual;
  const parcial = m === atual && Number(hoje.slice(8, 10)) < daysIn(m);
  const dia = m === atual ? Number(hoje.slice(8, 10)) : daysIn(m);
  const prev = shiftMonth(m, -1);
  const prevDia = parcial ? Math.min(dia, daysIn(prev)) : daysIn(prev);
  const inCur = (d: string | null | undefined) => !!d && monthOf(d) === m && Number(d.slice(8, 10)) <= dia;
  const inPrev = (d: string | null | undefined) => !!d && monthOf(d) === prev && Number(d.slice(8, 10)) <= prevDia;
  return { m, prev, dia, prevDia, parcial, inCur, inPrev, months: monthsEnding(m, 12), since: `${shiftMonth(m, -11)}-01` };
}
export type Period = ReturnType<typeof period>;

/** Soma um valor por mês, na ordem dos meses pedidos. */
export function byMonth<T>(rows: T[], months: string[], date: (r: T) => string | null | undefined, value: (r: T) => number): number[] {
  const out = months.map(() => 0);
  for (const r of rows) {
    const d = date(r);
    if (!d) continue;
    const i = months.indexOf(monthOf(d));
    if (i >= 0) out[i] += value(r);
  }
  return out;
}

/** Acumulado dia a dia de um mês, até `ate` (os dias depois ficam fora). */
export function cumulative<T>(rows: T[], m: string, ate: number, date: (r: T) => string | null | undefined, value: (r: T) => number): number[] {
  const day = new Array<number>(ate).fill(0);
  for (const r of rows) {
    const d = date(r);
    if (!d || monthOf(d) !== m) continue;
    const k = Number(d.slice(8, 10)) - 1;
    if (k < ate) day[k] += value(r);
  }
  for (let i = 1; i < ate; i++) day[i] += day[i - 1];
  return day;
}

/** Variação percentual; null quando não há base de comparação. */
export const variation = (cur: number, prev: number) => (prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100);

export type Fmt = "money" | "int" | "pct" | "hours" | "days";
export function fmtValue(v: number, f: Fmt, short = false): string {
  const n = (x: number, d = 0) => x.toLocaleString("pt-BR", { maximumFractionDigits: d });
  if (f === "money") {
    if (!short) return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    const a = Math.abs(v);
    return a >= 1e6 ? `R$ ${n(v / 1e6, 1)} mi` : a >= 1e3 ? `R$ ${n(v / 1e3, 1)} mil` : `R$ ${n(v)}`;
  }
  if (f === "pct") return `${n(v)}%`;
  if (f === "hours") return `${n(v, 1)} h`;
  if (f === "days") return `${n(v, 1)} ${v === 1 ? "dia" : "dias"}`;
  return n(v);
}
