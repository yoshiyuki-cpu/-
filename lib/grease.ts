import type { SupabaseClient } from '@supabase/supabase-js'

// 朝一の重機グリス（2026-12 社長の依頼。ルールブック「朝一の重機グリス：重機の手入れをしっかりして、グリスを入れる」）。
// KY活動・議事録・道具の確認に続く4つ目の朝の確認で、済むまでその現場のその日の人工・処分代は入れられない。
// どの現場で重機を使うかはアプリに記録が無いので、毎朝その現場で
//   「グリスを入れた（重機を使う）」か「今日は重機を使わない」
// のどちらかを選んでもらう。どちらでも確認は済んだ扱い。アプリの画面（/projects/[id]/grease）か、
// 車両管理の LINE グループに毎朝届くボタン（lib/vehicleLine.ts）から入る。
// 端末とサーバーの両方で読み込むので、ここには送信の部品を入れない。

// この日より前は求めない（表が無い環境でも求めない。lib/morningGate.ts）
export const GREASE_START = '2026-12-16'

export type GreaseCheck = {
  id: number
  project_id: number
  date: string
  uses_machine: boolean
  checked_by_id: number | null
  checked_by_name: string | null
  via: 'app' | 'line'
  created_at: string
}

export const greaseLabel = (usesMachine: boolean) => (usesMachine ? 'グリスを入れた' : '今日は重機を使わない')

// 表がまだ無い（SQLを実行していない）ための失敗か。電波が弱いなどの一時的な失敗まで「準備がまだ。SQLを実行して」と出すと、
// 現場では直しようがなく、画面のボタンも隠れてしまう（lib/billing.ts の isNotReady と同じ見分け方）。
// 同じ SQL（supabase-schema-grease-vehicles.sql）で作る車両の点検の画面でも使う
export function isMissingTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false
  if (error.code === '42P01' || error.code === 'PGRST205') return true
  return error.code !== '42703' && /does not exist|schema cache/.test(error.message ?? '')
}

export const LOAD_FAILED_MESSAGE = '読み込めませんでした。電波のよい所で開き直してください。'

// その日の1現場分。表が無いときは missingTable、それ以外で読めなかったときは loadFailed
export async function loadGreaseCheck(supabase: SupabaseClient, projectId: number, date: string): Promise<{ check: GreaseCheck | null; missingTable: boolean; loadFailed: boolean }> {
  const { data, error } = await supabase.from('grease_checks').select('*').eq('project_id', projectId).eq('date', date).limit(1)
  if (error) return { check: null, missingTable: isMissingTable(error), loadFailed: !isMissingTable(error) }
  return { check: ((data ?? [])[0] as GreaseCheck | undefined) ?? null, missingTable: false, loadFailed: false }
}

// 押し直しは上書き（1現場1日1行）。成功なら null、失敗なら画面に出す一言
export async function saveGreaseCheck(
  supabase: SupabaseClient,
  input: { projectId: number; date: string; usesMachine: boolean; byId: number | null; byName: string | null; via: 'app' | 'line' },
): Promise<string | null> {
  const { error } = await supabase.from('grease_checks').upsert({
    project_id: input.projectId, date: input.date, uses_machine: input.usesMachine,
    checked_by_id: input.byId, checked_by_name: input.byName, via: input.via,
    created_at: new Date().toISOString(),
  }, { onConflict: 'project_id,date' })
  if (!error) return null
  return error.message.includes('grease_checks')
    ? 'グリスの確認の準備がまだです。Supabaseで supabase-schema-grease-vehicles.sql を実行してください。'
    : '記録できませんでした。電波のよい所で、もう一度押してください。'
}
