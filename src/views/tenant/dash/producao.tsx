import { eq, sql } from "drizzle-orm";
import type { PageCtx } from "@/lib/access";
import * as E from "@/db/erp";
import { byMonth, cumulative, monthShort, type Period } from "@/lib/dash";
import { addDays, diffDays, fmtD, fmtDM, today } from "@/lib/dates";
import { Columns, Lines } from "@/components/dash/charts";
import { Card, Composition, Grid, Heatmap, Meter, MonthTable, Ranking, Stat, Stats } from "@/components/dash/blocks";

const N = (v: unknown) => Number(v ?? 0);
const META_PRAZO = 90;

export async function DashProd({ s, p }: { s: PageCtx; p: Period }) {
  const hoje = today();
  const d = await s.tx(async (tx) => ({
    ops: await tx.select({ o: E.productionOrders, kind: E.productionStages.kind, stageId: E.productionStages.id, wc: E.workCenters.name, resp: E.teamMembers.name })
      .from(E.productionOrders).innerJoin(E.productionStages, eq(E.productionStages.id, E.productionOrders.stageId))
      .leftJoin(E.workCenters, eq(E.workCenters.id, E.productionOrders.workCenterId)).leftJoin(E.teamMembers, eq(E.teamMembers.id, E.productionOrders.responsibleId)),
    stages: await tx.select().from(E.productionStages).orderBy(E.productionStages.position),
    times: await tx.select({ t: E.timeEntries, cost: E.workCenters.costPerHour, p: E.teamMembers.name, wc: E.workCenters.name }).from(E.timeEntries)
      .leftJoin(E.workCenters, eq(E.workCenters.id, E.timeEntries.workCenterId)).innerJoin(E.teamMembers, eq(E.teamMembers.id, E.timeEntries.memberId))
      .where(sql`${E.timeEntries.date} >= ${p.since} and ${E.timeEntries.end} is not null`),
    asm: await tx.select({ a: E.assemblies, tot: sql<string>`(select coalesce(sum(qty),0)::text from assembly_parts p where p.assembly_id = "assemblies"."id")`, done: sql<string>`(select coalesce(sum(least(qty_done, qty)),0)::text from assembly_parts p where p.assembly_id = "assemblies"."id")` })
      .from(E.assemblies).where(sql`${E.assemblies.completedAt} is null`),
  }));
  type Op = (typeof d.ops)[number];
  const open = d.ops.filter((o) => o.kind !== "finalizada" && o.kind !== "cancelada");
  const done = d.ops.filter((o) => o.kind === "finalizada" && o.o.completedAt);
  const date = (o: Op) => o.o.completedAt;
  const onTime = (o: Op) => !o.o.needDate || o.o.completedAt! <= o.o.needDate;
  const lead = (o: Op) => diffDays(o.o.createdAt.toISOString().slice(0, 10), o.o.completedAt!);
  const pct = (r: Op[]) => (r.length ? (r.filter(onTime).length / r.length) * 100 : null);
  const avg = (r: Op[]) => (r.length ? r.reduce((a, o) => a + lead(o), 0) / r.length : null);
  const cur = done.filter((o) => p.inCur(date(o))), ant = done.filter((o) => p.inPrev(date(o)));
  const hrs = (inside: (d: string) => boolean) => d.times.filter((x) => inside(x.t.date)).reduce((a, x) => a + N(x.t.hours), 0);
  const cost = (inside: (d: string) => boolean) => d.times.filter((x) => inside(x.t.date)).reduce((a, x) => a + N(x.t.hours) * N(x.cost), 0);
  const labels = p.months.map(monthShort);
  const okMes = byMonth(done.filter(onTime), p.months, date, () => 1);
  const lateMes = byMonth(done.filter((o) => !onTime(o)), p.months, date, () => 1);
  const doneMes = okMes.map((v, i) => v + lateMes[i]);
  const pctMes = okMes.map((v, i) => (doneMes[i] ? (v / doneMes[i]) * 100 : null));
  const leadSum = byMonth(done, p.months, date, lead);
  const leadMes = leadSum.map((v, i) => (doneMes[i] ? v / doneMes[i] : null));
  const hMes = byMonth(d.times, p.months, (x) => x.t.date, (x) => N(x.t.hours));
  const cMes = byMonth(d.times, p.months, (x) => x.t.date, (x) => N(x.t.hours) * N(x.cost));
  const atrasadas = open.filter((o) => o.o.needDate && o.o.needDate < hoje);
  const prazo = (de: number, ate: number) => open.filter((o) => o.o.needDate && o.o.needDate >= addDays(hoje, de) && o.o.needDate <= addDays(hoje, ate)).length;
  const faixas = [
    { l: "Atrasadas", v: atrasadas.length, color: "var(--bad)" },
    { l: "Vencem em até 7 dias", v: prazo(0, 7), color: "var(--v2)" },
    { l: "De 8 a 30 dias", v: prazo(8, 30), color: "var(--v1)" },
    { l: "Mais de 30 dias", v: prazo(31, 3650), color: "var(--v3)" },
    { l: "Sem data", v: open.filter((o) => !o.o.needDate).length, color: "var(--vctx)" },
  ];
  // mapa de calor: horas por pessoa nas últimas 8 semanas (até o fim do mês escolhido)
  const fim = p.m === hoje.slice(0, 7) ? hoje : `${p.m}-${String(p.dia).padStart(2, "0")}`;
  const semanas = Array.from({ length: 8 }, (_, i) => addDays(fim, -7 * (7 - i) - 6));
  const heat = new Map<string, number[]>();
  for (const x of d.times) {
    const k = 7 - Math.floor(diffDays(x.t.date, fim) / 7);
    if (x.t.date > fim || k < 0) continue;
    const row = heat.get(x.p) ?? new Array<number>(8).fill(0);
    row[k] += N(x.t.hours); heat.set(x.p, row);
  }
  const group = (rows: Op[], key: (o: Op) => string | null) => { const m = new Map<string, number>(); for (const o of rows) { const k = key(o) ?? "Não definido"; m.set(k, (m.get(k) ?? 0) + 1); } return [...m].map(([l, v]) => ({ l, v })); };
  const dia = p.dia, dias = Array.from({ length: dia }, (_, i) => String(i + 1));
  const atual = cumulative(done, p.m, dia, date, () => 1);
  const anterior = cumulative(done, p.prev, Math.max(p.prevDia, dia), date, () => 1).slice(0, dia);
  return (
    <>
      <Stats>
        <Stat label="OPs concluídas" fmt="int" value={cur.length} prev={ant.length} trend={doneMes} />
        <Stat label="Entregues no prazo" fmt="pct" value={pct(cur)} prev={pct(ant)} trend={pctMes.map((v) => v ?? 0)} alert={pct(cur) != null && pct(cur)! < META_PRAZO} />
        <Stat label="Tempo médio de uma OP" fmt="days" value={avg(cur)} prev={avg(ant)} goodWhen="down" trend={leadMes.map((v) => v ?? 0)} />
        <Stat label="Horas apontadas" fmt="hours" value={hrs(p.inCur)} prev={hrs(p.inPrev)} goodWhen="none" trend={hMes} />
        {s.access.costs && <Stat label="Custo de mão de obra" fmt="money" value={cost(p.inCur)} prev={cost(p.inPrev)} goodWhen="down" trend={cMes} />}
        <Stat label="OPs em aberto" fmt="int" value={open.length} note={`${atrasadas.length} atrasadas`} alert={atrasadas.length > 0} />
      </Stats>
      <Grid>
        <Card title="Pontualidade no mês" hint={`meta ${META_PRAZO}%`}>
          <Meter value={pct(cur)} target={META_PRAZO} caption={`${cur.filter(onTime).length} de ${cur.length} OPs entregues até a data de necessidade`} />
        </Card>
        <Card span={2} title="OPs concluídas mês a mês" hint="no prazo e com atraso">
          <Columns stack labels={labels} fmt="int" label="OPs concluídas por mês" series={[{ name: "No prazo", tone: "good", values: okMes }, { name: "Com atraso", tone: "bad", values: lateMes }]} />
        </Card>
        <Card title="Ritmo do mês" hint="OPs concluídas acumuladas">
          <Lines labels={dias} fmt="int" area label="OPs concluídas acumuladas contra o mês anterior" series={[{ name: monthShort(p.m), tone: "s1", values: atual }, { name: monthShort(p.prev), tone: "ctx", values: anterior }]} />
        </Card>
        <Card title="Prazo das OPs em aberto" hint={`${open.length} OPs hoje`}><Composition fmt="int" parts={faixas} /></Card>
        <Card title="OPs em aberto por etapa" hint="na ordem do processo">
          <div className="vz-pipe">
            {d.stages.filter((x) => x.kind !== "finalizada" && x.kind !== "cancelada").map((x) => {
              const n = open.filter((o) => o.stageId === x.id).length;
              return <div key={x.id}><b>{n}</b><i style={{ height: `${open.length ? Math.max(3, (n / open.length) * 100) : 3}%` }} /><span title={x.name}>{x.name}</span></div>;
            })}
          </div>
        </Card>
        <Card span={3} title="Horas por pessoa, semana a semana" hint="8 semanas">
          <div className="vz-scroll"><Heatmap fmt="hours" cols={semanas.map(fmtDM)} rows={[...heat].map(([l, v]) => ({ l, v })).sort((a, b) => b.v.reduce((x, y) => x + y, 0) - a.v.reduce((x, y) => x + y, 0))} /></div>
        </Card>
        <Card title="Carga por centro de trabalho" hint="OPs em aberto"><Ranking fmt="int" rows={group(open, (o) => o.wc)} /></Card>
        <Card title="OPs em aberto por responsável"><Ranking fmt="int" rows={group(open, (o) => o.resp).map((r) => ({ ...r, tone: "s3" as const }))} /></Card>
        <Card title="Montagens em andamento" hint="% de peças montadas">
          {d.asm.length ? <Ranking fmt="pct" share={false} max={100} limit={8} rows={d.asm.map((x) => { const t = N(x.tot), m = N(x.done); const late = !!x.a.dueDate && x.a.dueDate < hoje; return { l: x.a.name, v: t ? Math.max(1, Math.round((m / t) * 100)) : 1, tone: late ? ("bad" as const) : ("s1" as const), sub: `${m} de ${t} peças · previsão ${fmtD(x.a.dueDate)}${late ? " · atrasada" : ""}` }; })} /> : <div className="chart-empty">Nenhuma montagem em andamento.</div>}
        </Card>
        <Card span={3} title="Mês a mês" hint="últimos 6 meses">
          <MonthTable p={p} cols={[{ l: "Concluídas", values: doneMes, fmt: "int" }, { l: "No prazo", values: pctMes, fmt: "pct" }, { l: "Tempo médio", values: leadMes, fmt: "days", goodWhen: "down" }, { l: "Horas", values: hMes, fmt: "hours", goodWhen: "none" },
            ...(s.access.costs ? [{ l: "Mão de obra", values: cMes, fmt: "money" as const, goodWhen: "down" as const }] : [])]} />
        </Card>
      </Grid>
    </>
  );
}
