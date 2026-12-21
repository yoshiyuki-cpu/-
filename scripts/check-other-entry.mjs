// 回送費の見分け方と集計の区分（lib/otherEntry.ts）の検算。 node scripts/check-other-entry.mjs
import { isMobilizationFee, costTypeOf } from '../lib/otherEntry.ts'

let ng = 0
const eq = (name, got, want) => {
  const ok = got === want
  if (!ok) ng++
  console.log(`${ok ? 'OK' : 'NG'} ${name}: ${got}${ok ? '' : ` （期待 ${want}）`}`)
}
// 回送費タブ（経費・メモ「回送費」「回送費：…」）
eq('回送費タブ（メモなし）', costTypeOf({ entry_type: 'expense', note: '回送費' }), 'expense')
eq('回送費タブ（メモあり）は回送費', isMobilizationFee({ entry_type: 'expense', note: '回送費：ユンボ搬入' }), true)
// 車両代タブの初回の回送費：今日からは経費、以前の分は車両代で入っている → どちらも経費に数える
eq('新しい初回の回送費', costTypeOf({ entry_type: 'expense', note: '回送費' }), 'expense')
eq('以前の車両代の回送費は経費に数える', costTypeOf({ entry_type: 'lease', note: '回送費' }), 'expense')
eq('以前の車両代の回送費は回送費', isMobilizationFee({ entry_type: 'lease', note: '回送費' }), true)
// 回送費ではないもの
eq('ふつうの車両代', costTypeOf({ entry_type: 'lease', note: null }), 'lease')
eq('半日の車両代', costTypeOf({ entry_type: 'lease', note: '半日' }), 'lease')
eq('ふつうの経費', costTypeOf({ entry_type: 'expense', note: '足場代' }), 'expense')
eq('経費のメモの途中に「回送費」は回送費ではない', isMobilizationFee({ entry_type: 'expense', note: 'トラック回送費込み' }), false)
eq('燃料代は燃料代', costTypeOf({ entry_type: 'fuel', note: '回送費' }), 'fuel')
eq('人工は回送費にしない', isMobilizationFee({ entry_type: 'labor', note: '回送費' }), false)
console.log(ng ? `\nNG ${ng} 件` : '\nすべて合っています')
process.exit(ng ? 1 : 0)
