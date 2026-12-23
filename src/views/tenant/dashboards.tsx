import Link from "next/link";
import { page } from "@/lib/access";
import { PageHead } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { monthLong, period, shiftMonth } from "@/lib/dash";
import { today } from "@/lib/dates";
import type { ModuleKey } from "@/lib/modules";
import { DashCom } from "./dash/comercial";
import { DashProd } from "./dash/producao";
import { DashEst } from "./dash/estoque";
import { DashFin } from "./dash/financeiro";

type SP = Record<string, string | undefined>;

export async function DashboardsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await page("dash");
  const sp = await searchParams;
  const tabs = ([["comercial", "Comercial", "partner"], ["producao", "Produção", "factory"], ["estoque", "Estoque", "box"], ["financeiro", "Financeiro", "money"]] as const)
    .filter(([k]) => s.access.mods[k as ModuleKey] !== "nenhum");
  const tab = tabs.find(([k]) => k === sp.t)?.[0] ?? tabs[0]?.[0] ?? "producao";
  const hoje = today();
  const p = period(sp.m, hoje);
  const atual = hoje.slice(0, 7);
  const link = (o: { m?: string; t?: string }) => `/dashboards?${new URLSearchParams({ t: o.t ?? tab, m: o.m ?? p.m })}`;
  return (
    <div className="viz">
      <PageHead title="Dashboards"
        actions={<nav className="vz-month" aria-label="Mês de referência">
          <Link className="btn btn-ghost btn-sm" href={link({ m: shiftMonth(p.m, -1) })} aria-label="Mês anterior">‹</Link>
          <strong>{monthLong(p.m)}</strong>
          {p.m < atual ? <Link className="btn btn-ghost btn-sm" href={link({ m: shiftMonth(p.m, 1) })} aria-label="Próximo mês">›</Link> : <span className="btn btn-ghost btn-sm" aria-disabled="true">›</span>}
          {p.m !== atual && <Link className="btn btn-sm" href={link({ m: atual })}>Mês atual</Link>}
        </nav>} />
      <div className="vz-tabs">
        <nav aria-label="Escolher dashboard">
          {tabs.map(([k, l, ic]) => <Link key={k} href={link({ t: k })} aria-current={tab === k ? "page" : undefined}><Icon name={ic} size={16} />{l}</Link>)}
        </nav>
        <span className="vz-vs">{p.parcial ? `Dias 1 a ${p.dia} comparados aos dias 1 a ${p.prevDia} de ${monthLong(p.prev)}` : `Comparado a ${monthLong(p.prev)}`}</span>
      </div>
      {tab === "producao" ? await DashProd({ s, p }) : tab === "estoque" ? await DashEst({ s, p }) : tab === "comercial" ? await DashCom({ s, p }) : await DashFin({ s, p })}
    </div>
  );
}
