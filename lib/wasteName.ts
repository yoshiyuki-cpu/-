// 廃材の名前の書き方の違いをそろえる（2026-12）。DBにもLINEにも触らない。
// マニフェスト・出面の書き込みと登録の照合（lib/manifestParse.ts）と、現場ごとの数量のまとめ（lib/wasteQuantity.ts）で同じ読み替えを使う。
// 全角・半角（ｶﾞﾚｷ → ガレキ、２ → 2）と空白の違いは NFKC でそろえ、下の表の書き方は右の名前に読み替える。
// 表の書き方で始まる名前も読み替える（ハイプラ類 → 廃プラ類）。
// scripts/check-waste-quantity.mjs・check-manifest-parse.mjs・check-demen-parse.mjs で検算できる。

export const WASTE_NAME_VARIANTS: Record<string, string> = {
  '瓦礫': 'がれき',
  'ガレキ': 'がれき',
  'ハイプラ': '廃プラ',
  'はいぷら': '廃プラ',
}

export function canonicalWasteName(name: string) {
  const s = name.normalize('NFKC').replace(/\s+/g, '')
  for (const [from, to] of Object.entries(WASTE_NAME_VARIANTS)) {
    if (s.startsWith(from)) return to + s.slice(from.length)
  }
  return s
}
