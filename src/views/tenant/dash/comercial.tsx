import { eq, gte, or, sql } from "drizzle-orm";
import type { PageCtx } from "@/lib/access";
import * as E from "@/db/erp";
import { byMonth, cumulative, monthShort, type Period } from "@/lib/dash";
import { Columns, Lines } from "@/components/dash/charts";
import { Card, Funnel, Grid, MonthTable, Ranking, Stat, Stats } from "@/components/dash/blocks";

const N = (v: unknown) => Number(v ?? 0);
const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((t, x) => t + f(x), 0);

export async function DashCom({ s, p }: { s: PageCtx; p: Period }) {
  const d = await s.tx(async (tx) => ({
    so: await tx.select({ o: E.salesOrders, cli: sql<string>`coalesce(${E.partners.tradeName}, ${E.partners.name})` }).from(E.salesOrders)
      .innerJoin(E.partners, eq(E.partners.id, E.salesOrders.partnerId)).where(or(gte(E.salesOrders.issueDate, p.since), eq(E.salesOrders.status, "PROPOSTA"))),
    nf: await tx.select().from(E.invoices).where(sql`${E.invoices.status} = 'EMITIDA' and ${E.invoices.issueDate} >= ${p.since}`),
    prod: await tx.select({ n: E.items.name, d: E.salesOrders.issueDate, q: E.salesOrderItems.qty }).from(E.salesOrderItems)
      .innerJoin(E.salesOrders, eq(E.salesOrders.id, E.salesOrderItems.orderId)).innerJoin(E.items, eq(E.items.id, E.salesOrderItems.itemId))
      .where(sql`${E.salesOrders.status} in ('APROVADO','FATURADO') and ${E.salesOrders.issueDate} >= ${`${p.prev}-01`}`),
  }));
  const fechado = (x: (typeof d.so)[number]) => x.o.status === "APROVADO" || x.o.status === "FATURADO";
  const vend = d.so.filter(fechado);
  const date = (x: (typeof d.so)[number]) => x.o.issueDate;
  const total = (x: (typeof d.so)[number]) => N(x.o.total);
  const cur = vend.filter((x) => p.inCur(date(x))), ant = vend.filter((x) => p.inPrev(date(x)));
  const nfCur = d.nf.filter((n) => p.inCur(n.issueDate)), nfAnt = d.nf.filter((n) => p.inPrev(n.issueDate));
  // conversão: das propostas e pedidos emitidos no período, quantos foram fechados
  const emit = d.so.filter((x) => x.o.status !== "CANCELADO");
  const conv = (rows: typeof emit) => (rows.length ? (rows.filter(fechado).length / rows.length) * 100 : null);
  const emCur = d.so.filter((x) => p.inCur(date(x))), emAnt = d.so.filter((x) => p.inPrev(date(x)));
  const vMes = byMonth(vend, p.months, date, total);
  const nMes = byMonth(vend, p.months, date, () => 1);
  const fMes = byMonth(d.nf, p.months, (n) => n.issueDate, (n) => N(n.total));
  const ticket = vMes.map((v, i) => (nMes[i] ? v / nMes[i] : null));
  const convMes = p.months.map((m) => conv(emit.filter((x) => x.o.issueDate.startsWith(m))));
  const labels = p.months.map(monthShort);
  const props = d.so.filter((x) => x.o.status === "PROPOSTA");
  const atual = cumulative(vend, p.m, p.dia, date, total);
  const anterior = cumulative(vend, p.prev, Math.max(p.prevDia, p.dia), date, total).slice(0, p.dia);
  const dias = Array.from({ length: p.dia }, (_, i) => String(i + 1));
  const group = (rows: typeof vend, key: (x: (typeof vend)[number]) => string) => { const m = new Map<string, number>(); for (const x of rows) m.set(key(x), (m.get(key(x)) ?? 0) + total(x)); return m; };
  const rank = (key: (x: (typeof vend)[number]) => string) => { const b = group(ant, key); return [...group(cur, key)].map(([l, v]) => ({ l, v, prev: b.get(l) ?? 0 })); };
  const prods = new Map<string, { v: number; prev: number }>();
  for (const x of d.prod) { const r = prods.get(x.n) ?? { v: 0, prev: 0 }; if (p.inCur(x.d)) r.v += N(x.q); else if (p.inPrev(x.d)) r.prev += N(x.q); prods.set(x.n, r); }
  const emNC = emCur.filter((x) => x.o.status !== "CANCELADO");
  return (
    <>
      <Stats>
        <Stat label="Vendas no mês" fmt="money" value={sum(cur, total)} prev={sum(ant, total)} trend={vMes} />
        <Stat label="Pedidos fechados" fmt="int" value={cur.length} prev={ant.length} trend={nMes} />
        <Stat label="Ticket médio" fmt="money" value={cur.length ? sum(cur, total) / cur.length : null} prev={ant.length ? sum(ant, total) / ant.length : null} trend={ticket.map((v) => v ?? 0)} />
        <Stat label="Faturado" fmt="money" value={sum(nfCur, (n) => N(n.total))} prev={sum(nfAnt, (n) => N(n.total))} trend={fMes} />
        <Stat label="Conversão de propostas" fmt="pct" value={conv(emNC)} prev={conv(emAnt.filter((x) => x.o.status !== "CANCELADO"))} trend={convMes.map((v) => v ?? 0)} />
        <Stat label="Propostas em aberto" fmt="money" value={sum(props, total)} note={`${props.length} ${props.length === 1 ? "proposta aguardando" : "propostas aguardando"}`} />
      </Stats>
      <Grid>
        <Card span={2} title="Vendas e faturamento mês a mês" hint="12 meses">
          <Columns labels={labels} fmt="money" label="Vendas e faturamento por mês" series={[{ name: "Pedidos fechados", tone: "s1", values: vMes }, { name: "Faturado", tone: "s2", values: fMes }]} />
        </Card>
        <Card title="Ritmo do mês" hint="vendas acumuladas">
          <Lines labels={dias} fmt="money" area label="Vendas acumuladas no mês contra o mês anterior" series={[{ name: monthShort(p.m), tone: "s1", values: atual }, { name: monthShort(p.prev), tone: "ctx", values: anterior }]} />
        </Card>
        <Card title="Funil do mês" hint="do que foi emitido">
          <Funnel steps={[
            { l: "Propostas e pedidos emitidos", n: emCur.length, v: sum(emCur, total) },
            { l: "Aprovados", n: emCur.filter(fechado).length, v: sum(emCur.filter(fechado), total) },
            { l: "Faturados", n: emCur.filter((x) => x.o.status === "FATURADO").length, v: sum(emCur.filter((x) => x.o.status === "FATURADO"), total) },
          ]} />
        </Card>
        <Card title="Clientes que mais compraram" hint="no mês"><Ranking fmt="money" rows={rank((x) => x.cli)} /></Card>
        <Card title="Vendas por vendedor" hint="no mês"><Ranking fmt="money" rows={rank((x) => x.o.salespersonName || "Sem vendedor").map((r) => ({ ...r, tone: "s3" as const }))} /></Card>
        <Card span={3} title="Produtos mais vendidos" hint="quantidade no mês">
          <Ranking fmt="int" share={false} rows={[...prods].map(([l, r]) => ({ l, v: r.v, prev: r.prev, tone: "s4" as const }))} />
        </Card>
        <Card span={3} title="Mês a mês" hint="últimos 6 meses">
          <MonthTable p={p} cols={[{ l: "Vendas", values: vMes, fmt: "money" }, { l: "Pedidos", values: nMes, fmt: "int" }, { l: "Ticket médio", values: ticket, fmt: "money" }, { l: "Faturado", values: fMes, fmt: "money" }, { l: "Conversão", values: convMes, fmt: "pct" }]} />
        </Card>
      </Grid>
    </>
  );
}
