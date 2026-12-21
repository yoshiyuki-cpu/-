// 現場ごとの廃材の数量の計算（2026-12 社長の依頼「各現場ごとに廃材の数量が計算されるように」）。
// 廃材の種類は処分場ごとに登録してあるので、同じ「コンガラ」でも南備は kg、吉田建材はトン、のように単位が違う。
// ここでは同じ名前の廃材を1つにまとめ、kg とトンはトンにそろえて足す（㎥・枚・台は、それぞれの単位のまま足す）。
// 買取（entry_type = revenue：鉄くずなどのスクラップ）は、処分した量とは分けて数える。
// 画面に依存しない計算だけを置く（scripts/check-waste-quantity.mjs で検算する）。
import { canonicalWasteName, WASTE_NAME_VARIANTS } from '@/lib/wasteName'

export type WasteQtyEntry = {
  date: string
  quantity: number | string | null
  amount?: number | string | null
  waste_types?: {
    name?: string | null
    unit?: string | null
    entry_type?: string | null
    disposal_sites?: { name?: string | null } | null
  } | null
}

type UnitKind = { kind: 'weight'; toKg: number } | { kind: 'volume' } | { kind: 'other'; label: string }

// 単位の読み方。全角・半角の違い（ｋｇ・㎥）は NFKC でそろえる（㎥ は m3 になる）
export function unitKind(unit: string | null | undefined): UnitKind {
  const raw = (unit ?? '').trim()
  const u = raw.normalize('NFKC').replace(/\s+/g, '').toLowerCase()
  if (u === 'kg' || u === 'キロ' || u === 'キログラム') return { kind: 'weight', toKg: 1 }
  if (u === 't' || u === 'トン' || u === 'ton' || u === 'tonne') return { kind: 'weight', toKg: 1000 }
  if (u === 'm3' || u === '立米' || u === 'りゅうべ' || u === 'リューベ' || u === '立方メートル') return { kind: 'volume' }
  return { kind: 'other', label: raw || '単位なし' }
}

export type MaterialTotal = {
  name: string
  revenue: boolean          // 買取（スクラップ）
  weightKg: number          // kg とトンの合計（kg）
  volume: number            // ㎥ の合計
  others: { unit: string; qty: number }[]  // 枚・台など
  count: number             // 記録の数（運んだ回数）
  amount: number            // 金額の合計（円）
  sites: string[]           // 持っていった処分場
}

export type WasteQtySummary = {
  materials: MaterialTotal[]
  weightKg: number          // 処分した重さの合計（買取は入れない）
  volume: number            // 処分した㎥の合計（買取は入れない）
  revenueWeightKg: number   // 買取（スクラップ）の重さの合計
  count: number
}

// 小数の足し算で 0.1 + 0.2 = 0.30000000000000004 のようにずれないよう、1g（0.001）で丸めながら足す
const add = (a: number, b: number) => Math.round((a + b) * 1000) / 1000
const nameKey = (name: string) => name.normalize('NFKC').replace(/\s+/g, '')

// 書き方が違うだけの同じ廃材。左の名前は右の名前として数える（社長の依頼 2026-12-21「がれきと瓦礫をまとめて」）。
// 表は lib/wasteName.ts にあり、マニフェスト・出面の照合と同じ読み替えを使う（瓦礫・ガレキ → がれき、ハイプラ → 廃プラ）。
// 処分場の種類の登録はそのまま（処分場ごとの数量・金額は、登録の名前のまま出す）
export const SAME_MATERIAL: Record<string, string> = WASTE_NAME_VARIANTS
// まとめた後の名前（全角・半角や空白の違いもそろえる）。表に無い名前は、元の書き方のまま出す
export const materialName = (name: string) => {
  const c = canonicalWasteName(name)
  return c !== nameKey(name) ? c : name
}

export function summarizeWaste(entries: WasteQtyEntry[]): WasteQtySummary {
  const map = new Map<string, MaterialTotal>()
  let weightKg = 0, volume = 0, revenueWeightKg = 0, count = 0
  for (const e of entries) {
    const q = Number(e.quantity)
    if (!Number.isFinite(q)) continue
    const t = e.waste_types ?? {}
    const name = materialName((t.name ?? '').trim() || '種類不明')
    const revenue = t.entry_type === 'revenue'
    const key = `${revenue ? 'r' : 'c'}|${nameKey(name)}`
    let m = map.get(key)
    if (!m) {
      m = { name, revenue, weightKg: 0, volume: 0, others: [], count: 0, amount: 0, sites: [] }
      map.set(key, m)
    }
    const k = unitKind(t.unit)
    if (k.kind === 'weight') {
      const kg = q * k.toKg
      m.weightKg = add(m.weightKg, kg)
      if (revenue) revenueWeightKg = add(revenueWeightKg, kg)
      else weightKg = add(weightKg, kg)
    } else if (k.kind === 'volume') {
      m.volume = add(m.volume, q)
      if (!revenue) volume = add(volume, q)
    } else {
      const o = m.others.find(x => x.unit === k.label)
      if (o) o.qty = add(o.qty, q)
      else m.others.push({ unit: k.label, qty: q })
    }
    m.count++
    count++
    const amount = Number(e.amount)
    if (Number.isFinite(amount)) m.amount += amount
    const site = (t.disposal_sites?.name ?? '').trim()
    if (site && !m.sites.includes(site)) m.sites.push(site)
  }
  const materials = [...map.values()].sort((a, b) =>
    Number(a.revenue) - Number(b.revenue) || b.weightKg - a.weightKg || b.volume - a.volume || b.count - a.count || a.name.localeCompare(b.name, 'ja'))
  return { materials, weightKg, volume, revenueWeightKg, count }
}

const num = (n: number, digits: number) => n.toLocaleString('ja-JP', { maximumFractionDigits: digits })

// 重さの書き方。1トン以上はトン（小数3けた＝1kg単位まで。処分場の伝票と照らし合わせられるように）、それ未満は kg
export function formatWeight(kg: number) {
  return kg >= 1000 ? `${num(kg / 1000, 3)}t` : `${num(kg, 1)}kg`
}

// 1つの廃材の量を「8.77t＋21.5㎥」のように書く
export function formatMaterial(m: Pick<MaterialTotal, 'weightKg' | 'volume' | 'others'>) {
  const parts: string[] = []
  if (m.weightKg > 0) parts.push(formatWeight(m.weightKg))
  if (m.volume > 0) parts.push(`${num(m.volume, 2)}㎥`)
  for (const o of m.others) if (o.qty > 0) parts.push(`${num(o.qty, 2)}${o.unit}`)
  return parts.join('＋') || '0'
}

// 合計の一行（「重さ 61.54t・体積 21.5㎥」）。どちらも無いときは空
export function formatTotals(s: Pick<WasteQtySummary, 'weightKg' | 'volume'>) {
  const parts: string[] = []
  if (s.weightKg > 0) parts.push(`重さ ${formatWeight(s.weightKg)}`)
  if (s.volume > 0) parts.push(`体積 ${num(s.volume, 2)}㎥`)
  return parts.join('・')
}
