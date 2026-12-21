'use client'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { summarizeWaste, formatMaterial, formatTotals, WasteQtyEntry, WasteQtySummary } from '@/lib/wasteQuantity'

// 現場ごとの廃材の数量（lib/wasteQuantity.ts）を出す欄。
// 記入の画面・今日の記入では「その日の分」と「これまでの合計」、現場の台帳では「これまでの合計」と処分場を出す。

const SELECT = 'date, quantity, amount, waste_types(name, unit, entry_type, disposal_sites(name))'

// この現場の廃材の記録を全部読む（1回に1000件までなので、続きがあれば続けて読む）
export async function loadProjectWaste(projectId: number): Promise<{ entries: WasteQtyEntry[]; error: boolean }> {
  const entries: WasteQtyEntry[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('waste_entries').select(SELECT)
      .eq('project_id', projectId).order('id').range(from, from + 999)
    if (error) return { entries, error: true }
    entries.push(...((data ?? []) as unknown as WasteQtyEntry[]))
    if (!data || data.length < 1000) break
  }
  return { entries, error: false }
}

// reloadKey を変えると読み直す（保存した後に合計を新しくするため）
export function useProjectWaste(projectId: number, reloadKey: number) {
  const [state, setState] = useState<{ entries: WasteQtyEntry[]; loaded: boolean; error: boolean }>({ entries: [], loaded: false, error: false })
  useEffect(() => {
    let cancelled = false
    loadProjectWaste(projectId).then(r => { if (!cancelled) setState({ ...r, loaded: true }) })
    return () => { cancelled = true }
  }, [projectId, reloadKey])
  return state
}

function Block({ label, s, showSites, empty }: { label: string; s: WasteQtySummary; showSites: boolean; empty: string }) {
  return (
    <div className="mt-3">
      <div className="flex justify-between items-baseline gap-2 border-b border-gray-200 pb-1">
        <span className="text-sm font-bold">{label}</span>
        <span className="text-sm font-bold text-blue-900 text-right">{formatTotals(s) || (s.count ? '' : '—')}</span>
      </div>
      {s.count === 0 && <p className="text-sm text-gray-400 py-1.5">{empty}</p>}
      <ul>
        {s.materials.map(m => (
          <li key={`${m.revenue ? 'r' : 'c'}${m.name}`} className="flex justify-between items-baseline gap-2 py-1.5 text-sm border-b border-gray-50 last:border-0">
            <span className="min-w-0">
              {m.revenue && <span className="text-[11px] text-blue-700 border border-blue-200 rounded px-1 mr-1">買取</span>}
              {m.name}
              {showSites && m.sites.length > 0 && <span className="block text-[11px] text-gray-400">{m.sites.join('・')}</span>}
            </span>
            <span className="shrink-0 text-right">
              <span className="font-bold">{formatMaterial(m)}</span>
              <span className="text-[11px] text-gray-400 ml-1">{m.count}回</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function WasteQuantity({ entries, date, title = 'この現場の廃材の数量', showSites = false, loaded = true, error = false }: {
  entries: WasteQtyEntry[]
  date?: string           // 渡すと「その日の分」も出す
  title?: string
  showSites?: boolean     // 持っていった処分場も出す
  loaded?: boolean
  error?: boolean
}) {
  const all = useMemo(() => summarizeWaste(entries), [entries])
  const day = useMemo(() => (date ? summarizeWaste(entries.filter(e => e.date === date)) : null), [entries, date])
  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
      <h2 className="font-bold text-gray-700">{title}</h2>
      <p className="text-xs text-gray-500 mt-0.5">処分場が違っても同じ名前の廃材はまとめ（がれき・瓦礫・ガレキも1つ）、kg とトンはトン（t）にそろえて足しています。</p>
      {!loaded ? (
        <p className="text-sm text-gray-400 mt-3">読み込み中...</p>
      ) : error ? (
        <p className="text-sm text-red-700 mt-3">廃材の記録を読めませんでした。電波のよい所で、画面を開き直してください。</p>
      ) : all.count === 0 ? (
        <p className="text-sm text-gray-400 mt-3">この現場の廃材の記録はまだありません。</p>
      ) : (
        <>
          {day && date && (
            <Block label={`${Number(date.slice(5, 7))}/${Number(date.slice(8))}の分`} s={day} showSites={false} empty="この日の記録はまだありません。" />
          )}
          <Block label="これまでの合計" s={all} showSites={showSites} empty="" />
          {all.revenueWeightKg > 0 && (
            <p className="text-[11px] text-gray-500 mt-2">買取（スクラップ）の量は、上の重さの合計に入れていません。</p>
          )}
        </>
      )}
    </section>
  )
}
