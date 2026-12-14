import type { Vehicle, VehicleCheckItem, VehicleCheck } from '@/lib/supabase'

// 車両・重機の始業点検（2026-12 社長の依頼）。項目は vehicle_check_items、記録は vehicle_checks。
// 車両の種類（トラック／重機）で項目を分ける。種類が未設定の車両には全部の項目を出す。
// 表が無い環境（supabase-schema-grease-vehicles.sql 未実行）では、画面に次にやることを出す。

export const VEHICLE_SQL_MESSAGE = '車両の点検の準備がまだです。Supabaseで supabase-schema-grease-vehicles.sql を実行してください。'

export const KIND_LABEL: Record<'truck' | 'machine', string> = { truck: 'トラック', machine: '重機' }
export const TARGET_LABEL: Record<VehicleCheckItem['target'], string> = { all: '全部の車両', truck: 'トラックだけ', machine: '重機だけ' }

export const vehicleName = (v: Pick<Vehicle, 'name' | 'category'>) => `${v.name}（${v.category === 'owned' ? '自社' : 'リース'}）`

export function itemsFor(vehicle: Pick<Vehicle, 'kind'>, items: VehicleCheckItem[]) {
  return items
    .filter(i => i.active && (i.target === 'all' || !vehicle.kind || i.target === vehicle.kind))
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
}

export const badItems = (c: Pick<VehicleCheck, 'results'>) => (Array.isArray(c.results) ? c.results.filter(r => !r.ok) : [])

export function timeLabel(iso: string) {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(d)
}

export function dateLabel(date: string) {
  const [y, m, d] = date.split('-').map(Number)
  return `${m}/${d}（${'日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`
}
