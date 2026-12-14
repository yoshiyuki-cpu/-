// 車両の点検（lib/vehicleCheck.ts）と、SQL の種類の振り分け（supabase-schema-grease-vehicles.sql）の検算。架空のデータ。
// node scripts/check-vehicle.mjs
import { itemsFor, badItems, dateLabel } from '../lib/vehicleCheck.ts'

let ng = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) ng++
  console.log(`${ok ? 'OK' : 'NG'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` （期待 ${JSON.stringify(want)}）`}`)
}

const items = [
  { id: 1, label: 'オイル', target: 'all', sort_order: 10, active: true },
  { id: 2, label: 'タイヤ', target: 'truck', sort_order: 20, active: true },
  { id: 3, label: '作動油', target: 'machine', sort_order: 30, active: true },
  { id: 4, label: '外した項目', target: 'all', sort_order: 5, active: false },
  { id: 5, label: '順番が先', target: 'all', sort_order: 1, active: true },
]
eq('トラック', itemsFor({ kind: 'truck' }, items).map(i => i.id), [5, 1, 2])
eq('重機', itemsFor({ kind: 'machine' }, items).map(i => i.id), [5, 1, 3])
eq('種類が未設定は全部', itemsFor({ kind: null }, items).map(i => i.id), [5, 1, 2, 3])
eq('異常の項目', badItems({ results: [{ item_id: 1, label: 'オイル', ok: true }, { item_id: 3, label: '作動油', ok: false }] }).map(r => r.label), ['作動油'])
eq('壊れた記録でも落ちない', badItems({ results: null }), [])
eq('日付', dateLabel('2026-12-16'), '12/16（水）')

// SQL の振り分け（Postgres の ~* と同じ意味の正規表現）。今の車両名で確かめる
const machine = n => /^\s*pc/i.test(n)
const truck = n => /^\s*[0-9.]+\s*(t|トン)\s*$/i.test(n)
const kind = n => (machine(n) ? 'machine' : truck(n) ? 'truck' : null)
eq('車両名の振り分け', ['2t', '4t', '3t', 'PC35', 'pc20', 'PC138', '2.5t', 'ユニック', '4トン'].map(kind),
  ['truck', 'truck', 'truck', 'machine', 'machine', 'machine', 'truck', null, 'truck'])

console.log(ng ? `\nNG ${ng} 件` : '\nすべて OK')
process.exit(ng ? 1 : 0)
