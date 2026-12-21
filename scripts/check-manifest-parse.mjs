// マニフェストの読み取りを検算する。 node scripts/check-manifest-parse.mjs
// 書き込みの形は社長に見せてもらった実物に合わせ、現場・処分場の名前は架空にしてある。
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// lib の中の「@/lib/…」の import を、このリポジトリの .ts として読む（Next.js の別名と同じ読み方）
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('@/') ? new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context),
})
const { parseManifestText, matchManifest, matchProjects, looksLikeManifest } = await import('../lib/manifestParse.ts')

const today = '2026-11-10'
const p = t => parseManifestText(t, today)

// 量がトン
let m = p('11月9日　西山　2トン\n処分A　畳\n0.71t')
assert.deepEqual(m, { date: '2026-11-09', siteText: '西山', truck: '2トン', disposalText: '処分A', typeText: '畳', quantity: 0.71, unit: 't', amount: null, note: null })
// 量が kg・曜日つき・全角スペース
m = p('11月9日(月)　東川西山　4トン\n処分B　廃材\n2560kg')
assert.equal(m.date, '2026-11-09'); assert.equal(m.siteText, '東川西山'); assert.equal(m.quantity, 2560); assert.equal(m.unit, 'kg')
// 金額だけ・備考
m = p('11月9日　西山　2トン\n処分C　コンガラ\n8000円　現金払い')
assert.equal(m.amount, 8000); assert.equal(m.quantity, null); assert.equal(m.note, '現金払い')
// 全角数字・スラッシュの日付・カンマ
m = p('１１/９　西山　４トン\n処分B　廃材\n3,880kg')
assert.equal(m.date, '2026-11-09'); assert.equal(m.quantity, 3880); assert.equal(m.truck, '4トン')
// 年をまたぐ（今日より8日以上先の日付は去年）
assert.equal(p('12月28日　西山　2トン\n処分A　畳\n1t').date, '2025-12-28')
assert.equal(parseManifestText('12月28日　西山　2トン\n処分A　畳\n1t', '2027-01-03').date, '2026-12-28')
// 1週間先までは今年のまま（12/15 に 12/16 と書いても去年にしない）
assert.equal(parseManifestText('12月16日　西山　2トン\n処分A　畳\n1t', '2026-12-15').date, '2026-12-16')
assert.equal(p('11月17日　西山　2トン\n処分A　畳\n1t').date, '2026-11-17')   // ちょうど7日先
assert.equal(p('11月18日　西山　2トン\n処分A　畳\n1t').date, '2025-11-18')   // 8日先
// 「1万2000円」「3万円」
assert.equal(p('11月9日　西山　2トン\n処分C　コンガラ\n1万2000円').amount, 12000)
assert.equal(p('11月9日　西山　2トン\n処分C　コンガラ\n3万円　現金払い').amount, 30000)
assert.equal(p('11月9日　西山　2トン\n処分C　コンガラ\n1万2,500円').amount, 12500)
// 「2、560kg」「2，560kg」はけたの区切り。3けたでないときは区切りとみなさない
assert.equal(p('11月9日　西山　2トン\n処分B　廃材\n2、560kg').quantity, 2560)
assert.equal(p('11月9日　西山　2トン\n処分B　廃材\n2，560kg').quantity, 2560)
assert.equal(p('11月9日　西山　2トン\n処分B　廃材\n1、200円').amount, 1200)
assert.equal(p('11月9日　西山　2トン\n処分B　廃材\n2、5600kg').quantity, 5600)
// 単位：本・キログラム・m³・ｍ３
m = p('11月9日　西山　2トン\n処分B　電柱\n3本')
assert.equal(m.quantity, 3); assert.equal(m.unit, '本')
m = p('11月9日　西山　2トン\n処分B　廃材\n2560キログラム')
assert.equal(m.quantity, 2560); assert.equal(m.unit, 'kg'); assert.equal(m.note, null)
m = p('11月9日　西山　2トン\n処分B　廃材\n3m³')
assert.equal(m.quantity, 3); assert.equal(m.unit, '㎥')
m = p('11月9日　西山　2トン\n処分B　廃材\n3.5ｍ３')
assert.equal(m.quantity, 3.5); assert.equal(m.unit, '㎥')
// 読み取れなかったとき、書き方を返すかどうか（「12.15」「１２．１５」も日付とみなす）
assert.equal(p('12.15　西山　2トン\n処分B　廃材\n2560kg'), null)
assert.equal(looksLikeManifest('12.15　西山　2トン\n処分B　廃材\n2560kg'), true)
assert.equal(looksLikeManifest('１２．１５　西山\n処分B　廃材\n2560キロ'), true)
assert.equal(looksLikeManifest('11月9日　西山\n処分B　電柱　3本'), true)
assert.equal(looksLikeManifest('了解です'), false)
assert.equal(looksLikeManifest('明日は8時に集合です'), false)
// マニフェストではない書き込み
assert.equal(p('了解です'), null)
assert.equal(p('11月9日　西山\n処分A　畳'), null)   // 量も金額もない
assert.equal(p('明日は雨なので休みです'), null)

// 突き合わせ
const ctx = {
  projects: [{ id: 1, name: '西山町' }, { id: 2, name: '西山谷' }, { id: 3, name: '川西' }, { id: 4, name: '東古松　元請建設' }],
  disposalSites: [{ id: 10, name: '処分A' }, { id: 11, name: '処分B' }, { id: 12, name: '処分A' }],
  wasteTypes: [
    { id: 100, name: '畳', unit: 'kg', unit_price: 25, disposal_site_id: 10 },
    { id: 101, name: '廃材', unit: 'kg', unit_price: 12, disposal_site_id: 11 },
    { id: 102, name: '畳', unit: '枚', unit_price: 1000, disposal_site_id: 11 },
    { id: 103, name: 'がれき', unit: 'トン', unit_price: 5000, disposal_site_id: 12 },
    { id: 104, name: '廃プラ', unit: 'kg', unit_price: 50, disposal_site_id: 11 },
  ],
}
// 呼び名が2つの現場に当たる → 決められない
let r = matchManifest(p('11月9日　西山　2トン\n処分A　畳\n0.71t'), ctx)
assert.deepEqual(r.candidates.map(c => c.id), [1, 2]); assert.equal(r.problem, 'site-ambiguous')
assert.equal(r.wasteTypeId, 100); assert.equal(r.quantity, 710)   // t → kg
// 現場名がそのまま入っている（東川西 → 川西）
assert.deepEqual(matchProjects('東川西', ctx.projects).map(c => c.id), [3])
// 元請名では当てない
assert.deepEqual(matchProjects('元請建設', ctx.projects).map(c => c.id), [])
r = matchManifest(p('11月9日　西山町　4トン\n処分B　廃材\n3880kg'), ctx)
assert.equal(r.problem, null); assert.deepEqual(r.candidates.map(c => c.id), [1]); assert.equal(r.quantity, 3880)
// 未登録の処分場
assert.equal(matchManifest(p('11月9日　西山町　2トン\n処分Z　コンガラ\n8000円'), ctx).problem, 'disposal-unknown')
// 登録のない種類
assert.equal(matchManifest(p('11月9日　西山町　2トン\n処分B　瓦\n1t'), ctx).problem, 'type-unknown')
// 同じ処分場名が2つある（処分A）ときも、種類で探せる。kg → トン
r = matchManifest(p('11月9日　西山町　2トン\n処分A　がれき\n2500kg'), ctx)
assert.equal(r.wasteTypeId, 103); assert.equal(r.quantity, 2.5)
// 単位が合わない（kg の種類に ㎥）
assert.equal(matchManifest(p('11月9日　西山町　2トン\n処分B　廃材\n3㎥'), ctx).problem, 'unit-mismatch')
// 金額だけのときは単価から量を逆算
r = matchManifest(p('11月9日　西山町　2トン\n処分B　廃材\n12000円'), ctx)
assert.equal(r.amount, 12000); assert.equal(r.quantity, 1000)
// 書き方の違い（ハイプラ → 廃プラ、瓦礫・ガレキ・ｶﾞﾚｷ → がれき）でも登録の種類に当たる
r = matchManifest(p('11月9日　西山町　2トン\n処分B　ハイプラ\n230kg'), ctx)
assert.equal(r.problem, null); assert.equal(r.wasteTypeId, 104); assert.equal(r.quantity, 230)
for (const name of ['瓦礫', 'ガレキ', 'ｶﾞﾚｷ']) {
  r = matchManifest(p(`11月9日　西山町　2トン\n処分A　${name}\n2500kg`), ctx)
  assert.equal(r.problem, null, name); assert.equal(r.wasteTypeId, 103, name); assert.equal(r.quantity, 2.5, name)
}
// 登録が「瓦礫」で、書き込みが「がれき」のときも当たる
const ctx2 = { ...ctx, wasteTypes: [{ id: 200, name: '瓦礫', unit: 'kg', unit_price: 3, disposal_site_id: 11 }] }
r = matchManifest(p('11月9日　西山町　2トン\n処分B　がれき\n2t'), ctx2)
assert.equal(r.wasteTypeId, 200); assert.equal(r.quantity, 2000)
// 本の種類に本で書けば、そのまま入る
const ctx3 = { ...ctx, wasteTypes: [{ id: 300, name: '電柱', unit: '本', unit_price: 8000, disposal_site_id: 11 }] }
r = matchManifest(p('11月9日　西山町　2トン\n処分B　電柱\n3本'), ctx3)
assert.equal(r.problem, null); assert.equal(r.wasteTypeId, 300); assert.equal(r.quantity, 3)

console.log('マニフェストの読み取り：すべて一致しました')
