'use client'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { jstToday } from '@/lib/date'
import { isMobilizationFee } from '@/lib/otherEntry'

// 処分場ごとの月の合計金額と、スクラップの売上の月の合計（2026-09 社長の依頼）。
// 処分場からの請求と突き合わせられるように、処分場 → 廃材の種類 → 現場 の順に内訳を出す。
// 買取（entry_type = revenue：鉄くずなど）は支払いと分けて出す。
// 金額は入力のときに「単価 × 数量」で決まった記録の金額をそのまま足している（単価を後で変えても過去は変わらない）。

type Row = {
  project_id: number
  date: string
  quantity: number
  amount: number
  waste_type_id: number
}
type WT = { id: number; name: string; unit: string; entry_type: 'cost' | 'revenue'; disposal_site_id: number }
// 車両代（リース・自社の重機やトラック）と燃料代（軽油・レギュラー、quantity がリットル）と回送費。
// 回送費は経費・メモ「回送費」の行（以前の分は車両代・メモ「回送費」）。車両代とは別の欄に出す（lib/otherEntry.ts）
type OtherRow = { project_id: number; date: string; entry_type: string; quantity: number; amount: number; fuel_type: string | null; vehicle_id: number | null; note: string | null }
type Vehicle = { id: number; name: string; category: 'rental' | 'owned' }

// 押すと内訳が開く欄（スクラップ・車両代・燃料代で共通）
function Section({ title, sub, total, tone, expanded, onToggle, breakdownTitle, breakdown, byProject, projects, projectHref }: {
  title: string; sub: string; total: number; tone: 'red' | 'blue'; expanded: boolean; onToggle: () => void
  breakdownTitle: string; breakdown: { label: string; note?: string; amount: number }[]
  byProject: Map<number, number>; projects: Record<number, string>; projectHref: (id: number) => string
}) {
  return (
    <div className={`bg-white rounded-2xl border overflow-hidden ${tone === 'blue' ? 'border-blue-100' : 'border-gray-100'}`}>
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="w-full text-left p-3 flex justify-between items-center gap-2">
        <span className="min-w-0">
          <span className="block font-bold">{title}</span>
          <span className="block text-[11px] text-gray-500">{sub}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          <span className={`font-bold ${tone === 'blue' ? 'text-blue-700' : 'text-red-700'}`}>{yen(total)}</span>
          <span className="text-gray-400 text-xs">{expanded ? '▲' : '▼'}</span>
        </span>
      </button>
      {expanded && (
        <div className="border-t border-gray-100 px-3 pb-3">
          {breakdown.length === 0 && <p className="text-sm text-gray-400 py-3">この月の記録はありません。</p>}
          {breakdown.length > 0 && (
            <>
              <p className="text-xs font-bold text-gray-500 mt-2 mb-1">{breakdownTitle}</p>
              <div className="flex flex-col divide-y divide-gray-100">
                {breakdown.map(b => (
                  <div key={b.label} className="flex justify-between items-baseline gap-2 py-1.5 text-sm">
                    <span className="min-w-0 truncate">{b.label}{b.note && <span className="text-xs text-gray-500 ml-2">{b.note}</span>}</span>
                    <span className="shrink-0 font-medium">{yen(b.amount)}</span>
                  </div>
                ))}
              </div>
              <p className="text-xs font-bold text-gray-500 mt-3 mb-1">現場別</p>
              <div className="flex flex-col divide-y divide-gray-100">
                {[...byProject.entries()].sort((a, b) => b[1] - a[1]).map(([pid, amount]) => (
                  <Link key={pid} href={projectHref(pid)} className="flex justify-between items-baseline gap-2 py-1.5 text-sm">
                    <span className="min-w-0 truncate text-blue-700">{projects[pid] ?? `現場 #${pid}`}</span>
                    <span className="shrink-0 font-medium">{yen(amount)}</span>
                  </Link>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// スクラップの売上（現場 → スクラップの画面で伝票ごとに入れたもの）。items は品目の JSON か、手入力の文字
type ScrapRow = { project_id: number; date: string; items: string | null; amount: number }

// 伝票の品目ごとの金額。品目が読めない伝票や、品目の合計が伝票の合計と合わないときは差を「品目なし」に入れる
function scrapItems(r: ScrapRow): { name: string; amount: number }[] {
  const total = Number(r.amount) || 0
  let list: { name: string; amount: number }[] = []
  try {
    const parsed = r.items ? JSON.parse(r.items) : []
    if (Array.isArray(parsed)) {
      list = parsed.filter(i => i && typeof i.name === 'string').map(i => ({ name: i.name.trim() || '品目なし', amount: Number(i.amount) || 0 }))
    }
  } catch {
    if (r.items?.trim()) list = [{ name: r.items.trim(), amount: total }]
  }
  const sum = list.reduce((s, i) => s + i.amount, 0)
  if (Math.round(total - sum) !== 0) list.push({ name: '品目なし', amount: total - sum })
  return list
}

const TREND_MONTHS = 6

function monthRange(y: number, m: number) {
  const from = `${y}-${String(m).padStart(2, '0')}-01`
  const next = new Date(Date.UTC(y, m, 1))
  const to = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-01`
  return { from, to }  // to は含まない
}
function shiftMonth(y: number, m: number, diff: number) {
  const d = new Date(Date.UTC(y, m - 1 + diff, 1))
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 }
}
const yen = (n: number) => `${Math.round(n).toLocaleString()}円`
const qtyText = (q: number) => (Math.round(q * 1000) / 1000).toLocaleString()

// 1回の問い合わせは最大1000行なので、無くなるまで続きを取る（現場一覧と同じやり方）
async function fetchRows<T>(table: string, columns: string, from: string, to: string): Promise<T[]> {
  const PAGE = 1000
  const rows: T[] = []
  for (let i = 0; ; i += PAGE) {
    const { data } = await supabase.from(table)
      .select(columns)
      .gte('date', from).lt('date', to).order('id').range(i, i + PAGE - 1)
    const chunk = (data ?? []) as T[]
    rows.push(...chunk)
    if (chunk.length < PAGE) break
  }
  return rows
}

export default function DisposalMonthlyPage() {
  const [ty, tm] = jstToday().split('-').map(Number)
  const [ym, setYm] = useState({ y: ty, m: tm })
  const [rows, setRows] = useState<Row[] | null>(null)
  const [scrap, setScrap] = useState<ScrapRow[]>([])
  const [others, setOthers] = useState<OtherRow[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [types, setTypes] = useState<WT[]>([])
  const [sites, setSites] = useState<{ id: number; name: string }[]>([])
  const [projects, setProjects] = useState<Record<number, string>>({})
  const [open, setOpen] = useState<number | null>(null)
  const [loadedFor, setLoadedFor] = useState('')

  // 表示中の月を含む過去6か月分をまとめて引く（推移の表にも使う）
  const key = `${ym.y}-${ym.m}`
  useEffect(() => {
    let cancelled = false
    const start = shiftMonth(ym.y, ym.m, -(TREND_MONTHS - 1))
    const from = monthRange(start.y, start.m).from
    const to = monthRange(ym.y, ym.m).to
    Promise.all([
      fetchRows<Row>('waste_entries', 'project_id, date, quantity, amount, waste_type_id', from, to),
      fetchRows<ScrapRow>('scrap_records', 'project_id, date, items, amount', from, to),
      fetchRows<OtherRow>('other_entries', 'project_id, date, entry_type, quantity, amount, fuel_type, vehicle_id, note', from, to),
      supabase.from('vehicles').select('id, name, category'),
      supabase.from('waste_types').select('id, name, unit, entry_type, disposal_site_id'),
      supabase.from('disposal_sites').select('id, name').order('name'),
      // deleted_at はあとから足した列なので、列が無い環境でも落ちないよう * で取ってJS側で見る
      supabase.from('projects').select('*'),
    ]).then(([r, sr, ot, { data: vh }, { data: wt }, { data: ds }, { data: pj }]) => {
      if (cancelled) return
      const names: Record<number, string> = {}
      // ごみ箱に入れた現場の記録は、合計にも現場別の内訳にも入れない（現場一覧から見えない現場の金額が混ざらないように）
      const trashed = new Set<number>()
      ;((pj ?? []) as { id: number; name: string; deleted_at?: string | null }[]).forEach(p => {
        names[p.id] = p.name
        if (p.deleted_at) trashed.add(p.id)
      })
      const live = <T extends { project_id: number }>(list: T[]) => list.filter(x => !trashed.has(x.project_id))
      setRows(live(r))
      setScrap(live(sr))
      setOthers(live(ot).filter(o => o.entry_type === 'lease' || o.entry_type === 'fuel' || isMobilizationFee(o)))
      setVehicles((vh ?? []) as Vehicle[])
      setTypes((wt ?? []) as WT[])
      setSites((ds ?? []) as { id: number; name: string }[])
      setProjects(names)
      setLoadedFor(`${ym.y}-${ym.m}`)
    })
    return () => { cancelled = true }
  }, [ym.y, ym.m])

  const typeById = useMemo(() => new Map(types.map(t => [t.id, t])), [types])
  const siteName = (id: number) => sites.find(s => s.id === id)?.name ?? '（処分場不明）'

  // 表示中の月の、処分場ごとの集計
  const monthly = useMemo(() => {
    if (!rows) return []
    const { from, to } = monthRange(ym.y, ym.m)
    const bySite = new Map<number, {
      siteId: number; pay: number; buy: number; count: number
      types: Map<number, { qty: number; amount: number }>
      projects: Map<number, number>
    }>()
    for (const r of rows) {
      if (r.date < from || r.date >= to) continue
      const t = typeById.get(r.waste_type_id)
      const siteId = t?.disposal_site_id ?? 0
      if (!bySite.has(siteId)) bySite.set(siteId, { siteId, pay: 0, buy: 0, count: 0, types: new Map(), projects: new Map() })
      const s = bySite.get(siteId)!
      const amount = Number(r.amount)
      if (t?.entry_type === 'revenue') s.buy += amount; else s.pay += amount
      s.count++
      const tt = s.types.get(r.waste_type_id) ?? { qty: 0, amount: 0 }
      tt.qty += Number(r.quantity); tt.amount += amount
      s.types.set(r.waste_type_id, tt)
      s.projects.set(r.project_id, (s.projects.get(r.project_id) ?? 0) + (t?.entry_type === 'revenue' ? -amount : amount))
    }
    return [...bySite.values()].sort((a, b) => b.pay - a.pay)
  }, [rows, ym.y, ym.m, typeById])

  // 表示中の月のスクラップ売上：品目別・現場別
  const scrapMonth = useMemo(() => {
    const { from, to } = monthRange(ym.y, ym.m)
    const items = new Map<string, number>()
    const byProject = new Map<number, number>()
    let total = 0, count = 0
    for (const r of scrap) {
      if (r.date < from || r.date >= to) continue
      total += Number(r.amount); count++
      byProject.set(r.project_id, (byProject.get(r.project_id) ?? 0) + Number(r.amount))
      for (const i of scrapItems(r)) items.set(i.name, (items.get(i.name) ?? 0) + i.amount)
    }
    return { total, count, items, byProject }
  }, [scrap, ym.y, ym.m])

  // 表示中の月の車両代（車両ごと・現場別）と燃料代（油の種類ごと・現場別）
  const vf = useMemo(() => {
    const { from, to } = monthRange(ym.y, ym.m)
    const vName = (id: number | null) => {
      const v = vehicles.find(x => x.id === id)
      return v ? `${v.name}（${v.category === 'owned' ? '自社' : 'リース'}）` : '車両の指定なし'
    }
    const lease = { total: 0, count: 0, byVehicle: new Map<string, { amount: number; days: number }>(), byProject: new Map<number, number>() }
    const fuel = { total: 0, count: 0, byType: new Map<string, { amount: number; liters: number }>(), byProject: new Map<number, number>() }
    const mob = { total: 0, count: 0, byVehicle: new Map<string, number>(), byProject: new Map<number, number>() }
    for (const o of others) {
      if (o.date < from || o.date >= to) continue
      const amount = Number(o.amount)
      if (isMobilizationFee(o)) {
        mob.total += amount; mob.count++
        mob.byProject.set(o.project_id, (mob.byProject.get(o.project_id) ?? 0) + amount)
        const k = o.vehicle_id != null ? vName(o.vehicle_id) : '重機の指定なし（回送費タブで入れた分）'
        mob.byVehicle.set(k, (mob.byVehicle.get(k) ?? 0) + amount)
      } else if (o.entry_type === 'lease') {
        lease.total += amount; lease.count++
        lease.byProject.set(o.project_id, (lease.byProject.get(o.project_id) ?? 0) + amount)
        const k = vName(o.vehicle_id)
        const v = lease.byVehicle.get(k) ?? { amount: 0, days: 0 }
        v.amount += amount
        v.days++
        lease.byVehicle.set(k, v)
      } else {
        fuel.total += amount; fuel.count++
        fuel.byProject.set(o.project_id, (fuel.byProject.get(o.project_id) ?? 0) + amount)
        const k = o.fuel_type || '種類の指定なし'
        const f = fuel.byType.get(k) ?? { amount: 0, liters: 0 }
        f.amount += amount
        // quantity はリットル。リットルを入れなかった記録は1（式）なので数えない
        if (o.fuel_type && Number(o.quantity) > 1) f.liters += Number(o.quantity)
        fuel.byType.set(k, f)
      }
    }
    return { lease, fuel, mob }
  }, [others, vehicles, ym.y, ym.m])

  // 過去6か月の推移（処分場 × 月、支払いのみ）
  const trend = useMemo(() => {
    if (!rows) return { months: [] as { y: number; m: number }[], table: new Map<number, number[]>(), scrapRow: [] as number[], leaseRow: [] as number[], fuelRow: [] as number[], mobRow: [] as number[] }
    // 新しい月を左に（スマホでは右側が画面の外に出るので、表示中の月が最初に見えるように）
    const months = Array.from({ length: TREND_MONTHS }, (_, i) => shiftMonth(ym.y, ym.m, -i))
    const table = new Map<number, number[]>()
    for (const r of rows) {
      const t = typeById.get(r.waste_type_id)
      if (t?.entry_type === 'revenue') continue
      const [y, m] = r.date.split('-').map(Number)
      const idx = months.findIndex(x => x.y === y && x.m === m)
      if (idx < 0) continue
      const siteId = t?.disposal_site_id ?? 0
      if (!table.has(siteId)) table.set(siteId, Array(TREND_MONTHS).fill(0))
      table.get(siteId)![idx] += Number(r.amount)
    }
    const scrapRow = Array(TREND_MONTHS).fill(0) as number[]
    for (const r of scrap) {
      const [y, m] = r.date.split('-').map(Number)
      const idx = months.findIndex(x => x.y === y && x.m === m)
      if (idx >= 0) scrapRow[idx] += Number(r.amount)
    }
    const leaseRow = Array(TREND_MONTHS).fill(0) as number[]
    const fuelRow = Array(TREND_MONTHS).fill(0) as number[]
    const mobRow = Array(TREND_MONTHS).fill(0) as number[]
    for (const o of others) {
      const [y, m] = o.date.split('-').map(Number)
      const idx = months.findIndex(x => x.y === y && x.m === m)
      if (idx < 0) continue
      if (isMobilizationFee(o)) mobRow[idx] += Number(o.amount)
      else if (o.entry_type === 'lease') leaseRow[idx] += Number(o.amount); else fuelRow[idx] += Number(o.amount)
    }
    return { months, table, scrapRow, leaseRow, fuelRow, mobRow }
  }, [rows, scrap, others, ym.y, ym.m, typeById])

  const loading = rows === null || loadedFor !== key
  const totalPay = monthly.reduce((s, x) => s + x.pay, 0)
  const totalBuy = monthly.reduce((s, x) => s + x.buy, 0)
  const isFuture = ym.y > ty || (ym.y === ty && ym.m >= tm)

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-xl font-bold">処分場・スクラップ・車両・燃料の月の合計</h1>
        <p className="text-xs text-gray-500 mt-1">処分場からの請求や、スクラップの伝票と突き合わせるための画面です。入力された廃材・スクラップ・車両代・燃料代の記録を、月ごとに足しています。</p>
      </div>

      <div className="flex items-center justify-between">
        <button onClick={() => setYm(shiftMonth(ym.y, ym.m, -1))} className="px-3 py-2 text-sm text-gray-600 border border-gray-200 rounded-lg bg-white">← 前月</button>
        <p className="text-lg font-bold">{ym.y}年{ym.m}月</p>
        <button onClick={() => setYm(shiftMonth(ym.y, ym.m, 1))} disabled={isFuture}
          className="px-3 py-2 text-sm text-gray-600 border border-gray-200 rounded-lg bg-white disabled:opacity-30">翌月 →</button>
      </div>

      {loading && <p className="text-center py-10 text-gray-500">集計中...</p>}

      {!loading && (
        <>
          <div className="bg-white rounded-2xl border border-gray-100 p-3">
            <div className="flex justify-between items-baseline">
              <span className="text-sm font-bold text-gray-700">処分代の合計</span>
              <span className="font-bold text-lg text-red-700">{yen(totalPay)}</span>
            </div>
            {totalBuy > 0 && (
              <div className="flex justify-between items-baseline mt-1">
                <span className="text-xs text-gray-500">処分場の買取（鉄くずなど）</span>
                <span className="text-sm font-bold text-blue-700">{yen(totalBuy)}</span>
              </div>
            )}
            <div className="flex justify-between items-baseline mt-1">
              <span className="text-sm font-bold text-gray-700">スクラップの売上</span>
              <span className="font-bold text-lg text-blue-700">{yen(scrapMonth.total)}</span>
            </div>
            <div className="flex justify-between items-baseline mt-2 pt-2 border-t border-gray-100">
              <span className="text-xs font-bold text-gray-600">差し引き（処分代 − 買取 − スクラップ）</span>
              <span className="text-sm font-bold">{yen(totalPay - totalBuy - scrapMonth.total)}</span>
            </div>
            <p className="text-[11px] text-gray-500 mt-1">{monthly.length}か所の処分場{ym.y === ty && ym.m === tm ? '（今日までの分）' : ''}</p>
            <div className="grid grid-cols-2 gap-2 mt-3 pt-2 border-t border-gray-100">
              <div><p className="text-xs font-bold text-gray-600">車両代</p><p className="font-bold text-red-700">{yen(vf.lease.total)}</p></div>
              <div><p className="text-xs font-bold text-gray-600">燃料代</p><p className="font-bold text-red-700">{yen(vf.fuel.total)}</p></div>
              {vf.mob.total > 0 && <div><p className="text-xs font-bold text-gray-600">回送費（経費）</p><p className="font-bold text-red-700">{yen(vf.mob.total)}</p></div>}
            </div>
          </div>

          {monthly.length === 0 && <p className="text-gray-400 text-center py-4 text-sm">この月の廃材の記録はありません。</p>}

          {monthly.map(s => {
            const expanded = open === s.siteId
            return (
              <div key={s.siteId} className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                <button type="button" onClick={() => setOpen(expanded ? null : s.siteId)} aria-expanded={expanded}
                  className="w-full text-left p-3 flex justify-between items-center gap-2">
                  <span className="min-w-0">
                    <span className="block font-bold truncate">{s.siteId ? siteName(s.siteId) : '（処分場不明）'}</span>
                    <span className="block text-[11px] text-gray-500">{s.count}件{s.buy > 0 ? `・買取 ${yen(s.buy)}` : ''}</span>
                  </span>
                  <span className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-red-700">{yen(s.pay)}</span>
                    <span className="text-gray-400 text-xs">{expanded ? '▲' : '▼'}</span>
                  </span>
                </button>

                {expanded && (
                  <div className="border-t border-gray-100 px-3 pb-3">
                    <p className="text-xs font-bold text-gray-500 mt-2 mb-1">廃材の種類別</p>
                    <div className="flex flex-col divide-y divide-gray-100">
                      {[...s.types.entries()].sort((a, b) => b[1].amount - a[1].amount).map(([tid, v]) => {
                        const t = typeById.get(tid)
                        return (
                          <div key={tid} className="flex justify-between items-baseline gap-2 py-1.5 text-sm">
                            <span className="min-w-0 truncate">{t?.name ?? '不明'}<span className="text-xs text-gray-500 ml-2">{qtyText(v.qty)}{t?.unit ?? ''}</span></span>
                            <span className={`shrink-0 font-medium ${t?.entry_type === 'revenue' ? 'text-blue-700' : ''}`}>{t?.entry_type === 'revenue' ? '買取 ' : ''}{yen(v.amount)}</span>
                          </div>
                        )
                      })}
                    </div>
                    <p className="text-xs font-bold text-gray-500 mt-3 mb-1">現場別</p>
                    <div className="flex flex-col divide-y divide-gray-100">
                      {[...s.projects.entries()].sort((a, b) => b[1] - a[1]).map(([pid, amount]) => (
                        <Link key={pid} href={`/projects/${pid}`} className="flex justify-between items-baseline gap-2 py-1.5 text-sm">
                          <span className="min-w-0 truncate text-blue-700">{projects[pid] ?? `現場 #${pid}`}</span>
                          <span className="shrink-0 font-medium">{yen(amount)}</span>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })}

          {/* スクラップの売上。押すと品目別・現場別 */}
          <div className="bg-white rounded-2xl border border-blue-100 overflow-hidden">
            <button type="button" onClick={() => setOpen(open === -1 ? null : -1)} aria-expanded={open === -1}
              className="w-full text-left p-3 flex justify-between items-center gap-2">
              <span className="min-w-0">
                <span className="block font-bold">スクラップ</span>
                <span className="block text-[11px] text-gray-500">伝票 {scrapMonth.count}枚</span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="font-bold text-blue-700">{yen(scrapMonth.total)}</span>
                <span className="text-gray-400 text-xs">{open === -1 ? '▲' : '▼'}</span>
              </span>
            </button>
            {open === -1 && (
              <div className="border-t border-gray-100 px-3 pb-3">
                {scrapMonth.count === 0 && <p className="text-sm text-gray-400 py-3">この月のスクラップの記録はありません。</p>}
                {scrapMonth.count > 0 && (
                  <>
                    <p className="text-xs font-bold text-gray-500 mt-2 mb-1">品目別</p>
                    <div className="flex flex-col divide-y divide-gray-100">
                      {[...scrapMonth.items.entries()].sort((a, b) => b[1] - a[1]).map(([name, amount]) => (
                        <div key={name} className="flex justify-between items-baseline gap-2 py-1.5 text-sm">
                          <span className="min-w-0 truncate">{name}</span>
                          <span className="shrink-0 font-medium">{yen(amount)}</span>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs font-bold text-gray-500 mt-3 mb-1">現場別</p>
                    <div className="flex flex-col divide-y divide-gray-100">
                      {[...scrapMonth.byProject.entries()].sort((a, b) => b[1] - a[1]).map(([pid, amount]) => (
                        <Link key={pid} href={`/projects/${pid}/scrap`} className="flex justify-between items-baseline gap-2 py-1.5 text-sm">
                          <span className="min-w-0 truncate text-blue-700">{projects[pid] ?? `現場 #${pid}`}</span>
                          <span className="shrink-0 font-medium">{yen(amount)}</span>
                        </Link>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 車両代と燃料代は別々の欄に（社長の依頼） */}
          <Section title="車両代" sub={`${vf.lease.count}件・リースと自社の重機・トラック（回送費は下の欄）`} total={vf.lease.total} tone="red"
            expanded={open === -2} onToggle={() => setOpen(open === -2 ? null : -2)}
            breakdownTitle="車両ごと"
            breakdown={[...vf.lease.byVehicle.entries()].sort((a, b) => b[1].amount - a[1].amount)
              .map(([label, v]) => ({ label, note: v.days ? `${v.days}日` : '', amount: v.amount }))}
            byProject={vf.lease.byProject} projects={projects} projectHref={id => `/projects/${id}`} />
          {vf.mob.count > 0 && (
            <Section title="回送費" sub={`${vf.mob.count}件・重機の搬入出（経費として数えます）`} total={vf.mob.total} tone="red"
              expanded={open === -4} onToggle={() => setOpen(open === -4 ? null : -4)}
              breakdownTitle="重機ごと"
              breakdown={[...vf.mob.byVehicle.entries()].sort((a, b) => b[1] - a[1]).map(([label, amount]) => ({ label, note: '', amount }))}
              byProject={vf.mob.byProject} projects={projects} projectHref={id => `/projects/${id}`} />
          )}
          <Section title="燃料代" sub={`${vf.fuel.count}件・軽油とレギュラー`} total={vf.fuel.total} tone="red"
            expanded={open === -3} onToggle={() => setOpen(open === -3 ? null : -3)}
            breakdownTitle="油の種類ごと"
            breakdown={[...vf.fuel.byType.entries()].sort((a, b) => b[1].amount - a[1].amount)
              .map(([label, f]) => ({ label, note: f.liters ? `${qtyText(f.liters)}L` : '', amount: f.amount }))}
            byProject={vf.fuel.byProject} projects={projects} projectHref={id => `/projects/${id}`} />

          {(trend.table.size > 0 || trend.scrapRow.some(v => v) || trend.leaseRow.some(v => v) || trend.fuelRow.some(v => v) || trend.mobRow.some(v => v)) && (
            <div className="bg-white rounded-2xl border border-gray-100 p-3">
              <p className="text-sm font-bold text-gray-700 mb-2">過去{TREND_MONTHS}か月の推移</p>
              <div className="overflow-x-auto -mx-3 px-3">
                <table className="text-xs w-full">
                  <thead>
                    <tr className="text-gray-500">
                      <th className="text-left font-medium py-1 pr-2">処分場</th>
                      {trend.months.map(x => (
                        <th key={`${x.y}-${x.m}`} className={`text-right font-medium py-1 px-1 ${x.y === ym.y && x.m === ym.m ? 'text-gray-900' : ''}`}>{x.m}月</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...trend.table.entries()].sort((a, b) => b[1].reduce((s, v) => s + v, 0) - a[1].reduce((s, v) => s + v, 0)).map(([sid, vals]) => (
                      <tr key={sid} className="border-t border-gray-100">
                        <td className="py-1.5 pr-2 max-w-[7em] truncate">{sid ? siteName(sid) : '不明'}</td>
                        {vals.map((v, i) => (
                          <td key={i} className={`py-1.5 px-1 text-right whitespace-nowrap ${i === 0 ? 'font-bold' : ''}`}>
                            {v ? Math.round(v / 1000).toLocaleString() : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {trend.scrapRow.some(v => v) && (
                      <tr className="border-t-2 border-gray-200 text-blue-700">
                        <td className="py-1.5 pr-2 max-w-[7em] truncate font-bold">スクラップ</td>
                        {trend.scrapRow.map((v, i) => (
                          <td key={i} className={`py-1.5 px-1 text-right whitespace-nowrap ${i === 0 ? 'font-bold' : ''}`}>
                            {v ? Math.round(v / 1000).toLocaleString() : '—'}
                          </td>
                        ))}
                      </tr>
                    )}
                    {([['車両代', trend.leaseRow], ['燃料代', trend.fuelRow], ['回送費', trend.mobRow]] as [string, number[]][]).filter(([, row]) => row.some(v => v)).map(([label, row]) => (
                      <tr key={label} className="border-t border-gray-100">
                        <td className="py-1.5 pr-2 max-w-[7em] truncate font-bold">{label}</td>
                        {row.map((v, i) => (
                          <td key={i} className={`py-1.5 px-1 text-right whitespace-nowrap ${i === 0 ? 'font-bold' : ''}`}>
                            {v ? Math.round(v / 1000).toLocaleString() : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-gray-400 mt-1">単位：千円（四捨五入）。処分場は処分代（支払い）、スクラップは売上、車両代・燃料代は支払い。左端が表示中の月です。</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}
