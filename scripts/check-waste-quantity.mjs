// 現場ごとの廃材の数量（lib/wasteQuantity.ts）の検算。数字は架空。 node scripts/check-waste-quantity.mjs
import { registerHooks } from 'node:module'

// lib の中の「@/lib/…」の import を、このリポジトリの .ts として読む（Next.js の別名と同じ読み方）
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('@/') ? new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context),
})
const { summarizeWaste, unitKind, formatWeight, formatMaterial, formatTotals, materialName } = await import('../lib/wasteQuantity.ts')

let ng = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) ng++
  console.log(`${ok ? 'OK' : 'NG'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` （期待 ${JSON.stringify(want)}）`}`)
}
const w = (date, name, unit, site, quantity, amount = 0, entry_type = 'cost') =>
  ({ date, quantity, amount, waste_types: { name, unit, entry_type, disposal_sites: { name: site } } })

eq('単位 kg', unitKind('kg'), { kind: 'weight', toKg: 1 })
eq('単位 全角ｋｇ', unitKind('ｋｇ'), { kind: 'weight', toKg: 1 })
eq('単位 トン', unitKind('トン'), { kind: 'weight', toKg: 1000 })
eq('単位 t', unitKind('t'), { kind: 'weight', toKg: 1000 })
eq('単位 ㎥', unitKind('㎥'), { kind: 'volume' })
eq('単位 枚', unitKind('枚'), { kind: 'other', label: '枚' })

const entries = [
  w('2026-12-08', 'コンガラ', 'kg', '南備', 5500, 8250),
  w('2026-12-09', 'コンガラ', 'kg', '南備', 4240, 6360),
  w('2026-12-10', 'コンガラ', 'トン', '吉田建材', 1.55, 2325),
  w('2026-12-10', 'コンガラ', 'トン', '吉田建材', 3.51, 5265),
  w('2026-12-01', 'がれき', 'トン', '吉田建材', 0.1, 500),
  w('2026-12-03', 'がれき', 'トン', '吉田建材', 0.2, 1000),
  w('2026-11-25', 'がれき', 'kg', '吉田建材', 640, 3200),
  w('2026-12-04', '廃材', 'kg', 'タマタイ', 1010, 12120),
  w('2026-12-04', '廃材', '㎥', 'ベルジャパン', 4, 7200),
  w('2026-12-04', '廃材', '㎥', 'ベルジャパン', 3.5, 6300),
  w('2026-11-28', '畳', 'kg', '事業団', 1380, 34500),
  w('2026-11-29', '畳', '枚', 'タマタイ', 12, 6000),
  w('2026-12-05', '鉄くず', 'kg', 'スクラップ屋', 2000, 60000, 'revenue'),
  w('2026-12-06', '廃プラ ', 'kg', '日本クレスト', 60, 3000), // 名前のうしろの空白は同じ名前として扱う
  w('2026-12-07', '廃プラ', 'kg', '日本クレスト', 120, 6000),
]
const s = summarizeWaste(entries)
const by = name => s.materials.find(m => m.name.trim() === name && !m.revenue)
eq('コンガラ（kg とトンを足す）', by('コンガラ').weightKg, 14800)
eq('コンガラの書き方', formatMaterial(by('コンガラ')), '14.8t')
eq('コンガラの処分場', by('コンガラ').sites, ['南備', '吉田建材'])
eq('がれき（0.1＋0.2 トンがずれない）', by('がれき').weightKg, 940)
eq('がれきの書き方（1トン未満は kg）', formatMaterial(by('がれき')), '940kg')
eq('廃材（重さと㎥を分ける）', formatMaterial(by('廃材')), '1.01t＋7.5㎥')
eq('畳（枚はそのまま）', formatMaterial(by('畳')), '1.38t＋12枚')
eq('廃プラ（空白違いをまとめる）', [by('廃プラ').weightKg, by('廃プラ').count], [180, 2])
eq('買取は分ける', s.materials.filter(m => m.revenue).map(m => [m.name, m.weightKg]), [['鉄くず', 2000]])
eq('処分した重さの合計（買取は入れない）', s.weightKg, 14800 + 940 + 1010 + 1380 + 180)
eq('買取の重さ', s.revenueWeightKg, 2000)
eq('㎥の合計', s.volume, 7.5)
eq('合計の一行', formatTotals(s), '重さ 18.31t・体積 7.5㎥')
eq('並び（重い順、買取は最後）', s.materials.map(m => m.name.trim()), ['コンガラ', '畳', '廃材', 'がれき', '廃プラ', '鉄くず'])
eq('記録の数', s.count, entries.length)
eq('金額の合計（コンガラ）', by('コンガラ').amount, 22200)
eq('その日の分だけ', formatTotals(summarizeWaste(entries.filter(e => e.date === '2026-12-10'))), '重さ 5.06t')
eq('記録なし', [summarizeWaste([]).count, formatTotals(summarizeWaste([]))], [0, ''])
// がれき・瓦礫・ガレキは1つに数える（社長の依頼 2026-12-21）
eq('名前のまとめ', ['瓦礫', 'ガレキ', 'ｶﾞﾚｷ', ' 瓦礫 ', 'がれき', 'コンガラ', 'コンガラ２t'].map(materialName), ['がれき', 'がれき', 'がれき', 'がれき', 'がれき', 'コンガラ', 'コンガラ２t'])
// マニフェストの照合と同じ表（lib/wasteName.ts）なので、ハイプラも廃プラとして数える
eq('ハイプラは廃プラ', ['ハイプラ', 'ﾊｲﾌﾟﾗ', '廃プラ'].map(materialName), ['廃プラ', '廃プラ', '廃プラ'])
const g = summarizeWaste([
  w('2026-12-01', 'がれき', 'トン', '吉田建材', 3.38, 16900),
  w('2026-12-02', '瓦礫', 'kg', 'ヨシハラ', 5700, 11400),
  w('2026-12-03', 'ガレキ', 'トン', '佐藤砕石', 2, 6600),
  w('2026-12-04', 'がれき', 'kg', '南備', 500, 5000, 'revenue'), // 買取は分けたまま
])
eq('がれき・瓦礫・ガレキを足す', g.materials.map(m => [m.name, formatMaterial(m), m.count, m.sites, m.revenue]),
  [['がれき', '11.08t', 3, ['吉田建材', 'ヨシハラ', '佐藤砕石'], false], ['がれき', '500kg', 1, ['南備'], true]])
eq('がれきの金額', g.materials[0].amount, 34900)
eq('重さの書き方', [formatWeight(999.5), formatWeight(1000), formatWeight(61540), formatWeight(1234.5678)], ['999.5kg', '1t', '61.54t', '1.235t'])

console.log(ng ? `\nNG ${ng} 件` : '\nすべて合っています')
process.exit(ng ? 1 : 0)
