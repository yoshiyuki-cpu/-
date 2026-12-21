// 金額の丸め（lib/money.ts）の検算。 node scripts/check-money.mjs
import { yenOf } from '../lib/money.ts'

let ng = 0
const eq = (name, got, want) => {
  const ok = got === want
  if (!ok) ng++
  console.log(`${ok ? 'OK' : 'NG'} ${name}: ${got}${ok ? '' : ` （期待 ${want}）`}`)
}
eq('燃料 10.7L×165円', yenOf(165, 10.7), 1766)
eq('廃材 13,500円/t×0.071t', yenOf(13500, 0.071), 959)
eq('廃材 9,500円/t×0.043t', yenOf(9500, 0.043), 409)
eq('コンガラ 1.5円/kg×5500kg', yenOf(1.5, 5500), 8250)
eq('人工 16,500×1', yenOf(16500, 1), 16500)
eq('半日 8,250×1', yenOf(8250, 1), 8250)
eq('文字の数字', yenOf('165', '10.7'), 1766)
eq('0.5円は切り上げ', yenOf(1, 0.5), 1)
eq('0.4999円は切り捨て', yenOf(1, 0.4999), 0)
eq('空欄は0円', yenOf('', 3), 0)
eq('数字でないものは0円', yenOf('abc', 3), 0)
eq('null は0円', yenOf(null, 3), 0)
console.log(ng ? `\nNG ${ng} 件` : '\nすべて合っています')
process.exit(ng ? 1 : 0)
