/**
 * Endereço da obra (/producao/obras/<chave>): pelo pedido de venda (p-), pela medição sem pedido (m-)
 * ou pela OP avulsa (o-).
 */
export function workKey(x: { salesOrderId?: string | null; measurementId?: string | null; id?: string }): string {
  return x.salesOrderId ? `p-${x.salesOrderId}` : x.measurementId ? `m-${x.measurementId}` : `o-${x.id}`;
}
