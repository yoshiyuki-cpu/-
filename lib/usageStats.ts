import { SupabaseClient } from '@supabase/supabase-js'
import { jstToday, jstDateOffset } from '@/lib/date'
import { fetchAll } from '@/lib/fetchAll'

export type Cat = '廃材' | 'スクラップ' | '人工' | '燃料代' | '車両代' | '経費'
export type Ev = { project_id: number; date: string; cat: Cat; worker_id?: number }
// deleted_at はごみ箱に入れた現場の印（あとから足した列なので、無い環境では undefined）
export type ProjectRow = { id: number; name: string; status: 'active' | 'completed'; deleted_at?: string | null }
export type WorkerRow = { id: number; name: string }

type WasteEvRow = { project_id: number; date: string; waste_types: { entry_type: string } | { entry_type: string }[] | null }
type LaborEvRow = { project_id: number; date: string; worker_id: number }
type OtherEvRow = { project_id: number; date: string; entry_type: string }
type ScrapEvRow = { project_id: number; date: string }

export const CAT_COLORS: Record<Cat, string> = {
  廃材: 'bg-red-400', スクラップ: 'bg-blue-400', 人工: 'bg-amber-400',
  燃料代: 'bg-emerald-400', 車両代: 'bg-purple-400', 経費: 'bg-gray-400',
}

export const DAYS_WINDOW = 90
export const RECENT_DAYS = 30
export const WEEKS = 8

// 日付（YYYY-MM-DD）を、その日の UTC 0時の値にする。
// 朝7:50の自動分析はサーバー（UTC）で動くため、端末の時計で「今日」を作ると日本の日付と1日ずれていた。
// 「今日」は必ず jstToday() から作り、比べるのはこの形どうしにする（どこで動いても同じ日数になる）
export function toDate(s: string) {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

// 日本の今日から数えて何日前か（今日なら0）
export function daysAgo(s: string) {
  return Math.round((toDate(jstToday()).getTime() - toDate(s).getTime()) / 86400000)
}

// その週の月曜日を返す（toDate と同じ UTC 0時の形で受け取り、返す）
export function weekStart(d: Date) {
  const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = (r.getUTCDay() + 6) % 7
  r.setUTCDate(r.getUTCDate() - day)
  return r
}

export async function fetchUsageEvents(supabase: SupabaseClient) {
  const since = jstDateOffset(-DAYS_WINDOW)

  // 90日ぶんの記録は1000行を超えうるので、lib/fetchAll で続きまで取る（ページの境目がずれないよう id 順）
  const [{ data: pj }, { data: wk }, { data: waste }, { data: labor }, { data: other }, { data: scrap }] = await Promise.all([
    supabase.from('projects').select('*'),
    supabase.from('workers').select('id, name'),
    fetchAll<WasteEvRow>((f, t) => supabase.from('waste_entries').select('project_id, date, waste_types(entry_type)').gte('date', since).order('id').range(f, t)),
    fetchAll<LaborEvRow>((f, t) => supabase.from('labor_entries').select('project_id, date, worker_id').gte('date', since).order('id').range(f, t)),
    fetchAll<OtherEvRow>((f, t) => supabase.from('other_entries').select('project_id, date, entry_type').gte('date', since).order('id').range(f, t)),
    fetchAll<ScrapEvRow>((f, t) => supabase.from('scrap_records').select('project_id, date').gte('date', since).order('id').range(f, t)),
  ])

  const events: Ev[] = []
  waste.forEach(e => {
    // PostgRESTは繋いだ表を配列で返すこともあるので、どちらでも読めるようにする
    const wt = Array.isArray(e.waste_types) ? e.waste_types[0] : e.waste_types
    events.push({ project_id: e.project_id, date: e.date, cat: wt?.entry_type === 'revenue' ? 'スクラップ' : '廃材' })
  })
  labor.forEach(e => {
    events.push({ project_id: e.project_id, date: e.date, cat: '人工', worker_id: e.worker_id })
  })
  other.forEach(e => {
    const cat: Cat = e.entry_type === 'labor' ? '人工' : e.entry_type === 'fuel' ? '燃料代' : e.entry_type === 'lease' ? '車両代' : '経費'
    events.push({ project_id: e.project_id, date: e.date, cat })
  })
  scrap.forEach(e => {
    events.push({ project_id: e.project_id, date: e.date, cat: 'スクラップ' })
  })

  return { events, projects: (pj ?? []) as ProjectRow[], workers: (wk ?? []) as WorkerRow[] }
}

export function computeUsageMetrics(events: Ev[], projects: ProjectRow[], workers: WorkerRow[]) {
  const recent = events.filter(e => daysAgo(e.date) < RECENT_DAYS)
  const recentDays = new Set(recent.map(e => e.date)).size
  // ごみ箱に入れた現場は「進行中」に数えない
  const activeProjects = projects.filter(p => p.status === 'active' && !p.deleted_at)

  const thisWeek = weekStart(toDate(jstToday()))
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = new Date(thisWeek)
    start.setUTCDate(start.getUTCDate() - 7 * (WEEKS - 1 - i))
    const end = new Date(start)
    end.setUTCDate(end.getUTCDate() + 7)
    const count = events.filter(e => {
      const d = toDate(e.date)
      return d >= start && d < end
    }).length
    return { label: `${start.getUTCMonth() + 1}/${start.getUTCDate()}〜`, count }
  })
  const maxWeek = Math.max(1, ...weeks.map(w => w.count))

  const catCounts = (Object.keys(CAT_COLORS) as Cat[]).map(cat => ({
    cat, count: recent.filter(e => e.cat === cat).length,
  }))
  const maxCat = Math.max(1, ...catCounts.map(c => c.count))

  const lastByProject = activeProjects.map(p => {
    const dates = events.filter(e => e.project_id === p.id).map(e => e.date).sort()
    const last = dates[dates.length - 1]
    return { ...p, last, ago: last ? daysAgo(last) : null }
  }).sort((a, b) => (b.ago ?? 999) - (a.ago ?? 999))

  // 「○日」と出すので、行の数ではなく日付の種類を数える（半日の記録が同じ日に2行あっても1日）
  const laborByWorker = workers.map(w => ({
    ...w, count: new Set(recent.filter(e => e.cat === '人工' && e.worker_id === w.id).map(e => e.date)).size,
  })).filter(w => w.count > 0).sort((a, b) => b.count - a.count)
  const maxWorker = Math.max(1, ...laborByWorker.map(w => w.count))

  return { recent, recentDays, activeProjects, weeks, maxWeek, catCounts, maxCat, lastByProject, laborByWorker, maxWorker }
}

export function toAiPayload(metrics: ReturnType<typeof computeUsageMetrics>) {
  return {
    today: jstToday(),
    summary: {
      recent30Count: metrics.recent.length,
      daysWithInput: metrics.recentDays,
      activeProjectCount: metrics.activeProjects.length,
    },
    weekly: metrics.weeks,
    byCategory: metrics.catCounts,
    projectsLastInput: metrics.lastByProject.map(p => ({ name: p.name, ago: p.ago })),
    workersLabor30d: metrics.laborByWorker.map(w => ({ name: w.name, days: w.count })),
  }
}

export function buildUsageAnalysisPrompt(stats: ReturnType<typeof toAiPayload>) {
  return `あなたは解体工事会社の経営アドバイザーです。以下は自社の工事台帳アプリの利用状況データ（JSON）です。

${JSON.stringify(stats, null, 1)}

補足:
- weekly は週別の記録件数（最後の週は今週で集計途中）
- projectsLastInput の ago は最終入力からの経過日数（null は90日以上入力なし）
- workersLabor30d は直近30日で人工（出面）記録があった日数

このデータを社長向けに日本語で分析してください。以下の4項目で、専門用語を使わず、全体で400字程度に簡潔にまとめてください。

【定着度】アプリがどれくらい使われているかの評価（1行）
【良い点】数字を挙げて2点まで
【注意点】入力が止まっている現場・記録漏れの可能性など、具体名を挙げて
【今週のアクション】社長が今週やるべきことを1〜2個、具体的に

分析文のみ返してください。前置きは不要です。`
}
