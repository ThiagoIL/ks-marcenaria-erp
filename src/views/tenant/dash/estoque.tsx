import { eq, sql } from "drizzle-orm";
import type { PageCtx } from "@/lib/access";
import * as E from "@/db/erp";
import { byMonth, monthShort, type Period } from "@/lib/dash";
import { addDays, today } from "@/lib/dates";
import { avgCosts, balances, balanceOf } from "@/server/common";
import { Columns } from "@/components/dash/charts";
import { Card, Composition, Grid, MonthTable, Ranking, Stat, Stats } from "@/components/dash/blocks";
import { fmtMoney, fmtQty } from "@/lib/format";

const N = (v: unknown) => Number(v ?? 0);

export async function DashEst({ s, p }: { s: PageCtx; p: Period }) {
  const hoje = today(), ha90 = addDays(hoje, -89);
  const d = await s.tx(async (tx) => {
    const items = await tx.select({ i: E.items, g: E.itemGroups.name }).from(E.items).leftJoin(E.itemGroups, eq(E.itemGroups.id, E.items.groupId)).where(eq(E.items.active, true));
    const ids = items.map((x) => x.i.id);
    const [bal, cost] = await Promise.all([balances(tx, { itemIds: ids }), avgCosts(tx, ids)]);
    const mv = await tx.select().from(E.stockMovements).where(sql`${E.stockMovements.date} >= ${p.since < ha90 ? p.since : ha90}`);
    const po = await tx.select({ f: sql<string>`coalesce(${E.partners.tradeName}, ${E.partners.name})`, v: E.purchaseOrders.total, d: E.purchaseOrders.issueDate, st: E.purchaseOrders.status }).from(E.purchaseOrders)
      .innerJoin(E.partners, eq(E.partners.id, E.purchaseOrders.partnerId)).where(sql`${E.purchaseOrders.status} <> 'CANCELADO' and (${E.purchaseOrders.issueDate} >= ${p.since} or ${E.purchaseOrders.status} in ('ENVIADO','RECEBIDO_PARCIAL'))`);
    return { items, bal, cost, mv, po };
  });
  type Mv = (typeof d.mv)[number];
  const val = (m: Mv) => Math.abs(N(m.qty) * N(m.unitCost));
  const ent = d.mv.filter((m) => m.type === "ENTRADA"), sai = d.mv.filter((m) => m.type === "SAIDA");
  const cons = sai.filter((m) => m.productionOrderId);
  const soma = (rows: Mv[], inside: (d: string) => boolean) => rows.filter((m) => inside(m.date)).reduce((a, m) => a + val(m), 0);
  const mes = (rows: Mv[]) => byMonth(rows, p.months, (m) => m.date, val);
  const eMes = mes(ent), sMes = mes(sai), cMes = mes(cons);
  const pMes = byMonth(d.po, p.months, (x) => x.d, (x) => N(x.v));
  const labels = p.months.map(monthShort);
  const stock = d.items.map(({ i, g }) => { const q = balanceOf(d.bal, i.id); return { i, g: g ?? "Sem grupo", q, v: Math.max(0, q) * (d.cost.get(i.id) ?? 0) }; });
  const total = stock.reduce((a, x) => a + x.v, 0);
  const below = stock.filter((x) => N(x.i.minStock) > 0 && x.q < N(x.i.minStock));
  // curva ABC: A = itens que somam 80% do valor parado, B = os 15% seguintes, C = o resto
  const sorted = stock.filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
  let acc = 0;
  const abc = sorted.map((x) => { const cls = acc / total < 0.8 ? "A" : acc / total < 0.95 ? "B" : "C"; acc += x.v; return { ...x, cls }; });
  const cls = (c: string) => abc.filter((x) => x.cls === c);
  // cobertura: saldo ÷ consumo médio diário das saídas dos últimos 90 dias
  const uso = new Map<string, number>();
  for (const m of sai) if (m.date >= ha90) uso.set(m.itemId, (uso.get(m.itemId) ?? 0) + Math.abs(N(m.qty)));
  // só o que se compra: produto acabado e semiacabado são fabricados
  const cobertura = stock.filter((x) => uso.get(x.i.id) && x.i.type !== "PRODUTO_ACABADO" && x.i.type !== "SEMIACABADO").map((x) => ({ ...x, dias: Math.max(0, x.q) / (uso.get(x.i.id)! / 90) })).sort((a, b) => a.dias - b.dias).slice(0, 8);
  const groups = new Map<string, number>(); for (const x of stock) groups.set(x.g, (groups.get(x.g) ?? 0) + x.v);
  const forn = new Map<string, { v: number; prev: number }>();
  for (const x of d.po) { const r = forn.get(x.f) ?? { v: 0, prev: 0 }; if (p.inCur(x.d)) r.v += N(x.v); else if (p.inPrev(x.d)) r.prev += N(x.v); forn.set(x.f, r); }
  const aReceber = d.po.filter((x) => x.st === "ENVIADO" || x.st === "RECEBIDO_PARCIAL");
  const compras = (inside: (d: string) => boolean) => d.po.filter((x) => inside(x.d)).reduce((a, x) => a + N(x.v), 0);
  return (
    <>
      <Stats>
        <Stat label="Valor em estoque" fmt="money" value={total} note={`hoje · ${sorted.length} itens com saldo`} />
        <Stat label="Entradas" fmt="money" value={soma(ent, p.inCur)} prev={soma(ent, p.inPrev)} goodWhen="none" trend={eMes} />
        <Stat label="Saídas" fmt="money" value={soma(sai, p.inCur)} prev={soma(sai, p.inPrev)} goodWhen="none" trend={sMes} />
        <Stat label="Consumo em OPs" fmt="money" value={soma(cons, p.inCur)} prev={soma(cons, p.inPrev)} goodWhen="none" trend={cMes} />
        <Stat label="Compras pedidas" fmt="money" value={compras(p.inCur)} prev={compras(p.inPrev)} goodWhen="none" trend={pMes} note={`${aReceber.length} a receber`} />
        <Stat label="Itens abaixo do mínimo" fmt="int" value={below.length} alert={below.length > 0} note="hoje" />
      </Stats>
      <Grid>
        <Card span={2} title="Entradas e saídas mês a mês" hint="em R$, 12 meses">
          <Columns labels={labels} fmt="money" label="Entradas e saídas de estoque por mês" series={[{ name: "Entradas", tone: "s3", values: eMes }, { name: "Saídas", tone: "s2", values: sMes }]} />
        </Card>
        <Card title="Curva ABC do estoque" hint="onde está o dinheiro">
          <Composition fmt="money" parts={(["A", "B", "C"] as const).map((c, i) => ({ l: `Classe ${c} · ${cls(c).length} itens`, v: cls(c).reduce((a, x) => a + x.v, 0), color: ["var(--v1)", "var(--v3)", "var(--vctx)"][i] }))} />
        </Card>
        <Card span={2} title="Cobertura de estoque" hint="materiais: dias que o saldo dura no ritmo dos últimos 90 dias">
          {cobertura.length ? <div className="vz-scroll"><table className="vz-table"><thead><tr><th>Item</th><th className="num">Saldo</th><th className="num">Cobertura</th><th>Situação</th></tr></thead>
            <tbody>{cobertura.map((x) => <tr key={x.i.id}><td>{x.i.name}</td><td className="num">{fmtQty(x.q)} {x.i.unit}</td><td className="num"><b>{Math.round(x.dias)} dias</b></td>
              <td>{x.dias < 15 ? <span className="vz-delta bad">⚠ Comprar já</span> : x.dias < 45 ? <span className="vz-delta warn">● Atenção</span> : <span className="vz-delta good">✔ Coberto</span>}</td></tr>)}</tbody></table></div>
            : <div className="chart-empty">Sem saídas nos últimos 90 dias.</div>}
        </Card>
        <Card title="Valor em estoque por grupo"><Ranking fmt="money" rows={[...groups].map(([l, v]) => ({ l, v }))} /></Card>
        <Card title="Compras por fornecedor" hint="no mês"><Ranking fmt="money" rows={[...forn].map(([l, r]) => ({ l, v: r.v, prev: r.prev, tone: "s2" as const }))} /></Card>
        <Card span={2} title="Itens com maior valor parado">
          {abc.length ? <div className="vz-scroll"><table className="vz-table"><thead><tr><th>Classe</th><th>Item</th><th className="num">Quantidade</th><th className="num">Valor</th></tr></thead>
            <tbody>{abc.slice(0, 8).map((x) => <tr key={x.i.id}><td><span className="vz-abc">{x.cls}</span></td><td>{x.i.name}</td><td className="num">{fmtQty(x.q)} {x.i.unit}</td><td className="num"><b>{fmtMoney(x.v)}</b></td></tr>)}</tbody></table></div>
            : <div className="chart-empty">Sem saldo em estoque.</div>}
        </Card>
        <Card span={3} title="Mês a mês" hint="últimos 6 meses">
          <MonthTable p={p} cols={[{ l: "Entradas", values: eMes, fmt: "money", goodWhen: "none" }, { l: "Saídas", values: sMes, fmt: "money", goodWhen: "none" }, { l: "Consumo em OPs", values: cMes, fmt: "money", goodWhen: "none" }, { l: "Compras pedidas", values: pMes, fmt: "money", goodWhen: "none" }]} />
        </Card>
      </Grid>
    </>
  );
}
