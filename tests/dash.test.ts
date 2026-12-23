import { describe, expect, it } from "vitest";
import { byMonth, cumulative, period, shiftMonth, variation } from "../src/lib/dash";

describe("dashboards: comparação mês a mês", () => {
  it("vira o ano", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
  it("mês corrente compara só os mesmos dias do anterior", () => {
    const p = period(undefined, "2026-03-30");
    expect([p.m, p.prev, p.parcial, p.dia, p.prevDia]).toEqual(["2026-03", "2026-02", true, 30, 28]);
    expect(p.inPrev("2026-02-28")).toBe(true);
    expect(period(undefined, "2026-10-10").inPrev("2026-09-11")).toBe(false);
  });
  it("mês fechado compara os meses inteiros", () => {
    const p = period("2026-02", "2026-10-10");
    expect([p.parcial, p.dia, p.prevDia]).toEqual([false, 28, 31]);
    expect(p.months).toHaveLength(12);
    expect(p.months.at(-1)).toBe("2026-02");
  });
  it("ignora mês futuro ou inválido", () => {
    expect(period("2027-01", "2026-10-10").m).toBe("2026-10");
    expect(period("abc", "2026-10-10").m).toBe("2026-10");
  });
  it("agrupa por mês e acumula por dia", () => {
    const r = [{ d: "2026-09-02", v: 10 }, { d: "2026-10-01", v: 1 }, { d: "2026-10-03", v: 2 }];
    expect(byMonth(r, ["2026-09", "2026-10"], (x) => x.d, (x) => x.v)).toEqual([10, 3]);
    expect(cumulative(r, "2026-10", 4, (x) => x.d, (x) => x.v)).toEqual([1, 1, 3, 3]);
  });
  it("sem base não há variação", () => {
    expect(variation(10, 0)).toBeNull();
    expect(variation(120, 100)).toBe(20);
  });
});
