import "server-only";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import * as E from "@/db/erp";
import type { Tx } from "@/lib/db";
import { nextNumber, RuleError } from "./common";

const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Copia a estrutura do item para a OP, já multiplicada pela quantidade e com a perda. */
export async function copyBom(tx: Tx, tenantId: string, opId: string, itemId: string, qty: number) {
  const bom = await tx.select().from(E.itemBom).where(eq(E.itemBom.itemId, itemId)).orderBy(asc(E.itemBom.position));
  if (bom.length) await tx.insert(E.productionOrderComponents).values(bom.map((b, i) => ({
    tenantId, productionOrderId: opId, itemId: b.componentId, qtyRequired: String(r4(Number(b.qty) * qty * (1 + Number(b.lossPct) / 100))), supply: b.supply, fromBom: true, position: i,
  })));
  return bom.length;
}

export async function firstStage(tx: Tx) {
  const [st] = await tx.select().from(E.productionStages).where(ne(E.productionStages.kind, "cancelada")).orderBy(sql`case when ${E.productionStages.kind} = 'aberta' then 0 else 1 end`, asc(E.productionStages.position)).limit(1);
  if (!st) throw new RuleError("Cadastre as etapas das OPs em Produção › Configurações.");
  return st;
}

/** Atualiza a situação de produção do pedido de venda conforme as OPs dele. */
export async function syncOrderProduction(tx: Tx, salesOrderId: string | null) {
  if (!salesOrderId) return;
  const ops = await tx.select({ kind: E.productionStages.kind }).from(E.productionOrders).innerJoin(E.productionStages, eq(E.productionStages.id, E.productionOrders.stageId)).where(eq(E.productionOrders.salesOrderId, salesOrderId));
  const live = ops.filter((o) => o.kind !== "cancelada");
  const st = !live.length ? (ops.length ? "NAO_NECESSITA" : "PENDENTE") : live.every((o) => o.kind === "finalizada") ? "PRODUZIDO" : "EM_PRODUCAO";
  await tx.update(E.salesOrders).set({ productionStatus: st }).where(and(eq(E.salesOrders.id, salesOrderId), ne(E.salesOrders.status, "CANCELADO")));
}


// ------------------------------------------------------------------------------------
// Campos personalizados da medição e da OP
// ------------------------------------------------------------------------------------
const normL = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Campos ativos de uma entidade (measurement, production_order…). */
export async function fieldsOf(tx: Tx, entity: string) {
  return tx.select().from(E.customFields).where(and(eq(E.customFields.entity, entity), eq(E.customFields.active, true))).orderBy(asc(E.customFields.position));
}

/** Mantém só os campos que existem; com check, confere os obrigatórios. */
export async function cleanCustom(tx: Tx, entity: string, custom: Record<string, string>, check: boolean, what = "") {
  const cf = await fieldsOf(tx, entity);
  const miss = check && cf.find((f) => f.required && !(custom[f.id] ?? "").trim());
  if (miss) throw new RuleError(`Preencha o campo “${miss.label}”${what ? " " + what : ""}.`);
  return Object.fromEntries(cf.filter((f) => custom[f.id] != null && String(custom[f.id]).trim() !== "").map((f) => [f.id, String(custom[f.id]).trim()]));
}

/** Copia os valores da medição para os campos da OP com o mesmo nome (ex.: Tipo, Pintura, Linha). */
export async function measureToOpMapper(tx: Tx) {
  const [mf, of] = await Promise.all([fieldsOf(tx, "measurement"), fieldsOf(tx, "production_order")]);
  const pairs = mf.map((m) => [m.id, of.find((o) => normL(o.label) === normL(m.label))?.id] as const).filter((x): x is readonly [string, string] => !!x[1]);
  return (c: Record<string, string>) => Object.fromEntries(pairs.filter(([m]) => c[m]).map(([m, o]) => [o, c[m]]));
}

/** Campo de peso da medição (o primeiro cujo nome começa com “Peso”), em kg por unidade. */
export async function weightFieldId(tx: Tx): Promise<string | null> {
  const mf = await fieldsOf(tx, "measurement");
  return mf.find((f) => normL(f.label).startsWith("peso"))?.id ?? null;
}

const toNum = (v: unknown) => { const s = String(v ?? "").trim(); if (!s) return 0; const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s); return Number.isFinite(n) ? n : 0; };

/**
 * Peso por unidade de cada OP: média ponderada do peso das linhas da medição ligadas à OP;
 * sem medição, o peso líquido (ou bruto) do cadastro do item.
 */
export async function opUnitWeights(tx: Tx): Promise<Map<string, number>> {
  const wf = await weightFieldId(tx);
  const out = new Map<string, number>();
  const ops = await tx.select({ id: E.productionOrders.id, w: sql<string | null>`coalesce(${E.items.netWeight}, ${E.items.grossWeight})::text` })
    .from(E.productionOrders).innerJoin(E.items, eq(E.items.id, E.productionOrders.itemId));
  for (const o of ops) out.set(o.id, toNum(o.w));
  if (wf) {
    const lines = await tx.select({ op: E.measurementItems.productionOrderId, q: E.measurementItems.qty, c: E.measurementItems.custom }).from(E.measurementItems).where(sql`${E.measurementItems.productionOrderId} is not null`);
    const acc = new Map<string, { q: number; w: number }>();
    for (const l of lines) { const a = acc.get(l.op!) ?? { q: 0, w: 0 }; a.q += Number(l.q); a.w += Number(l.q) * toNum(l.c[wf]); acc.set(l.op!, a); }
    for (const [op, a] of acc) if (a.w > 0 && a.q > 0) out.set(op, a.w / a.q);
  }
  return out;
}
export { toNum as customNum };

/**
 * Pedido com montagem: ao aprovar, abre a medição da obra (com os itens do pedido para o medidor distribuir pelos locais).
 * Se o pedido deixa de estar aprovado ou deixa de ter montagem, a medição aberta sem OP é apagada.
 */
export async function syncOrderMeasurement(tx: Tx, tenantId: string, orderId: string) {
  const [so] = await tx.select().from(E.salesOrders).where(eq(E.salesOrders.id, orderId)).limit(1);
  if (!so) return;
  const ms = await tx.select({ id: E.measurements.id, status: E.measurements.status,
    ops: sql<number>`(select count(*)::int from production_orders o where o.measurement_id = "measurements"."id")` })
    .from(E.measurements).where(eq(E.measurements.salesOrderId, orderId));
  const want = so.hasAssembly && so.status === "APROVADO";
  if (!want) {
    if (so.status === "FATURADO") return;
    for (const m of ms) if (!m.ops && m.status !== "CANCELADA") await tx.delete(E.measurements).where(eq(E.measurements.id, m.id));
    return;
  }
  if (ms.some((m) => m.status !== "CANCELADA")) return;
  const [cli] = await tx.select({ n: sql<string>`coalesce(${E.partners.tradeName}, ${E.partners.name})` }).from(E.partners).where(eq(E.partners.id, so.partnerId));
  const place = so.deliveryPlace && so.deliveryPlace !== "Montagem no cliente" ? so.deliveryPlace : null;
  const [{ m: max }] = await tx.select({ m: sql<number>`coalesce(max(${E.measurements.number}), 0)::int` }).from(E.measurements);
  const r = await tx.execute<{ value: number }>(sql`
    insert into sequences (tenant_id, key, value) values (${tenantId}, 'measurement', ${max + 1})
    on conflict (tenant_id, key) do update set value = greatest(sequences.value, ${max}) + 1 returning value`);
  const [m] = await tx.insert(E.measurements).values({ tenantId, number: Number(r.rows[0].value), partnerId: so.partnerId, salesOrderId: so.id, work: place ?? `${cli?.n ?? "Cliente"} · pedido ${so.number}`,
    date: so.approvedAt ?? so.issueDate, dueDate: so.deliveryDate, status: "MEDINDO", notes: `Aberta pelo pedido ${so.number} (tem montagem).` }).returning({ id: E.measurements.id });
  const items = await tx.select().from(E.salesOrderItems).where(eq(E.salesOrderItems.orderId, so.id)).orderBy(asc(E.salesOrderItems.position));
  if (items.length) await tx.insert(E.measurementItems).values(items.map((i, k) => ({ tenantId, measurementId: m.id, location: "A definir", itemId: i.itemId, qty: i.qty, notes: i.notes, position: k })));
}

// ------------------------------------------------------------------------------------
// Pedido de venda → OPs (não há fila de decisão: pedido aprovado já entra em Ordens de produção)
// ------------------------------------------------------------------------------------
const GENERIC_PLACES = ["Montagem no cliente", "Retirada na fábrica", "Entrega no cliente", "Retira na fábrica"];

/**
 * Cria as OPs dos itens fabricados de um pedido aprovado que ainda não têm OP (uma por item).
 * A fabricação pode começar sem a medição; a montagem é que depende dela.
 */
export async function autoOpsForOrder(tx: Tx, tenantId: string, orderId: string): Promise<number[]> {
  const [so] = await tx.select().from(E.salesOrders).where(eq(E.salesOrders.id, orderId)).limit(1);
  if (!so || so.status !== "APROVADO") return [];
  const lines = await tx.select({ itemId: E.salesOrderItems.itemId, q: E.salesOrderItems.qty, type: E.items.type }).from(E.salesOrderItems)
    .innerJoin(E.items, eq(E.items.id, E.salesOrderItems.itemId)).where(eq(E.salesOrderItems.orderId, orderId)).orderBy(asc(E.salesOrderItems.position));
  const need = new Map<string, number>();
  for (const l of lines) if (l.type === "PRODUTO_ACABADO" || l.type === "SEMIACABADO") need.set(l.itemId, (need.get(l.itemId) ?? 0) + Number(l.q));
  const have = await tx.select({ itemId: E.productionOrders.itemId }).from(E.productionOrders).where(eq(E.productionOrders.salesOrderId, orderId));
  for (const h of have) need.delete(h.itemId);
  const out: number[] = [];
  if (need.size) {
    const st = await firstStage(tx);
    const [m] = await tx.select({ work: E.measurements.work }).from(E.measurements).where(and(eq(E.measurements.salesOrderId, orderId), ne(E.measurements.status, "CANCELADA"))).limit(1);
    const place = so.deliveryPlace && !GENERIC_PLACES.includes(so.deliveryPlace) ? so.deliveryPlace : null;
    for (const [itemId, qty] of need) {
      const number = await nextNumber(tx, tenantId, "production_order", E.productionOrders, E.productionOrders.number);
      const [op] = await tx.insert(E.productionOrders).values({ tenantId, number, itemId, qty: String(qty), salesOrderId: so.id, partnerId: so.partnerId, stageId: st.id, startDate: so.approvedAt ?? so.issueDate,
        needDate: so.deliveryDate, notes: so.internalNotes, work: place ?? m?.work ?? null }).returning({ id: E.productionOrders.id });
      await copyBom(tx, tenantId, op.id, itemId, qty);
      out.push(number);
    }
  }
  if (out.length || have.length) await syncOrderProduction(tx, orderId);
  else await tx.update(E.salesOrders).set({ productionStatus: "NAO_NECESSITA" }).where(eq(E.salesOrders.id, orderId));
  return out;
}

/**
 * Pedido voltando para proposta ou cancelado: apaga as OPs que ainda não foram mexidas.
 * Devolve quantas OPs continuam (com produção, retirada, horas ou montagem).
 */
export async function removeUntouchedOps(tx: Tx, orderId: string): Promise<number> {
  const ops = await tx.select({ id: E.productionOrders.id, kind: E.productionStages.kind, produced: E.productionOrders.qtyProduced,
    used: sql<boolean>`(exists (select 1 from stock_movements x where x.production_order_id = "production_orders"."id")
      or exists (select 1 from time_entries x where x.production_order_id = "production_orders"."id")
      or exists (select 1 from production_reports x where x.production_order_id = "production_orders"."id")
      or exists (select 1 from assemblies x where x.production_order_id = "production_orders"."id")
      or exists (select 1 from production_order_components x where x.production_order_id = "production_orders"."id" and x.qty_done > 0))` })
    .from(E.productionOrders).innerJoin(E.productionStages, eq(E.productionStages.id, E.productionOrders.stageId)).where(eq(E.productionOrders.salesOrderId, orderId));
  let left = 0;
  for (const o of ops) {
    if (o.used || Number(o.produced) > 0 || o.kind === "andamento" || o.kind === "finalizada") { left++; continue; }
    await tx.update(E.measurementItems).set({ productionOrderId: null }).where(eq(E.measurementItems.productionOrderId, o.id));
    await tx.delete(E.productionOrders).where(eq(E.productionOrders.id, o.id));
  }
  return left;
}

/**
 * Liga os locais medidos às OPs que o pedido já tem (a fabricação pode ter começado antes da medição).
 * O que sobrar sem OP é gerado pelo botão “Gerar OPs” da medição.
 */
export async function linkMeasurementToOps(tx: Tx, measurementId: string) {
  const [m] = await tx.select().from(E.measurements).where(eq(E.measurements.id, measurementId)).limit(1);
  if (!m?.salesOrderId || m.status === "CANCELADA") return;
  const lines = await tx.select().from(E.measurementItems).where(eq(E.measurementItems.measurementId, m.id)).orderBy(asc(E.measurementItems.position));
  const ops = await tx.select({ o: E.productionOrders }).from(E.productionOrders).innerJoin(E.productionStages, eq(E.productionStages.id, E.productionOrders.stageId))
    .where(and(eq(E.productionOrders.salesOrderId, m.salesOrderId), ne(E.productionStages.kind, "cancelada"))).orderBy(asc(E.productionOrders.number));
  if (!ops.length) return;
  const used = new Map<string, number>();
  for (const l of lines) if (l.productionOrderId) used.set(l.productionOrderId, (used.get(l.productionOrderId) ?? 0) + Number(l.qty));
  const added = new Map<string, Record<string, string>[]>();
  for (const l of lines) {
    if (l.productionOrderId || !l.itemId) continue;
    const hit = ops.find(({ o }) => o.itemId === l.itemId && (!o.measurementId || o.measurementId === m.id) && Number(o.qty) - (used.get(o.id) ?? 0) >= Number(l.qty) - 1e-9);
    if (!hit) continue;
    used.set(hit.o.id, (used.get(hit.o.id) ?? 0) + Number(l.qty));
    added.set(hit.o.id, [...(added.get(hit.o.id) ?? []), l.custom]);
    await tx.update(E.measurementItems).set({ productionOrderId: hit.o.id }).where(eq(E.measurementItems.id, l.id));
  }
  if (!added.size) return;
  const map = await measureToOpMapper(tx);
  for (const [opId, customs] of added) {
    const o = ops.find((x) => x.o.id === opId)!.o;
    // só o que é igual em todos os locais da OP (ex.: mesma pintura) vai para os campos dela
    const mapped = customs.map(map);
    const common = Object.fromEntries(Object.entries(mapped[0] ?? {}).filter(([k, v]) => mapped.every((c) => c[k] === v)));
    await tx.update(E.productionOrders).set({ measurementId: m.id, work: o.work ?? m.work, custom: { ...common, ...o.custom } }).where(eq(E.productionOrders.id, opId));
  }
}

/** A montagem só começa depois da medição liberada (pedidos com montagem). Devolve o motivo do bloqueio ou null. */
export async function measurementBlock(tx: Tx, op: { salesOrderId: string | null; measurementId: string | null }): Promise<string | null> {
  const [so] = op.salesOrderId ? await tx.select({ asm: E.salesOrders.hasAssembly }).from(E.salesOrders).where(eq(E.salesOrders.id, op.salesOrderId)) : [];
  const ms = so?.asm
    ? await tx.select().from(E.measurements).where(and(eq(E.measurements.salesOrderId, op.salesOrderId!), ne(E.measurements.status, "CANCELADA")))
    : op.measurementId ? await tx.select().from(E.measurements).where(eq(E.measurements.id, op.measurementId)) : [];
  if (!so?.asm && !ms.length) return null;
  // obra que já está em montagem (de antes desta regra) não é travada
  if (op.salesOrderId) {
    const [{ c }] = await tx.select({ c: sql<number>`count(*)::int` }).from(E.assemblies).innerJoin(E.productionOrders, eq(E.productionOrders.id, E.assemblies.productionOrderId)).where(eq(E.productionOrders.salesOrderId, op.salesOrderId));
    if (c) return null;
  }
  if (ms.some((x) => x.status === "LIBERADA")) return null;
  return ms.length ? `A montagem só começa depois da medição. Meça os locais e libere a medição ${ms[0].number}.` : "A montagem só começa depois da medição. Crie a medição deste pedido e libere.";
}
