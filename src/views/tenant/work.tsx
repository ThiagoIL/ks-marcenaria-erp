import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { page } from "@/lib/access";
import * as E from "@/db/erp";
import { BtnLink, PageHead, Panel, StatusBadge } from "@/components/ui";
import { ActionButton, ClickRow } from "@/components/client";
import { Icon } from "@/components/Icon";
import { AssemblyTree } from "@/components/AssemblyTree";
import { AssemblyFromOp } from "@/components/ProductionUI";
import { DeleteShipment, ShipmentButton } from "@/components/ShipmentUI";
import { concludeAssemblyAction } from "@/server/assembly-actions";
import { measurementBlock } from "@/server/production-common";
import { fmtQty } from "@/lib/format";
import { fmtD, today } from "@/lib/dates";
import { workKey } from "@/lib/work";
import { MEAS_ST } from "./measurements";

const N = (v: unknown) => Number(v ?? 0);
const pctOf = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0);
const GENERIC = ["Montagem no cliente", "Retirada na fábrica", "Entrega no cliente", "Retira na fábrica"];

/** Resumo de uma obra: medição, produção e montagem no mesmo lugar. */
export async function WorkPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await page("producao");
  const { id: key } = await params;
  const kind = key.slice(0, 2), id = key.slice(2);

  const d = await s.tx(async (tx) => {
    let so: typeof E.salesOrders.$inferSelect | undefined;
    let meas: (typeof E.measurements.$inferSelect)[] = [];
    let opIds: string[] = [];
    if (kind === "p-") {
      [so] = await tx.select().from(E.salesOrders).where(eq(E.salesOrders.id, id)).limit(1);
      if (!so) return null;
      meas = await tx.select().from(E.measurements).where(and(eq(E.measurements.salesOrderId, id), ne(E.measurements.status, "CANCELADA"))).orderBy(asc(E.measurements.number));
      const ids = meas.map((m) => m.id);
      opIds = (await tx.select({ id: E.productionOrders.id }).from(E.productionOrders)
        .where(ids.length ? sql`${E.productionOrders.salesOrderId} = ${id} or ${inArray(E.productionOrders.measurementId, ids)}` : eq(E.productionOrders.salesOrderId, id))).map((x) => x.id);
    } else if (kind === "m-") {
      const [m] = await tx.select().from(E.measurements).where(eq(E.measurements.id, id)).limit(1);
      if (!m) return null;
      if (m.salesOrderId) return { to: workKey({ salesOrderId: m.salesOrderId }) };
      meas = [m];
      opIds = (await tx.select({ id: E.productionOrders.id }).from(E.productionOrders).where(eq(E.productionOrders.measurementId, id))).map((x) => x.id);
    } else if (kind === "o-") {
      const [op] = await tx.select().from(E.productionOrders).where(eq(E.productionOrders.id, id)).limit(1);
      if (!op) return null;
      if (op.salesOrderId || op.measurementId) return { to: workKey(op) };
      opIds = op.work
        ? (await tx.select({ id: E.productionOrders.id }).from(E.productionOrders).where(and(eq(E.productionOrders.work, op.work), isNull(E.productionOrders.salesOrderId), isNull(E.productionOrders.measurementId)))).map((x) => x.id)
        : [op.id];
    } else return null;

    const ops = opIds.length ? await tx.select({ o: E.productionOrders, it: E.items, st: E.productionStages.name, color: E.productionStages.color, kind: E.productionStages.kind })
      .from(E.productionOrders).innerJoin(E.items, eq(E.items.id, E.productionOrders.itemId)).innerJoin(E.productionStages, eq(E.productionStages.id, E.productionOrders.stageId))
      .where(and(inArray(E.productionOrders.id, opIds), ne(E.productionStages.kind, "cancelada"))).orderBy(asc(E.productionOrders.number)) : [];
    const measIds = meas.map((m) => m.id);
    const lines = measIds.length ? await tx.select().from(E.measurementItems).where(inArray(E.measurementItems.measurementId, measIds)).orderBy(asc(E.measurementItems.position)) : [];
    const asms = opIds.length ? await tx.select().from(E.assemblies).where(inArray(E.assemblies.productionOrderId, opIds)).orderBy(asc(E.assemblies.number)) : [];
    const asmIds = asms.map((a) => a.id);
    const locs = asmIds.length ? await tx.select().from(E.assemblyLocations).where(inArray(E.assemblyLocations.assemblyId, asmIds)).orderBy(asc(E.assemblyLocations.position), asc(E.assemblyLocations.createdAt)) : [];
    const parts = asmIds.length ? await tx.select({ p: E.assemblyParts, i: E.items }).from(E.assemblyParts).leftJoin(E.items, eq(E.items.id, E.assemblyParts.itemId)).where(inArray(E.assemblyParts.assemblyId, asmIds)).orderBy(asc(E.assemblyParts.createdAt)) : [];
    const ships = asmIds.length ? await tx.select().from(E.shipments).where(inArray(E.shipments.assemblyId, asmIds)).orderBy(desc(E.shipments.number)) : [];
    const shipped = asmIds.length ? await tx.select({ p: E.shipmentItems.partId, q: sql<string>`sum(${E.shipmentItems.qty})::text` }).from(E.shipmentItems)
      .innerJoin(E.shipments, eq(E.shipments.id, E.shipmentItems.shipmentId)).where(inArray(E.shipments.assemblyId, asmIds)).groupBy(E.shipmentItems.partId) : [];
    const partnerId = so?.partnerId ?? meas[0]?.partnerId ?? ops[0]?.o.partnerId ?? null;
    const [cli] = partnerId ? await tx.select({ n: sql<string>`coalesce(${E.partners.tradeName}, ${E.partners.name})` }).from(E.partners).where(eq(E.partners.id, partnerId)) : [];
    const stages = await tx.select().from(E.assemblyStages).orderBy(asc(E.assemblyStages.position));
    const team = await tx.select({ id: E.teamMembers.id, n: E.teamMembers.name }).from(E.teamMembers).where(eq(E.teamMembers.active, true)).orderBy(asc(E.teamMembers.name));
    const block = await measurementBlock(tx, { salesOrderId: so?.id ?? null, measurementId: meas[0]?.id ?? null });
    return { so, meas, ops, lines, asms, locs, parts, ships, shipped, cli, stages, team, block };
  });
  if (!d) notFound();
  if ("to" in d) redirect(`/producao/obras/${d.to}`);

  const { so, meas, ops, lines, asms } = d;
  const place = so?.deliveryPlace && !GENERIC.includes(so.deliveryPlace) ? so.deliveryPlace : null;
  const title = place ?? meas[0]?.work ?? ops.find((x) => x.o.work)?.o.work ?? (so ? `Pedido ${so.number}` : ops[0] ? `OP ${ops[0].o.number}` : "Obra");
  const due = so?.deliveryDate ?? meas[0]?.dueDate ?? null;
  const measDone = lines.filter((l) => l.measured).length;
  const qtyTot = ops.reduce((a, x) => a + N(x.o.qty), 0);
  const prodDone = ops.reduce((a, x) => a + Math.min(N(x.o.qtyProduced), N(x.o.qty)), 0);
  const asmDone = d.parts.reduce((a, x) => a + Math.min(N(x.p.qtyDone), N(x.p.qty)), 0);
  const pMeas = meas.length ? pctOf(measDone, lines.length) : null;
  const pProd = pctOf(prodDone, qtyTot), pAsm = pctOf(asmDone, qtyTot);
  const parts = [pMeas, pProd, pAsm].filter((x): x is number => x != null);
  const total = parts.reduce((a, b) => a + b, 0) / parts.length;
  const late = !!(due && due < today() && total < 100);
  const team = d.team.map((t) => [t.id, t.n] as [string, string]);
  const stages = d.stages.map((x) => ({ id: x.id, name: x.name, color: x.color }));

  return (
    <>
      <PageHead title={title} back={{ href: "/producao/obras", label: "Obras" }}
        meta={[d.cli?.n, so ? `Pedido ${so.number}` : null, due ? `previsão ${fmtD(due)}` : null, late ? "atrasada" : null].filter(Boolean).join(" · ")}
        actions={so && <BtnLink href={`/pedidos/${so.id}`} icon="doc">Ver pedido</BtnLink>} />
      <div className="kpis k4" style={{ marginBottom: 16 }}>
        <div className={`kpi${late ? " alert" : ""}`}><b>{Math.round(total)}%</b><span>Obra concluída</span></div>
        <div className="kpi"><b>{pMeas == null ? "—" : `${Math.round(pMeas)}%`}</b><span>Medição{meas.length ? ` · ${measDone} de ${lines.length} locais` : ""}</span></div>
        <div className="kpi"><b>{Math.round(pProd)}%</b><span>Produção · {fmtQty(prodDone)} de {fmtQty(qtyTot)}</span></div>
        <div className="kpi"><b>{Math.round(pAsm)}%</b><span>Montagem · {fmtQty(asmDone)} de {fmtQty(qtyTot)}</span></div>
      </div>

      <div className="sheet">
        <Panel id="medicao" className="sec-panel" title="Medição" sub={meas.length ? `${measDone} de ${lines.length} locais medidos` : undefined}>
          {meas.length ? meas.map((m) => {
            const ml = lines.filter((l) => l.measurementId === m.id);
            const floors = [...new Set(ml.map((l) => l.floor ?? ""))];
            const st = m.status === "LIBERADA" && ops.some((x) => x.o.measurementId === m.id) ? "PRODUCAO" : m.status;
            return (
              <div key={m.id}>
                <div className="pb" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <b>Medição {m.number}</b><StatusBadge color={MEAS_ST[st].color} label={MEAS_ST[st].label} />
                  <span style={{ marginLeft: "auto" }}><BtnLink small href={`/medicoes/${m.id}`} icon="ruler">Abrir medição</BtnLink></span>
                </div>
                <div className="tbl solo" style={{ border: 0, borderRadius: 0, maxHeight: "none" }}><table>
                  <thead><tr><th>Andar</th><th className="num">Locais</th><th className="num">Medidos</th><th>Andamento</th></tr></thead>
                  <tbody>{floors.map((f) => {
                    const fl = ml.filter((l) => (l.floor ?? "") === f);
                    const ok = fl.filter((l) => l.measured).length;
                    return <tr key={f || "-"}><td className="desc">{f || "Sem andar"}</td><td className="num">{fl.length}</td><td className="num">{ok}</td>
                      <td><div className="cell-prog" style={{ ["--c" as string]: "#E0601A" }}><div className="prog"><i style={{ width: `${pctOf(ok, fl.length)}%` }} /></div><span className="prog-t">{Math.round(pctOf(ok, fl.length))}%</span></div></td></tr>;
                  })}</tbody></table></div>
              </div>
            );
          }) : <div className="pb muted" style={{ fontSize: 13 }}>Esta obra não tem medição.</div>}
        </Panel>

        <Panel id="producao" className="sec-panel" title="Produção" sub={`${ops.length} ${ops.length === 1 ? "OP" : "OPs"}`}>
          {ops.length ? <div className="tbl solo" style={{ border: 0, borderRadius: 0, maxHeight: "none" }}><table>
            <thead><tr><th className="num">OP</th><th>Produto</th><th>Etapa</th><th>Necessidade</th><th>Produzido</th></tr></thead>
            <tbody>{ops.map(({ o, it, st, color }) => <ClickRow key={o.id} href={`/ops/${o.id}`}><td className="num"><b>{o.number}</b></td><td className="desc">{it.name}</td><td><StatusBadge color={color} label={st} /></td><td className="code">{fmtD(o.needDate)}</td>
              <td><div className="cell-prog"><div className="prog"><i style={{ width: `${pctOf(N(o.qtyProduced), N(o.qty))}%` }} /></div><span className="prog-t">{fmtQty(o.qtyProduced)} de {fmtQty(o.qty)} {it.unit}</span></div></td></ClickRow>)}</tbody></table></div>
            : <div className="pb muted" style={{ fontSize: 13 }}>Nenhuma OP ainda.</div>}
        </Panel>

        <Panel id="montagem" className="sec-panel" title="Montagem" sub={asms.length ? `${fmtQty(asmDone)} peças montadas` : undefined}>
          {d.block ? <div className="pb"><span className="badge warn-tag"><Icon name="ruler" size={13} /> Aguardando medição</span><p className="muted" style={{ fontSize: 13, margin: "8px 0 0" }}>{d.block}</p></div> : (
            s.edit && ops.some(({ o }) => N(o.qtyProduced) - asms.filter((a) => a.productionOrderId === o.id).reduce((x, a) => x + N(a.qty), 0) > 0) ? (
              <div className="pb" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <b style={{ fontSize: 13 }}>Pronto para enviar à montagem</b>
                {ops.map(({ o, it }) => {
                  const free = N(o.qtyProduced) - asms.filter((a) => a.productionOrderId === o.id).reduce((x, a) => x + N(a.qty), 0);
                  if (free <= 0) return null;
                  return <div key={o.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}><span style={{ fontSize: 13 }}>OP {o.number} · {it.name} · {fmtQty(free)} {it.unit}</span>
                    <AssemblyFromOp opId={o.id} free={free} unit={it.unit} partnerId={o.partnerId} place={place ?? o.work ?? ""} defaultName={o.work ? `${o.work} · ${it.name}` : it.name} team={team} due={o.needDate} /></div>;
                })}
              </div>
            ) : !asms.length ? <div className="pb muted" style={{ fontSize: 13 }}>Nada enviado para montagem. Quando houver produção apontada, envie por aqui.</div> : null
          )}
        </Panel>

        {asms.map((a) => {
          const al = d.locs.filter((l) => l.assemblyId === a.id);
          const ap = d.parts.filter((p) => p.p.assemblyId === a.id);
          const tot = ap.reduce((x, p) => x + N(p.p.qty), 0), done = ap.reduce((x, p) => x + Math.min(N(p.p.qtyDone), N(p.p.qty)), 0);
          const locName = (lid: string) => { const l = al.find((x) => x.id === lid); const p = l?.parentId ? al.find((x) => x.id === l.parentId) : null; return [p?.name, l?.name].filter(Boolean).join(" › "); };
          const shipParts = ap.map(({ p, i }) => ({ id: p.id, where: locName(p.locationId), label: i?.name ?? p.description ?? "—", unit: i?.unit ?? "", qty: N(p.qty), shipped: N(d.shipped.find((x) => x.p === p.id)?.q), done: N(p.qtyDone) }));
          const sh = d.ships.filter((x) => x.assemblyId === a.id);
          return (
            <section key={a.id} className="panel sec-panel">
              <h2 style={{ flexWrap: "wrap" }}>
                <Link href={`/montagens/${a.id}`} style={{ color: "inherit", textDecoration: "none" }}>Montagem {a.number}</Link>
                <span className="muted" style={{ fontWeight: 500 }}>· {a.name}</span>
                {a.completedAt ? <span className="badge ok">Concluída</span> : <span className="badge">{Math.round(pctOf(done, tot))}% montado</span>}
                <span style={{ marginLeft: "auto", display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {!a.completedAt && <BtnLink small href={`/apontar?tipo=MONTAGEM&alvo=${a.id}`} icon="check">Apontar</BtnLink>}
                  {s.edit && <ShipmentButton assemblyId={a.id} parts={shipParts} />}
                  {s.edit && !a.completedAt && done >= tot && tot > 0 && <ActionButton className="btn btn-sm btn-primary" action={concludeAssemblyAction.bind(null, a.id, true)}>Concluir</ActionButton>}
                  <BtnLink small href={`/montagens/${a.id}`}>Detalhes</BtnLink>
                </span>
              </h2>
              {sh.length > 0 && <div className="pb tl" style={{ paddingBottom: 0 }}>{sh.map((x) => (
                <span key={x.id} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}><Link className="badge" href={`/montagens/${a.id}/romaneio/${x.id}`}><Icon name="truck" size={12} /> Romaneio {x.number} · {fmtD(x.date)}</Link>{s.edit && <DeleteShipment id={x.id} number={x.number} />}</span>))}</div>}
              <div className="pb">
                <AssemblyTree assemblyId={a.id} canEdit={s.edit} stages={stages} team={team}
                  locs={al.map((l) => ({ id: l.id, parentId: l.parentId, name: l.name, type: l.type, stageId: l.stageId, installerId: l.installerId, helperId: l.helperId }))}
                  parts={ap.map(({ p, i }) => ({ id: p.id, locationId: p.locationId, itemId: p.itemId, label: i?.name ?? p.description ?? "—", code: i?.code ?? null, unit: i?.unit ?? "", qty: N(p.qty), done: N(p.qtyDone) }))} />
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
