import type { SupabaseClient } from '@supabase/supabase-js'
import { jstToday } from '@/lib/date'
import { offKey } from '@/lib/siteOff'
import { GREASE_START } from '@/lib/grease'

// 朝の KY活動・議事録・道具の確認・重機のグリス（lib/grease.ts）が済むまで、その現場のその日の人工・処分代（廃材）を入力させない仕組み。
// 入力画面・LINE報告の Webhook・LINE報告の画面の3か所から同じ判定を使う。
//
// ・この日より前の日付は止めない（始める前の記録の後入れを止めないため）
// ・回線の都合などで確認できなかったときは止めない（圏外で人工が入れられなくなるのを避ける）
// ・社長が合言葉で解除した日は止めない（雨で KY が撮れなかった、などの例外用）
// ・昨日より前の日付は止めない（入れ忘れの後入れ。2026-10 社長の依頼）。朝はもう過ぎているので、
//   その日の KY を求めても意味が無い。代わりに後入れしたことを操作の記録と19:30の報告に残す
export const GATE_START = '2026-09-25'
// 道具の確認も同じ日から。表がまだ無い環境（SQL 未実行）では求めない
export const TOOLS_START = '2026-09-25'

export const gateUnlockKey = (projectId: number, date: string) => `morning_gate_unlock:${projectId}:${date}`

export type GateState = {
  date: string
  ky: boolean
  minutes: boolean
  tools: boolean
  toolsRequired: boolean
  grease: boolean          // 朝一の重機グリス（グリスを入れた／今日は重機を使わない のどちらかが入っている）
  greaseRequired: boolean  // グリスを求める日か（表が無い環境・始まる前は false）
  unlockedBy: string | null
  exempt: boolean   // 始める前の日付
  late: boolean     // 前の日の分（入れ忘れの後入れ）
  unknown: boolean  // 確認できなかった
  dayOff: boolean   // 休工の印がある日（lib/siteOff.ts）。処分代だけは KY なしで入れられる
}

export async function loadGate(supabase: SupabaseClient, projectId: number, date: string): Promise<GateState> {
  const base: GateState = { date, ky: false, minutes: false, tools: false, toolsRequired: false, grease: false, greaseRequired: false, unlockedBy: null, exempt: false, late: false, unknown: false, dayOff: false }
  if (!date || date < GATE_START) return { ...base, exempt: true }
  if (date < jstToday()) return { ...base, late: true }
  try {
    const [ky, mn, un, tc, off, gc] = await Promise.all([
      supabase.from('ky_photos').select('id').eq('project_id', projectId).eq('date', date).limit(1),
      supabase.from('meeting_notes').select('id').eq('project_id', projectId).eq('date', date).limit(1),
      supabase.from('app_settings').select('value').eq('key', gateUnlockKey(projectId, date)).limit(1),
      supabase.from('tool_checks').select('id').eq('project_id', projectId).eq('date', date).limit(1),
      supabase.from('app_settings').select('key').eq('key', offKey(projectId, date)).limit(1),
      supabase.from('grease_checks').select('id').eq('project_id', projectId).eq('date', date).limit(1),
    ])
    if (ky.error || mn.error) return { ...base, unknown: true }
    // 道具の確認の表が無い（SQL 未実行）ときは、道具の確認を求めない
    const toolsRequired = date >= TOOLS_START && !tc.error
    // グリスの表が無い（SQL 未実行）ときも、グリスは求めない
    const greaseRequired = date >= GREASE_START && !gc.error
    return {
      ...base,
      ky: (ky.data ?? []).length > 0,
      minutes: (mn.data ?? []).length > 0,
      tools: (tc.data ?? []).length > 0,
      toolsRequired,
      grease: (gc.data ?? []).length > 0,
      greaseRequired,
      unlockedBy: (un.data?.[0] as { value?: string } | undefined)?.value ?? null,
      dayOff: (off.data ?? []).length > 0,
    }
  } catch {
    return { ...base, unknown: true }
  }
}

export function gateOpen(g: GateState) {
  return g.exempt || g.late || g.unknown || !!g.unlockedBy || (g.ky && g.minutes && (g.tools || !g.toolsRequired) && (g.grease || !g.greaseRequired))
}

// 処分代（廃材）を入れてよいか。休工の日も、前の日の宵積みを処分場へ出すことがあるので止めない（2026-11 社長）。
// 人工は休工の日でもふだんどおり gateOpen で見る
export function wasteGateOpen(g: GateState) {
  return gateOpen(g) || g.dayOff
}

// 足りないものを「KY活動・議事録」のように並べる
export function gateMissing(g: GateState) {
  return [!g.ky && 'KY活動', !g.minutes && '議事録', g.toolsRequired && !g.tools && '道具の確認', g.greaseRequired && !g.grease && '重機のグリス'].filter(Boolean).join('・')
}

// 入れ忘れの後入れか（今日より前の日付）。操作の記録の一言の頭に付けて、19:30の報告で拾う
export const LATE_PREFIX = '後入れ'
export const isLateDate = (date: string) => !!date && date < jstToday()
