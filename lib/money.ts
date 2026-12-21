// 単価×数量の金額（円、四捨五入）。
// そのまま Math.round(単価 * 数量) にすると、小数の誤差で 10.7L × 165円 = 1765.4999… → 1765円 のように1円ずれる
// （正しくは 1765.5 → 1766円）。12けたで丸めてから四捨五入する。
export function yenOf(unitPrice: number | string | null | undefined, quantity: number | string | null | undefined): number {
  const p = Number(unitPrice), q = Number(quantity)
  if (!Number.isFinite(p) || !Number.isFinite(q)) return 0
  return Math.round(Number((p * q).toPrecision(12)))
}
