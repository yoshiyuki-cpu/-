// その他費用（other_entries）の回送費の扱い（2026-12-21 社長の依頼「回送費で入れるようにしてください」）。
// 回送費の入口は2つある。
//   ・「回送費」タブ：経費・メモ「回送費」か「回送費：…」
//   ・車両代で重機を初めて使うときの回送費：2026-12-21 から 経費・メモ「回送費」（どの重機か分かるよう車両も付ける）。
//     それより前の分は 車両代・メモ「回送費」で入っている
// 集計では、どちらの入口・いつの分も「経費（うち回送費）」として数える。予算も経費の枠で比べる。

type OtherLike = { entry_type?: string | null; note?: string | null }

// 回送費の行か。メモが「回送費」か「回送費：…」の、車両代か経費の行
export function isMobilizationFee(e: OtherLike): boolean {
  if (e.entry_type !== 'expense' && e.entry_type !== 'lease') return false
  return /^回送費(：|:|$)/.test((e.note ?? '').trim())
}

// 集計に使う区分。以前に車両代で入れた回送費も経費として数える
export function costTypeOf(e: OtherLike): string {
  return isMobilizationFee(e) ? 'expense' : (e.entry_type ?? '')
}
