import { eq, sql } from "drizzle-orm";
import type { PageCtx } from "@/lib/access";
import * as E from "@/db/erp";
import { byMonth, daysIn, monthShort, type Period } from "@/lib/dash";
import { addDays, diffDays, fmtDM, today } from "@/lib/dates";
import { accountBalances, weeklyFlow } from "@/server/finance-queries";
import { Columns, Diverging, Lines } from "@/components/dash/charts";
import { Card, Grid, MonthTable, Ranking, Stat, Stats } from "@/components/dash/blocks";

const N = (v: unknown) => Number(v ?? 0);

export async function DashFin({ s, p }: { s: PageCtx; p: Period }) {
  const hoje = today();
  const fimMes = (m: string) => (m === hoje.slice(0, 7) ? hoje : `${m}-${daysIn(m)}`);
  const d = await s.tx(async (tx) => {
    const paid = await tx.select({ t: E.finTitles, cat: E.finCategories.name }).from(E.finTitles).leftJoin(E.finCategories, eq(E.finCategories.id, E.finTitles.categoryId))
      .where(sql`${E.finTitles.status} = 'PAGO' and ${E.finTitles.paidAt} >= ${p.since}`);
    const open = await tx.select({ t: E.finTitles, p: sql<string | null>`coalesce(${E.partners.tradeName}, ${E.partners.name})` }).from(E.finTitles)
      .leftJoin(E.partners, eq(E.partners.id, E.finTitles.partnerId)).where(eq(E.finTitles.status, "ABERTO"));
    const saldos: number[] = [];
    for (const m of p.months) saldos.push((await accountBalances(tx, fimMes(m))).filter((a) => a.active).reduce((a, x) => a + x.balance, 0));
    return { paid, open, saldos, flow: await weeklyFlow(tx, 8) };
  });
  type Paid = (typeof d.paid)[number];
  const amt = (x: Paid) => N(x.t.paidAmount ?? x.t.amount);
  const date = (x: Paid) => x.t.paidAt;
  const rec = d.paid.filter((x) => x.t.kind === "RECEBER"), pag = d.paid.filter((x) => x.t.kind === "PAGAR");
  const soma = (rows: Paid[], inside: (d: string | null) => boolean) => rows.filter((x) => inside(date(x))).reduce((a, x) => a + amt(x), 0);
  const rMes = byMonth(rec, p.months, date, amt), pMes = byMonth(pag, p.months, date, amt);
  const resMes = rMes.map((v, i) => v - pMes[i]);
  const labels = p.months.map(monthShort);
  const aReceber = d.open.filter((x) => x.t.kind === "RECEBER");
  const vencidos = aReceber.filter((x) => x.t.dueDate < hoje);
  const total = (rows: typeof d.open) => rows.reduce((a, x) => a + N(x.t.amount), 0);
  const p30 = d.open.filter((x) => x.t.kind === "PAGAR" && x.t.dueDate <= addDays(hoje, 30));
  const inad = total(aReceber) ? (total(vencidos) / total(aReceber)) * 100 : null;
  // idade das contas a receber vencidas
  const idade = (min: number, max: number) => total(vencidos.filter((x) => { const k = diffDays(x.t.dueDate, hoje); return k >= min && k <= max; }));
  const faixas = [
    { l: "A vencer", v: total(aReceber.filter((x) => x.t.dueDate >= hoje)), tone: "s1" },
    { l: "Vencido 1 a 15 dias", v: idade(1, 15), tone: "s2" },
    { l: "Vencido 16 a 30 dias", v: idade(16, 30), tone: "s2" },
    { l: "Vencido 31 a 60 dias", v: idade(31, 60), tone: "bad" },
    { l: "Vencido há mais de 60", v: idade(61, 36500), tone: "bad" },
  ];
  const fMax = Math.max(...faixas.map((f) => f.v), 1);
  const cats = new Map<string, { v: number; prev: number }>();
  for (const x of pag) { const k = x.cat ?? "Sem categoria"; const r = cats.get(k) ?? { v: 0, prev: 0 }; if (p.inCur(date(x))) r.v += amt(x); else if (p.inPrev(date(x))) r.prev += amt(x); cats.set(k, r); }
  const devedores = new Map<string, number>(); for (const x of aReceber) devedores.set(x.p ?? "Sem cliente", (devedores.get(x.p ?? "Sem cliente") ?? 0) + N(x.t.amount));
  const rCur = soma(rec, p.inCur), rAnt = soma(rec, p.inPrev), pCur = soma(pag, p.inCur), pAnt = soma(pag, p.inPrev);
  const semanas = d.flow.weeks.map((w) => fmtDM(w.ini));
  return (
    <>
      <Stats>
        <Stat label="Recebido" fmt="money" value={rCur} prev={rAnt} trend={rMes} />
        <Stat label="Pago" fmt="money" value={pCur} prev={pAnt} goodWhen="down" trend={pMes} />
        <Stat label="Resultado de caixa" fmt="money" value={rCur - pCur} prev={rAnt - pAnt} trend={resMes} alert={rCur - pCur < 0} />
        <Stat label="Saldo em contas" fmt="money" value={d.saldos.at(-1)!} prev={d.saldos.at(-2)!} trend={d.saldos} alert={d.saldos.at(-1)! < 0} note="fim do mês" />
        <Stat label="Inadimplência" fmt="pct" value={inad} note={`${vencidos.length} contas vencidas hoje`} alert={vencidos.length > 0} />
        <Stat label="A pagar em 30 dias" fmt="money" value={total(p30)} note={`${p30.length} contas, com vencidas`} />
      </Stats>
      <Grid>
        <Card span={2} title="Recebido e pago mês a mês" hint="realizado, 12 meses">
          <Columns labels={labels} fmt="money" label="Recebimentos e pagamentos por mês" series={[{ name: "Recebido", tone: "good", values: rMes }, { name: "Pago", tone: "bad", values: pMes }]} />
        </Card>
        <Card title="Resultado de cada mês" hint="recebido menos pago"><Diverging labels={labels} values={resMes} fmt="money" name="Resultado" label="Resultado de caixa por mês" /></Card>
        <Card span={2} title="Saldo projetado" hint="próximas 8 semanas, pelas contas em aberto">
          <Lines labels={["hoje", ...semanas]} fmt="money" area every={2} label="Saldo projetado por semana" series={[{ name: "Saldo", tone: "s1", values: [d.flow.start, ...d.flow.weeks.map((w) => w.saldo)] }]} />
        </Card>
        <Card title="Contas a receber por idade" hint="em aberto hoje">
          <ol className="vz-rank">{faixas.map((f) => <li key={f.l}><div className="vz-rank-h"><span>{f.l}</span><b>{f.v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</b></div><div className="vz-track"><i className={f.tone} style={{ width: `${(f.v / fMax) * 100}%` }} /></div></li>)}</ol>
        </Card>
        <Card title="Despesas por categoria" hint="pago no mês"><Ranking fmt="money" rows={[...cats].map(([l, r]) => ({ l, v: r.v, prev: r.prev, tone: "s2" as const }))} /></Card>
        <Card title="Maiores saldos a receber" hint="em aberto"><Ranking fmt="money" rows={[...devedores].map(([l, v]) => ({ l, v, tone: "s3" as const }))} /></Card>
        <Card title="Próximas semanas" hint="previsto">
          <div className="vz-scroll"><table className="vz-table"><thead><tr><th>Semana de</th><th className="num">Entra</th><th className="num">Sai</th></tr></thead>
            <tbody>{d.flow.weeks.map((w) => <tr key={w.ini}><td>{fmtDM(w.ini)}</td><td className="num">{w.e.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}</td><td className="num">{w.s.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}</td></tr>)}</tbody></table></div>
        </Card>
        <Card span={3} title="Mês a mês" hint="últimos 6 meses">
          <MonthTable p={p} cols={[{ l: "Recebido", values: rMes, fmt: "money" }, { l: "Pago", values: pMes, fmt: "money", goodWhen: "down" }, { l: "Resultado", values: resMes, fmt: "money" }, { l: "Saldo no fim do mês", values: d.saldos, fmt: "money" }]} />
        </Card>
      </Grid>
    </>
  );
}
